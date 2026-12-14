/**
 * Checkout and payment handling (§9, §10.3, §10.5).
 * `processPayment` is the single place a Razorpay payment changes a booking. It is idempotent and is called
 * both from the checkout success callback and from the webhook, in whichever order they arrive.
 */
import { and, eq } from "drizzle-orm";
import { convenienceFeePaise } from "@/server/domain/pricing/convenience";
import { getPlatformSettings } from "@/server/platform/settings";
import { bookings, businessMembers, cancellationFees, businessSettings, payments, users, vehicleOccupancy, vehicles } from "@/server/db/schema";
import { createHold } from "@/server/availability/occupancy";
import { SMS } from "@/server/integrations/sms/templates";
import { describeDeposit } from "@/server/domain/pricing/deposit";
import { latePerQuarterPaise } from "@/server/domain/pricing/late";
import { formatPaise } from "@/lib/money";
import { formatIstTime } from "@/lib/time";
import { nextRightAfter, previousRightBefore } from "./back-to-back";
import {
  loadBookingContext,
  paymentFor,
  queueSms,
  reverseShopTransfer,
  shopBookingLink,
  transferToShop,
  transition,
  type BookingDeps,
  type Outcome,
  type Tx,
} from "./core";
import { reportError } from "@/lib/report-error";

function isExclusionViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23P01" || err?.cause?.code === "23P01";
}

/**
 * Who may rent (§6, D-44): admins never; a shop's owner or staff not from their own shop (they enter a
 * Block instead), but they may rent from other shops like any customer.
 */
export async function rentRefusal(db: BookingDeps["db"], customerId: string, vehicleId: string): Promise<string | null> {
  const [u] = await db.select({ isAdmin: users.isAdmin }).from(users).where(eq(users.id, customerId)).limit(1);
  if (!u) return "Log in again to book.";
  if (u.isAdmin) return "Admin accounts can't book vehicles.";
  const [own] = await db
    .select({ userId: businessMembers.userId })
    .from(vehicles)
    .innerJoin(businessMembers, eq(businessMembers.businessId, vehicles.businessId))
    .where(and(eq(vehicles.id, vehicleId), eq(businessMembers.userId, customerId)))
    .limit(1);
  if (own) return "This is your own shop's vehicle. To keep it for someone, add a block in the calendar.";
  return null;
}

/** Step 1 of checkout: 5-minute hold + a Razorpay order for the reservation fee. */
export async function startCheckout(
  deps: BookingDeps,
  input: { customerId: string; vehicleId: string; start: Date; end: Date },
): Promise<{ ok: true; bookingId: string } | { ok: false; error: string; reason?: string }> {
  const refusal = await rentRefusal(deps.db, input.customerId, input.vehicleId);
  if (refusal) return { ok: false, error: refusal, reason: "NOT_ALLOWED" };
  const hold = await createHold({ db: deps.db, clock: deps.clock }, input);
  if (!hold.ok) return { ok: false, error: hold.error, reason: hold.reason };
  const [booking] = await deps.db.select().from(bookings).where(eq(bookings.id, hold.bookingId));

  try {
    // D-63: the customer pays the reservation fee plus a convenience fee that covers Razorpay's fee; the shop's
    // share stays the full reservation fee. Copied onto the booking like every other amount (§7).
    const convenience = convenienceFeePaise(booking.reservationFeePaise, (await getPlatformSettings(deps.db)).paymentFeeBps);
    await deps.db.update(bookings).set({ convenienceFeePaise: convenience }).where(eq(bookings.id, booking.id));
    const amountPaise = booking.reservationFeePaise + convenience;
    const { orderId } = await deps.gateway.createOrder({
      amountPaise,
      receipt: booking.id,
      notes: { bookingId: booking.id },
    });
    await deps.db.insert(payments).values({ bookingId: booking.id, razorpayOrderId: orderId, amountPaise });
    return { ok: true, bookingId: booking.id };
  } catch (e) {
    reportError("Razorpay order failed", e);
    await deps.db.transaction((tx) =>
      transition(tx, booking.id, "HOLD", "EXPIRED", { now: deps.clock(), reason: "Payment could not be started" }),
    );
    return { ok: false, error: "Payment couldn't be started. Please try again in a moment." };
  }
}

