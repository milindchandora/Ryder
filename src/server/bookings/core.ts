/**
 * Shared booking plumbing: the ONE status-change function (§17), notification queueing and shop payouts.
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "@/server/db";
import {
  bookingEvents,
  bookings,
  branches,
  businessMembers,
  businesses,
  cities,
  payments,
  shopTransfers,
  smsOutbox,
  users,
  vehicleOccupancy,
  vehicles,
  type Booking,
} from "@/server/db/schema";
import { assertTransition, occupiesSlot, type BookingStatus } from "@/server/domain/booking/lifecycle";
import { directionsUrl } from "@/server/domain/shop/maps";
import { describeLateCharge } from "@/server/domain/pricing/late";
import type { PaymentGateway } from "@/server/integrations/razorpay";
import type { Clock } from "@/lib/time";
import { payoutHoldUntil } from "@/server/domain/booking/payout";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

export type BookingDeps = { db: Db; clock: Clock; gateway: PaymentGateway; appUrl: string };

export type Outcome = { ok: true } | { ok: false; error: string };

/**
 * The only way a booking changes status. Checks the transition is allowed (§9), applies it only if the
 * booking is still in `from` (so two people/jobs can't both act), frees the slot when the new status
 * doesn't occupy it, and writes a booking_event. Returns null if the booking was no longer in `from`.
 */
export async function transition(
  tx: Tx,
  bookingId: string,
  from: BookingStatus,
  to: BookingStatus,
  opts: { now: Date; actorUserId?: string | null; reason: string; set?: Partial<typeof bookings.$inferInsert> },
): Promise<Booking | null> {
  assertTransition(from, to);
  const [b] = await tx
    .update(bookings)
    .set({ ...opts.set, status: to, updatedAt: opts.now })
    .where(and(eq(bookings.id, bookingId), eq(bookings.status, from)))
    .returning();
  if (!b) return null;
  if (!occupiesSlot(to)) {
    await tx.update(vehicleOccupancy).set({ isActive: false }).where(eq(vehicleOccupancy.bookingId, bookingId));
  }
  await tx.insert(bookingEvents).values({
    bookingId,
    fromStatus: from,
    toStatus: to,
    actorUserId: opts.actorUserId ?? null,
    reason: opts.reason,
    createdAt: opts.now,
  });
  return b;
}

/** Everything the messages and screens need about one booking. */
export async function loadBookingContext(db: DbOrTx, bookingId: string) {
  const [row] = await db
    .select({
      booking: bookings,
      vehicle: { brand: vehicles.brand, model: vehicles.model, registrationNumber: vehicles.registrationNumber },
      shop: { id: businesses.id, name: businesses.name, contactPhone: businesses.contactPhone },
      branch: { address: branches.address, area: branches.area, mapsUrl: branches.mapsUrl },
      city: cities.name,
      customer: { id: users.id, phone: users.phone, name: users.name },
    })
    .from(bookings)
    .innerJoin(vehicles, eq(vehicles.id, bookings.vehicleId))
    .innerJoin(businesses, eq(businesses.id, bookings.businessId))
    .innerJoin(branches, eq(branches.id, vehicles.branchId))
    .innerJoin(cities, eq(cities.id, branches.cityId))
    .innerJoin(users, eq(users.id, bookings.customerId))
    .where(eq(bookings.id, bookingId))
    .limit(1);
  if (!row) return null;
  let shopPhone = row.shop.contactPhone;
  if (!shopPhone) {
    const [owner] = await db
      .select({ phone: users.phone })
      .from(businessMembers)
      .innerJoin(users, eq(users.id, businessMembers.userId))
      .where(and(eq(businessMembers.businessId, row.shop.id), eq(businessMembers.role, "OWNER")))
      .limit(1);
    shopPhone = owner?.phone ?? null;
  }
  const directions = directionsUrl({ ...row.branch, city: row.city });
  const lateRule =
    row.booking.lateChargePercent !== null ? describeLateCharge(row.booking.hourlyPricePaise, row.booking.lateChargePercent) : null;
  return { ...row, shopPhone, directions, lateRule };
}

export type BookingContext = NonNullable<Awaited<ReturnType<typeof loadBookingContext>>>;

export const shopBookingLink = (appUrl: string, b: { id: string; businessId: string }) =>
  `${appUrl}/business/${b.businessId}/bookings/${b.id}`;

/** Queue an SMS in the same transaction as the change it reports; the sweeper sends it after commit. */
export async function queueSms(tx: DbOrTx, to: string | null, template: string, body: string, bookingId?: string) {
  if (!to) return;
  await tx.insert(smsOutbox).values({ toPhone: to, template, body, bookingId });
}

export async function paymentFor(db: DbOrTx, bookingId: string) {
  const [p] = await db.select().from(payments).where(eq(payments.bookingId, bookingId)).limit(1);
  return p ?? null;
}

// ─── Shop payouts (D-35) ──────────────────────────────────────────────────────

/**
 * Passes the captured reservation fee to the shop, held until pickup (D-57). Simulated until Razorpay Route is
 * active (D-35). TODO(D-35): the Route version creates the transfer with on_hold: true and
 * on_hold_until = onHoldUntil (Unix seconds).
 */
export async function transferToShop(tx: Tx, booking: Booking, now: Date) {
  await tx
    .insert(shopTransfers)
    .values({
      bookingId: booking.id,
      businessId: booking.businessId,
      amountPaise: booking.reservationFeePaise,
      mode: "SIMULATED",
      transferredAt: now,
      onHoldUntil: payoutHoldUntil(booking.startAt, now),
    })
    .onConflictDoNothing();
}

/** Takes a transfer back for a platform refund (§10.5.4). */
export async function reverseShopTransfer(tx: Tx, bookingId: string, now: Date) {
  await tx.update(shopTransfers).set({ reversedAt: now }).where(and(eq(shopTransfers.bookingId, bookingId)));
}
