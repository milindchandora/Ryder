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
import { formatDuration, formatIstDateTime, formatIstTime, systemClock } from "@/lib/time";
import { formatPaise } from "@/lib/money";
import { groupIdenticalVehicles } from "@/server/domain/availability/group";
import { loadSearchContext, type SearchInput } from "@/server/listings/search-context";
import { photoUrl } from "@/server/integrations/storage";
import { listShops } from "@/server/listings/shop";
import { customerLocation } from "@/server/listings/customer-location";
import { openStatus } from "@/server/domain/shop/closing";
import { formatDistance, rankShops } from "@/server/domain/shop/location";
import { resultsByShop, type ResultSort } from "@/server/domain/availability/results-by-shop";
import { NearMeButton } from "@/components/near-me";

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

/** Shops per page; "Show 10 more shops" adds the next ones (D-72). */
const SHOPS_PER_PAGE = 10;
/** Models shown on each shop's card; the rest are on the shop's page. */
const MODELS_PER_SHOP = 4;

async function Results({ searchParams }: Props) {
  const sp = await searchParams;
  await io(); // results depend on the current time: request-time work, never prerendered
  const now = systemClock();
  const ctx = await loadSearchContext(db, now, sp);
  if (!ctx) return <p>RYDER isn&apos;t live in any city yet.</p>;
  const { start, end } = ctx;

  const [found, listed, here] = await Promise.all([
    ctx.searched && end > start ? searchAvailableVehicles(db, now, { cityId: ctx.city.id, start, end, vehicleTypeId: ctx.type }) : [],
    listShops(db, ctx.city.id),
    customerLocation(),
  ]);
  const onlyShop = ctx.shops.find((s) => s.id === sp.shop);
  const maxRupees = BUDGETS.find((b) => String(b) === sp.max);
  // Nearest first when the customer shared their location (D-71); otherwise the cheapest shop first.
  const chosenSort: ResultSort = sp.sort === "low" || !here ? "low" : "near";
  const cards = groupIdenticalVehicles(found)
    .filter((c) => !onlyShop || c.businessId === onlyShop.id)
    .filter((c) => !maxRupees || c.rentPaise <= maxRupees * 100);
  const ranked = rankShops(listed.map((s) => ({ ...s, status: openStatus(now, s.hours, s.closedUntil) })), here);
  const groups = resultsByShop(ranked, cards, chosenSort);
  const shown = Math.min(groups.length, Math.max(SHOPS_PER_PAGE, Math.floor(Number(sp.show) / SHOPS_PER_PAGE) * SHOPS_PER_PAGE || 0));
  const byShopHours = Map.groupBy(ctx.allHours, (h) => h.shop);
  const query = (extra: Record<string, string | undefined>) => {
    const q = new URLSearchParams(ctx.timesQuery);
    for (const [k, v] of Object.entries({ shop: onlyShop?.id, max: maxRupees ? String(maxRupees) : undefined, sort: sp.sort, ...extra }))
      if (v) q.set(k, v);
    return `/search?${q}`;
  };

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
            <div className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-lg font-semibold">
                    {groups.length === 0
                      ? "Nothing free"
                      : `${groups.length} ${groups.length === 1 ? "shop has" : "shops have"} a vehicle free`}
                    {groups.length > shown && <span className="font-normal text-neutral-600"> · showing {shown}</span>}
                  </p>
                  <p className="text-sm text-neutral-600">
                    {formatIstDateTime(start)} → {formatIstDateTime(end)} · {formatDuration(Math.round((end.getTime() - start.getTime()) / 60_000))}
                  </p>
                </div>
                <Filters ctx={ctx} shop={onlyShop?.id} max={maxRupees} sort={chosenSort} canNear={here !== null} />
              </div>
              <NearMeButton active={here !== null} />
              {onlyShop && (
                <p className="text-sm">
                  Only <span className="font-semibold">{onlyShop.name}</span> ·{" "}
                  <Link href={query({ shop: "" })} className="font-semibold text-brand">Show all shops</Link>
                </p>
              )}
            </div>

            {groups.length === 0 ? (
              <div className={`${CARD} p-5 text-sm text-neutral-600`}>
                <p>
                  {found.length > 0
                    ? "Nothing matches these filters. Try a higher budget."
                    : "Nothing is free for these times. Pickup and return must both be while the shop is open, the pickup must be today or tomorrow, and each vehicle has a minimum number of hours."}
                </p>
                {found.length === 0 && byShopHours.size > 0 && (
                  <ul className="mt-3 space-y-1">
                    {[...byShopHours].map(([name, h]) => (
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
                <ul className="grid gap-4 md:grid-cols-2">
                  {groups.slice(0, shown).map(({ shop, cards: models, free }) => {
                    const shopHref = `/shops/${shop.id}?${ctx.timesQuery}`;
                    return (
                      <li key={shop.id} className={`${CARD} flex flex-col p-4`}>
                        <Link href={shopHref} className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-bold leading-tight">{shop.name}</p>
                            <p className="mt-0.5 text-sm text-neutral-600">
                              {shop.area}
                              {shop.distanceKm !== null && ` · ${formatDistance(shop.distanceKm)}`}
                              {" · "}
                              {shop.status.open ? `open till ${formatIstTime(shop.status.closesAt)}` : "closed now"}
                            </p>
                          </div>
                          <span className="shrink-0 rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">{free} free</span>
                        </Link>
                        <ul className="mt-3 grid grid-cols-2 gap-2">
                          {models.slice(0, MODELS_PER_SHOP).map((c) => (
                            <li key={c.vehicleIds[0]}>
                              <Link
                                href={`/vehicles/${c.vehicleIds[0]}?${ctx.timesQuery}`}
                                className="block rounded-xl border border-neutral-200 p-1.5 transition hover:border-brand"
                              >
                                <div className="relative">
                                  {c.photoKey ? (
                                    // Photos are uploaded already shrunk (D-34).
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={photoUrl(c.photoKey)} alt={`${c.brand} ${c.model}`} className="aspect-[4/3] w-full rounded-lg object-cover" loading="lazy" />
                                  ) : (
                                    <div className="grid aspect-[4/3] w-full place-items-center rounded-lg bg-brand-soft text-xs text-neutral-500">{c.typeName}</div>
                                  )}
                                  {c.vehicleIds.length > 1 && (
                                    <span className="absolute left-1.5 top-1.5 rounded-full bg-background/95 px-1.5 py-0.5 text-[11px] font-semibold text-green-700">
                                      {c.vehicleIds.length} free
                                    </span>
                                  )}
                                </div>
                                <p className="mt-1.5 truncate px-0.5 text-sm font-semibold">{c.model}</p>
                                <p className="truncate px-0.5 text-xs text-neutral-600">
                                  <span className="font-semibold text-foreground">{formatPaise(c.rentPaise)}</span> · {formatPaise(c.hourlyPricePaise)}/h
                                </p>
                              </Link>
                            </li>
                          ))}
                        </ul>
                        <Link href={shopHref} className="mt-3 text-center text-sm font-semibold text-brand">
                          {models.length > MODELS_PER_SHOP ? `See all ${models.length} models →` : "Open the shop →"}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                {groups.length > shown && (
                  <Link
                    href={query({ show: String(shown + SHOPS_PER_PAGE) })}
                    scroll={false}
                    className="block rounded-xl border border-brand p-3 text-center text-sm font-semibold text-brand hover:bg-brand-soft"
                  >
                    Show {Math.min(SHOPS_PER_PAGE, groups.length - shown)} more {groups.length - shown === 1 ? "shop" : "shops"}
                  </Link>
                )}
                <p className="text-xs text-neutral-500">
                  Prices are the total rent for your times. Reserve any vehicle by paying only its reservation fee* online; the rest is paid at the shop.
                  <br />
                  {FEE_FOOTNOTE}
                </p>
              </>
            )}
          </>
        ))}
    </div>
  );
}

/** Budget and order. A GET form that keeps the chosen times (and the shop, if one was chosen), so it works without JavaScript. */
function Filters({
  ctx,
  shop,
  max,
  sort,
  canNear,
}: {
  ctx: NonNullable<Awaited<ReturnType<typeof loadSearchContext>>>;
  shop?: string;
  max?: number;
  sort: ResultSort;
  canNear: boolean;
}) {
  return (
    <form action="/search" method="get" className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
      {[...ctx.timesQuery].map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {shop && <input type="hidden" name="shop" value={shop} />}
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
          {canNear && <option value="near">Nearest first</option>}
          <option value="low">Lowest price</option>
        </select>
      </label>
      <button type="submit" className={`${BUTTON.secondary} py-2`}>Apply</button>
    </form>
  );
}
