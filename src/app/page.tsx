import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { SearchForm } from "@/components/search-form";
import { FEE_FOOTNOTE } from "@/components/fee-breakdown";
import { BUTTON, CARD } from "@/components/styles";
import { loadSearchContext } from "@/server/listings/search-context";
import { formatIstTime, systemClock } from "@/lib/time";
import { formatPaise } from "@/lib/money";
import { listShops, shopShowcase } from "@/server/listings/shop";
import { openStatus } from "@/server/domain/shop/closing";
import { formatDistance, rankShops } from "@/server/domain/shop/location";
import { customerLocation } from "@/server/listings/customer-location";
import { NearMeButton } from "@/components/near-me";
import { photoUrl } from "@/server/integrations/storage";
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

/** How many shops get a swipe row on the home page; the rest are one tap away on the Shops list (D-70). */
const HOME_SHOPS = 10;
/** Models shown in each shop's row. */
const MODELS_PER_ROW = 8;

async function CustomerHome() {
  await io(); // the suggested pickup time and "open now" depend on the current time
  const now = systemClock();
  const ctx = await loadSearchContext(db, now, {});
  const [allShops, here] = await Promise.all([ctx ? listShops(db, ctx.city.id) : [], customerLocation()]);
  // Nearest first when the customer shared their location, else open shops and bigger choice first (D-71).
  const shops = rankShops(
    allShops.map((s) => ({ ...s, status: openStatus(now, s.hours, s.closedUntil) })),
    here,
  ).slice(0, HOME_SHOPS);
  const showcase = await shopShowcase(db, shops.map((s) => s.id), MODELS_PER_ROW);

  return (
    <div className="space-y-10 sm:space-y-14">
      <section className="space-y-5">
        <div className="max-w-2xl">
          <p className="text-sm font-semibold uppercase tracking-wider text-brand">{ctx ? `Now in ${ctx.city.name}` : "Coming soon"}</p>
          <h1 className="mt-2 text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl">Every rental shop near you, in one app</h1>
          <p className="mt-3 text-base text-neutral-600 sm:text-lg">
            Compare prices from local shops and book any vehicle by paying only its reservation fee online. Pay the rest at the shop.
          </p>
        </div>
        {ctx && (
          <div className={`${CARD} p-4 shadow-sm sm:p-5`}>
            <SearchForm ctx={ctx} />
          </div>
        )}
      </section>

      {shops.length > 0 && (
        <section className="space-y-6">
          <NearMeButton active={here !== null} />
          {shops.map((s) => {
            const models = showcase.get(s.id) ?? [];
            return (
              <div key={s.id}>
                <div className="flex items-baseline justify-between gap-3">
                  <Link href={`/shops/${s.id}`} className="min-w-0">
                    <span className="font-bold">{s.name}</span>{" "}
                    <span className="text-sm text-neutral-600">
                      {s.distanceKm !== null && `${formatDistance(s.distanceKm)} · `}
                      {s.area} · {s.status.open ? `open till ${formatIstTime(s.status.closesAt)}` : "closed now"}
                    </span>
                  </Link>
                  <Link href={`/shops/${s.id}`} className="shrink-0 text-sm font-semibold text-brand">
                    All {s.vehicles} →
                  </Link>
                </div>
                {/* A row to swipe sideways on phones (D-70). */}
                <ul className="-mx-4 mt-2 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
                  {models.map((m) => (
                    <li key={m.vehicleId} className="w-36 shrink-0 snap-start">
                      <Link href={`/vehicles/${m.vehicleId}`} className={`${CARD} block p-2 transition hover:border-brand`}>
                        {m.photoKey ? (
                          // Photos are uploaded already shrunk (D-34).
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={photoUrl(m.photoKey)} alt={`${m.brand} ${m.model}`} className="aspect-[4/3] w-full rounded-lg object-cover" loading="lazy" />
                        ) : (
                          <div className="grid aspect-[4/3] w-full place-items-center rounded-lg bg-brand-soft text-xs text-neutral-500">{m.typeName}</div>
                        )}
                        <p className="mt-1.5 truncate text-sm font-semibold">{m.model}</p>
                        <p className="truncate text-xs text-neutral-600">
                          {m.brand} · {formatPaise(m.hourlyPricePaise)}/h
                        </p>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          {allShops.length > shops.length && (
            <Link href="/shops" className={`${BUTTON.secondary} w-full`}>
              See all {allShops.length} shops →
            </Link>
          )}
        </section>
      )}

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
