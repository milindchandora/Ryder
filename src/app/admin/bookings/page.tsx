import { requireAdmin } from "@/server/auth/dal";
import { db } from "@/server/db";
import { bookingStatus } from "@/server/db/schema";
import { ADMIN_LIST_LIMIT, listBookings } from "@/server/admin/queries";
import { BOOKING_STATUS_LABEL } from "@/server/domain/booking/labels";
import type { BookingStatus } from "@/server/domain/booking/lifecycle";
import { BookingsTable } from "../tables";
import { AdminPage, Chips, LimitNote, PageTitle, SearchBox } from "../ui";

type Props = { searchParams: Promise<{ q?: string; status?: string }> };

export default function BookingsPage(props: Props) {
  return (
    <AdminPage>
      <Bookings {...props} />
    </AdminPage>
  );
}

const FILTERS: BookingStatus[] = ["PENDING_ACCEPTANCE", "CONFIRMED", "ACTIVE", "COMPLETED", "DECLINED", "EXPIRED", "CANCELLED_BY_PLATFORM"];

async function Bookings({ searchParams }: Props) {
  await requireAdmin();
  const { q, status: s } = await searchParams;
  const status = (bookingStatus.enumValues as readonly string[]).includes(s ?? "") ? (s as BookingStatus) : undefined;
  const rows = await listBookings(db, { q: q?.trim() || undefined, status });
  const href = (st?: string) => `/admin/bookings?${new URLSearchParams({ ...(st ? { status: st } : {}), ...(q ? { q } : {}) })}`;
  return (
    <div>
      <PageTitle title="Bookings" note="newest pickup first">
        <SearchBox action="/admin/bookings" q={q} placeholder="Booking #, phone, vehicle number, shop" hidden={status ? { status } : undefined} />
      </PageTitle>
      <Chips
        items={[{ label: "All", href: href(), on: !status }, ...FILTERS.map((st) => ({ label: BOOKING_STATUS_LABEL[st], href: href(st), on: st === status }))]}
      />
      <BookingsTable rows={rows} />
      <LimitNote shown={rows.length} limit={ADMIN_LIST_LIMIT} />
    </div>
  );
}
