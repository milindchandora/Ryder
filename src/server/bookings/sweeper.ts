/**
 * Time-based booking work (D-38: one sweeper run every minute by cron, plus a dev interval).
 * Every step is safe to run twice or in parallel: status changes go through `transition`, which only acts
 * if the booking is still in the expected status, and reminders are marked as sent in the same update.
 */
import { and, asc, eq, gt, isNull, lt, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { bookings, payments, smsOutbox } from "@/server/db/schema";
import { SMS } from "@/server/integrations/sms/templates";
import { latePerQuarterPaise } from "@/server/domain/pricing/late";
import type { SmsSender } from "@/server/integrations/sms";
import { advanceSubscriptions } from "@/server/subscriptions/advance";
import { enforceVehicleLimits, warnBoostersEnding } from "@/server/subscriptions/boosters";
import { findMissedPayments } from "@/server/payments/reconcile";
import { captureAndConfirm } from "./checkout";
import { loadBookingContext, queueSms, shopBookingLink, transition, type BookingDeps } from "./core";
import { reportError } from "@/lib/report-error";

/** A HOLD stays a HOLD this long after its 5 minutes, in case the payment is still on its way. Its slot is already free. */
export const HOLD_GRACE_MINUTES = 15;
export const ACCEPT_REMINDER_MINUTES_LEFT = 5;
export const PICKUP_REMINDER_MINUTES = 60;
/** D-65: how long before the return the "next customer right after you" reminder goes out. */
export const RETURN_REMINDER_MINUTES = 30;
export const SMS_MAX_ATTEMPTS = 5;

const min = (n: number) => n * 60_000;

export type SweepReport = Record<string, number>;

export async function sweep(deps: BookingDeps, sms: SmsSender): Promise<SweepReport> {
  // First: payments Razorpay took that never reached us (e.g. Back pressed while it redirected), so a paid
  // checkout is never expired as unpaid.
  const missedPaymentsFound = await findMissedPayments(deps);
  const report: SweepReport = {
    missedPaymentsFound,
    holdsExpired: await expireOldHolds(deps),
    autoCapturesRetried: await retryAutoCaptures(deps),
    requestsTimedOut: await timeOutRequests(deps),
    acceptReminders: await sendAcceptReminders(deps),
    pickupReminders: await sendPickupReminders(deps),
    notBackAlerts: await sendNotBackAlerts(deps),
    returnReminders: await sendReturnReminders(deps),
    ...(await advanceSubscriptions(deps)),
    boosterWarnings: await warnBoostersEnding(deps),
    vehiclesSwitchedOff: await enforceVehicleLimits(deps),
  };
  report.smsSent = await deliverSms(deps, sms);
  return report;
}

async function expireOldHolds(deps: BookingDeps) {
  const now = deps.clock();
  const stale = await deps.db
    .select({ id: bookings.id })
    .from(bookings)
    .leftJoin(payments, eq(payments.bookingId, bookings.id))
    .where(
      and(
        eq(bookings.status, "HOLD"),
        lt(bookings.holdExpiresAt, new Date(now.getTime() - min(HOLD_GRACE_MINUTES))),
        sql`(${payments.status} IS NULL OR ${payments.status} IN ('CREATED', 'FAILED'))`,
      ),
    );
  let n = 0;
  for (const { id } of stale) {
    const moved = await deps.db.transaction((tx) => transition(tx, id, "HOLD", "EXPIRED", { now, reason: "Not paid within 5 minutes" }));
    if (moved) n++;
  }
  return n;
}

/** AUTO mode: payment authorized and slot secured, but the capture didn't finish (e.g. the server restarted). */
async function retryAutoCaptures(deps: BookingDeps) {
  const waiting = await deps.db
    .select({ id: bookings.id })
    .from(bookings)
    .innerJoin(payments, eq(payments.bookingId, bookings.id))
    .where(and(eq(bookings.status, "HOLD"), eq(bookings.acceptMode, "AUTO"), eq(payments.status, "AUTHORIZED")));
  let n = 0;
  for (const { id } of waiting) if ((await captureAndConfirm(deps, id, "HOLD", null)).ok) n++;
  return n;
}

/** D-16: no answer in 10 minutes → EXPIRED; the authorization is released and Razorpay auto-refunds it. */
async function timeOutRequests(deps: BookingDeps) {
  const now = deps.clock();
  const due = await deps.db
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.status, "PENDING_ACCEPTANCE"), lte(bookings.acceptDeadline, now)));
  let n = 0;
  for (const { id } of due) {
    await deps.db.transaction(async (tx) => {
      const b = await transition(tx, id, "PENDING_ACCEPTANCE", "EXPIRED", { now, reason: "The shop didn't answer within 10 minutes" });
      if (!b) return;
      n++;
      await tx
        .update(payments)
        .set({ status: "RELEASED", releasedAt: now, updatedAt: now })
        .where(and(eq(payments.bookingId, id), eq(payments.status, "AUTHORIZED")));
      const ctx = (await loadBookingContext(tx, id))!;
      await queueSms(tx, ctx.customer.phone, "customerNotConfirmed", SMS.customerNotConfirmed.text(ctx.vehicle, b), id);
      await queueSms(tx, ctx.shopPhone, "shopMissedRequest", SMS.shopMissedRequest.text(ctx.vehicle, b), id);
    });
  }
  return n;
}

