import { Suspense } from "react";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { SiteHeader } from "@/components/site-header";
import { getCurrentUser, getMemberships, type CurrentUser, type Membership } from "@/server/auth/dal";
import { db } from "@/server/db";
import { businesses } from "@/server/db/schema";
import { countPendingRequests } from "@/server/bookings/queries";
import { STATUS_LABEL } from "@/server/domain/shop/rules";
import type { BusinessStatus } from "@/server/db/schema";

export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-16">
        <Suspense fallback={<p className="text-neutral-400">Loading…</p>}>
          <Home />
        </Suspense>
      </main>
    </>
  );
}

/** Shop owners, staff and admins land on their work first; customers on search. */
async function Home() {
  const user = await getCurrentUser();
  if (!user) return <CustomerHome />;
  const memberships = await getMemberships(user.id);
  if (memberships.length === 0 && !user.isAdmin) return <CustomerHome />;
  return <WorkHome user={user} memberships={memberships} />;
}

async function WorkHome({ user, memberships }: { user: CurrentUser; memberships: Membership[] }) {
  const pending = await Promise.all(memberships.map((m) => countPendingRequests(db, m.businessId)));
  const awaitingApproval = user.isAdmin
    ? (await db.select({ id: businesses.id }).from(businesses).where(eq(businesses.status, "PENDING_APPROVAL"))).length
    : 0;

  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Welcome back{user.name ? `, ${user.name}` : ""}</h1>
      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {memberships.map((m, i) => (
          <div key={m.businessId} className="rounded-xl border border-neutral-200 p-5">
            <p className="text-xs uppercase tracking-wide text-neutral-500">
              Your shop · {m.role === "OWNER" ? "Owner" : "Staff"} · {STATUS_LABEL[m.businessStatus as BusinessStatus]}
            </p>
            <h2 className="mt-1 text-xl font-semibold">{m.businessName}</h2>
            {pending[i] > 0 && (
              <Link
                href={`/business/${m.businessId}/bookings`}
                className="mt-3 block rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900"
              >
                {pending[i]} booking request{pending[i] > 1 ? "s" : ""} waiting for your answer →
              </Link>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <Link href={`/business/${m.businessId}`} className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white">
                Open shop dashboard
              </Link>
              <Link href={`/business/${m.businessId}/bookings`} className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium">
                Bookings
              </Link>
              <Link href={`/business/${m.businessId}/calendar`} className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium">
                Calendar
              </Link>
            </div>
          </div>
        ))}
        {user.isAdmin && (
          <div className="rounded-xl border border-neutral-200 p-5">
            <p className="text-xs uppercase tracking-wide text-neutral-500">RYDER admin</p>
            <h2 className="mt-1 text-xl font-semibold">Admin panel</h2>
            <p className="mt-1 text-sm text-neutral-600">
              {awaitingApproval > 0
                ? `${awaitingApproval} shop${awaitingApproval > 1 ? "s" : ""} waiting for approval.`
                : "No shops waiting for approval."}
            </p>
            <Link href="/admin" className="mt-4 inline-block rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white">
              Open admin panel
            </Link>
          </div>
        )}
      </div>
      <p className="mt-10 text-sm text-neutral-600">
        Renting a vehicle yourself?{" "}
        <Link href="/search" className="underline">Find a vehicle</Link>
      </p>
    </>
  );
}

function CustomerHome() {
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Rent a bike or scooter near you — every shop in one place</h1>
      <p className="mt-3 max-w-prose text-neutral-600">
        Compare vehicles and prices from rental shops near you, and book any of them by paying just its
        reservation fee online. Pay the rest at the shop.
      </p>
      <Link href="/search" className="mt-6 inline-block rounded-lg bg-neutral-900 px-5 py-2.5 font-medium text-white">
        Find a vehicle
      </Link>
      <div className="mt-10 max-w-prose rounded-xl border border-neutral-200 p-5">
        <h2 className="font-semibold">Own a bike or scooter rental shop?</h2>
        <p className="mt-1 text-sm text-neutral-600">
          List your vehicles on RYDER and get bookings online. Free for the first 30 days.
        </p>
        <Link href="/business" className="mt-3 inline-block rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white">
          Register your shop
        </Link>
      </div>
    </>
  );
}
