import { Suspense } from "react";
import Link from "next/link";
import { Card } from "@/components/fields";
import { Countdown } from "@/components/countdown";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { listShopBookings, type ShopBookingRow } from "@/server/bookings/queries";
import { BOOKING_STATUS_LABEL } from "@/server/domain/booking/labels";
import { formatIstDateTime, formatIstTime, systemClock } from "@/lib/time";
import { formatPaise } from "@/lib/money";
import { formatPhone } from "@/lib/phone";

type Props = { params: Promise<{ businessId: string }> };

export default function ShopBookingsPage({ params }: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <Bookings params={params} />
    </Suspense>
  );
}

async function Bookings({ params }: Props) {
  const { businessId } = await params;
  await requireShopAccess(businessId, "booking.handle");
  const now = systemClock();
  const { pending, out, upcoming, recent } = await listShopBookings(db, businessId, now);
  const base = `/business/${businessId}/bookings`;

  return (
    <div className="space-y-4">
      <Card title={`Waiting for your answer (${pending.length})`}>
        {pending.length === 0 ? (
          <p className="text-sm text-neutral-500">No requests right now.</p>
        ) : (
          <List rows={pending} base={base} extra={(r) => (
            <span className="text-sm font-medium text-amber-700">
              Answer within <Countdown until={r.booking.acceptDeadline!.toISOString()} doneText="time's up" />
            </span>
          )} />
        )}
      </Card>
      <Card title={`Out with customers (${out.length})`}>
        {out.length === 0 ? <p className="text-sm text-neutral-500">No vehicles out.</p> : (
          <List rows={out} base={base} extra={(r) => (
            <span className={`text-sm ${r.booking.endAt < now ? "font-medium text-red-700" : "text-neutral-600"}`}>
              Due back {formatIstTime(r.booking.endAt)}{r.booking.endAt < now && " — late"}
            </span>
          )} />
        )}
      </Card>
      <Card title={`Upcoming pickups (${upcoming.length})`}>
        {upcoming.length === 0 ? <p className="text-sm text-neutral-500">Nothing booked yet.</p> : (
          <List rows={upcoming} base={base} extra={(r) => <span className="text-sm text-neutral-600">Collect {formatPaise(r.booking.balancePaise - r.booking.waitDiscountPaise)} at pickup</span>} />
        )}
      </Card>
      <Card title="Last 7 days">
        {recent.length === 0 ? <p className="text-sm text-neutral-500">No past bookings.</p> : (
          <List rows={recent} base={base} extra={(r) => <span className="text-sm text-neutral-600">{BOOKING_STATUS_LABEL[r.booking.status]}</span>} />
        )}
      </Card>
    </div>
  );
}

function List({ rows, base, extra }: { rows: ShopBookingRow[]; base: string; extra: (r: ShopBookingRow) => React.ReactNode }) {
  return (
    <ul className="divide-y divide-neutral-100">
      {rows.map((r) => (
        <li key={r.booking.id}>
          <Link href={`${base}/${r.booking.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2 hover:bg-neutral-50">
            <span className="text-sm">
              <span className="font-medium">{r.vehicle.brand} {r.vehicle.model}</span>{" "}
              <span className="text-neutral-500">{r.vehicle.registrationNumber}</span>
              <span className="block text-neutral-600">
                {formatIstDateTime(r.booking.startAt)} → {formatIstDateTime(r.booking.endAt)} · {r.customer.name ?? "Customer"} {formatPhone(r.customer.phone)}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              {r.nextRightAfterAt && (r.booking.status === "ACTIVE" || r.booking.status === "CONFIRMED") && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                  Next customer {formatIstTime(new Date(r.nextRightAfterAt))}
                </span>
              )}
              {extra(r)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
