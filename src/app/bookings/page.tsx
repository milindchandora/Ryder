import { Suspense } from "react";
import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { requireUser } from "@/server/auth/dal";
import { db } from "@/server/db";
import { listCustomerBookings } from "@/server/bookings/queries";
import { StatusBadge } from "@/components/status-badge";
import { CARD } from "@/components/styles";
import { formatIstDateTime } from "@/lib/time";

export const metadata = { title: "My bookings · RYDER" };

export default function MyBookingsPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <h1 className="text-2xl font-bold tracking-tight">My bookings</h1>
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
      <div className={`${CARD} mt-4 p-6 text-sm text-neutral-600`}>
        No bookings yet.{" "}
        <Link href="/search" className="font-medium text-brand">Find a vehicle →</Link>
      </div>
    );
  }
  return (
    <ul className="mt-4 space-y-3">
      {rows.map((r) => (
        <li key={r.booking.id}>
          <Link href={`/bookings/${r.booking.id}`} className={`${CARD} block p-4 transition hover:border-brand`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold">{r.vehicle.brand} {r.vehicle.model}</p>
                <p className="text-sm text-neutral-600">
                  <span className="font-mono text-xs">{r.vehicle.registrationNumber}</span> · {r.shopName}
                </p>
              </div>
              <StatusBadge status={r.booking.status} />
            </div>
            <p className="mt-2 text-sm text-neutral-600">
              {formatIstDateTime(r.booking.startAt)} → {formatIstDateTime(r.booking.endAt)}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
