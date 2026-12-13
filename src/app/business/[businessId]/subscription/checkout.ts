"use client";

import { completeSubscriptionAction } from "@/app/business/subscription-actions";

export type SubscriptionOrder = {
  orderId: string;
  amountPaise: number;
  keyId: string;
  planName: string;
  phone: string;
  /** A month only (D-62): the plan's own price and the cancellation fees added to it. */
  planPaise?: number;
  cancellationFees?: { count: number; totalPaise: number };
};

/**
 * Opens Razorpay Checkout for a subscription order (a month or a booster). Call it straight from a tap, never
 * after an await: the browser drops a window opened later. The checkout script declares `window.Razorpay`.
 */
export function openSubscriptionCheckout(
  o: SubscriptionOrder,
  opts: { businessId: string; description: string; onDone: () => void; onError: (message: string) => void; onClose: () => void },
): boolean {
  if (!window.Razorpay) {
    opts.onError("Payment window is still loading. Try again in a moment.");
    return false;
  }
  const rzp = new window.Razorpay({
    key: o.keyId,
    order_id: o.orderId,
    amount: o.amountPaise,
    currency: "INR",
    name: "RYDER",
    description: opts.description,
    prefill: { contact: o.phone },
    // Redirect mode: the bank/OTP page opens in this tab and Razorpay posts the result back to us. Phone browsers
    // block or lose the pop-up window it uses otherwise, leaving card and netbanking payments stuck (UPI apps
    // didn't need it). The callback verifies Razorpay's signature and returns the payer to the right page.
    redirect: true,
    callback_url: `${window.location.origin}/api/payments/razorpay/callback`,
    config: {
      display: {
        hide: [{ method: "wallet" }, { method: "paylater" }, { method: "emi" }, { method: "cardless_emi" }],
        preferences: { show_default_blocks: true },
      },
    },
    handler: async (result: unknown) => {
      const r = await completeSubscriptionAction(opts.businessId, result);
      opts.onClose();
      if (!r.ok) return opts.onError(r.error ?? "Something went wrong.");
      opts.onDone();
    },
    modal: { ondismiss: opts.onClose },
  });
  rzp.on("payment.failed", (r) => opts.onError(r.error?.description ?? "Payment failed. You can try again."));
  rzp.open();
  return true;
}
