"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { BUTTON } from "@/components/styles";
import { formatPaise } from "@/lib/money";
import { completeSubscriptionAction, startSubscriptionAction } from "@/app/business/subscription-actions";

/** Pays one month of a plan through Razorpay Checkout (D-48). The checkout script declares `window.Razorpay`. */
export function PayPlanButton(props: { businessId: string; planId: string; pricePaise: number; label: string; primary: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pay() {
    setError(null);
    if (!window.Razorpay) return setError("Payment window is still loading. Try again in a moment.");
    setBusy(true);
    const order = await startSubscriptionAction(props.businessId, props.planId);
    if (!order.ok) {
      setBusy(false);
      return setError(order.error);
    }
    const rzp = new window.Razorpay({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amountPaise,
      currency: "INR",
      name: "RYDER",
      description: `${order.planName} plan · 1 month`,
      prefill: { contact: order.phone },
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
        router.refresh();
      },
      modal: { ondismiss: () => setBusy(false) },
    });
    rzp.on("payment.failed", (r) => setError(r.error?.description ?? "Payment failed. You can try again."));
    rzp.open();
  }

  return (
    <div className="space-y-2">
      <Script src="https://checkout.razorpay.com/v1/checkout.js" onReady={() => setReady(true)} />
      <button type="button" onClick={pay} disabled={busy || !ready} className={`${props.primary ? BUTTON.primary : BUTTON.secondary} w-full`}>
        {busy ? "Waiting for payment…" : `${props.label} · ${formatPaise(props.pricePaise)}`}
      </button>
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
