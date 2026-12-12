import Link from "next/link";
import { requireAdmin } from "@/server/auth/dal";
import { db } from "@/server/db";
import { ADMIN_LIST_LIMIT, listCustomers } from "@/server/admin/queries";
import { formatPhone } from "@/lib/phone";
import { formatIstDate } from "@/lib/time";
import { AdminPage, LimitNote, PageTitle, SearchBox, TD, Table } from "../ui";

type Props = { searchParams: Promise<{ q?: string }> };

export default function CustomersPage(props: Props) {
  return (
    <AdminPage>
      <Customers {...props} />
    </AdminPage>
  );
}

async function Customers({ searchParams }: Props) {
  await requireAdmin();
  const { q } = await searchParams;
  const rows = await listCustomers(db, { q: q?.trim() || undefined });
  return (
    <div>
      <PageTitle title="Customers" note="everyone with an account, newest first">
        <SearchBox action="/admin/customers" q={q} placeholder="Name or phone" />
      </PageTitle>
      <Table head={["Name", "Phone", "Joined", "Bookings", "Last pickup", "Shop role", ""]} empty={rows.length ? undefined : "No one matches."}>
        {rows.map((c) => (
          <tr key={c.id}>
            <td className={TD}>{c.name ?? <span className="text-neutral-500">—</span>}</td>
            <td className={`${TD} whitespace-nowrap`}>{formatPhone(c.phone)}</td>
            <td className={`${TD} whitespace-nowrap`}>{formatIstDate(c.createdAt)}</td>
            <td className={`${TD} tabular-nums`}>
              {c.served}
              {c.bookings > c.served && <span className="text-neutral-500"> (+{c.bookings - c.served} not served)</span>}
            </td>
            <td className={`${TD} whitespace-nowrap`}>{c.lastBookingAt ? formatIstDate(c.lastBookingAt) : "—"}</td>
            <td className={`${TD} text-xs`}>
              {c.roles.length === 0
                ? "—"
                : c.roles.map((r) => (
                    <Link key={r.businessId} href={`/admin/shops/${r.businessId}`} className="block hover:underline">
                      {r.role === "OWNER" ? "Owner" : "Staff"} · {r.shop}
                    </Link>
                  ))}
            </td>
            <td className={TD}>
              {c.bookings > 0 && (
                <Link href={`/admin/bookings?q=${encodeURIComponent(c.phone.slice(-10))}`} className="font-medium text-brand">
                  Bookings →
                </Link>
              )}
            </td>
          </tr>
        ))}
      </Table>
      <LimitNote shown={rows.length} limit={ADMIN_LIST_LIMIT} />
    </div>
  );
}
