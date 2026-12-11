import { Suspense } from "react";
import { Card } from "@/components/fields";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { formatPaise } from "@/lib/money";
import { formatIstDate, systemClock } from "@/lib/time";
import { coveredUntil, lockAt, nextPeriod, PERIOD_DAYS } from "@/server/domain/subscription/stages";
import { actionAllowedInState } from "@/server/domain/shop/rules";
import { countActiveVehicles, shopVehicleLimit } from "@/server/subscriptions/limits";
import { listActivePlans, listSubscriptionPayments } from "@/server/subscriptions/payments";
import { PayPlanButton } from "./pay-plan-button";

type Props = { params: Promise<{ businessId: string }>; searchParams: Promise<{ payment?: string }> };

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

  return (
    <div className="space-y-6">
      {returned && RETURN_MESSAGE[returned] && (
        <p className={`rounded-lg border px-4 py-3 text-sm ${returned === "done" ? "border-green-200 bg-green-50 text-green-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
          {RETURN_MESSAGE[returned]}
        </p>
      )}
      <Card title="Your subscription">
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <Row label="Plan">{current ? current.name : business.status === "TRIAL" ? "Free trial" : "None yet"}</Row>
          <Row label={business.status === "TRIAL" ? "Trial ends" : "Paid until"}>{end ? formatIstDate(end) : "—"}</Row>
          <Row label="Active vehicles">
            {active}
            {limit !== null && ` of ${limit}`}
          </Row>
        </dl>
        {business.status === "GRACE" && lock && (
          <p className="text-sm text-amber-800">Pay before {formatIstDate(lock)} to keep your vehicles listed.</p>
        )}
        <p className="text-sm text-neutral-600">
          RYDER charges no commission on bookings: the reservation fee goes to your shop. You pay only this monthly plan,
          by the number of vehicles you keep active.
        </p>
      </Card>

      {canPay ? (
        <Card title={`Pay for ${PERIOD_DAYS} days`}>
          <p className="text-sm text-neutral-600">
            A payment covers {formatIstDate(period.start)} to {formatIstDate(new Date(period.end.getTime() - 1))}
            {end && end > now ? " (it starts when your current time ends, so you lose nothing by paying early)" : ""}. Pay
            again each month; nothing is charged automatically.
          </p>
          <ul className="grid gap-4 sm:grid-cols-3">
            {plans.map((p) => {
              const tooSmall = active > p.maxVehicles;
              return (
                <li key={p.id} className="space-y-3 rounded-xl border border-neutral-200 p-4">
                  <div>
                    <div className="font-semibold">{p.name}</div>
                    <div className="text-2xl font-semibold">
                      {formatPaise(p.pricePaise)}
                      <span className="text-sm font-normal text-neutral-500"> / month</span>
                    </div>
                    <div className="text-sm text-neutral-600">Up to {p.maxVehicles} active vehicles</div>
                  </div>
                  {tooSmall ? (
                    <p className="text-sm text-neutral-500">You have {active} active vehicles — too many for this plan.</p>
                  ) : (
                    <PayPlanButton
                      businessId={businessId}
                      planId={p.id}
                      pricePaise={p.pricePaise}
                      label={p.id === business.planId ? "Renew" : "Pay"}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : (
        <p className="text-sm text-neutral-600">Subscriptions start once RYDER approves your shop.</p>
      )}

      {history.length > 0 && (
        <Card title="Payments">
          <ul className="divide-y divide-neutral-200 text-sm">
            {history.map((h) => (
              <li key={h.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>
                  {h.planName} · {formatPaise(h.amountPaise)}
                </span>
                <span className="text-neutral-600">
                  {formatIstDate(h.periodStart!)} – {formatIstDate(new Date(h.periodEnd!.getTime() - 1))} · paid {formatIstDate(h.paidAt!)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

const RETURN_MESSAGE: Record<string, string> = {
  done: "Payment received. Thank you — your month is added below.",
  pending: "Your payment is still being processed. This page will show it once Razorpay confirms.",
  failed: "The payment didn't go through. No money was taken for it — you can try again.",
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-neutral-500">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}