/** At most this many same-model vehicles are tried for one "Reserve". */
export const MAX_VEHICLES_PER_RESERVE = 50;

/**
 * "Reserve" on a card that stands for several identical vehicles: hold the first one that is still free.
 * The database still guarantees no double booking; if two customers race for the last one, one gets
 * "slot no longer available".
 */
export async function startCheckoutAny(
  deps: BookingDeps,
  input: { customerId: string; vehicleIds: string[]; start: Date; end: Date },
): Promise<{ ok: true; bookingId: string } | { ok: false; error: string }> {
  const ids = [...new Set(input.vehicleIds)].slice(0, MAX_VEHICLES_PER_RESERVE);
  if (ids.length === 0) return { ok: false, error: "Choose a vehicle." };
  let last: { ok: false; error: string } = { ok: false, error: "This vehicle is no longer available for these times." };
  for (const vehicleId of ids) {
    const r = await startCheckout(deps, { customerId: input.customerId, vehicleId, start: input.start, end: input.end });
    if (r.ok) return r;
    last = { ok: false, error: r.error };
    // Only "taken" means another identical vehicle may still be free; any other problem applies to all of them.
    if (r.reason !== "SLOT_TAKEN") return last;
  }
  return last;
}

type Processed = "IGNORED" | "ALREADY_DONE" | "FAILED" | "RELEASED" | "PENDING_ACCEPTANCE" | "CONFIRMED" | "CAPTURE_FAILED";

/**
 * A payment was authorized (or captured): secure the slot, then
 * MANUAL → wait for the shop (10 min) · AUTO → capture and confirm.
 * If the hold is gone and the slot was taken, the payment is never captured and Razorpay auto-refunds it (§10.5.3).
 */
