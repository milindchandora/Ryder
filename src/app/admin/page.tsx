import { Suspense } from "react";
import Link from "next/link";
import { asc, count, desc, eq } from "drizzle-orm";
import { SiteHeader } from "@/components/site-header";
import { AcceptModeSelect } from "@/components/accept-mode-select";
import { ActionForm } from "@/components/action-form";
import { requireAdmin } from "@/server/auth/dal";
import { db } from "@/server/db";
import {
  branches,
  businessMembers,
  businessSettings,
  businesses,
  cities,
  plans,
  users,
  vehicleTypes,
  vehicles,
} from "@/server/db/schema";
import { STATUS_LABEL, isShopEditable } from "@/server/domain/shop/rules";
import { isClosedNow } from "@/server/domain/shop/closing";
import { closeShopAction, reopenShopAction } from "@/app/business/closing-actions";
import { OpenSwitch } from "@/app/business/open-switch";
import { formatPaise } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { formatIstDateTime, systemClock } from "@/lib/time";
import { approveShopAction, rejectShopAction, setAcceptModeAction } from "./actions";

export const metadata = { title: "Admin · RYDER" };

export default function AdminPage() {
  return (
    <>
      <SiteHeader area="Admin" />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
        <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
          <AdminHome />
        </Suspense>
      </main>
    </>
  );
}

async function AdminHome() {
  await requireAdmin();
  const [[u], [vc], cityRows, typeRows, planRows, shopRows] = await Promise.all([
    db.select({ n: count() }).from(users),
    db.select({ n: count() }).from(vehicles),
    db.select().from(cities),
    db.select().from(vehicleTypes),
    db.select().from(plans).orderBy(plans.maxVehicles),
    db
      .select({
        id: businesses.id,
        name: businesses.name,
        status: businesses.status,
        createdAt: businesses.createdAt,
        contactPhone: businesses.contactPhone,
        acceptMode: businessSettings.acceptMode,
        closedUntil: businessSettings.closedUntil,
        area: branches.area,
        address: branches.address,
        city: cities.name,
      })
      .from(businesses)
      .leftJoin(businessSettings, eq(businessSettings.businessId, businesses.id))
      .leftJoin(branches, eq(branches.businessId, businesses.id))
      .innerJoin(cities, eq(cities.id, businesses.cityId))
      .orderBy(desc(businesses.createdAt)),
  ]);
  const owners = await db
    .select({ businessId: businessMembers.businessId, phone: users.phone, name: users.name })
    .from(businessMembers)
    .innerJoin(users, eq(users.id, businessMembers.userId))
    .where(eq(businessMembers.role, "OWNER"))
    .orderBy(asc(businessMembers.createdAt));
  const ownerOf = new Map(owners.map((o) => [o.businessId, o]));

  const now = systemClock();
  const pending = shopRows.filter((s) => s.status === "PENDING_APPROVAL");
  const others = shopRows.filter((s) => s.status !== "PENDING_APPROVAL");

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">Platform overview</h1>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Users" value={u.n} />
        <Stat label="Shops" value={shopRows.length} />
        <Stat label="Waiting for approval" value={pending.length} />
        <Stat label="Vehicles" value={vc.n} />
      </div>

      <section className="space-y-2">
        <h2 className="font-semibold">Waiting for approval</h2>
        {pending.length === 0 ? (
          <p className="text-sm text-neutral-600">No shops waiting.</p>
        ) : (
          <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200">
            {pending.map((s) => {
              const owner = ownerOf.get(s.id);
              return (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="text-sm">
                    <Link href={`/business/${s.id}`} className="font-medium underline-offset-2 hover:underline">
                      {s.name}
                    </Link>
                    <div className="text-neutral-600">
                      {s.address}, {s.area}, {s.city}
                    </div>
                    <div className="text-neutral-600">
                      Owner {owner?.name ?? ""} {owner ? formatPhone(owner.phone) : "—"} · registered{" "}
                      {formatIstDateTime(s.createdAt)}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <ActionForm action={approveShopAction.bind(null, s.id)} submitLabel="Approve" pendingLabel="Approving…" />
                    <ActionForm
                      action={rejectShopAction.bind(null, s.id)}
                      submitLabel="Reject"
                      pendingLabel="Rejecting…"
                      variant="danger"
                      confirm={`Reject ${s.name}?`}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="font-semibold">Shop settings</h2>
          <p className="text-sm text-neutral-600">
            Turn a shop on or off for new bookings, and choose how its bookings are confirmed (ask the owner). Changes save
            at once.
          </p>
        </div>
        <ul className="grid gap-3 md:grid-cols-2">
          {others.map((s) => {
            const closed = isClosedNow(s.closedUntil, now);
            const editable = isShopEditable(s.status);
            return (
              <li key={s.id} className="space-y-4 rounded-xl border border-neutral-200 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <Link href={`/business/${s.id}`} className="font-semibold underline-offset-2 hover:underline">
                      {s.name}
                    </Link>
                    <p className="text-xs text-neutral-500">
                      {s.area ?? "—"}, {s.city} · {STATUS_LABEL[s.status]}
                    </p>
                  </div>
                  <Link href={`/business/${s.id}`} className="shrink-0 text-sm font-medium text-brand">Dashboard →</Link>
                </div>
                {editable && s.acceptMode && (
                  <>
                    <div className="flex items-center justify-between gap-4 border-t border-neutral-200 pt-3">
                      <div className="text-sm">
                        <p className="font-medium">Open for bookings</p>
                        <p className="text-xs text-neutral-500">
                          {closed
                            ? `Closed for new bookings until ${formatIstDateTime(s.closedUntil!)}, then opens by itself.`
                            : "Taking bookings during opening hours."}
                        </p>
                      </div>
                      <OpenSwitch open={!closed} closeAction={closeShopAction.bind(null, s.id)} openAction={reopenShopAction.bind(null, s.id)} />
                    </div>
                    <div className="space-y-1 border-t border-neutral-200 pt-3 text-sm">
                      <p className="font-medium">How bookings are confirmed</p>
                      <AcceptModeSelect initial={s.acceptMode} save={setAcceptModeAction.bind(null, s.id)} />
                    </div>
                  </>
                )}
                {!editable && <p className="text-xs text-neutral-500">Settings can&apos;t be changed while the shop is {STATUS_LABEL[s.status].toLowerCase()}.</p>}
              </li>
            );
          })}
        </ul>
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Subscription plans</h2>
        <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200">
          {planRows.map((p) => (
            <li key={p.id} className="flex justify-between px-4 py-2 text-sm">
              <span>{p.name} · up to {p.maxVehicles} vehicles</span>
              <span>{formatPaise(p.pricePaise)}/month</span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="mb-2 font-semibold">Cities and vehicle types</h2>
        <p className="text-sm text-neutral-600">
          {cityRows.map((c) => `${c.name} (${c.isActive ? "live" : "off"})`).join(", ") || "None"} ·{" "}
          {typeRows.map((t) => `${t.name} (${t.isEnabled ? "on" : "off"})`).join(", ") || "None"}
        </p>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-neutral-200 px-4 py-3">
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      <div className="text-sm text-neutral-600">{label}</div>
    </div>
  );
}
