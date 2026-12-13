"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { BUTTON } from "@/components/styles";
import { formatPaise } from "@/lib/money";
import { useFreshOnBack } from "@/components/fresh-on-back";
import { startSubscriptionAction } from "@/app/business/subscription-actions";
import { MiniGauge, type GaugeTone } from "./gauge";
import { openSubscriptionCheckout, type SubscriptionOrder as Order } from "./checkout";

/** What the pay popup shows (computed on the server, already formatted in IST). */
export type PaySummary = {
  current: { label: string; from: string | null; to: string | null; daysLeft: number; tone: GaugeTone };
};

/** What recharging this plan buys (D-50): a 30-day month after the current time. */
export type PayQuote = {
  amountPaise: number;
  from: string;
  to: string;
  daysAfter: number;
  days: number;
};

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
  useFreshOnBack();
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
    setBusy(true);
    const opened = openSubscriptionCheckout(o, {
      businessId: props.businessId,
      description: `${o.planName} plan · 1 month`,
      onDone: () => {
        setOrder(null);
        router.refresh();
      },
      onError: setError,
      onClose: () => setBusy(false),
    });
    if (!opened) setBusy(false);
  }

  const size = props.big ? "h-14 rounded-2xl text-base" : "min-h-11";
  const { current } = props.summary;
  const next = props.quote;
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
              {props.switching ? `Switch to ${props.planName}` : `Top up ${props.planName}`}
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
              {order.cancellationFees && order.cancellationFees.totalPaise > 0 && order.planPaise !== undefined && (
                <>
                  <div className="flex justify-between gap-3 border-t border-neutral-200 pt-1">
                    <dt className="text-neutral-600">Plan, {next.days} days</dt>
                    <dd className="text-right font-medium">{formatPaise(order.planPaise)}</dd>
                  </div>
                  {/* D-62: owner's choice: the cancellation fees are added here and clearly marked as such. */}
                  <div className="-mx-2 flex justify-between gap-3 rounded-lg bg-amber-100 px-2 py-1 text-amber-950">
                    <dt>
                      Cancellation fees
                      <span className="block text-xs">
                        {order.cancellationFees.count} cancelled {order.cancellationFees.count === 1 ? "booking" : "bookings"}
                      </span>
                    </dt>
                    <dd className="text-right font-semibold">{formatPaise(order.cancellationFees.totalPaise)}</dd>
                  </div>
                </>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-neutral-600">To pay</dt>
                <dd className="text-right font-semibold">{formatPaise(order.amountPaise)}</dd>
              </div>
            </dl>
            {order.cancellationFees && order.cancellationFees.totalPaise > 0 && (
              <p className="text-center text-xs text-amber-900">
                Razorpay keeps its fee when RYDER cancels a paid booking and refunds the customer. RYDER paid it for you; it
                is added to this month once. See &quot;Cancellation fees&quot; on this page.
              </p>
            )}
            <p className="text-center text-xs text-neutral-600">
              {props.switching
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
