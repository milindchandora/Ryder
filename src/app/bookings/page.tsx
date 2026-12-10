import { Suspense } from "react";
import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { requireUser } from "@/server/auth/dal";
import { db } from "@/server/db";
import { listCustomerBookings } from "@/server/bookings/queries";
import { BOOKING_STATUS_LABEL } from "@/server/domain/booking/labels";
import { formatIstDateTime } from "@/lib/time";

export const metadata = { title: "My bookings · RYDER" };

export default function MyBookingsPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-8">
        <h1 className="text-2xl font-semibold">My bookings</h1>
        <Suspense fallback={<p className="mt-4 text-neutral-500">Loading…</p>}>
          <List />
        </Suspense>
      </main>
    </>
  );
}

async function List() {
  const user = await requireUser("/bookings");
  const rows = await listCustomerBookings(db, user.id);
  if (rows.length === 0) {
    return (
      <p className="mt-4 text-sm text-neutral-600">
        No bookings yet. <Link href="/search" className="underline">Find a vehicle</Link>
      </p>
    );
  }
  return (
    <ul className="mt-4 divide-y divide-neutral-100 rounded-xl border border-neutral-200">
      {rows.map((r) => (
        <li key={r.booking.id}>
          <Link href={`/bookings/${r.booking.id}`} className="block p-4 hover:bg-neutral-50">
            <span className="font-medium">{r.vehicle.brand} {r.vehicle.model}</span>{" "}
            <span className="font-mono text-xs text-neutral-600">{r.vehicle.registrationNumber}</span> · {r.shopName}
            <span className="block text-sm text-neutral-600">
              {formatIstDateTime(r.booking.startAt)} → {formatIstDateTime(r.booking.endAt)} · {BOOKING_STATUS_LABEL[r.booking.status]}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
