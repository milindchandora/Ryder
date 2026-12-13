/**
 * What shop staff do with a booking: accept / decline (MANUAL mode), mark pickup, mark return (§9).
 * Callers check permission (`booking.handle`) first; every function also checks the booking belongs to the shop.
 */
import { and, eq, gt, lte, ne, sql } from "drizzle-orm";
import { bookings, businesses, payments, vehicles } from "@/server/db/schema";
import { SMS } from "@/server/integrations/sms/templates";
import { lateChargePaise, latePerQuarterPaise } from "@/server/domain/pricing/late";
import { waitDiscountPaise } from "@/server/domain/booking/wait-discount";
import { captureAndConfirm } from "./checkout";
import { loadBookingContext, queueSms, transition, type BookingDeps, type DbOrTx, type Outcome } from "./core";

/** Staff may mark a pickup from this long before the booked start. */
export const PICKUP_EARLY_MINUTES = 60;

async function shopBooking(db: DbOrTx, businessId: string, bookingId: string) {
  const [b] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.businessId, businessId)))
    .limit(1);
  return b ?? null;
}

/**
 * D-55: a locked or suspended shop, or a suspended vehicle, takes no booking forward (its waiting and confirmed
 * ones are being cancelled and refunded); only returns of rentals already out go on.
 */
async function cantServe(db: DbOrTx, bookingId: string): Promise<string | null> {
  const [r] = await db
    .select({ shop: businesses.status, vehicle: vehicles.status })
    .from(bookings)
    .innerJoin(businesses, eq(businesses.id, bookings.businessId))
    .innerJoin(vehicles, eq(vehicles.id, bookings.vehicleId))
    .where(eq(bookings.id, bookingId))
    .limit(1);
  if (!r) return null;
  if (r.shop === "LOCKED") return "The shop is locked, so this booking is being cancelled and refunded.";
  if (r.shop === "SUSPENDED" || r.vehicle === "SUSPENDED") return "RYDER has suspended this, so the booking is being cancelled and refunded.";
  return null;
}

export async function acceptBooking(deps: BookingDeps, businessId: string, bookingId: string, actorUserId: string): Promise<Outcome> {
  const b = await shopBooking(deps.db, businessId, bookingId);
  if (!b) return { ok: false, error: "Booking not found." };
  if (b.status !== "PENDING_ACCEPTANCE") return { ok: false, error: "This request is no longer waiting for an answer." };
  const blocked = await cantServe(deps.db, bookingId);
  if (blocked) return { ok: false, error: blocked };
  if (b.acceptDeadline && deps.clock() >= b.acceptDeadline) {
    return { ok: false, error: "The 10 minutes to answer have passed; the customer is being refunded." };
  }
  return captureAndConfirm(deps, bookingId, "PENDING_ACCEPTANCE", actorUserId);
}

export async function declineBooking(deps: BookingDeps, businessId: string, bookingId: string, actorUserId: string): Promise<Outcome> {
  const b = await shopBooking(deps.db, businessId, bookingId);
  if (!b) return { ok: false, error: "Booking not found." };
  const now = deps.clock();
  const done = await deps.db.transaction(async (tx) => {
    const moved = await transition(tx, bookingId, "PENDING_ACCEPTANCE", "DECLINED", { now, actorUserId, reason: "Declined by the shop" });
    if (!moved) return false;
    // Never captured → nothing to refund; Razorpay auto-refunds the authorization (D-39).
    await tx
      .update(payments)
      .set({ status: "RELEASED", releasedAt: now, updatedAt: now })
      .where(and(eq(payments.bookingId, bookingId), eq(payments.status, "AUTHORIZED")));
    const ctx = (await loadBookingContext(tx, bookingId))!;
    await queueSms(tx, ctx.customer.phone, "customerNotConfirmed", SMS.customerNotConfirmed.text(ctx.vehicle, moved), bookingId);
    return true;
  });
  return done ? { ok: true } : { ok: false, error: "This request is no longer waiting for an answer." };
}

/**
 * D-40: the discount for this booking if its customer had to wait for a late previous customer.
 * Previous booking = same vehicle, COMPLETED, ended at or before this pickup, but returned after it.
 */
