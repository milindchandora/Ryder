import { Suspense } from "react";
import { Card } from "@/components/fields";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { formatPaise } from "@/lib/money";
import { formatIstDate, formatIstDateTime, systemClock } from "@/lib/time";
import { coveredUntil, daysUntil, GRACE_DAYS, lockAt, PERIOD_DAYS } from "@/server/domain/subscription/stages";
import { actionAllowedInState } from "@/server/domain/shop/rules";
import { countActiveVehicles, shopVehicleLimit } from "@/server/subscriptions/limits";
import {
  boosterOffer,
  listActivePlans,
  listSubscriptionPayments,
  monthWaiting,
  quoteForShop,
  quoteOffer,
} from "@/server/subscriptions/payments";
import { PayPlanButton, type PayQuote, type PaySummary } from "./pay-plan-button";
import { BoosterCard, type BoosterProps } from "./booster-card";
import { Gauge } from "./gauge";
import { listCancellationFees, owedCancellationFees } from "@/server/subscriptions/cancellation-fees";

type Props = {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ payment?: string }>;
};

export default function SubscriptionPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <Subscription params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Subscription({ params, searchParams }: Props) {
  const { businessId } = await params;
  const returned = (await searchParams).payment;
  const { business } = await requireShopAccess(businessId, "subscription.manage");
  const now = systemClock();
  const [plans, history, active, limit, waiting, offer, owed, fees] = await Promise.all([
    listActivePlans(db),
    listSubscriptionPayments(db, businessId),
    countActiveVehicles(db, businessId),
    shopVehicleLimit(db, businessId, now),
    monthWaiting(db, businessId, now),
    boosterOffer(db, business, now),
    owedCancellationFees(db, businessId),
    listCancellationFees(db, businessId),
  ]);
  const current = plans.find((p) => p.id === business.planId) ?? null;
  const end = coveredUntil(business);
  const lock = lockAt(business);
  const canPay = actionAllowedInState(business.status, "subscription.manage");
  const lastDay = (d: Date) => formatIstDate(new Date(d.getTime() - 1)); // periods end at a midnight
  // The big button renews the current plan if it still fits, else the smallest plan that fits.
  const fits = plans.filter((p) => p.maxVehicles >= active);
  const main = (current && fits.includes(current) ? current : fits[0]) ?? null;
  const others = plans.filter((p) => p !== main);
  const gauge = gaugeFor(business.status, end, lock, now);
  const summary: PaySummary = {
    current: {
      ...currentCoverage(business, history, now, current?.name ?? null),
      daysLeft: end ? Math.max(0, daysUntil(end, now)) : 0,
      tone: gauge.tone,
    },
  };
  // D-50: every plan is a recharge for the next 30 days after the current time.
  const quotes = new Map<string, PayQuote>();
  for (const p of plans) {
    const q = quoteForShop(business, p, now);
    quotes.set(p.id, {
      amountPaise: q.amountPaise,
      from: formatIstDate(q.start),
      to: lastDay(q.end),
      daysAfter: Math.max(0, daysUntil(q.end, now)),
      days: PERIOD_DAYS,
    });
  }
  // D-50: extra vehicles until this month ends, priced for 1 up to the plan's own size.
  const booster: BoosterProps | null = offer
    ? {
        businessId,
        planName: offer.planName,
        ratePaise: offer.ratePaise,
        days: offer.days,
        periodDays: PERIOD_DAYS,
        until: lastDay(offer.monthEnd),
        afterFrom: formatIstDate(offer.monthEnd),
        limitAfter: await shopVehicleLimit(db, businessId, offer.monthEnd),
        limitNow: limit,
        extraNow: history
          .filter((h) => h.kind === "BOOSTER" && h.periodStart! <= now && now < h.periodEnd!)
          .reduce((n, h) => n + (h.extraVehicles ?? 0), 0),
        active,
        amountsPaise: Array.from({ length: offer.plan.maxVehicles }, (_, i) => quoteOffer(offer, i + 1, now).amountPaise),
      }
    : null;
  const mainQuote = main ? quotes.get(main.id)! : null;

  return (
    <div className="space-y-6">
      {returned === "done" && history[0] ? (
        <p className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          {paidMessage(history[0], now)}
        </p>
      ) : returned && returned !== "done" && RETURN_MESSAGE[returned] && (
        <p
          className={`rounded-lg border px-4 py-3 text-sm ${returned === "done" ? "border-green-200 bg-green-50 text-green-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}
        >
          {RETURN_MESSAGE[returned]}
        </p>
      )}

      <section className="mx-auto max-w-md space-y-5 rounded-2xl border border-neutral-200 p-5 sm:p-6">
        <h2 className="text-lg font-semibold">Subscription</h2>
        <Gauge {...gauge} />
        <p className="text-center text-sm text-neutral-600">
          {current ? current.name : business.status === "TRIAL" ? "Free trial" : "No plan yet"}
          {end && ` · ${business.paidUntil ? "paid" : "trial"} through ${lastDay(end)}`}
          {` · ${active}${limit !== null ? ` of ${limit}` : ""} vehicles active`}
        </p>
        {business.status === "GRACE" && lock && (
          <p className="text-center text-sm font-medium text-amber-700">
            Pay before {formatIstDate(lock)} to keep your vehicles listed.
          </p>
        )}
        {canPay && waiting ? (
          <p className="rounded-xl bg-neutral-100 px-4 py-3 text-center text-sm text-neutral-700">
            Your next month is paid and starts {formatIstDate(waiting)}. You can recharge again once it begins.
          </p>
        ) : canPay && main ? (
          <div className="space-y-2">
            <PayPlanButton
              businessId={businessId}
              planId={main.id}
              planName={main.name}
              maxVehicles={main.maxVehicles}
              label={`Top up ${PERIOD_DAYS} days`}
              switching={!!business.planId && main.id !== business.planId}
              summary={summary}
              quote={mainQuote!}
              big
            />
            {owed.totalPaise > 0 && (
              <p className="rounded-lg bg-amber-100 px-3 py-2 text-center text-sm text-amber-950">
                + {formatPaise(owed.totalPaise)} cancellation fees ({owed.count} {owed.count === 1 ? "booking" : "bookings"}) will be added
                to this payment.
              </p>
            )}
            <p className="text-center text-xs text-neutral-500">
              {main.name} plan, up to {main.maxVehicles} vehicles · covers {mainQuote!.from} to {mainQuote!.to}
              {end && end > now ? ", after your current time, so nothing is lost" : ""}. Nothing is
              charged automatically.
            </p>
          </div>
        ) : !canPay ? (
          <p className="text-center text-sm text-neutral-600">Subscriptions start once RYDER approves your shop.</p>
        ) : null}
      </section>

      {booster && <BoosterCard {...booster} />}

      {canPay && !waiting && others.length > 0 && (
        <section className="mx-auto max-w-md space-y-3">
          <h3 className="text-sm font-semibold text-neutral-600">Other plans</h3>
          <ul className="space-y-3">
            {others.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 px-4 py-3"
              >
                <div>
                  <div className="font-semibold">{p.name}</div>
                  <div className="text-sm text-neutral-600">
                    Up to {p.maxVehicles} vehicles · {formatPaise(p.pricePaise)}
                    /month
                  </div>
                </div>
                {active > p.maxVehicles ? (
                  <span className="text-sm text-neutral-500">Too small for {active} vehicles</span>
                ) : (
                  <div className="w-full sm:w-44">
                    <PayPlanButton
                      businessId={businessId}
                      planId={p.id}
                      planName={p.name}
                      maxVehicles={p.maxVehicles}
                      label="Pay"
                      switching={p.id !== business.planId}
                      summary={summary}
                      quote={quotes.get(p.id)!}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="mx-auto max-w-md text-center text-xs text-neutral-500">
        RYDER charges no commission on bookings: the reservation fee goes to your shop. You pay only this monthly plan, by the
        number of vehicles you keep active.
      </p>

      {fees.length > 0 && (
        <div className="mx-auto max-w-md">
          <Card title="Cancellation fees">
            <p className="text-sm text-neutral-600">
              When RYDER cancels a paid booking (your shop was locked or suspended) and refunds the customer, Razorpay keeps its
              fee on that payment. RYDER pays it, and it is added once to your next monthly payment.
            </p>
            <p className={`mt-3 rounded-lg px-3 py-2 text-sm font-medium ${owed.totalPaise > 0 ? "bg-amber-100 text-amber-950" : "bg-neutral-100 text-neutral-700"}`}>
              {owed.totalPaise > 0
                ? `You owe ${formatPaise(owed.totalPaise)} for ${owed.count} ${owed.count === 1 ? "booking" : "bookings"}: added to your next month.`
                : "Nothing owed. All cancellation fees are paid."}
            </p>
            <ul className="mt-2 divide-y divide-neutral-200 text-sm">
              {fees.map((f) => (
                <li key={f.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span>
                    {f.vehicle} <span className="font-mono text-xs">{f.registrationNumber}</span>
                    <span className="block text-xs text-neutral-600">
                      {f.customerName ?? "Customer"} · pickup {formatIstDateTime(f.startAt)} · cancelled {formatIstDate(f.createdAt)}
                    </span>
                  </span>
                  <span className="text-right">
                    {formatPaise(f.amountPaise)}
                    <span className={`block text-xs ${f.paidAt ? "text-neutral-500" : "font-medium text-amber-800"}`}>
                      {f.paidAt ? `paid ${formatIstDate(f.paidAt)}` : "owed"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {history.length > 0 && (
        <div className="mx-auto max-w-md">
          <Card title="Payments">
            <ul className="divide-y divide-neutral-200 text-sm">
              {history.map((h) => (
                <li key={h.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span>
                    {h.kind === "BOOSTER" ? `+${h.extraVehicles} extra vehicles` : h.planName} · {formatPaise(h.amountPaise)}
                    {h.cancellationFeesPaise > 0 && (
                      <span className="block text-xs text-amber-800">incl. {formatPaise(h.cancellationFeesPaise)} cancellation fees</span>
                    )}
                  </span>
                  <span className="text-neutral-600">
                    {formatIstDate(h.periodStart!)} – {formatIstDate(new Date(h.periodEnd!.getTime() - 1))} · paid{" "}
                    {formatIstDate(h.paidAt!)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </div>
  );
}

type PaidRow = { planName: string; periodStart: Date | null; periodEnd: Date | null };

/**
 * "Now" in the pay popup: what covers today, from its start to the end of all covered time (a month already
 * paid ahead is included, so the popup's "upcoming" month follows straight on).
 */
function currentCoverage(
  b: { approvedAt: Date | null; trialEndsAt: Date | null; paidUntil: Date | null },
  paid: PaidRow[],
  now: Date,
  planName: string | null,
): { label: string; from: string | null; to: string | null } {
  const end = coveredUntil(b);
  const last = (d: Date) => formatIstDate(new Date(d.getTime() - 1));
  const covering = paid.find((p) => p.periodStart && p.periodEnd && p.periodStart <= now && now < p.periodEnd);
  const inTrial = !!b.trialEndsAt && now < b.trialEndsAt;
  if (covering) return { label: covering.planName, from: formatIstDate(covering.periodStart!), to: end ? last(end) : null };
  if (inTrial) {
    return {
      label: b.paidUntil && planName ? `Free trial + ${planName}` : "Free trial",
      from: b.approvedAt ? formatIstDate(b.approvedAt) : null,
      to: end ? last(end) : null,
    };
  }
  // Grace or locked: the time that ran out.
  const ended = paid.find((p) => p.periodEnd && end && p.periodEnd.getTime() === end.getTime());
  return {
    label: `${ended?.planName ?? "Free trial"} (ended)`,
    from: ended?.periodStart ? formatIstDate(ended.periodStart) : b.approvedAt ? formatIstDate(b.approvedAt) : null,
    to: end ? last(end) : null,
  };
}

/** Days left on the gauge: covered time (out of a month), then grace (out of 10 days) before the lock. */
function gaugeFor(status: string, end: Date | null, lock: Date | null, now: Date) {
  if (status === "LOCKED")
    return {
      left: 0,
      total: 1,
      tone: "danger" as const,
      label: "Your shop is locked",
    };
  if (status === "GRACE" && lock) {
    const left = Math.max(0, daysUntil(lock, now));
    return {
      left,
      total: GRACE_DAYS,
      tone: left <= 3 ? ("danger" as const) : ("warn" as const),
      label: "days before your shop locks",
    };
  }
  const left = end ? Math.max(0, daysUntil(end, now)) : 0;
  return {
    left,
    total: PERIOD_DAYS,
    tone: "ok" as const,
    label: status === "TRIAL" ? "days left in your free trial" : "days left on your plan",
  };
}

/** After paying: what the latest payment bought, in the owner's words. */
function paidMessage(
  h: { kind: string; extraVehicles: number | null; planName: string; amountPaise: number; periodStart: Date | null; periodEnd: Date | null },
  now: Date,
): string {
  const paid = `Payment of ${formatPaise(h.amountPaise)} received.`;
  const last = formatIstDate(new Date(h.periodEnd!.getTime() - 1));
  if (h.kind === "BOOSTER") {
    const n = h.extraVehicles ?? 0;
    return `${paid} ${n} extra vehicle${n === 1 ? " is" : "s are"} added, until ${last}. You can switch ${n === 1 ? "it" : "them"} on in Vehicles now.`;
  }
  const from = formatIstDate(h.periodStart!);
  return h.periodStart! > now
    ? `${paid} Your ${h.planName} month is booked from ${from} to ${last}, starting right after your current time.`
    : `${paid} Your ${h.planName} plan is active from ${from} to ${last}.`;
}

const RETURN_MESSAGE: Record<string, string> = {
  pending: "Your payment is still being processed. This page will show it once Razorpay confirms.",
  failed: "The payment didn't go through. No money was taken for it — you can try again.",
};
