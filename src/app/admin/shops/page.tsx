import Link from "next/link";
import { requireAdmin } from "@/server/auth/dal";
import { db } from "@/server/db";
import { businessStatus, type BusinessStatus } from "@/server/db/schema";
import { ADMIN_LIST_LIMIT, listShops, shopStatusCounts } from "@/server/admin/queries";
import { STATUS_LABEL } from "@/server/domain/shop/rules";
import { formatPaise } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { systemClock } from "@/lib/time";
import { AdminPage, Chips, LimitNote, PageTitle, SearchBox, ShopStatePill, TD, Table, stateDetail } from "../ui";

type Props = { searchParams: Promise<{ q?: string; state?: string }> };

export default function ShopsPage(props: Props) {
  return (
    <AdminPage>
      <Shops {...props} />
    </AdminPage>
  );
}

async function Shops({ searchParams }: Props) {
  await requireAdmin();
  const { q, state } = await searchParams;
  const status = (businessStatus.enumValues as readonly string[]).includes(state ?? "") ? (state as BusinessStatus) : undefined;
  const now = systemClock();
  const [shops, counts] = await Promise.all([listShops(db, { now, status, q: q?.trim() || undefined }), shopStatusCounts(db)]);
  const total = Object.values(counts).reduce((n, c) => n + (c ?? 0), 0);
  const href = (st?: string) => `/admin/shops?${new URLSearchParams({ ...(st ? { state: st } : {}), ...(q ? { q } : {}) })}`;

  return (
    <div>
      <PageTitle title="Shops" note={`${total} shops`}>
        <SearchBox action="/admin/shops" q={q} placeholder="Name, area or phone" hidden={status ? { state: status } : undefined} />
      </PageTitle>
      <Chips
        items={[
          { label: `All ${total}`, href: href(), on: !status },
          ...businessStatus.enumValues
            .filter((st) => counts[st])
            .map((st) => ({ label: `${STATUS_LABEL[st]} ${counts[st]}`, href: href(st), on: st === status })),
        ]}
      />
      <Table head={["Shop", "State", "Plan", "Active vehicles", "Bookings 30 d", "Rent 30 d", "Owner", ""]} empty={shops.length ? undefined : "No shops match."}>
        {shops.map((s) => (
          <tr key={s.id}>
            <td className={TD}>
              <Link href={`/admin/shops/${s.id}`} className="font-semibold hover:underline">
                {s.name}
              </Link>
              <div className="text-xs text-neutral-500">
                {s.area ?? "—"}, {s.city}
              </div>
            </td>
            <td className={TD}>
              <ShopStatePill status={s.status} detail={stateDetail(s, now)} />
            </td>
            <td className={TD}>{s.status === "TRIAL" ? "Free trial" : (s.planName ?? "—")}</td>
            <td className={`${TD} tabular-nums`}>
              {s.activeVehicles}
              {s.vehicleLimit !== null && <span className="text-neutral-500"> / {s.vehicleLimit}</span>}
            </td>
            <td className={`${TD} tabular-nums`}>{s.bookings30}</td>
            <td className={`${TD} tabular-nums`}>{formatPaise(s.rent30Paise)}</td>
            <td className={`${TD} text-xs`}>{s.owner ? `${s.owner.name ?? ""} ${formatPhone(s.owner.phone)}`.trim() : "—"}</td>
            <td className={TD}>
              <Link href={`/admin/shops/${s.id}`} className="font-medium text-brand">
                Open →
              </Link>
            </td>
          </tr>
        ))}
      </Table>
      <LimitNote shown={shops.length} limit={ADMIN_LIST_LIMIT} />
    </div>
  );
}