export async function waitDiscountFor(db: DbOrTx, booking: { id: string; vehicleId: string; startAt: Date; balancePaise: number }) {
  const [prev] = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.vehicleId, booking.vehicleId),
        eq(bookings.status, "COMPLETED"),
        ne(bookings.id, booking.id),
        lte(bookings.endAt, booking.startAt),
        gt(bookings.returnedAt, booking.startAt),
      ),
    )
    .orderBy(sql`${bookings.returnedAt} DESC`)
    .limit(1);
  if (!prev?.returnedAt || !prev.lateChargePercent || !prev.lateChargeCollectedPaise) return null;

  const [given] = await db
    .select({ total: sql<number>`coalesce(sum(${bookings.waitDiscountPaise}), 0)::int` })
    .from(bookings)
    .where(and(eq(bookings.waitDiscountFromBookingId, prev.id), ne(bookings.id, booking.id)));

  const paise = waitDiscountPaise({
    waitMinutes: Math.floor((prev.returnedAt.getTime() - booking.startAt.getTime()) / 60_000),
    perQuarterPaise: latePerQuarterPaise(prev.hourlyPricePaise, prev.lateChargePercent),
    collectedAvailablePaise: prev.lateChargeCollectedPaise - given.total,
    balancePaise: booking.balancePaise,
  });
  return paise > 0 ? { paise, fromBookingId: prev.id } : null;
}

export async function markPickup(
  deps: BookingDeps,
  businessId: string,
  bookingId: string,
  actorUserId: string,
  input: { documentsVerified: boolean },
): Promise<Outcome> {
  if (!input.documentsVerified) return { ok: false, error: "Check the customer's ID and licence, then tick “documents verified”." };
  const now = deps.clock();
  return deps.db.transaction(async (tx): Promise<Outcome> => {
    const [b] = await tx
      .select()
      .from(bookings)
      .where(and(eq(bookings.id, bookingId), eq(bookings.businessId, businessId)))
      .for("update");
    if (!b) return { ok: false, error: "Booking not found." };
    if (b.status !== "CONFIRMED") return { ok: false, error: "Only a confirmed booking can be picked up." };
    const blocked = await cantServe(tx, bookingId);
    if (blocked) return { ok: false, error: blocked };
    if (now.getTime() < b.startAt.getTime() - PICKUP_EARLY_MINUTES * 60_000) {
      return { ok: false, error: `Pickup can be marked from ${PICKUP_EARLY_MINUTES} minutes before the booked time.` };
    }
    const discount = await waitDiscountFor(tx, b);
    await transition(tx, bookingId, "CONFIRMED", "ACTIVE", {
      now,
      actorUserId,
      reason: discount ? "Picked up; documents verified; wait discount given" : "Picked up; documents verified",
      set: {
        documentsVerified: true,
        pickedUpAt: now,
        pickedUpByUserId: actorUserId,
        waitDiscountPaise: discount?.paise ?? 0,
        waitDiscountFromBookingId: discount?.fromBookingId ?? null,
      },
    });
    const ctx = (await loadBookingContext(tx, bookingId))!;
    const perQuarter = b.lateChargePercent !== null ? latePerQuarterPaise(b.hourlyPricePaise, b.lateChargePercent) : null;
    await queueSms(tx, ctx.customer.phone, "customerRideStarted", SMS.customerRideStarted.text(ctx.vehicle, b.endAt, ctx.shop.name, perQuarter), bookingId);
    return { ok: true };
  });
}

/** The late charge RYDER calculates for a return happening now (shown before staff confirm). */
export function lateChargeNow(b: { endAt: Date; hourlyPricePaise: number; lateChargePercent: number | null }, now: Date) {
  return lateChargePaise(b.endAt, now, b.hourlyPricePaise, b.lateChargePercent);
}

export async function markReturn(
  deps: BookingDeps,
  businessId: string,
  bookingId: string,
  actorUserId: string,
  input: { collectedPaise?: number },
): Promise<Outcome> {
  const now = deps.clock();
  return deps.db.transaction(async (tx): Promise<Outcome> => {
    const [b] = await tx
      .select()
      .from(bookings)
      .where(and(eq(bookings.id, bookingId), eq(bookings.businessId, businessId)))
      .for("update");
    if (!b) return { ok: false, error: "Booking not found." };
    if (b.status !== "ACTIVE") return { ok: false, error: "Only a vehicle that is out can be marked returned." };
    const calculated = lateChargeNow(b, now);
    const collected = input.collectedPaise ?? calculated;
    if (!Number.isInteger(collected) || collected < 0 || collected > calculated) {
      return { ok: false, error: "The amount collected can't be more than the late charge." };
    }
    await transition(tx, bookingId, "ACTIVE", "COMPLETED", {
      now,
      actorUserId,
      reason: calculated > 0 ? "Returned late" : "Returned",
      set: { returnedAt: now, returnedByUserId: actorUserId, lateChargeCalculatedPaise: calculated, lateChargeCollectedPaise: collected },
    });
    const ctx = (await loadBookingContext(tx, bookingId))!;
    await queueSms(tx, ctx.customer.phone, "customerRideCompleted", SMS.customerRideCompleted.text(ctx.vehicle, now, collected), bookingId);
    return { ok: true };
  });
}
