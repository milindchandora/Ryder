import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { AcceptModeSelect } from "@/components/accept-mode-select";
import { requireAdmin } from "@/server/auth/dal";
import { db } from "@/server/db";
import { businessSettings } from "@/server/db/schema";
import { getShopForAdmin, listBookings, listVehicles } from "@/server/admin/queries";
import { isClosedNow } from "@/server/domain/shop/closing";
import { isShopEditable, STATUS_LABEL } from "@/server/domain/shop/rules";
import { listSubscriptionPayments } from "@/server/subscriptions/payments";
import { owedCancellationFees } from "@/server/subscriptions/cancellation-fees";
import { closeShopAction, reopenShopAction } from "@/app/business/closing-actions";
import { OpenSwitch } from "@/app/business/open-switch";
import { formatPaise } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { formatIstDate, formatIstDateTime, systemClock } from "@/lib/time";
import { restoreShopAction, setAcceptModeAction, suspendShopAction } from "../../actions";
import { SuspendButton } from "../../suspend-button";
import { BookingsTable, VehiclesTable } from "../../tables";
import { AdminPage, ShopStatePill, TD, Table, Tile, stateDetail } from "../../ui";

type Props = { params: Promise<{ shopId: string }>; searchParams: Promise<{ tab?: string }> };

export default function AdminShopPage(props: Props) {
  return (
    <AdminPage>
      <Shop {...props} />
    </AdminPage>
  );
}

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "vehicles", label: "Vehicles" },
  { key: "bookings", label: "Bookings" },
  { key: "subscription", label: "Subscription" },
] as const;
type Tab = (typeof TABS)[number]["key"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function Shop({ params, searchParams }: Props) {
  await requireAdmin();
  const { shopId } = await params;
  if (!UUID.test(shopId)) notFound();
  const asked = (await searchParams).tab;
  const tab: Tab = TABS.some((t) => t.key === asked) ? (asked as Tab) : "overview";
  const now = systemClock();
  const shop = await getShopForAdmin(db, shopId, now);
  if (!shop) notFound();
  const base = `/admin/shops/${shop.id}`;
  const dash = `/business/${shop.id}`;

  return (
    <div className="space-y-4">
      <Link href="/admin/shops" className="text-sm text-neutral-600 hover:underline">
        ← Shops
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{shop.name}</h1>
        <ShopStatePill status={shop.status} detail={stateDetail(shop, now)} />
        <div className="ml-auto flex flex-wrap items-start gap-2">
          <Link href={dash} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium">
            Open shop dashboard
          </Link>
          {(["TRIAL", "ACTIVE", "GRACE", "LOCKED", "SUSPENDED"] as const).some((s) => s === shop.status) && (
            <SuspendButton
              what={shop.name}
              suspended={shop.status === "SUSPENDED"}
              suspend={suspendShopAction.bind(null, shop.id)}
              restore={restoreShopAction.bind(null, shop.id)}
            />
          )}
        </div>
      </div>
      {shop.status === "SUSPENDED" && (
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          Suspended{shop.suspendedAt ? ` on ${formatIstDateTime(shop.suspendedAt)}` : ""}: {shop.suspendedReason ?? "no reason given"}. Hidden from
          search; upcoming bookings were cancelled and refunded. Restoring puts it back where its trial or paid dates say.
        </p>
      )}
      <p className="text-sm text-neutral-600">
        {shop.address ? `${shop.address}, ` : ""}
        {shop.area ?? "—"}, {shop.city} · owner {shop.owner ? `${shop.owner.name ?? ""} ${formatPhone(shop.owner.phone)}`.trim() : "—"}
        {shop.contactPhone && ` · shop phone ${formatPhone(shop.contactPhone)}`}
      </p>

      <nav className="flex gap-1 overflow-x-auto border-b border-neutral-200" aria-label="Shop">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.key === "overview" ? base : `${base}?tab=${t.key}`}
            aria-current={t.key === tab ? "page" : undefined}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm ${t.key === tab ? "border-foreground font-medium" : "border-transparent text-neutral-600"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "overview" && <Overview shop={shop} now={now} />}
      {tab === "vehicles" && <VehiclesTable rows={await listVehicles(db, { businessId: shop.id })} showShop={false} />}
      {tab === "bookings" && <BookingsTable rows={await listBookings(db, { businessId: shop.id })} showShop={false} />}
      {tab === "subscription" && <Payments businessId={shop.id} />}
    </div>
  );
}

