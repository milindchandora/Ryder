import { Suspense } from "react";
import { Card } from "@/components/fields";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { formatPaise } from "@/lib/money";
import { formatIstDate, systemClock } from "@/lib/time";
import { coveredUntil, daysUntil, GRACE_DAYS, lockAt, nextPeriod, PERIOD_DAYS } from "@/server/domain/subscription/stages";
import { actionAllowedInState } from "@/server/domain/shop/rules";
import { countActiveVehicles, shopVehicleLimit } from "@/server/subscriptions/limits";
import { listActivePlans, listSubscriptionPayments } from "@/server/subscriptions/payments";
import { PayPlanButton } from "./pay-plan-button";
import { Gauge } from "./gauge";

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
  const [plans, history, active, limit] = await Promise.all([
    listActivePlans(db),
    listSubscriptionPayments(db, businessId),
    countActiveVehicles(db, businessId),
    shopVehicleLimit(db, businessId),
  ]);
  const current = plans.find((p) => p.id === business.planId) ?? null;
  const end = coveredUntil(business);
  const lock = lockAt(business);
  const canPay = actionAllowedInState(business.status, "subscription.manage");
  const period = nextPeriod(business, now);
  const lastDay = (d: Date) => formatIstDate(new Date(d.getTime() - 1)); // periods end at a midnight
  // The big button renews the current plan if it still fits, else the smallest plan that fits.
  const fits = plans.filter((p) => p.maxVehicles >= active);
  const main = (current && fits.includes(current) ? current : fits[0]) ?? null;
  const others = plans.filter((p) => p !== main);
  const gauge = gaugeFor(business.status, end, lock, now);

  return (
    <div className="space-y-6">
      {returned && RETURN_MESSAGE[returned] && (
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
        {canPay && main ? (
          <div className="space-y-2">
            <PayPlanButton
              businessId={businessId}
              planId={main.id}
              pricePaise={main.pricePaise}
              label={`Top up ${PERIOD_DAYS} days`}
              big
            />
            <p className="text-center text-xs text-neutral-500">
              {main.name} plan, up to {main.maxVehicles} vehicles · covers {formatIstDate(period.start)} to {lastDay(period.end)}
              {end && end > now ? ", after your current time, so nothing is lost" : ""}. Nothing is charged automatically.
            </p>
          </div>
        ) : !canPay ? (
          <p className="text-center text-sm text-neutral-600">Subscriptions start once RYDER approves your shop.</p>
        ) : null}
      </section>

      {canPay && others.length > 0 && (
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
                    <PayPlanButton businessId={businessId} planId={p.id} pricePaise={p.pricePaise} label="Pay" />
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

      {history.length > 0 && (
        <div className="mx-auto max-w-md">
          <Card title="Payments">
            <ul className="divide-y divide-neutral-200 text-sm">
              {history.map((h) => (
                <li key={h.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span>
                    {h.planName} · {formatPaise(h.amountPaise)}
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

const RETURN_MESSAGE: Record<string, string> = {
  done: "Payment received. Thank you — your month is added below.",
  pending: "Your payment is still being processed. This page will show it once Razorpay confirms.",
  failed: "The payment didn't go through. No money was taken for it — you can try again.",
};