async function sendAcceptReminders(deps: BookingDeps) {
  const now = deps.clock();
  const claimed = await deps.db
    .update(bookings)
    .set({ acceptReminderSentAt: now })
    .where(
      and(
        eq(bookings.status, "PENDING_ACCEPTANCE"),
        isNull(bookings.acceptReminderSentAt),
        gt(bookings.acceptDeadline, now),
        lte(bookings.acceptDeadline, new Date(now.getTime() + min(ACCEPT_REMINDER_MINUTES_LEFT))),
      ),
    )
    .returning();
  for (const b of claimed) {
    const ctx = (await loadBookingContext(deps.db, b.id))!;
    const left = Math.max(1, Math.ceil((b.acceptDeadline!.getTime() - now.getTime()) / 60_000));
    await queueSms(deps.db, ctx.shopPhone, "shopRequestReminder", SMS.shopRequestReminder.text(ctx.vehicle, shopBookingLink(deps.appUrl, b), left), b.id);
  }
  return claimed.length;
}

async function sendPickupReminders(deps: BookingDeps) {
  const now = deps.clock();
  const claimed = await deps.db
    .update(bookings)
    .set({ pickupReminderSentAt: now })
    .where(
      and(
        eq(bookings.status, "CONFIRMED"),
        isNull(bookings.pickupReminderSentAt),
        gt(bookings.startAt, now),
        lte(bookings.startAt, new Date(now.getTime() + min(PICKUP_REMINDER_MINUTES))),
      ),
    )
    .returning();
  for (const b of claimed) {
    const ctx = (await loadBookingContext(deps.db, b.id))!;
    await queueSms(
      deps.db,
      ctx.customer.phone,
      "customerPickupReminder",
      SMS.customerPickupReminder.text(ctx.vehicle, b, { name: ctx.shop.name, directions: ctx.directions }),
      b.id,
    );
  }
  return claimed.length;
}

/**
 * D-65: a rental ends within 30 minutes and another customer is booked right after its gap → remind the rider
 * once to return on time. The only SMS for back-to-back bookings (owner's choice: as few SMS as possible).
 */
async function sendReturnReminders(deps: BookingDeps) {
  const now = deps.clock();
  const claimed = await deps.db
    .update(bookings)
    .set({ returnReminderSentAt: now })
    .where(
      and(
        eq(bookings.status, "ACTIVE"),
        isNull(bookings.returnReminderSentAt),
        gt(bookings.endAt, now),
        lte(bookings.endAt, new Date(now.getTime() + min(RETURN_REMINDER_MINUTES))),
        sql`EXISTS (SELECT 1 FROM bookings nx WHERE nx.vehicle_id = ${bookings.vehicleId} AND nx.status = 'CONFIRMED'
              AND nx.start_at = ${bookings.endAt} + make_interval(mins => ${bookings.bufferMin}))`,
      ),
    )
    .returning();
  for (const b of claimed) {
    const ctx = (await loadBookingContext(deps.db, b.id))!;
    const perQuarter = b.lateChargePercent !== null ? latePerQuarterPaise(b.hourlyPricePaise, b.lateChargePercent) : null;
    await queueSms(deps.db, ctx.customer.phone, "customerReturnReminder", SMS.customerReturnReminder.text(ctx.vehicle, b.endAt, ctx.shop.name, perQuarter), b.id);
  }
  return claimed.length;
}

