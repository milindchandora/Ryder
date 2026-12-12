/**
 * The booking report behind the PDF export (§12, D-23). Pure: rows and opening hours come in, totals go out.
 *
 * Layout chosen by the owner (2026-12-12): page 1 shows totals, one row per vehicle and status counts; then
 * every vehicle gets its own bookings table with a subtotal.
 *
 * - A booking belongs to the range by its pickup time (IST days, `from` and `to` included).
 * - Listed: every booking that reached the shop. Left out: checkouts still being paid (HOLD) and ones that
 *   expired unpaid (EXPIRED with no answer deadline: a request the shop missed has one, so it stays listed).
 * - Money counts only for bookings the shop serves: CONFIRMED, ACTIVE, COMPLETED. Declined, missed and
 *   cancelled ones are listed with their status; their fee went back to the customer.
 * - Busy = hours of counted bookings ÷ hours the shop was open in the range, per vehicle.
 * - Added 2026-12-12 at the owner's request: a day-by-day part, where each IST day with bookings lists all of
 *   them in pickup order, whatever the vehicle, with a subtotal for the day.
 */
import { istDateOf, type IstDate } from "@/lib/time";
import type { BookingStatus } from "@/server/domain/booking/lifecycle";

export type ReportBooking = {
  id: string;
  vehicleId: string;
  status: BookingStatus;
  startAt: Date;
  endAt: Date;
  hours: number;
  acceptDeadline: Date | null;
  customerName: string | null;
  customerPhone: string;
  rentPaise: number;
  reservationFeePaise: number;
  balancePaise: number;
  waitDiscountPaise: number;
  lateChargeCollectedPaise: number | null;
};

export type ReportVehicle = {
  id: string;
  label: string;
  registrationNumber: string;
  terms: string;
  /** Status ACTIVE (listed for customers). Stats rank only these, plus any vehicle with bookings in the range. */
  active?: boolean;
};

export type Money = { rentPaise: number; feePaise: number; balancePaise: number; latePaise: number };

export type VehicleSection = {
  vehicle: ReportVehicle;
  bookings: ReportBooking[];
  counted: number;
  hours: number;
  /** 0–100, rounded; null when the shop wasn't open at all in the range. */
  busyPercent: number | null;
  money: Money;
};

export type DaySection = {
  date: IstDate;
  /** Every listed booking picked up that day, in pickup order. */
  bookings: ReportBooking[];
  counted: number;
  hours: number;
  money: Money;
};

export type BookingReport = {
  sections: VehicleSection[];
  days: DaySection[];
  listed: number;
  counted: number;
  hours: number;
  busyPercent: number | null;
  money: Money;
  statusCounts: { status: BookingStatus; count: number }[];
};

const COUNTED: readonly BookingStatus[] = ["CONFIRMED", "ACTIVE", "COMPLETED"];

export function isListed(b: Pick<ReportBooking, "status" | "acceptDeadline">): boolean {
  if (b.status === "HOLD") return false;
  if (b.status === "EXPIRED" && !b.acceptDeadline) return false;
  return true;
}

export function counts(b: Pick<ReportBooking, "status">): boolean {
  return COUNTED.includes(b.status);
}

/** What the shop takes for one booking: the fee online, the balance (less any wait discount) and late charge at the shop. */
export function bookingMoney(b: ReportBooking): Money {
  if (!counts(b)) return { rentPaise: 0, feePaise: 0, balancePaise: 0, latePaise: 0 };
  return {
    rentPaise: b.rentPaise,
    feePaise: b.reservationFeePaise,
    balancePaise: b.balancePaise - b.waitDiscountPaise,
    latePaise: b.lateChargeCollectedPaise ?? 0,
  };
}

const add = (a: Money, b: Money): Money => ({
  rentPaise: a.rentPaise + b.rentPaise,
  feePaise: a.feePaise + b.feePaise,
  balancePaise: a.balancePaise + b.balancePaise,
  latePaise: a.latePaise + b.latePaise,
});
const ZERO: Money = { rentPaise: 0, feePaise: 0, balancePaise: 0, latePaise: 0 };