async function Overview({ shop, now }: { shop: NonNullable<Awaited<ReturnType<typeof getShopForAdmin>>>; now: Date }) {
  const [settings] = await db.select().from(businessSettings).where(eq(businessSettings.businessId, shop.id)).limit(1);
  const editable = isShopEditable(shop.status);
  const closed = settings ? isClosedNow(settings.closedUntil, now) : false;
  const dash = `/business/${shop.id}`;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Active vehicles" value={`${shop.activeVehicles}${shop.vehicleLimit !== null ? ` / ${shop.vehicleLimit}` : ""}`} note="limit of the plan in force" />
        <Tile label="Plan" value={shop.status === "TRIAL" ? "Free trial" : (shop.planName ?? "—")} note={shop.trialEndsAt ? `trial ends ${formatIstDate(shop.trialEndsAt)}` : undefined} />
        <Tile label="Bookings served, 30 days" value={shop.bookings30} />
        <Tile label="Rent, 30 days" value={formatPaise(shop.rent30Paise)} />
      </div>
      <p className="text-sm text-neutral-600">
        Registered {formatIstDateTime(shop.createdAt)}
        {shop.approvedAt && ` · approved ${formatIstDateTime(shop.approvedAt)}`}
        {shop.paidUntil && ` · paid until ${formatIstDate(shop.paidUntil)}`} · staff:{" "}
        {shop.staff.length ? shop.staff.map((s) => `${s.name ?? ""} ${formatPhone(s.phone)}`.trim()).join(", ") : "none"}
      </p>

      <section className="space-y-3 rounded-xl border border-neutral-200 p-4">
        <h2 className="font-semibold">Shop settings</h2>
        {editable && settings ? (
          <>
            <div className="flex items-center justify-between gap-4">
              <div className="text-sm">
                <p className="font-medium">Open for bookings</p>
                <p className="text-xs text-neutral-500">
                  {closed ? `Closed for new bookings until ${formatIstDateTime(settings.closedUntil!)}, then opens by itself.` : "Taking bookings during opening hours."}
                </p>
              </div>
              <OpenSwitch open={!closed} closeAction={closeShopAction.bind(null, shop.id)} openAction={reopenShopAction.bind(null, shop.id)} />
            </div>
            <div className="space-y-1 border-t border-neutral-200 pt-3 text-sm">
              <p className="font-medium">How bookings are confirmed</p>
              <AcceptModeSelect initial={settings.acceptMode} save={setAcceptModeAction.bind(null, shop.id)} />
            </div>
          </>
        ) : (
          <p className="text-sm text-neutral-600">Settings can&apos;t be changed while the shop is {STATUS_LABEL[shop.status].toLowerCase()}.</p>
        )}
      </section>

      <div className="flex flex-wrap gap-2 text-sm">
        {[
          [`${dash}/profile`, "Profile & opening hours"],
          [`${dash}/vehicles`, "Vehicles (edit)"],
          [`${dash}/calendar`, "Calendar"],
          [`${dash}/stats`, "Stats"],
          [`${dash}/export`, "Booking PDF"],
        ].map(([href, label]) => (
          <Link key={href} href={href} className="rounded-lg border border-neutral-300 px-3 py-2 font-medium">
            {label}
          </Link>
        ))}
      </div>
    </div>
  );
}

async function Payments({ businessId }: { businessId: string }) {
  const rows = await listSubscriptionPayments(db, businessId);
  const owed = await owedCancellationFees(db, businessId);
  return (
    <div className="space-y-3">
      {/* D-62: Razorpay fees RYDER paid on bookings it cancelled; added to the shop's next month. */}
      <p className="text-sm">
        Cancellation fees owed:{" "}
        <span className={owed.totalPaise > 0 ? "font-semibold text-amber-800" : "text-neutral-600"}>
          {owed.totalPaise > 0 ? `${formatPaise(owed.totalPaise)} (${owed.count} ${owed.count === 1 ? "booking" : "bookings"}), added to the next month` : "none"}
        </span>
      </p>
      <Table head={["Paid", "What", "Covers", "Amount"]} empty={rows.length ? undefined : "No payments yet."}>
        {rows.map((p) => (
          <tr key={p.id}>
            <td className={`${TD} whitespace-nowrap`}>{p.paidAt ? formatIstDateTime(p.paidAt) : "—"}</td>
            <td className={TD}>{p.kind === "BOOSTER" ? `+${p.extraVehicles} extra vehicles (${p.planName})` : p.kind === "UPGRADE" ? `Upgrade to ${p.planName}` : `${p.planName} month`}</td>
            <td className={`${TD} whitespace-nowrap`}>
              {p.periodStart && p.periodEnd ? `${formatIstDate(p.periodStart)} – ${formatIstDate(p.periodEnd)}` : "—"}
            </td>
            <td className={`${TD} tabular-nums`}>
              {formatPaise(p.amountPaise)}
              {p.cancellationFeesPaise > 0 && <span className="block text-xs text-amber-800">incl. {formatPaise(p.cancellationFeesPaise)} cancellation fees</span>}
            </td>
          </tr>
        ))}
      </Table>
      <Link href={`/business/${businessId}/subscription`} className="text-sm font-medium text-brand">
        Open the shop&apos;s Subscription page →
      </Link>
    </div>
  );
}
