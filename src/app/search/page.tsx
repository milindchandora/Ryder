import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { SiteHeader } from "@/components/site-header";
import { SearchForm } from "@/components/search-form";
import { FEE_FOOTNOTE } from "@/components/fee-breakdown";
import { inputClass } from "@/components/fields";
import { BUTTON, CARD } from "@/components/styles";
import { db } from "@/server/db";
import { summarizeHours } from "@/server/domain/shop/opening-hours";
import { searchAvailableVehicles } from "@/server/availability/search";
import { formatDuration, formatIstDateTime, systemClock } from "@/lib/time";
import { formatPaise } from "@/lib/money";
import { groupIdenticalVehicles } from "@/server/domain/availability/group";
import { loadSearchContext, type SearchInput } from "@/server/listings/search-context";
import { photoUrl } from "@/server/integrations/storage";

export const metadata = { title: "Find a vehicle · RYDER" };

type Props = { searchParams: Promise<SearchInput> };

/** Budget choices for the "total rent up to" filter, in rupees. A display aid only, not a business rule. */
const BUDGETS = [200, 500, 1000, 2000, 5000];

export default function SearchPage(props: Props) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
          <Results {...props} />
        </Suspense>
      </main>
    </>
  );
}

async function Results({ searchParams }: Props) {
  const sp = await searchParams;
  await io(); // results depend on the current time: request-time work, never prerendered
  const now = systemClock();
  const ctx = await loadSearchContext(db, now, sp);
  if (!ctx) return <p>RYDER isn&apos;t live in any city yet.</p>;
  const { start, end } = ctx;

  const found =
    ctx.searched && end > start
      ? await searchAvailableVehicles(db, now, { cityId: ctx.city.id, start, end, vehicleTypeId: ctx.type })
      : [];
  const shop = ctx.shops.find((s) => s.id === sp.shop)?.id;
  const maxRupees = BUDGETS.find((b) => String(b) === sp.max);
  const sort = sp.sort === "high" ? "high" : "low";
  const cards = groupIdenticalVehicles(found)
    .filter((c) => !shop || c.businessId === shop)
    .filter((c) => !maxRupees || c.rentPaise <= maxRupees * 100)
    .sort((a, b) => (sort === "low" ? a.rentPaise - b.rentPaise : b.rentPaise - a.rentPaise));
  const byShop = Map.groupBy(ctx.allHours, (h) => h.shop);
  const hours = Math.round((end.getTime() - start.getTime()) / 3_600_000);

  return (
    <div className="space-y-6">
      <section className={`${CARD} p-4 sm:p-5`}>
        <h1 className="mb-4 text-xl font-bold tracking-tight sm:text-2xl">Find a vehicle in {ctx.city.name}</h1>
        <SearchForm ctx={ctx} />
      </section>

      {ctx.searched &&
        (end <= start ? (
          <p className="text-sm text-red-600">The return must be after the pickup.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-lg font-semibold">
                  {cards.length === 0 ? "Nothing free" : `${cards.length} ${cards.length === 1 ? "choice" : "choices"}`}
                </p>
                <p className="text-sm text-neutral-600">
                  {formatIstDateTime(start)} → {formatIstDateTime(end)} · {hours} h
                </p>
              </div>
              <Filters ctx={ctx} shop={shop} max={maxRupees} sort={sort} />
            </div>

            {cards.length === 0 ? (
              <div className={`${CARD} p-5 text-sm text-neutral-600`}>
                <p>
                  {found.length > 0
                    ? "Nothing matches these filters. Try another shop or a higher budget."
                    : "Nothing is free for these times. Pickup and return must both be while the shop is open, the pickup must be today or tomorrow, and each vehicle has a minimum number of hours."}
                </p>
                {found.length === 0 && byShop.size > 0 && (
                  <ul className="mt-3 space-y-1">
                    {[...byShop].map(([name, h]) => (
                      <li key={name}>
                        <span className="font-medium text-neutral-800">{name}</span>: open {summarizeHours(h)}
                        {h[0].closedUntil && h[0].closedUntil > now && ` · not taking bookings until ${formatIstDateTime(h[0].closedUntil)}`}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <>
                <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {cards.map((c) => (
                    <li key={c.vehicleIds[0]}>
                      <Link
                        href={`/vehicles/${c.vehicleIds[0]}?${ctx.timesQuery}`}
                        className={`${CARD} group flex h-full flex-col overflow-hidden transition hover:border-brand hover:shadow-md`}
                      >
                        <div className="relative aspect-[4/3] bg-neutral-100">
                          {c.photoKey ? (
                            // Photos are uploaded already shrunk (D-34); a plain <img> keeps them simple to serve.
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={photoUrl(c.photoKey)} alt={`${c.brand} ${c.model}`} className="size-full object-cover" loading="lazy" />
                          ) : (
                            <div className="grid size-full place-items-center text-sm text-neutral-500">No photo yet</div>
                          )}
                          {c.vehicleIds.length > 1 && (
                            <span className="absolute left-3 top-3 rounded-full bg-background/95 px-2.5 py-1 text-xs font-semibold text-green-700 shadow-sm">
                              {c.vehicleIds.length} available
                            </span>
                          )}
                        </div>
                        <div className="flex flex-1 flex-col gap-3 p-4">
                          <div>
                            <p className="font-semibold leading-tight">{c.brand} {c.model}</p>
                            <p className="mt-0.5 text-sm text-neutral-600">{c.typeName} · {c.shopName}, {c.area}</p>
                          </div>
                          <div className="flex items-baseline justify-between gap-2">
                            <p>
                              <span className="text-xl font-bold">{formatPaise(c.rentPaise)}</span>
                              <span className="text-sm text-neutral-600"> for {formatDuration(c.minutes)}</span>
                            </p>
                            <p className="text-xs text-neutral-500">{formatPaise(c.hourlyPricePaise)}/h</p>
                          </div>
                          <p className="mt-auto rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand">
                            Reserve now for <span className="font-semibold">{formatPaise(c.reservationFeePaise)}*</span>, the rest at the shop
                          </p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-neutral-500">{FEE_FOOTNOTE}</p>
              </>
            )}
          </>
        ))}
    </div>
  );
}

/** Shop, budget and order. A GET form that keeps the chosen times, so it works without JavaScript. */
function Filters({
  ctx,
  shop,
  max,
  sort,
}: {
  ctx: NonNullable<Awaited<ReturnType<typeof loadSearchContext>>>;
  shop?: string;
  max?: number;
  sort: "low" | "high";
}) {
  return (
    <form action="/search" method="get" className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
      {[...ctx.timesQuery].map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {ctx.shops.length > 1 && (
        <label className="min-w-0 flex-1 text-xs font-medium text-neutral-600 sm:flex-none">
          Shop
          <select name="shop" defaultValue={shop ?? ""} className={`${inputClass} mt-1 py-1.5 text-sm`}>
            <option value="">All shops</option>
            {ctx.shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      )}
      <label className="min-w-0 flex-1 text-xs font-medium text-neutral-600 sm:flex-none">
        Total rent
        <select name="max" defaultValue={max ? String(max) : ""} className={`${inputClass} mt-1 py-1.5 text-sm`}>
          <option value="">Any</option>
          {BUDGETS.map((b) => <option key={b} value={b}>Up to {formatPaise(b * 100)}</option>)}
        </select>
      </label>
      <label className="min-w-0 flex-1 text-xs font-medium text-neutral-600 sm:flex-none">
        Order
        <select name="sort" defaultValue={sort} className={`${inputClass} mt-1 py-1.5 text-sm`}>
          <option value="low">Lowest price</option>
          <option value="high">Highest price</option>
        </select>
      </label>
      <button type="submit" className={`${BUTTON.secondary} py-2`}>Apply</button>
    </form>
  );
}
