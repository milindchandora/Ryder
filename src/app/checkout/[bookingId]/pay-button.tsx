"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { BUTTON } from "@/components/styles";
import { inputClass } from "@/components/fields";
import { formatPaise } from "@/lib/money";
import { completePaymentAction, saveNameAction } from "../actions";

type RazorpayResult = { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string };
type RazorpayInstance = { open(): void; on(event: string, cb: (r: { error?: { description?: string } }) => void): void };
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

export function PayButton(props: {
  bookingId: string;
  keyId: string;
  orderId: string;
  amountPaise: number;
  phone: string;
  name: string | null;
  description: string;
}) {
  const router = useRouter();
  const [name, setName] = useState(props.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  async function pay() {
    setError(null);
    if (!props.name) {
      const saved = await saveNameAction(name);
      if (!saved.ok) return setError(saved.error ?? "Enter your name.");
    }
    if (!window.Razorpay) return setError("Payment window is still loading. Try again in a moment.");
    setBusy(true);
    const rzp = new window.Razorpay({
      key: props.keyId,
      order_id: props.orderId,
      amount: props.amountPaise,
      currency: "INR",
      name: "RYDER",
      description: props.description,
      prefill: { contact: props.phone, name },
      handler: async (result: RazorpayResult) => {
        const r = await completePaymentAction(props.bookingId, result);
        if (!r.ok) {
          setBusy(false);
          return setError(r.error ?? "Something went wrong.");
        }
        router.push(`/bookings/${props.bookingId}`);
      },
      modal: { ondismiss: () => setBusy(false) },
    });
    rzp.on("payment.failed", (r) => setError(r.error?.description ?? "Payment failed. You can try again."));
    rzp.open();
  }

  return (
    <div className="space-y-3">
      <Script src="https://checkout.razorpay.com/v1/checkout.js" onReady={() => setReady(true)} />
      {!props.name && (
        <label className="block text-sm">
          Your name (so the shop knows who&apos;s coming)
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} autoComplete="name" />
        </label>
      )}
      <button type="button" onClick={pay} disabled={busy || !ready} className={`${BUTTON.primary} w-full`}>
        {busy ? "Waiting for payment…" : `Pay ${formatPaise(props.amountPaise)}* now`}
      </button>
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
