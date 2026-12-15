import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { SiteHeader } from "@/components/site-header";
import { CARD } from "@/components/styles";
import { db } from "@/server/db";
import { listShops } from "@/server/listings/shop";
import { loadSearchContext, type SearchInput } from "@/server/listings/search-context";
import { openStatus } from "@/server/domain/shop/closing";
import { formatDistance, rankShops } from "@/server/domain/shop/location";
import { customerLocation } from "@/server/listings/customer-location";
import { NearMeButton } from "@/components/near-me";
import { formatIstDateTime, formatIstTime, istDateOf, systemClock } from "@/lib/time";
import { formatPaise } from "@/lib/money";

export const metadata = { title: "Shops · RYDER" };

type Props = { searchParams: Promise<SearchInput> };

/** D-69: every shop customers can book, from the "Shops" button in the header. Each opens its own page (D-67). */
export default function ShopsPage(props: Props) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-5 sm:px-6 sm:py-8">
        <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
          <Shops {...props} />
        </Suspense>
      </main>
    </>
  );
}

async function Shops({ searchParams }: Props) {
  const sp = await searchParams;
  await io(); // "open now" depends on the current time
  const now = systemClock();
  const ctx = await loadSearchContext(db, now, sp);
  if (!ctx) return <p>RYDER isn&apos;t live in any city yet.</p>;
  const [all, here] = await Promise.all([listShops(db, ctx.city.id), customerLocation()]);
  // Nearest first when the customer shared their location (D-71); otherwise open shops first.
  const shops = rankShops(all.map((s) => ({ ...s, status: openStatus(now, s.hours, s.closedUntil) })), here);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Shops in {ctx.city.name}</h1>
        <p className="mt-1 text-sm text-neutral-600">
          {shops.length === 0
            ? "No shops are listed yet."
            : `${shops.length} ${shops.length === 1 ? "shop" : "shops"} · open one to see what's free and book`}
        </p>
        {shops.length > 0 && (
          <div className="mt-3">
            <NearMeButton active={here !== null} />
          </div>
        )}
      </div>

      <ul className="space-y-3">
        {shops.map((s) => {
          const status = s.status;
          const opens = !status.open && status.opensAt;
          return (
            <li key={s.id}>
              <Link
                href={`/shops/${s.id}?${ctx.timesQuery}`}
                className={`${CARD} flex items-center gap-3 p-4 transition hover:border-brand hover:shadow-md`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold">{s.name}</p>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${status.open ? "bg-green-100 text-green-800" : "bg-neutral-100 text-neutral-700"}`}
                    >
                      {status.open
                        ? `Open · till ${formatIstTime(status.closesAt)}`
                        : opens
                          ? `Opens ${istDateOf(opens) === istDateOf(now) ? formatIstTime(opens) : formatIstDateTime(opens)}`
                          : "Closed"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm text-neutral-600">
                    {s.distanceKm !== null && <span className="font-semibold text-neutral-800">{formatDistance(s.distanceKm)} · </span>}
                    {s.area}
                  </p>
                  <p className="mt-1 text-sm">
                    {s.vehicles} {s.vehicles === 1 ? "vehicle" : "vehicles"} · from{" "}
                    <span className="font-semibold">{formatPaise(s.fromHourlyPaise)}/h</span>
                  </p>
                </div>
                <span aria-hidden className="text-xl text-brand">›</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
