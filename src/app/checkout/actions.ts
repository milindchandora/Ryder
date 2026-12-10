"use server";

import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db";
import { bookings, payments } from "@/server/db/schema";
import { getCurrentUser } from "@/server/auth/dal";
import type { FormState } from "@/components/action-form";
import { bookingDeps } from "@/server/bookings";
import { processPayment, saveCustomerName, startCheckoutAny } from "@/server/bookings/checkout";
import { getKeySecret, verifyCheckoutSignature } from "@/server/integrations/razorpay";

/**
 * "Reserve" on a search result: 5-minute hold + Razorpay order, then the checkout page.
 * `vehicleIds` = the identical vehicles behind one card; the first free one is held (every rule is re-checked).
 */
export async function reserveAction(
  vehicleIds: string[],
  startIso: string,
  endIso: string,
  returnTo: string,
  _prev?: FormState,
  formData?: FormData,
): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(returnTo.startsWith("/") ? returnTo : "/search")}`);
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return { error: "Choose the times again." };
  if (!Array.isArray(vehicleIds) || !vehicleIds.every((id) => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id))) {
    return { error: "Choose the vehicle again." };
  }
  // D-45: the customer may pick one vehicle of the card by its registration number; it must be one of the card's.
  const picked = formData?.get("vehicle");
  if (typeof picked === "string" && picked !== "" && picked !== "any") {
    if (!vehicleIds.includes(picked)) return { error: "Choose the vehicle again." };
    vehicleIds = [picked];
  }
  const r = await startCheckoutAny(bookingDeps(), { customerId: user.id, vehicleIds, start, end });
  if (!r.ok) return { error: r.error };
  redirect(`/checkout/${r.bookingId}`);
}

export async function saveNameAction(name: string): Promise<{ ok: boolean; error?: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Please log in again." };
  const r = await saveCustomerName(bookingDeps(), user.id, name);
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

const PaymentResult = z.object({
  razorpay_payment_id: z.string().min(1).max(100),
  razorpay_order_id: z.string().min(1).max(100),
  razorpay_signature: z.string().min(1).max(200),
});

/** Razorpay Checkout success: check the signature, then process the payment (same code the webhook uses). */
export async function completePaymentAction(bookingId: string, result: unknown): Promise<{ ok: boolean; error?: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Please log in again." };
  const parsed = PaymentResult.safeParse(result);
  if (!parsed.success) return { ok: false, error: "Payment response was incomplete." };
  const r = parsed.data;

  const [row] = await db
    .select({ customerId: bookings.customerId, orderId: payments.razorpayOrderId })
    .from(bookings)
    .innerJoin(payments, eq(payments.bookingId, bookings.id))
    .where(eq(bookings.id, bookingId));
  if (!row || row.customerId !== user.id || row.orderId !== r.razorpay_order_id) return { ok: false, error: "Booking not found." };
  if (!verifyCheckoutSignature(row.orderId, r.razorpay_payment_id, r.razorpay_signature, getKeySecret())) {
    return { ok: false, error: "We couldn't verify this payment. If money was taken, it will be refunded automatically." };
  }
  await processPayment(bookingDeps(), r.razorpay_payment_id);
  return { ok: true };
}