export async function processPayment(deps: BookingDeps, razorpayPaymentId: string): Promise<Processed> {
  const gp = await deps.gateway.fetchPayment(razorpayPaymentId);
  if (!gp.orderId) return "IGNORED";
  const [known] = await deps.db.select().from(payments).where(eq(payments.razorpayOrderId, gp.orderId)).limit(1);
  if (!known) return "IGNORED";

  if (gp.status === "failed") {
    await deps.db
      .update(payments)
      .set({ status: "FAILED", updatedAt: deps.clock() })
      .where(and(eq(payments.id, known.id), eq(payments.status, "CREATED")));
    return "FAILED";
  }
  if (gp.status !== "authorized" && gp.status !== "captured") return "IGNORED";

  const now = deps.clock();
  const outcome = await deps.db.transaction(async (tx): Promise<Processed | "CAPTURE"> => {
    const [p] = await tx.select().from(payments).where(eq(payments.id, known.id)).for("update");
    if (p.status !== "CREATED" && p.status !== "FAILED") return "ALREADY_DONE";
    const [b] = await tx.select().from(bookings).where(eq(bookings.id, p.bookingId)).for("update");
    const ctx = (await loadBookingContext(tx, b.id))!;

    await tx.update(payments).set({ razorpayPaymentId: gp.id, status: "AUTHORIZED", updatedAt: now }).where(eq(payments.id, p.id));

    const release = async (reason: string) => {
      await tx.update(payments).set({ status: "RELEASED", releasedAt: now, updatedAt: now }).where(eq(payments.id, p.id));
      if (b.status === "HOLD") await transition(tx, b.id, "HOLD", "EXPIRED", { now, reason });
      await queueSms(tx, ctx.customer.phone, "customerNotConfirmed", SMS.customerNotConfirmed.text(ctx.vehicle, b), b.id);
      return "RELEASED" as const;
    };

    if (b.status !== "HOLD") return release("Paid after the hold ended");
    if (gp.amountPaise !== p.amountPaise) return release("Paid amount didn't match the amount due");

    // Secure the slot for good: the occupancy row stops expiring. If someone else took the time after the
    // hold ran out, the database refuses (exclusion constraint) and the payment is released.
    try {
      await tx.transaction(async (sp) => {
        await sp
          .update(vehicleOccupancy)
          .set({ isActive: true, holdExpiresAt: null })
          .where(eq(vehicleOccupancy.bookingId, b.id));
      });
    } catch (e) {
      if (isExclusionViolation(e)) return release("Paid after the hold ended; the slot was taken");
      throw e;
    }

    if (b.acceptMode === "AUTO") return "CAPTURE";

    const deadline = new Date(now.getTime() + (await acceptTimeoutMin(tx, b.businessId)) * 60_000);
    const moved = await transition(tx, b.id, "HOLD", "PENDING_ACCEPTANCE", {
      now,
      actorUserId: b.customerId,
      reason: "Reservation fee paid; waiting for the shop",
      set: { acceptDeadline: deadline, holdExpiresAt: null },
    });
    const minutes = Math.round((deadline.getTime() - now.getTime()) / 60_000);
    await queueSms(tx, ctx.shopPhone, "shopNewRequest", SMS.shopNewRequest.text(ctx.vehicle, b, shopBookingLink(deps.appUrl, b), minutes), b.id);
    await queueSms(tx, ctx.customer.phone, "customerRequestSent", SMS.customerRequestSent.text(ctx.vehicle, b), b.id);
    return moved ? "PENDING_ACCEPTANCE" : "ALREADY_DONE";
  });

  if (outcome !== "CAPTURE") return outcome;
  const confirmed = await captureAndConfirm(deps, known.bookingId, "HOLD", null);
  return confirmed.ok ? "CONFIRMED" : "CAPTURE_FAILED";
}

async function acceptTimeoutMin(tx: Tx, businessId: string) {
  const [s] = await tx.select({ m: businessSettings.acceptTimeoutMin }).from(businessSettings).where(eq(businessSettings.businessId, businessId));
  return s?.m ?? 10;
}

/**
 * Capture the held payment and confirm the booking (AUTO right after payment, MANUAL when the shop accepts).
 * Capture happens first (outside the transaction). If the booking changed meanwhile (e.g. the 10 minutes ran
 * out), the captured money is refunded straight away.
 */
