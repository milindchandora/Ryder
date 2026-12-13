"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { BUTTON } from "@/components/styles";
import { formatPaise } from "@/lib/money";
import { useFreshOnBack } from "@/components/fresh-on-back";
import { startBoosterAction } from "@/app/business/subscription-actions";
import { openSubscriptionCheckout, type SubscriptionOrder } from "./checkout";

/** Everything here is computed on the server (D-50); the card only picks a row of `amountsPaise`. */
export type BoosterProps = {
  businessId: string;
  planName: string;
  ratePaise: number;
  days: number;
  periodDays: number;
  /** Last day the extra vehicles run (IST). */
  until: string;
  /** First day after them, and the limit from then (the next month's plan). */
  afterFrom: string;
  limitAfter: number | null;
  limitNow: number | null;
  extraNow: number;
  active: number;
  /** amountsPaise[n - 1] = price of n extra vehicles. */
  amountsPaise: number[];
};

export function BoosterCard(p: BoosterProps) {
  const router = useRouter();
  useFreshOnBack();
  const max = p.amountsPaise.length;
  const needed = p.limitNow !== null ? p.active - p.limitNow + 1 : 1;
  const [n, setN] = useState(Math.min(max, Math.max(1, needed)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<(SubscriptionOrder & { vehicles: number }) | null>(null);
  const amount = p.amountsPaise[n - 1];

  async function prepare() {
    setError(null);
    setBusy(true);
    const r = await startBoosterAction(p.businessId, n);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setOrder({ ...r, vehicles: n });
  }

  function pay(o: SubscriptionOrder) {
    setError(null);
    setBusy(true);
    const opened = openSubscriptionCheckout(o, {
      businessId: p.businessId,
      description: `${o.planName} until ${p.until}`,
      onDone: () => {
        setOrder(null);
        router.refresh();
      },
      onError: setError,
      onClose: () => setBusy(false),
    });
    if (!opened) setBusy(false);
  }

  const close = () => {
    if (busy && order) return;
    setOrder(null);
    setError(null);
  };
  const step = "flex h-12 w-12 items-center justify-center rounded-xl border border-neutral-300 text-2xl font-semibold disabled:opacity-40";

  return (
    <section className="mx-auto max-w-md space-y-4 rounded-2xl border border-neutral-200 p-5 sm:p-6">
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
      <div>
        <h3 className="text-base font-semibold">Extra vehicles this month</h3>
        <p className="text-sm text-neutral-600">
          {formatPaise(p.ratePaise)} a vehicle a month on {p.planName}, charged only for the {p.days} day{p.days === 1 ? "" : "s"} left,
          until {p.until}.
        </p>
        {p.extraNow > 0 && (
          <p className="mt-2 inline-block rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium">
            +{p.extraNow} extra active until {p.until}
          </p>
        )}
      </div>

      <div className="flex items-center justify-between">
        <button type="button" aria-label="One vehicle fewer" className={step} disabled={n <= 1} onClick={() => setN(n - 1)}>
          −
        </button>
        <div className="text-center" aria-live="polite">
          <div className="text-4xl font-bold tabular-nums">+{n}</div>
          <div className="text-xs text-neutral-500">vehicle{n === 1 ? "" : "s"}</div>
        </div>
        <button type="button" aria-label="One vehicle more" className={step} disabled={n >= max} onClick={() => setN(n + 1)}>
          +
        </button>
      </div>

      <div className="flex items-baseline justify-between rounded-xl bg-neutral-100 px-4 py-3 text-sm">
        <span className="text-neutral-600">
          {n} × {formatPaise(p.ratePaise)} × {p.days}/{p.periodDays} days
        </span>
        <span className="text-lg font-semibold tabular-nums">{formatPaise(amount)}</span>
      </div>

      <button type="button" onClick={prepare} disabled={busy} className={`${BUTTON.primary} h-14 w-full rounded-2xl text-base`}>
        {busy && !order ? "Preparing…" : `Add ${n} vehicle${n === 1 ? "" : "s"} · ${formatPaise(amount)}`}
      </button>
      {error && !order && <p className="text-sm text-red-600">{error}</p>}

      {order && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={close}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="boost-title"
            className="w-full max-w-sm space-y-4 rounded-3xl bg-background p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="boost-title" className="text-center text-xl font-bold">
              Add {order.vehicles} vehicle{order.vehicles === 1 ? "" : "s"}
            </h2>
            <dl className="space-y-1 rounded-xl bg-neutral-100 px-4 py-3 text-sm">
              <Row label="Plan" value={`${p.planName}, until ${p.until}`} />
              <Row label="Vehicles now" value={p.limitNow !== null ? `up to ${p.limitNow}` : "—"} />
              <Row
                label="After paying"
                value={p.limitNow !== null ? `up to ${p.limitNow + order.vehicles}, until ${p.until}` : `+${order.vehicles}`}
              />
              <Row label={`From ${p.afterFrom}`} value={p.limitAfter !== null ? `up to ${p.limitAfter} (next month's plan)` : "your next plan"} />
              <Row label="To pay" value={formatPaise(order.amountPaise)} strong />
              <div className="border-t border-neutral-200 pt-1 text-right text-xs text-neutral-600">
                {order.vehicles} × {formatPaise(p.ratePaise)} a month × {p.days}/{p.periodDays} days, rounded up to a rupee
              </div>
            </dl>
            <p className="text-center text-xs text-neutral-600">
              The extra vehicles start as soon as you pay and end with this month. To keep them after {p.until}, recharge a plan
              big enough for them; otherwise the newest extra vehicles are set to Inactive.
            </p>
            <button type="button" onClick={() => pay(order)} disabled={busy} className={`${BUTTON.primary} h-14 w-full rounded-2xl text-base`}>
              {busy ? "Waiting for payment…" : `Pay ${formatPaise(order.amountPaise)}`}
            </button>
            {error && <p className="text-center text-sm text-red-600">{error}</p>}
            <button type="button" onClick={close} disabled={busy} className="h-11 w-full text-sm font-semibold text-neutral-600">
              Not now
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-neutral-600">{label}</dt>
      <dd className={`text-right ${strong ? "font-semibold" : "font-medium"}`}>{value}</dd>
    </div>
  );
}
