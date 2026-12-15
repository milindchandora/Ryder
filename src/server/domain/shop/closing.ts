/**
 * D-41 (changed 2026-12-10): one "Open for bookings" switch.
 * Turning it off stops new bookings until the end of the shop's current opening hours — or, if today's
 * hours are over, until the end of its next opening hours (e.g. tomorrow's). It then turns itself back on,
 * so a forgotten switch never keeps the shop closed for days. Bookings already made stay booked.
 * Pure: no database or framework code.
 */
import { addIstDays, istDateMinuteToUtc, istDateOf, istMinuteOfDay, istWeekday, type IstDate } from "@/lib/time";
import type { DayHours } from "./opening-hours";

const DAYS_AHEAD = 7;

function hoursOn(day: IstDate, hours: DayHours[]) {
  return hours.find((h) => h.weekday === istWeekday(istDateMinuteToUtc(day, 12 * 60)));
}

/** When the switch turns itself back on: the end of the current (or next) opening hours. */
export function closeUntil(now: Date, hours: DayHours[]): Date {
  const today = istDateOf(now);
  const minute = istMinuteOfDay(now);
  for (let d = 0; d <= DAYS_AHEAD; d++) {
    const day = addIstDays(today, d);
    const h = hoursOn(day, hours);
    if (h && (d > 0 || h.closeMinute > minute)) return istDateMinuteToUtc(day, h.closeMinute);
  }
  return new Date(now.getTime() + 24 * 3600_000); // no opening hours at all: one day
}

/** The first opening time at or after `t` — when customers can pick up again after a close. */
export function nextOpeningAfter(t: Date, hours: DayHours[]): Date | null {
  const first = istDateOf(t);
  for (let d = 0; d <= DAYS_AHEAD; d++) {
    const day = addIstDays(first, d);
    const h = hoursOn(day, hours);
    if (!h) continue;
    const open = istDateMinuteToUtc(day, h.openMinute);
    if (open.getTime() >= t.getTime()) return open;
  }
  return null;
}

export function isClosedNow(closedUntil: Date | null, now: Date): closedUntil is Date {
  return !!closedUntil && now.getTime() < closedUntil.getTime();
}

export type OpenStatus = { open: true; closesAt: Date } | { open: false; opensAt: Date | null };

/**
 * The shop page's "Open now · till 21:00" (D-67): open right now and until when, or when it next opens.
 * A shop that switched "Open for bookings" off (D-41) counts as closed until its next opening after that.
 */
export function openStatus(now: Date, hours: DayHours[], closedUntil: Date | null): OpenStatus {
  if (isClosedNow(closedUntil, now)) return { open: false, opensAt: nextOpeningAfter(closedUntil, hours) };
  const today = istDateOf(now);
  const minute = istMinuteOfDay(now);
  const h = hoursOn(today, hours);
  if (h && h.openMinute <= minute && minute < h.closeMinute) return { open: true, closesAt: istDateMinuteToUtc(today, h.closeMinute) };
  return { open: false, opensAt: nextOpeningAfter(now, hours) };
}
