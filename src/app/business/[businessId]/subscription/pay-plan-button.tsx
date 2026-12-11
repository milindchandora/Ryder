"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { BUTTON } from "@/components/styles";
import { formatPaise } from "@/lib/money";
import { completeSubscriptionAction, startSubscriptionAction } from "@/app/business/subscription-actions";

type Order = { orderId: string; amountPaise: number; keyId: string; planName: string; phone: string };

/** Pays one month of a plan through Razorpay Checkout (D-48). The checkout script declares `window.Razorpay`. */
export function PayPlanButton(props: { businessId: string; planId: string; pricePaise: number; label: string; big?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);

  // Step 1: create the order on our server. Razorpay can't be opened in the same tap: after waiting for the
  // server, the browser no longer counts it as the owner's tap and blocks the bank/OTP window, so the payment
  // never completes. Step 2 (a second tap) opens Razorpay straight away.
  async function prepare() {
    setError(null);
    setBusy(true);
    const r = await startSubscriptionAction(props.businessId, props.planId);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setOrder(r);
  }

  function open(o: Order) {
    setError(null);
    if (!window.Razorpay) return setError("Payment window is still loading. Try again in a moment.");
    setBusy(true);
    const rzp = new window.Razorpay({
      key: o.keyId,
      order_id: o.orderId,
      amount: o.amountPaise,
      currency: "INR",
      name: "RYDER",
      description: `${o.planName} plan · 1 month`,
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
        const r = await completeSubscriptionAction(props.businessId, result);
        setBusy(false);
        if (!r.ok) return setError(r.error ?? "Something went wrong.");
        setOrder(null);
        router.refresh();
      },
      modal: { ondismiss: () => setBusy(false) },
    });
    rzp.on("payment.failed", (r) => setError(r.error?.description ?? "Payment failed. You can try again."));
    rzp.open();
  }

  const size = props.big ? "h-14 rounded-2xl text-base" : "min-h-11";
  return (
    <div className="space-y-2">
      {/* Every plan card renders this; Next loads the script once. Don't wait for an onReady per card: only the
          first card would get it, leaving the others disabled. open() checks window.Razorpay instead. */}
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
      {order ? (
        <button type="button" onClick={() => open(order)} disabled={busy} className={`${BUTTON.primary} w-full ${size}`}>
          {busy ? "Waiting for payment…" : `Continue to pay ${formatPaise(order.amountPaise)}`}
        </button>
      ) : (
        <button type="button" onClick={prepare} disabled={busy} className={`${BUTTON.primary} w-full ${size}`}>
          {busy ? "Preparing…" : `${props.label} · ${formatPaise(props.pricePaise)}`}
        </button>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
