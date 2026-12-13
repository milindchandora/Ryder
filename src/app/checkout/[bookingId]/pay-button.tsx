"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { BUTTON } from "@/components/styles";
import { inputClass } from "@/components/fields";
import { formatPaise } from "@/lib/money";
import { useFreshOnBack } from "@/components/fresh-on-back";
import { completePaymentAction, saveNameAction } from "../actions";

type RazorpayResult = { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string };
type RazorpayInstance = { open(): void; close(): void; on(event: string, cb: (r: { error?: { description?: string } }) => void): void };
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

export function PayButton(props: {
  bookingId: string;
  keyId: string;
  orderId: string;
  /** Reservation fee + convenience fee (D-63). */
  amountPaise: number;
  /** D-63: online payment charge included in `amountPaise` (shown only as a note, owner's choice). */
  convenienceFeePaise: number;
  phone: string;
  name: string | null;
  description: string;
  /** End of the 5-minute hold (ISO). The payment window closes then (D-10). */
  holdExpiresAt: string;
}) {
  const router = useRouter();
  const [name, setName] = useState(props.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const open = useRef<RazorpayInstance | null>(null);
  const paid = useRef(false);
  useFreshOnBack();

  // When the hold runs out, close Razorpay's window (it has its own, longer timer) and reload the page,
  // which then says the time is up. A payment already sent is still handled safely by the server.
  useEffect(() => {
    const ms = new Date(props.holdExpiresAt).getTime() - Date.now();
    const id = setTimeout(() => {
      if (paid.current) return; // paid just in time: the success handler takes the customer on
      open.current?.close();
      open.current = null;
      setBusy(false);
      router.refresh();
    }, Math.max(0, ms) + 1000);
    return () => clearTimeout(id);
  }, [props.holdExpiresAt, router]);

  async function pay() {
    setError(null);
    if (!props.name) {
      const saved = await saveNameAction(name);
      if (!saved.ok) return setError(saved.error ?? "Enter your name.");
    }
    if (!window.Razorpay) return setError("Payment window is still loading. Try again in a moment.");
    const secondsLeft = Math.floor((new Date(props.holdExpiresAt).getTime() - Date.now()) / 1000);
    if (secondsLeft < 10) return router.refresh();
    setBusy(true);
    const rzp = new window.Razorpay({
      key: props.keyId,
      order_id: props.orderId,
      amount: props.amountPaise,
      currency: "INR",
      name: "RYDER",
      description: props.description,
      prefill: { contact: props.phone, name },
      // Redirect mode: the bank/OTP page opens in this tab and Razorpay posts the result back to us. Phone browsers
      // block or lose the pop-up window it uses otherwise, leaving card and netbanking payments stuck (UPI apps
      // didn't need it). The callback verifies Razorpay's signature and returns the payer to the right page.
      redirect: true,
      callback_url: `${window.location.origin}/api/payments/razorpay/callback`,
      // Razorpay's window gives up when our hold does, not after its own ~12 minutes.
      timeout: secondsLeft,
      // Only UPI, cards and netbanking: wallets ask for an email we don't collect (D-24), and pay-later/EMI
      // make no sense for a small reservation fee held until the shop accepts (D-39).
      config: {
        display: {
          hide: [{ method: "wallet" }, { method: "paylater" }, { method: "emi" }, { method: "cardless_emi" }],
          preferences: { show_default_blocks: true },
        },
      },
      handler: async (result: RazorpayResult) => {
        paid.current = true;
        open.current = null;
        const r = await completePaymentAction(props.bookingId, result);
        if (!r.ok) {
          paid.current = false;
          setBusy(false);
          return setError(r.error ?? "Something went wrong.");
        }
        router.push(`/bookings/${props.bookingId}`);
      },
      modal: {
        ondismiss: () => {
          open.current = null;
          setBusy(false);
        },
      },
    });
    rzp.on("payment.failed", (r) => setError(r.error?.description ?? "Payment failed. You can try again."));
    open.current = rzp;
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
        {busy ? "Waiting for payment…" : `Pay ${formatPaise(props.amountPaise)} now`}
      </button>
      {props.convenienceFeePaise > 0 && (
        <p className="text-center text-xs text-neutral-600">
          Includes {formatPaise(props.convenienceFeePaise)} online payment charge. Returned in full if the booking doesn&apos;t go ahead.
        </p>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
