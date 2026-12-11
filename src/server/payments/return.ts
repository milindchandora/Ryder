/**
 * Razorpay redirect mode (mobile-safe): after the bank/OTP page Razorpay posts the result to our callback URL
 * in the same tab, instead of a pop-up window that phone browsers block. This decides what to do with it.
 * The browser's login cookie isn't sent on that cross-site POST, so trust comes only from Razorpay's
 * signature; processing is the same idempotent code the webhook and the in-page handler use.
 */
import { eq } from "drizzle-orm";
import { bookings, payments, subscriptionPayments } from "@/server/db/schema";
import { verifyCheckoutSignature } from "@/server/integrations/razorpay";
import { processPayment } from "@/server/bookings/checkout";
import type { BookingDeps } from "@/server/bookings/core";
import { processSubscriptionPayment } from "@/server/subscriptions/payments";

export type ReturnInput = { orderId: string | null; paymentId: string | null; signature: string | null };

/** Where the payer goes back to: the booking (or its checkout on failure), or the shop's subscription page. */
export async function handlePaymentReturn(deps: BookingDeps, keySecret: string, input: ReturnInput): Promise<string> {
  const { orderId, paymentId, signature } = input;
  if (!orderId) return "/bookings";

  const [booking] = await deps.db
    .select({ id: bookings.id })
    .from(payments)
    .innerJoin(bookings, eq(bookings.id, payments.bookingId))
    .where(eq(payments.razorpayOrderId, orderId))
    .limit(1);
  const [sub] = booking
    ? []
    : await deps.db
        .select({ businessId: subscriptionPayments.businessId })
        .from(subscriptionPayments)
        .where(eq(subscriptionPayments.razorpayOrderId, orderId))
        .limit(1);
  if (!booking && !sub) return "/";

  const ok = !!paymentId && !!signature && verifyCheckoutSignature(orderId, paymentId, signature, keySecret);
  if (booking) {
    if (!ok) return `/checkout/${booking.id}?payment=failed`;
    await processPayment(deps, paymentId!);
    return `/bookings/${booking.id}`;
  }
  const page = `/business/${sub!.businessId}/subscription`;
  if (!ok) return `${page}?payment=failed`;
  const r = await processSubscriptionPayment(deps, paymentId!);
  return r === "PAID" || r === "ALREADY_DONE" ? `${page}?payment=done` : `${page}?payment=pending`;
}
