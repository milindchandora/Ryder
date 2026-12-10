import { Suspense } from "react";
import { io } from "next/cache";
import { and, asc, eq, inArray } from "drizzle-orm";
import { SiteHeader } from "@/components/site-header";
import { ActionForm } from "@/components/action-form";
import { FeeBreakdown } from "@/components/fee-breakdown";
import { inputClass } from "@/components/fields";
import { BUTTON } from "@/components/styles";
import { db } from "@/server/db";
import { branches, businessSettings, businesses, cities, openingHours, vehicleTypes } from "@/server/db/schema";
import { summarizeHours, type DayHours } from "@/server/domain/shop/opening-hours";
import { searchAvailableVehicles } from "@/server/availability/search";
import { addIstDays, formatIstDate, formatIstDateTime, istDateHourToUtc, istDateOf, isIstDate, systemClock } from "@/lib/time";
import { suggestSearchTimes } from "@/server/domain/availability/suggest";
import { formatPaise } from "@/lib/money";
import { reserveAction } from "@/app/checkout/actions";
import { groupIdenticalVehicles } from "@/server/domain/availability/group";

export const metadata = { title: "Find a vehicle · RYDER" };

type Search = { day?: string; from?: string; until?: string; to?: string; type?: string };
type Props = { searchParams: Promise<Search> };

export default function SearchPage(props: Props) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
        <h1 className="text-2xl font-semibold">Find a bike or scooter</h1>
        <Suspense fallback={<p className="mt-6 text-neutral-500">Loading…</p>}>
          <Results {...props} />
        </Suspense>
      </main>
    </>
  );
}

const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;
const toHour = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 24 ? n : fallback;
};

