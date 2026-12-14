import { bookingDeps } from "@/server/bookings";
import { getKeySecret } from "@/server/integrations/razorpay";
import { handlePaymentReturn } from "@/server/payments/return";
import { reportError } from "@/lib/report-error";

/** Razorpay Checkout's `callback_url` (redirect mode): success or failure, then back to our page. */
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const field = (k: string) => {
    const v = form?.get(k);
    return typeof v === "string" && v.length > 0 && v.length <= 200 ? v : null;
  };
  // A failed attempt posts error[...] fields; its order id is inside error[metadata] (JSON).
  let orderId = field("razorpay_order_id");
  if (!orderId) {
    try {
      const meta = JSON.parse(field("error[metadata]") ?? "{}") as { order_id?: unknown };
      if (typeof meta.order_id === "string" && meta.order_id.length <= 100) orderId = meta.order_id;
    } catch {
      // no order id: handled below
    }
  }
  let to = "/";
  try {
    to = await handlePaymentReturn(bookingDeps(), getKeySecret(), {
      orderId,
      paymentId: field("razorpay_payment_id"),
      signature: field("razorpay_signature"),
    });
  } catch (e) {
    reportError("Razorpay callback failed", e);
  }
  // 303: the browser follows with a GET. A relative Location keeps the address the phone used (the dev server
  // sees every request as "localhost", which on a phone would be the phone itself).
  return new Response(null, { status: 303, headers: { Location: to } });
}
