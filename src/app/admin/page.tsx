import Link from "next/link";
import { requireAdmin } from "@/server/auth/dal";
import { db } from "@/server/db";
import { cities, vehicleTypes } from "@/server/db/schema";
import { platformOverview } from "@/server/admin/queries";
import { STATUS_LABEL } from "@/server/domain/shop/rules";
import { formatPaise } from "@/lib/money";
import { istDateHourToUtc, istDateOf, systemClock } from "@/lib/time";
import { AdminPage, PageTitle, Tile } from "./ui";

export default function AdminHomePage() {
  return (
    <AdminPage>
      <Overview />
    </AdminPage>
  );
}

const STATE_ORDER = ["TRIAL", "ACTIVE", "GRACE", "LOCKED", "SUSPENDED", "PENDING_APPROVAL", "REJECTED"] as const;

async function Overview() {
  await requireAdmin();
  const now = systemClock();
  const monthStart = istDateHourToUtc(`${istDateOf(now).slice(0, 8)}01`, 0);
  const [o, cityRows, typeRows] = await Promise.all([platformOverview(db, now, monthStart), db.select().from(cities), db.select().from(vehicleTypes)]);
  const pending = o.states.PENDING_APPROVAL ?? 0;

  return (
    <div className="space-y-6">
      <PageTitle title="Platform overview" />
      {pending > 0 && (
        <Link href="/admin/approvals" className="block rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
          {pending === 1 ? "1 shop is" : `${pending} shops are`} waiting for approval →
        </Link>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile
          label="Shops"
          value={o.shops}
          note={STATE_ORDER.filter((s) => o.states[s]).map((s) => `${o.states[s]} ${STATUS_LABEL[s].toLowerCase()}`).join(" · ") || "none yet"}
        />
        <Tile label="Active vehicles" value={o.activeVehicles} />
        <Tile label="People with an account" value={o.users} note="customers, owners and staff" />
        <Tile label="Subscriptions this month" value={formatPaise(o.monthSubscriptionPaise)} note={`${o.monthPayments} payments`} />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Bookings served this month" value={o.monthBookings} note="confirmed, picked up, completed" />
        <Tile label="Rent for shops this month" value={formatPaise(o.monthRentPaise)} note="RYDER takes no commission" />
      </div>
      <section className="text-sm text-neutral-600">
        <h2 className="mb-1 font-semibold text-foreground">Cities and vehicle types</h2>
        {cityRows.map((c) => `${c.name} (${c.isActive ? "live" : "off"})`).join(", ") || "None"} ·{" "}
        {typeRows.map((t) => `${t.name} (${t.isEnabled ? "on" : "off"})`).join(", ") || "None"}
      </section>
    </div>
  );
}
