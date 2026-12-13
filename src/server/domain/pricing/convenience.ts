/**
 * D-63: the convenience fee the customer pays on top of the reservation fee, so Razorpay's fee never costs
 * RYDER or the shop anything. Razorpay takes `bps` of everything paid, the convenience fee included:
 *   fee + c − (fee + c) × r ≥ fee   ⇒   c ≥ fee × r / (1 − r)
 * rounded up to a whole rupee (owner's choice). Example at 2.36%: ₹100 → ₹3, ₹150 → ₹4, ₹200 → ₹5.
 */
import type { Paise } from "@/lib/money";

export function convenienceFeePaise(reservationFeePaise: Paise, paymentFeeBps: number): Paise {
  if (!Number.isInteger(paymentFeeBps) || paymentFeeBps < 0 || paymentFeeBps >= 10_000) throw new Error(`Bad payment fee rate ${paymentFeeBps}`);
  if (paymentFeeBps === 0 || reservationFeePaise <= 0) return 0;
  const exact = Math.ceil((reservationFeePaise * paymentFeeBps) / (10_000 - paymentFeeBps));
  return Math.ceil(exact / 100) * 100;
}
