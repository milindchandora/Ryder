/**
 * Payments Razorpay took but never told us about. In redirect mode the customer can press Back on Razorpay's
 * "Redirecting in 3, 2, 1" page: the money is paid, but the result never reaches our callback; a webhook can
 * be late or missing too. So we also ask Razorpay ourselves, by order: when the customer opens the checkout or
 * booking page, and every sweeper tick for checkouts and subscription orders still waiting.
 * Processing is the same idempotent code the callback and webhook use, so asking twice is harmless.
 */
import { and, eq, gt, inArray, lte } from "drizzle-orm";
import { bookings, payments, subscriptionPayments } from "@/server/db/schema";
import { processPayment } from "@/server/bookings/checkout";
import type { BookingDeps } from "@/server/bookings/core";
import { processSubscriptionPayment } from "@/server/subscriptions/payments";
import { reportError } from "@/lib/report-error";

const MIN = 60_000;
/** Ask only about orders at least this old: a payment in progress usually reports itself first. */
const SETTLE_MS = 1 * MIN;
/** Unpaid checkouts are asked about until the hold has been over this long (the sweeper's late-payment grace). */
const BOOKING_LOOKBACK_MS = 15 * MIN;
/** Subscription orders are asked about for this long after they were made. */
const SUBSCRIPTION_LOOKBACK_MS = 60 * MIN;

/** The paid attempt on an order, if any (authorized or captured). */
async function paidAttempt(deps: BookingDeps, orderId: string) {
  const attempts = await deps.gateway.fetchOrderPayments(orderId);
  return attempts.find((p) => p.status === "authorized" || p.status === "captured") ?? null;
}

/**
 * One booking's checkout: if Razorpay has a payment for it that we missed, process it now. True if it did.
 * `minAgeMs`: skip orders younger than this (a page view right after the order was made has nothing to find).
 */
export async function checkBookingOrder(deps: BookingDeps, bookingId: string, minAgeMs = 0): Promise<boolean> {
  const [p] = await deps.db
    .select({ orderId: payments.razorpayOrderId, status: payments.status, createdAt: bookings.createdAt })
    .from(payments)
    .innerJoin(bookings, eq(bookings.id, payments.bookingId))
    .where(eq(payments.bookingId, bookingId))
    .limit(1);
  if (!p || (p.status !== "CREATED" && p.status !== "FAILED")) return false;
  if (deps.clock().getTime() - p.createdAt.getTime() < minAgeMs) return false;
  try {
    const paid = await paidAttempt(deps, p.orderId);
    if (!paid) return false;
    const r = await processPayment(deps, paid.id);
    return r !== "IGNORED" && r !== "FAILED" && r !== "ALREADY_DONE";
  } catch (e) {
    reportError("Checking a Razorpay order failed", e);
    return false;
  }
}

/** Sweeper step: every unpaid checkout and subscription order still in its window. Returns how many were found paid. */
export async function findMissedPayments(deps: BookingDeps): Promise<number> {
  const now = deps.clock().getTime();
  const holds = await deps.db
    .select({ id: bookings.id })
    .from(bookings)
    .innerJoin(payments, eq(payments.bookingId, bookings.id))
    .where(
      and(
        eq(bookings.status, "HOLD"),
        gt(bookings.holdExpiresAt, new Date(now - BOOKING_LOOKBACK_MS)),
        inArray(payments.status, ["CREATED", "FAILED"]),
        lte(bookings.createdAt, new Date(now - SETTLE_MS)),
      ),
    );
  let found = 0;
  for (const h of holds) if (await checkBookingOrder(deps, h.id)) found++;

  const subs = await deps.db
    .select({ orderId: subscriptionPayments.razorpayOrderId })
    .from(subscriptionPayments)
    .where(
      and(
        inArray(subscriptionPayments.status, ["CREATED", "FAILED"]),
        gt(subscriptionPayments.createdAt, new Date(now - SUBSCRIPTION_LOOKBACK_MS)),
        lte(subscriptionPayments.createdAt, new Date(now - SETTLE_MS)),
      ),
    );
  for (const s of subs) {
    try {
      const paid = await paidAttempt(deps, s.orderId);
      if (paid && (await processSubscriptionPayment(deps, paid.id)) === "PAID") found++;
    } catch (e) {
      reportError("Checking a Razorpay subscription order failed", e);
    }
  }
  return found;
}