export async function captureAndConfirm(
  deps: BookingDeps,
  bookingId: string,
  from: "HOLD" | "PENDING_ACCEPTANCE",
  actorUserId: string | null,
): Promise<Outcome> {
  const p = await paymentFor(deps.db, bookingId);
  if (!p?.razorpayPaymentId || p.status !== "AUTHORIZED") return { ok: false, error: "The payment isn't ready to be taken." };

  try {
    await deps.gateway.capture(p.razorpayPaymentId, p.amountPaise);
  } catch (e) {
    reportError("Razorpay capture failed", e, { bookingId, from });
    if (from === "HOLD") {
      // AUTO mode: couldn't take the money → don't confirm; Razorpay auto-refunds the authorization.
      const now = deps.clock();
      await deps.db.transaction(async (tx) => {
        await tx.update(payments).set({ status: "RELEASED", releasedAt: now, updatedAt: now }).where(eq(payments.id, p.id));
        const b = await transition(tx, bookingId, "HOLD", "EXPIRED", { now, reason: "Payment capture failed" });
        const ctx = await loadBookingContext(tx, bookingId);
        if (b && ctx) await queueSms(tx, ctx.customer.phone, "customerNotConfirmed", SMS.customerNotConfirmed.text(ctx.vehicle, b), b.id);
      });
    }
    return { ok: false, error: "The payment couldn't be taken. Please try again." };
  }

  const now = deps.clock();
  const confirmed = await deps.db.transaction(async (tx) => {
    const b = await transition(tx, bookingId, from, "CONFIRMED", {
      now,
      actorUserId,
      reason: from === "HOLD" ? "Auto-confirmed after payment" : "Accepted by the shop",
    });
    if (!b) return false;
    await tx.update(payments).set({ status: "CAPTURED", capturedAt: now, updatedAt: now }).where(eq(payments.id, p.id));
    await transferToShop(tx, b, now);
    const ctx = (await loadBookingContext(tx, b.id))!;
    // D-65: back to back with another booking → one more line in this SMS, never a separate message.
    const extra: string[] = [];
    if (await nextRightAfter(tx, b)) extra.push(`Another customer has this vehicle right after you, so please return it by ${formatIstTime(b.endAt)}.`);
    const prev = await previousRightBefore(tx, b);
    if (prev?.lateChargePercent) {
      extra.push(`If the vehicle comes back late, you get ${formatPaise(latePerQuarterPaise(prev.hourlyPricePaise, prev.lateChargePercent))} off for every 15 minutes you wait.`);
    }
    await queueSms(
      tx,
      ctx.customer.phone,
      "customerConfirmed",
      SMS.customerConfirmed.text(ctx.vehicle, b, { name: ctx.shop.name, directions: ctx.directions }, ctx.lateRule, describeDeposit(b), extra),
      b.id,
    );
    if (from === "HOLD") {
      await queueSms(tx, ctx.shopPhone, "shopNewConfirmed", SMS.shopNewConfirmed.text(ctx.vehicle, b, shopBookingLink(deps.appUrl, b)), b.id);
    }
    return true;
  });

  if (!confirmed) {
    await refundCaptured(deps, bookingId, "Captured after the booking had already ended");
    return { ok: false, error: "This request has already expired; the customer will be refunded." };
  }
  return { ok: true };
}

/**
 * Refund a captured reservation fee in full (§10.5) and take back the shop's transfer. Idempotent.
 * D-62: for a booking RYDER cancelled (lock or suspension), Razorpay keeps its fee on the payment; RYDER pays it
 * and records it as the shop's cancellation fee, charged with the shop's next monthly plan payment.
 */
export async function refundCaptured(deps: BookingDeps, bookingId: string, reason: string): Promise<void> {
  const p = await paymentFor(deps.db, bookingId);
  if (!p?.razorpayPaymentId || p.status !== "CAPTURED") return;
  const fee = (await deps.gateway.fetchPayment(p.razorpayPaymentId)).feePaise ?? 0;
  const { refundId } = await deps.gateway.refund(p.razorpayPaymentId, p.amountPaise, `refund_${p.id}`);
  const now = deps.clock();
  await deps.db.transaction(async (tx) => {
    await tx.update(payments).set({ status: "REFUNDED", refundId, refundedAt: now, updatedAt: now }).where(eq(payments.id, p.id));
    await reverseShopTransfer(tx, bookingId, now);
    const [b] = await tx.select({ status: bookings.status, businessId: bookings.businessId }).from(bookings).where(eq(bookings.id, bookingId));
    if (b?.status === "CANCELLED_BY_PLATFORM" && fee > 0) {
      await tx.insert(cancellationFees).values({ businessId: b.businessId, bookingId, amountPaise: fee, createdAt: now }).onConflictDoNothing();
    }
  });
  console.info(`Refunded booking ${bookingId}: ${reason}`);
}

/** Customers without a name are asked for one at checkout, so the shop knows who is coming. */
export async function saveCustomerName(deps: BookingDeps, userId: string, name: string): Promise<Outcome> {
  const clean = name.trim().replace(/\s+/g, " ");
  if (clean.length < 2 || clean.length > 80) return { ok: false, error: "Enter your full name." };
  await deps.db.update(users).set({ name: clean }).where(eq(users.id, userId));
  return { ok: true };
}