async function Results({ searchParams }: Props) {
  const sp = await searchParams;
  await io(); // results depend on the current time: request-time work, never prerendered
  const now = systemClock();
  const today = istDateOf(now);
  const tomorrow = addIstDays(today, 1);
  const [city] = await db.select().from(cities).where(eq(cities.isActive, true)).orderBy(asc(cities.name)).limit(1);
  const types = await db.select().from(vehicleTypes).where(eq(vehicleTypes.isEnabled, true)).orderBy(asc(vehicleTypes.name));
  if (!city) return <p className="mt-6">RYDER isn&apos;t live in any city yet.</p>;

  // Opening hours of every shop customers can book in this city, so suggestions land when shops are open.
  const shopHours = await db
    .select({ shop: businesses.name, closedUntil: businessSettings.closedUntil, weekday: openingHours.weekday, openMinute: openingHours.openMinute, closeMinute: openingHours.closeMinute })
    .from(openingHours)
    .innerJoin(businesses, eq(businesses.id, openingHours.businessId))
    .innerJoin(branches, eq(branches.businessId, businesses.id))
    .innerJoin(businessSettings, eq(businessSettings.businessId, businesses.id))
    .where(and(eq(branches.cityId, city.id), inArray(businesses.status, ["TRIAL", "ACTIVE", "GRACE"])));
  const allHours = shopHours.map((h) => ({ ...h, weekday: h.weekday as DayHours["weekday"] }));

  const chosenFrom = toHour(sp.from, -1);
  const suggested = suggestSearchTimes(now, sp.day, chosenFrom >= 0 && chosenFrom <= 23 ? chosenFrom : undefined, allHours);
  const { day, from } = suggested;
  const until = sp.until && isIstDate(sp.until) && sp.until >= day && sp.until <= addIstDays(day, 6) ? sp.until : suggested.until;
  const to = sp.until === until ? toHour(sp.to, suggested.to) : suggested.to;

  const start = istDateHourToUtc(day, from);
  const end = istDateHourToUtc(until, to);
  const searched = sp.day !== undefined;
  const results = searched && end > start ? await searchAvailableVehicles(db, now, { cityId: city.id, start, end, vehicleTypeId: types.find((t) => t.id === sp.type)?.id }) : [];
  const query = new URLSearchParams({ day, from: String(from), until, to: String(to), ...(sp.type ? { type: sp.type } : {}) });

  const hours = Array.from({ length: 24 }, (_, h) => h);
  const byShop = Map.groupBy(allHours, (h) => h.shop);
  return (
    <>
      <form className="mt-4 grid gap-3 rounded-xl border border-neutral-200 p-4 sm:grid-cols-5" method="get">
        <label className="text-sm">Pickup day
          <select name="day" defaultValue={day} className={inputClass}>
            <option value={today}>Today ({formatIstDate(istDateHourToUtc(today, 12))})</option>
            <option value={tomorrow}>Tomorrow ({formatIstDate(istDateHourToUtc(tomorrow, 12))})</option>
          </select>
        </label>
        <label className="text-sm">Pickup time
          <select name="from" defaultValue={from} className={inputClass}>
            {hours.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
        </label>
        <label className="text-sm">Return day
          <select name="until" defaultValue={until} className={inputClass}>
            {Array.from({ length: 7 }, (_, i) => addIstDays(day, i)).map((d) => (
              <option key={d} value={d}>{formatIstDate(istDateHourToUtc(d, 12))}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">Return time
          <select name="to" defaultValue={to} className={inputClass}>
            {hours.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
        </label>
        <label className="text-sm">Type
          <select name="type" defaultValue={sp.type ?? ""} className={inputClass}>
            <option value="">All</option>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <button type="submit" className={`${BUTTON.primary} sm:col-span-5`}>Search {city.name}</button>
      </form>

      {searched && (
        end <= start ? (
          <p className="mt-6 text-sm text-red-600">The return must be after the pickup.</p>
        ) : results.length === 0 ? (
          <div className="mt-6 text-sm text-neutral-600">
            <p>
              Nothing free for these times. Pickup and return must both be while the shop is open, the pickup must be today or
              tomorrow, and each vehicle has a minimum number of hours.
            </p>
            {byShop.size > 0 && (
              <ul className="mt-2 list-disc pl-5">
                {[...byShop].map(([shop, h]) => (
                  <li key={shop}>
                    {shop}: open {summarizeHours(h)}
                    {h[0].closedUntil && h[0].closedUntil > now && ` · closed for a while, reopens ${formatIstDateTime(h[0].closedUntil)}`}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <ul className="mt-6 grid gap-4 md:grid-cols-2">
            {groupIdenticalVehicles(results).map((r) => (
              <li key={r.vehicleIds[0]} className="rounded-xl border border-neutral-200 p-4">
                <p className="font-semibold">
                  {r.brand} {r.model}
                  {r.vehicleIds.length > 1 && (
                    <span className="ml-2 rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-800">{r.vehicleIds.length} available</span>
                  )}
                </p>
                <p className="text-sm text-neutral-600">{r.typeName} · {r.shopName}, {r.area} · {r.hours} h</p>
                <div className="mt-3">
                  <FeeBreakdown rentPaise={r.rentPaise} reservationFeePaise={r.reservationFeePaise} deposit={r} />
                </div>
                {r.latePerQuarterPaise !== null && (
                  <p className="mt-2 text-xs text-neutral-600">Late return: {formatPaise(r.latePerQuarterPaise)} for every 15 minutes late.</p>
                )}
                <ActionForm
                  action={reserveAction.bind(null, r.vehicleIds, start.toISOString(), end.toISOString(), `/search?${query}`)}
                  submitLabel={`Reserve — pay ${formatPaise(r.reservationFeePaise)}*`}
                  pendingLabel="Reserving…"
                  className="mt-3 space-y-3"
                >
                  {r.choices.length > 1 && (
                    <label className="block text-sm">
                      Which one?
                      <select name="vehicle" defaultValue="any" className={inputClass}>
                        <option value="any">Any free one</option>
                        {r.choices.map((c) => (
                          <option key={c.vehicleId} value={c.vehicleId}>
                            {c.registrationNumber}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </ActionForm>
              </li>
            ))}
          </ul>
        )
      )}
    </>
  );
}
