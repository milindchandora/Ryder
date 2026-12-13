import { ActionForm } from "@/components/action-form";
import { requireAdmin } from "@/server/auth/dal";
import { db } from "@/server/db";
import { listPlansForAdmin } from "@/server/admin/queries";
import { boosterRatePaise } from "@/server/domain/subscription/booster";
import { formatPaise } from "@/lib/money";
import { savePaymentFeeAction, savePlanAction } from "../actions";
import { getPlatformSettings } from "@/server/platform/settings";
import { convenienceFeePaise } from "@/server/domain/pricing/convenience";
import { AdminPage, PageTitle } from "../ui";

export default function PlansPage() {
  return (
    <AdminPage>
      <Plans />
    </AdminPage>
  );
}

const FIELD = "h-10 w-full rounded-lg border border-neutral-300 bg-background px-3 text-sm";

function PlanFields({ name, maxVehicles, priceRupees, isActive }: { name?: string; maxVehicles?: number; priceRupees?: number; isActive?: boolean }) {
  return (
    <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
      <label className="space-y-1 text-sm">
        <span className="font-medium text-neutral-600">Name</span>
        <input name="name" defaultValue={name} required maxLength={40} className={FIELD} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium text-neutral-600">Up to vehicles</span>
        <input name="maxVehicles" type="number" min={maxVehicles ?? 1} step={1} defaultValue={maxVehicles} required className={FIELD} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium text-neutral-600">₹ per month</span>
        <input name="priceRupees" type="number" min={1} step={1} defaultValue={priceRupees} required className={FIELD} />
      </label>
      <label className="flex h-10 items-center gap-2 text-sm">
        <input name="isActive" type="checkbox" defaultChecked={isActive ?? true} className="h-4 w-4" /> On sale
      </label>
    </div>
  );
}

async function Plans() {
  await requireAdmin();
  const rows = await listPlansForAdmin(db);
  const settings = await getPlatformSettings(db);
  const pct = (settings.paymentFeeBps / 100).toFixed(2);
  const example = (rupees: number) => `₹${rupees} → ${formatPaise(convenienceFeePaise(rupees * 100, settings.paymentFeeBps))}`;
  return (
    <div className="max-w-3xl space-y-6">
      <PageTitle title="Plans" note="monthly recharges by vehicle limit (D-18, D-50)" />
      <p className="text-sm text-neutral-600">
        A new price counts for payments from now on; months already paid keep their price. A vehicle limit can be raised but not
        lowered, because shops may already use it. The largest plan&apos;s limit is the free trial&apos;s limit (D-51), so it stays on
        sale until a bigger plan exists.
      </p>
      <ul className="space-y-3">
        {rows.map((p) => (
          <li key={p.id} className="rounded-xl border border-neutral-200 p-4">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold">
                {p.name} · up to {p.maxVehicles} · {formatPaise(p.pricePaise)}/month
              </h2>
              <span className="text-xs text-neutral-500">
                Extra vehicle {formatPaise(boosterRatePaise(p))}/month · {p.shops} {p.shops === 1 ? "shop" : "shops"} last paid for it
                {!p.isActive && " · not on sale"}
              </span>
            </div>
            <ActionForm action={savePlanAction.bind(null, p.id)} submitLabel="Save" className="space-y-3">
              <PlanFields name={p.name} maxVehicles={p.maxVehicles} priceRupees={Math.round(p.pricePaise / 100)} isActive={p.isActive} />
            </ActionForm>
          </li>
        ))}
      </ul>
      <section className="rounded-xl border border-dashed border-neutral-300 p-4">
        <h2 className="mb-3 font-semibold">Add a plan</h2>
        <ActionForm action={savePlanAction.bind(null, null)} submitLabel="Add plan" pendingLabel="Adding…" className="space-y-3">
          <PlanFields />
        </ActionForm>
      </section>
      {/* D-63: customers pay a convenience fee that covers Razorpay's fee; this is Razorpay's rate. */}
      <section className="rounded-xl border border-neutral-200 p-4">
        <h2 className="font-semibold">Online payment charge</h2>
        <p className="mt-1 text-sm text-neutral-600">
          Customers pay this on top of the reservation fee so Razorpay&apos;s fee costs neither RYDER nor the shop. Enter
          Razorpay&apos;s rate with GST ({pct}% now). Examples: {example(100)}, {example(150)}, {example(200)}. Changes apply to new
          checkouts only.
        </p>
        <ActionForm action={savePaymentFeeAction} submitLabel="Save rate" className="mt-3 flex items-end gap-3">
          <label className="space-y-1 text-sm">
            <span className="font-medium text-neutral-600">Razorpay rate, %</span>
            <input name="percent" inputMode="decimal" defaultValue={pct} required className={`${FIELD} w-28`} />
          </label>
        </ActionForm>
      </section>
    </div>
  );
}
