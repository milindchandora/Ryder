import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { SearchForm } from "@/components/search-form";
import { FEE_FOOTNOTE } from "@/components/fee-breakdown";
import { BUTTON, CARD } from "@/components/styles";
import { loadSearchContext } from "@/server/listings/search-context";
import { systemClock } from "@/lib/time";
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
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-14">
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
              <Link href={`/business/${m.businessId}`} className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-dark">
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
            <Link href="/admin" className="mt-4 inline-block rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-dark">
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

async function CustomerHome() {
  await io(); // the suggested pickup time depends on the current time
  const ctx = await loadSearchContext(db, systemClock(), {});
  const kinds = ctx?.types.map((t) => t.name.toLowerCase()) ?? [];
  const kindsText = kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} and ${kinds.at(-1)}` : kinds[0] ?? "vehicles";
  return (
    <div className="space-y-12 sm:space-y-16">
      <section className="space-y-6">
        <div className="max-w-2xl">
          <p className="text-sm font-semibold uppercase tracking-wider text-brand">{ctx ? `Now in ${ctx.city.name}` : "Coming soon"}</p>
          <h1 className="mt-2 text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl">
            Every rental shop near you, in one app
          </h1>
          <p className="mt-4 text-base text-neutral-600 sm:text-lg">
            Compare {kindsText} from local shops side by side, and book any of them by paying only its reservation fee
            online. Pay the rest at the shop.
          </p>
        </div>
        {ctx && (
          <div className={`${CARD} p-4 shadow-sm sm:p-5`}>
            <SearchForm ctx={ctx} />
          </div>
        )}
      </section>

      <section>
        <h2 className="text-xl font-bold tracking-tight">How it works</h2>
        <ol className="mt-4 grid gap-4 sm:grid-cols-3">
          {[
            ["Compare", "See vehicles and prices from many shops for your exact times, with the full price before you pay."],
            ["Reserve", "Pay only the vehicle's reservation fee* online. Each shop sets its own fee, and it comes off your rent."],
            ["Ride", "Show your ID and driving licence at the shop, pay the balance there and ride away."],
          ].map(([title, text], i) => (
            <li key={title} className={`${CARD} p-5`}>
              <span className="grid size-8 place-items-center rounded-full bg-brand-soft text-sm font-bold text-brand">{i + 1}</span>
              <p className="mt-3 font-semibold">{title}</p>
              <p className="mt-1 text-sm text-neutral-600">{text}</p>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-xs text-neutral-500">{FEE_FOOTNOTE}</p>
      </section>

      <section className="rounded-2xl bg-brand-soft p-6 sm:p-8">
        <h2 className="text-xl font-bold tracking-tight">Own a rental shop?</h2>
        <p className="mt-2 max-w-prose text-neutral-700">
          Put your vehicles on RYDER and get bookings online, with a calendar, walk-in blocks and staff accounts in one
          dashboard. Free for the first 30 days.
        </p>
        <Link href="/business" className={`${BUTTON.primary} mt-4`}>
          Register your shop
        </Link>
      </section>
    </div>
  );
}