/** §9 / §10.4: the vehicle is still out and its next customer is due now → tell the shop once. */
async function sendNotBackAlerts(deps: BookingDeps) {
  const now = deps.clock();
  const out = alias(bookings, "out_booking");
  const due = await deps.db
    .select({ next: bookings })
    .from(bookings)
    .innerJoin(out, and(eq(out.vehicleId, bookings.vehicleId), eq(out.status, "ACTIVE"), lte(out.endAt, bookings.startAt)))
    .where(and(eq(bookings.status, "CONFIRMED"), lte(bookings.startAt, now), isNull(bookings.vehicleNotBackAlertSentAt)));
  let n = 0;
  for (const { next } of due) {
    const [claimed] = await deps.db
      .update(bookings)
      .set({ vehicleNotBackAlertSentAt: now })
      .where(and(eq(bookings.id, next.id), isNull(bookings.vehicleNotBackAlertSentAt)))
      .returning();
    if (!claimed) continue;
    const ctx = (await loadBookingContext(deps.db, next.id))!;
    await queueSms(
      deps.db,
      ctx.shopPhone,
      "shopVehicleNotBack",
      SMS.shopVehicleNotBack.text(ctx.vehicle, ctx.vehicle.registrationNumber, next, shopBookingLink(deps.appUrl, next)),
      next.id,
    );
    n++;
  }
  return n;
}

export const SMS_SKIPPED_REASON = "Not sent: booking SMS are off until DLT registration (D-76)";

/** Sends queued SMS. A failure is logged and retried; it never undoes a booking change (§13). */
export async function deliverSms(deps: Pick<BookingDeps, "db" | "clock">, sms: SmsSender, limit = 50) {
  if (sms.sendsMessages === false) {
    // The provider sends login codes only (D-76): booking messages are kept as SKIPPED; screens show the same details.
    await deps.db
      .update(smsOutbox)
      .set({ status: "SKIPPED", lastError: SMS_SKIPPED_REASON })
      .where(eq(smsOutbox.status, "PENDING"));
    return 0;
  }
  const pending = await deps.db
    .select()
    .from(smsOutbox)
    .where(and(eq(smsOutbox.status, "PENDING"), lt(smsOutbox.attempts, SMS_MAX_ATTEMPTS)))
    .orderBy(asc(smsOutbox.createdAt))
    .limit(limit);
  let sent = 0;
  for (const m of pending) {
    // Claim it first so two sweepers never send the same message.
    const [claimed] = await deps.db
      .update(smsOutbox)
      .set({ attempts: m.attempts + 1 })
      .where(and(eq(smsOutbox.id, m.id), eq(smsOutbox.status, "PENDING"), eq(smsOutbox.attempts, m.attempts)))
      .returning();
    if (!claimed) continue;
    try {
      await sms.send(m.toPhone, m.body);
      await deps.db.update(smsOutbox).set({ status: "SENT", sentAt: deps.clock() }).where(eq(smsOutbox.id, m.id));
      sent++;
    } catch (e) {
      const failedForGood = claimed.attempts >= SMS_MAX_ATTEMPTS;
      await deps.db
        .update(smsOutbox)
        .set({ lastError: String(e).slice(0, 500), status: failedForGood ? "FAILED" : "PENDING" })
        .where(eq(smsOutbox.id, m.id));
      // Every failure is logged; Sentry hears once, when the SMS is given up on.
      if (failedForGood) reportError("SMS failed for good", e, { template: m.template, attempts: claimed.attempts });
      else console.error(`SMS ${m.template} failed (attempt ${claimed.attempts})`);
    }
  }
  return sent;
}
