/**
 * Availability rules (RYDER_INSTRUCTIONS.md §8). Pure functions — the database enforces "no overlap"
 * (exclusion constraint); everything else about whether a range may be booked is decided here.
 */
import type { BusinessStatus, VehicleStatus } from "@/server/db/schema";
import type { DayHours } from "@/server/domain/shop/opening-hours";
import { addIstDays, istDateOf, istMinuteOfDay, istWeekday, isOnHalfHour } from "@/lib/time";

const MINUTE_MS = 60_000;

/** §8.1/§8.3: half-open ranges [start, end) conflict when existingStart < newEnd AND newStart < existingEnd. */
export function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/** §8.2: a booking occupies the vehicle until its end plus the shop's buffer. */
export function occupiedUntil(end: Date, bufferMin: number): Date {
  return new Date(end.getTime() + bufferMin * MINUTE_MS);
}

/** Shop states in which vehicles appear in search and can be booked (§8.5). */
const BOOKABLE_SHOP: readonly BusinessStatus[] = ["TRIAL", "ACTIVE", "GRACE"];

export function isShopBookable(status: BusinessStatus): boolean {
  return BOOKABLE_SHOP.includes(status);
}

export type BookingShop = {
  status: BusinessStatus;
  hours: DayHours[];
  /** 2 = today + tomorrow (D-12) */
  bookingWindowDays: number;
  /** When the shop locks if it doesn't pay (end of its trial or paid month + grace); null if not scheduled. */
  lockAt: Date | null;
  /** D-41: the shop closed itself for a while; no pickups before this moment. */
  closedUntil?: Date | null;
};

export type BookingVehicle = { status: VehicleStatus; minDurationHours: number };

export type BookingRejection =
  | "VEHICLE_UNAVAILABLE"
  | "SHOP_UNAVAILABLE"
  | "NOT_ON_HALF_HOUR"
  | "END_NOT_AFTER_START"
  | "PICKUP_IN_PAST"
  | "OUTSIDE_BOOKING_WINDOW"
  | "TOO_SHORT"
  | "PICKUP_OUTSIDE_HOURS"
  | "SHOP_CLOSED_FOR_NOW"
  | "RETURN_OUTSIDE_HOURS"
  | "PAST_LOCK_TIME";

export const REJECTION_MESSAGE: Record<BookingRejection, string> = {
  VEHICLE_UNAVAILABLE: "This vehicle isn't available for booking.",
  SHOP_UNAVAILABLE: "This shop isn't taking bookings right now.",
  NOT_ON_HALF_HOUR: "Pickup and return must be on the hour or half hour (e.g. 10:00 or 10:30).",
  END_NOT_AFTER_START: "Return must be after pickup.",
  PICKUP_IN_PAST: "Pickup time has already passed.",
  OUTSIDE_BOOKING_WINDOW: "Pickup must be today or tomorrow.",
  TOO_SHORT: "This vehicle has a longer minimum rental.",
  PICKUP_OUTSIDE_HOURS: "The shop is closed at the pickup time.",
  SHOP_CLOSED_FOR_NOW: "The shop has closed for a while. Choose a pickup after it reopens.",
  RETURN_OUTSIDE_HOURS: "The shop is closed at the return time.",
  PAST_LOCK_TIME: "This shop can't take bookings for that time.",
};

function hoursFor(hours: DayHours[], weekday: number): DayHours | undefined {
  return hours.find((h) => h.weekday === weekday);
}

/** Pickup needs the shop open: open ≤ time < close. */
function isOpenForPickup(hours: DayHours[], at: Date): boolean {
  const day = hoursFor(hours, istWeekday(at));
  const minute = istMinuteOfDay(at);
  return !!day && day.openMinute <= minute && minute < day.closeMinute;
}

/** Return may be right at closing time: open ≤ time ≤ close (00:00 counts as 24:00 of the day before). */
function isOpenForReturn(hours: DayHours[], at: Date): boolean {
  const minute = istMinuteOfDay(at);
  const day = hoursFor(hours, istWeekday(at));
  if (day && day.openMinute <= minute && minute <= day.closeMinute) return true;
  if (minute === 0) {
    const before = hoursFor(hours, istWeekday(new Date(at.getTime() - MINUTE_MS)));
    return before?.closeMinute === 24 * 60;
  }
  return false;
}

/**
 * Everything in §8.5 except "nothing conflicting occupies the range" (that one is the database's job).
 * Checked on the server for search AND again when creating a hold.
 */
/** D-41: is a pickup at `start` blocked because the shop closed for a while? (Lapses on its own at `closedUntil`.) */
export function isClosedAt(closedUntil: Date | null | undefined, now: Date, start: Date): boolean {
  return !!closedUntil && now.getTime() < closedUntil.getTime() && start.getTime() < closedUntil.getTime();
}

export function checkBookingRequest(
  now: Date,
  start: Date,
  end: Date,
  vehicle: BookingVehicle,
  shop: BookingShop,
): { ok: true; minutes: number } | { ok: false; reason: BookingRejection } {
  const no = (reason: BookingRejection) => ({ ok: false as const, reason });
  if (vehicle.status !== "ACTIVE") return no("VEHICLE_UNAVAILABLE");
  if (!isShopBookable(shop.status)) return no("SHOP_UNAVAILABLE");
  if (!isOnHalfHour(start) || !isOnHalfHour(end)) return no("NOT_ON_HALF_HOUR");
  if (end.getTime() <= start.getTime()) return no("END_NOT_AFTER_START");
  if (start.getTime() <= now.getTime()) return no("PICKUP_IN_PAST");

  const today = istDateOf(now);
  const lastDay = addIstDays(today, shop.bookingWindowDays - 1);
  const pickupDay = istDateOf(start);
  if (pickupDay < today || pickupDay > lastDay) return no("OUTSIDE_BOOKING_WINDOW");

  const minutes = (end.getTime() - start.getTime()) / MINUTE_MS;
  if (minutes < vehicle.minDurationHours * 60) return no("TOO_SHORT");
  if (!isOpenForPickup(shop.hours, start)) return no("PICKUP_OUTSIDE_HOURS");
  if (!isOpenForReturn(shop.hours, end)) return no("RETURN_OUTSIDE_HOURS");
  if (shop.lockAt && end.getTime() > shop.lockAt.getTime()) return no("PAST_LOCK_TIME");
  if (isClosedAt(shop.closedUntil, now, start)) return no("SHOP_CLOSED_FOR_NOW");
  return { ok: true, minutes };
}
