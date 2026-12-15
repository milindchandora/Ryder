/**
 * Reads the customer's chosen times from the URL the same way on the results page and the vehicle page:
 * pickup today or tomorrow (D-12), on the hour or half hour (D-61), return up to 6 days after pickup. Times the customer
 * didn't choose are suggested inside shops' opening hours. The server re-checks every rule on reserve (§17).
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/server/db";
import { branches, businessSettings, businesses, cities, openingHours, vehicleTypes } from "@/server/db/schema";
import { formatMinutes, type DayHours } from "@/server/domain/shop/opening-hours";
import { suggestSearchTimes } from "@/server/domain/availability/suggest";
import { addIstDays, BOOKING_STEP_MIN, istDateMinuteToUtc, istDateOf, isIstDate } from "@/lib/time";

export type SearchInput = { day?: string; from?: string; until?: string; to?: string; type?: string; shop?: string; max?: string; sort?: string; show?: string };

/** The longest rental the search form offers: return up to this many days after the pickup day. */
export const MAX_RETURN_DAYS = 6;

/**
 * A time from the URL as minutes of the day: `10:30` (half hours, D-61), or a bare hour `10` from links made
 * before half hours. Anything else → `fallback`.
 */
export function parseTimeParam(v: string | undefined, fallback: number): number {
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(v ?? "");
  if (!m) return fallback;
  const minute = Number(m[1]) * 60 + Number(m[2] ?? 0);
  return minute % BOOKING_STEP_MIN === 0 && minute < 24 * 60 ? minute : fallback;
}

export async function loadSearchContext(db: Db, now: Date, sp: SearchInput) {
  const today = istDateOf(now);
  const tomorrow = addIstDays(today, 1);
  const [city] = await db.select().from(cities).where(eq(cities.isActive, true)).orderBy(asc(cities.name)).limit(1);
  const types = await db.select().from(vehicleTypes).where(eq(vehicleTypes.isEnabled, true)).orderBy(asc(vehicleTypes.name));
  if (!city) return null;

  // Opening hours of every shop customers can book in this city, so suggestions land when shops are open.
  const shopHours = await db
    .select({
      businessId: businesses.id,
      shop: businesses.name,
      closedUntil: businessSettings.closedUntil,
      weekday: openingHours.weekday,
      openMinute: openingHours.openMinute,
      closeMinute: openingHours.closeMinute,
    })
    .from(openingHours)
    .innerJoin(businesses, eq(businesses.id, openingHours.businessId))
    .innerJoin(branches, eq(branches.businessId, businesses.id))
    .innerJoin(businessSettings, eq(businessSettings.businessId, businesses.id))
    .where(and(eq(branches.cityId, city.id), inArray(businesses.status, ["TRIAL", "ACTIVE", "GRACE"])));
  const allHours = shopHours.map((h) => ({ ...h, weekday: h.weekday as DayHours["weekday"] }));

  const chosenFrom = parseTimeParam(sp.from, -1);
  const suggested = suggestSearchTimes(now, sp.day, chosenFrom >= 0 ? chosenFrom : undefined, allHours);
  const { day, from } = suggested;
  const until =
    sp.until && isIstDate(sp.until) && sp.until >= day && sp.until <= addIstDays(day, MAX_RETURN_DAYS) ? sp.until : suggested.until;
  const to = sp.until === until ? parseTimeParam(sp.to, suggested.to) : suggested.to;
  const start = istDateMinuteToUtc(day, from);
  const end = istDateMinuteToUtc(until, to);
  const type = types.find((t) => t.id === sp.type)?.id;

  /** The times (and type) as URL parameters, to carry them from results to a vehicle and back. */
  const timesQuery = new URLSearchParams({ day, from: formatMinutes(from), until, to: formatMinutes(to), ...(type ? { type } : {}) });
  const shops = [...new Map(allHours.map((h) => [h.businessId, h.shop])).entries()].map(([id, name]) => ({ id, name }));

  return { city, types, allHours, shops, today, tomorrow, day, from, until, to, start, end, type, timesQuery, searched: sp.day !== undefined };
}

export type SearchContext = NonNullable<Awaited<ReturnType<typeof loadSearchContext>>>;