const STATUS_ORDER: BookingStatus[] = ["COMPLETED", "ACTIVE", "CONFIRMED", "PENDING_ACCEPTANCE", "DECLINED", "EXPIRED", "CANCELLED_BY_PLATFORM"];

export function buildBookingReport(input: {
  vehicles: ReportVehicle[];
  bookings: ReportBooking[];
  /** Hours the shop was open over the whole range (from opening hours, per day). */
  openHours: number;
}): BookingReport {
  const listed = input.bookings.filter(isListed).sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  const busy = (hours: number, vehicles: number) =>
    input.openHours > 0 && vehicles > 0 ? Math.min(100, Math.round((hours / (input.openHours * vehicles)) * 100)) : null;

  const sections = input.vehicles.map((vehicle): VehicleSection => {
    const bookings = listed.filter((b) => b.vehicleId === vehicle.id);
    const served = bookings.filter(counts);
    const hours = served.reduce((n, b) => n + b.hours, 0);
    return {
      vehicle,
      bookings,
      counted: served.length,
      hours,
      busyPercent: busy(hours, 1),
      money: bookings.map(bookingMoney).reduce(add, ZERO),
    };
  });
  const hours = sections.reduce((n, s) => n + s.hours, 0);
  const days: DaySection[] = [];
  for (const b of listed) {
    const date = istDateOf(b.startAt);
    let day = days[days.length - 1];
    if (!day || day.date !== date) days.push((day = { date, bookings: [], counted: 0, hours: 0, money: ZERO }));
    day.bookings.push(b);
    if (counts(b)) {
      day.counted += 1;
      day.hours += b.hours;
    }
    day.money = add(day.money, bookingMoney(b));
  }
  return {
    sections,
    days,
    listed: listed.length,
    counted: sections.reduce((n, s) => n + s.counted, 0),
    hours,
    busyPercent: busy(hours, sections.length),
    money: sections.map((s) => s.money).reduce(add, ZERO),
    statusCounts: STATUS_ORDER.map((status) => ({ status, count: listed.filter((b) => b.status === status).length })).filter((s) => s.count > 0),
  };
}

/**
 * Stats page (§14, idea 3 chosen 2026-12-12): vehicles best first, by rent earned, then bookings, then busy.
 * Leaves out vehicles that aren't ACTIVE unless they had bookings in the range.
 */
export function rankVehicles(sections: VehicleSection[]): VehicleSection[] {
  return sections
    .filter((s) => s.vehicle.active !== false || s.bookings.length > 0)
    .sort((a, b) => b.money.rentPaise - a.money.rentPaise || b.counted - a.counted || b.hours - a.hours);
}

/**
 * The vehicle worth a look: the least busy of the ranked ones, when there are at least two and it was busy less
 * than half as much as the shop as a whole. Null when nothing stands out (or nothing was rented at all).
 */
export function leastRented(ranked: VehicleSection[], shopBusyPercent: number | null): VehicleSection | null {
  if (ranked.length < 2 || !shopBusyPercent) return null;
  const last = ranked.reduce((min, s) => ((s.busyPercent ?? 0) < (min.busyPercent ?? 0) ? s : min));
  return (last.busyPercent ?? 0) * 2 < shopBusyPercent ? last : null;
}

/** Hours the shop is open from `fromDay` to `toDay` (inclusive), given minutes open per weekday (0 = Sunday). */
export function openHoursInRange(days: { weekday: number }[], minutesByWeekday: Map<number, number>): number {
  return days.reduce((n, d) => n + (minutesByWeekday.get(d.weekday) ?? 0), 0) / 60;
}

/** The longest range one PDF covers; bigger ranges are split by the owner. TODO(§12): background job for large ranges. */
export const MAX_EXPORT_DAYS = 366;
