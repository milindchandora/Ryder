"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { BUTTON } from "@/components/styles";
import { formatPaise } from "@/lib/money";
import { completeSubscriptionAction, startSubscriptionAction } from "@/app/business/subscription-actions";
import { MiniGauge, type GaugeTone } from "./gauge";

type Order = { orderId: string; amountPaise: number; keyId: string; planName: string; phone: string };

/** What the pay popup shows (computed on the server, already formatted in IST). */
export type PaySummary = {
  current: { label: string; from: string | null; to: string | null; daysLeft: number; tone: GaugeTone };
};

/** What paying for this plan buys now (D-49): a 30-day month, or an upgrade for the paid days left. */
export type PayQuote = {
  kind: "MONTH" | "UPGRADE";
  amountPaise: number;
  from: string;
  to: string;
  daysAfter: number;
  days: number;
  /** Upgrade only: the monthly price difference it charges for. */
  diffPaise: number;
  monthlyPaise: number;
};

/** "₹500 extra × 2 paid months = ₹1,000" or "₹500 extra a month × 17/30 days = ₹284 (rounded up)". */
function upgradeSum(q: PayQuote): string {
  const extra = `${formatPaise(q.diffPaise)} extra`;
  if (q.days % 30 === 0) {
    const months = q.days / 30;
    return `${extra} × ${months} paid month${months === 1 ? "" : "s"} = ${formatPaise(q.amountPaise)}`;
  }
  const exact = (q.diffPaise * q.days) / 30;
  const rounded = Math.round(exact) !== q.amountPaise ? " (rounded up)" : "";
  return `${extra} a month × ${q.days}/30 days = ${formatPaise(q.amountPaise)}${rounded}`;
}

/** Pays one month of a plan through Razorpay Checkout (D-48). The checkout script declares `window.Razorpay`. */
export function PayPlanButton(props: {
  businessId: string;
  planId: string;
  planName: string;
  maxVehicles: number;
  label: string;
  /** True when this plan differs from the one the shop has now (the popup says "Switch to …"). */
  switching: boolean;
  summary: PaySummary;
  quote: PayQuote;
  big?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);

  // Tap 1 opens the popup (owner's choice B) and creates the order meanwhile; tap 2, in the popup, opens Razorpay
  // straight away. Opening it in the same tap as the server call loses the tap, and the bank/OTP window is blocked.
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
  const { current } = props.summary;
  const next = props.quote;
  const upgrade = next.kind === "UPGRADE";
  const total = Math.max(next.daysAfter, 30);
  const close = () => {
    if (busy && order) return; // Razorpay is open
    setOrder(null);
    setError(null);
  };
  return (
    <div className="space-y-2">
      {/* Every plan card renders this; Next loads the script once. Don't wait for an onReady per card: only the
          first card would get it, leaving the others disabled. open() checks window.Razorpay instead. */}
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
      <button type="button" onClick={prepare} disabled={busy} className={`${BUTTON.primary} w-full ${size}`}>
        {busy && !order ? "Preparing…" : `${props.label} · ${formatPaise(next.amountPaise)}`}
      </button>
      {error && !order && <p className="text-sm text-red-600">{error}</p>}

      {order && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={close}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={`pay-${props.planId}`}
            className="w-full max-w-sm space-y-4 rounded-3xl bg-background p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id={`pay-${props.planId}`} className="text-center text-xl font-bold">
              {upgrade ? `Upgrade to ${props.planName}` : props.switching ? `Switch to ${props.planName}` : `Top up ${props.planName}`}
            </h2>

            <div className="flex items-start justify-between gap-2">
              <div className="flex w-[130px] flex-col items-center text-center">
                <MiniGauge left={current.daysLeft} total={total} tone={current.tone} />
                <span className="mt-1 text-xs font-semibold uppercase tracking-wide text-neutral-500">Now</span>
                <span className="text-sm font-semibold">{current.label}</span>
                <span className="text-xs text-neutral-600">{current.from && current.to ? `${current.from} – ${current.to}` : "—"}</span>
                <span className="text-xs text-neutral-600">{current.daysLeft} days left</span>
              </div>
              <span className="pt-8 text-2xl text-brand" aria-hidden="true">
                →
              </span>
              <div className="flex w-[130px] flex-col items-center text-center">
                <MiniGauge left={next.daysAfter} total={total} tone="ok" />
                <span className="mt-1 text-xs font-semibold uppercase tracking-wide text-neutral-500">After paying</span>
                <span className="text-sm font-semibold">{props.planName}</span>
                <span className="text-xs text-neutral-600">
                  {next.from} – {next.to}
                </span>
                <span className="text-xs text-neutral-600">{next.daysAfter} days left</span>
              </div>
            </div>

            <dl className="space-y-1 rounded-xl bg-neutral-100 px-4 py-3 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-neutral-600">Current</dt>
                <dd className="text-right font-medium">
                  {current.label}
                  {current.from && current.to ? `, ${current.from} – ${current.to}` : ""}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-neutral-600">Upcoming</dt>
                <dd className="text-right font-medium">
                  {props.planName}, {next.from} – {next.to}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-neutral-600">Vehicles</dt>
                <dd className="text-right font-medium">up to {props.maxVehicles}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-neutral-600">To pay</dt>
                <dd className="text-right font-semibold">{formatPaise(order.amountPaise)}</dd>
              </div>
              {upgrade && (
                <div className="border-t border-neutral-200 pt-1 text-right text-xs text-neutral-600">
                  {upgradeSum(next)}
                  <br />
                  for the paid time left, {next.from} – {next.to}
                </div>
              )}
            </dl>
            <p className="text-center text-xs text-neutral-600">
              {upgrade
                ? `You pay only the difference for the ${next.days} days left. The ${props.maxVehicles}-vehicle limit starts as soon as you pay; your end date stays ${next.to}, and from then on a month of ${props.planName} is ${formatPaise(next.monthlyPaise)}.`
                : props.switching
                  ? `Your current plan stays until it ends. ${props.planName} and its ${props.maxVehicles}-vehicle limit start on ${next.from}.`
                  : `${next.days} more days, starting ${next.from}.`}
            </p>

            <button type="button" onClick={() => open(order)} disabled={busy} className={`${BUTTON.primary} h-14 w-full rounded-2xl text-base`}>
              {busy ? "Waiting for payment…" : `Pay ${formatPaise(order.amountPaise)}`}
            </button>
            {error && <p className="text-center text-sm text-red-600">{error}</p>}
            <button type="button" onClick={close} disabled={busy} className="h-11 w-full text-sm font-semibold text-neutral-600">
              Not now
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
