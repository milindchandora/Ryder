"use server";

import { z } from "zod";
import { db } from "@/server/db";
import { subscriptionPayments } from "@/server/db/schema";
import { and, eq } from "drizzle-orm";
import { authorizeShop } from "@/server/auth/dal";
import { bookingDeps } from "@/server/bookings";
import { processSubscriptionPayment, startBoosterPayment, startSubscriptionPayment } from "@/server/subscriptions/payments";
import { getKeySecret, verifyCheckoutSignature } from "@/server/integrations/razorpay";

type Started =
  | {
      ok: true;
      orderId: string;
      amountPaise: number;
      keyId: string;
      planName: string;
      phone: string;
      /** A month only (D-62): the plan's own price and the cancellation fees added to it. */
      planPaise?: number;
      cancellationFees?: { count: number; totalPaise: number };
    }
  | { ok: false; error: string };

/** "Pay" on a plan: creates a one-time Razorpay order for one month (D-48). Owner or admin only. */
export async function startSubscriptionAction(businessId: string, planId: string): Promise<Started> {
  const auth = await authorizeShop(businessId, "subscription.manage");
  if (!auth.ok) return { ok: false, error: auth.error };
  if (!z.uuid().safeParse(planId).success) return { ok: false, error: "Choose a plan." };
  const r = await startSubscriptionPayment(bookingDeps(), businessId, planId);
  if (!r.ok) return r;
  return { ...r, phone: auth.user.phone };
}

/** "Add extra vehicles" (D-50): an order for extra vehicles until the current month ends. Owner or admin only. */
export async function startBoosterAction(businessId: string, vehicles: number): Promise<Started> {
  const auth = await authorizeShop(businessId, "subscription.manage");
  if (!auth.ok) return { ok: false, error: auth.error };
  const n = z.number().int().min(1).max(1000).safeParse(vehicles);
  if (!n.success) return { ok: false, error: "Choose how many extra vehicles." };
  const r = await startBoosterPayment(bookingDeps(), businessId, n.data);
  if (!r.ok) return r;
  return { ...r, phone: auth.user.phone };
}

const PaymentResult = z.object({
  razorpay_payment_id: z.string().min(1).max(100),
  razorpay_order_id: z.string().min(1).max(100),
  razorpay_signature: z.string().min(1).max(200),
});

/** Razorpay Checkout success: check the order belongs to this shop and the signature, then apply the payment. */
export async function completeSubscriptionAction(businessId: string, result: unknown): Promise<{ ok: boolean; error?: string }> {
  const auth = await authorizeShop(businessId, "subscription.manage");
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = PaymentResult.safeParse(result);
  if (!parsed.success) return { ok: false, error: "Payment response was incomplete." };
  const r = parsed.data;
  const [order] = await db
    .select({ id: subscriptionPayments.id })
    .from(subscriptionPayments)
    .where(and(eq(subscriptionPayments.razorpayOrderId, r.razorpay_order_id), eq(subscriptionPayments.businessId, businessId)))
    .limit(1);
  if (!order) return { ok: false, error: "Payment not found." };
  if (!verifyCheckoutSignature(r.razorpay_order_id, r.razorpay_payment_id, r.razorpay_signature, getKeySecret())) {
    return { ok: false, error: "We couldn't verify this payment. If money was taken, contact RYDER support." };
  }
  const done = await processSubscriptionPayment(bookingDeps(), r.razorpay_payment_id);
  if (done === "PAID" || done === "ALREADY_DONE") return { ok: true };
  if (done === "PENDING") return { ok: false, error: "Your payment is still being processed. This page will update when it's done." };
  return { ok: false, error: "The payment didn't go through. You can try again." };
}
