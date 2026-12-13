/**
 * Loads one shop's bookings for a date range and builds the report (§12, D-23). Works in every shop state,
 * LOCKED included (D-22): it only reads.
 */
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { addIstDays, istDateHourToUtc, istWeekday, isIstDate, type IstDate } from "@/lib/time";
import { formatPaise } from "@/lib/money";
import { bookings, businesses, openingHours, users, vehicles } from "@/server/db/schema";
import { buildBookingReport, isListed, MAX_EXPORT_DAYS, openHoursInRange, type BookingReport } from "@/server/domain/export/report";
import type { DbOrTx } from "@/server/bookings/core";

export type ExportRange = { from: IstDate; to: IstDate };

/** Checks a range from the form or URL: real dates, from ≤ to, at most MAX_EXPORT_DAYS days. */
export function parseExportRange(from: unknown, to: unknown): { ok: true; range: ExportRange } | { ok: false; error: string } {
  if (typeof from !== "string" || typeof to !== "string" || !isIstDate(from) || !isIstDate(to)) {
    return { ok: false, error: "Choose a start and end date." };
  }
  if (from > to) return { ok: false, error: "The end date must be on or after the start date." };
  if (daysIn({ from, to }).length > MAX_EXPORT_DAYS) return { ok: false, error: `Choose at most 3 months (${MAX_EXPORT_DAYS} days) at a time.` };
  return { ok: true, range: { from, to } };
}

function daysIn(range: ExportRange): IstDate[] {
  const days: IstDate[] = [];
  for (let d = range.from; d <= range.to && days.length <= MAX_EXPORT_DAYS; d = addIstDays(d, 1)) days.push(d);
  return days;
}

const bounds = (range: ExportRange) => ({ start: istDateHourToUtc(range.from, 0), end: istDateHourToUtc(range.to, 24) });

async function loadBookings(db: DbOrTx, businessId: string, range: ExportRange) {
  const { start, end } = bounds(range);
  return db
    .select({
      id: bookings.id,
      vehicleId: bookings.vehicleId,
      status: bookings.status,
      startAt: bookings.startAt,
      endAt: bookings.endAt,
      minutes: bookings.minutes,
      acceptDeadline: bookings.acceptDeadline,
      customerName: users.name,
      customerPhone: users.phone,
      rentPaise: bookings.rentPaise,
      reservationFeePaise: bookings.reservationFeePaise,
      balancePaise: bookings.balancePaise,
      waitDiscountPaise: bookings.waitDiscountPaise,
      lateChargeCollectedPaise: bookings.lateChargeCollectedPaise,
    })
    .from(bookings)
    .innerJoin(users, eq(users.id, bookings.customerId))
    .where(and(eq(bookings.businessId, businessId), gte(bookings.startAt, start), lt(bookings.startAt, end)))
    .orderBy(asc(bookings.startAt));
}

/** How many bookings the PDF for this range would list (the download screen's preview line). */
export async function countExportBookings(db: DbOrTx, businessId: string, range: ExportRange): Promise<number> {
  return (await loadBookings(db, businessId, range)).filter(isListed).length;
}

export type ShopReport = {
  shopName: string;
  range: ExportRange;
  report: BookingReport;
  /** Opening hours per weekday (0 = Sunday) for the day-by-day headings, e.g. "08:00–21:00"; missing = closed. */
  hoursByWeekday: Record<number, string>;
};

const hhmm = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

export async function loadShopReport(db: DbOrTx, businessId: string, range: ExportRange): Promise<ShopReport> {
  const [shop] = await db.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, businessId)).limit(1);
  const fleet = await db
    .select()
    .from(vehicles)
    .where(eq(vehicles.businessId, businessId))
    .orderBy(asc(vehicles.brand), asc(vehicles.model), asc(vehicles.registrationNumber));
  const hours = await db.select().from(openingHours).where(eq(openingHours.businessId, businessId));
  const minutes = new Map(hours.map((h) => [h.weekday, h.closeMinute - h.openMinute]));
  const days = daysIn(range).map((d) => ({ weekday: istWeekday(istDateHourToUtc(d, 12)) }));

  return {
    shopName: shop?.name ?? "",
    range,
    // 1440 is midnight at the end of the day (D-41), written 00:00 like everywhere else.
    hoursByWeekday: Object.fromEntries(hours.map((h) => [h.weekday, `${hhmm(h.openMinute)}–${hhmm(h.closeMinute % 1440)}`])),
    report: buildBookingReport({
      vehicles: fleet.map((v) => ({
        id: v.id,
        label: `${v.brand} ${v.model}`,
        registrationNumber: v.registrationNumber,
        active: v.status === "ACTIVE",
        terms: [
          `${formatPaise(v.hourlyPricePaise)}/h`,
          `${formatPaise(v.dayPricePaise)} per 24 h`,
          `fee ${formatPaise(v.reservationFeePaise)}`,
          v.depositKind === "DOCUMENT" ? `deposit: ${v.depositDocument ?? "document"}` : `deposit ${formatPaise(v.securityDepositPaise)}`,
          `min ${v.minDurationHours} h`,
        ].join(" · "),
      })),
      bookings: await loadBookings(db, businessId, range),
      openHours: openHoursInRange(days, minutes),
    }),
  };
}
