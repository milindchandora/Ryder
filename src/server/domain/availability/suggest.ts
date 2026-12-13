/**
 * Default times for the search form: pickup at the next whole hour, return a few hours later (times in
 * minutes of the day; customers may also pick half hours, D-61).
 * Worked out as real moments, so late at night they roll over to the next date
 * (e.g. at 23:10 → pickup 00:00 tomorrow, return 03:00 tomorrow).
 */
import { addIstDays, istDateHourToUtc, istDateMinuteToUtc, istDateOf, istMinuteOfDay, istWeekday, type IstDate } from "@/lib/time";
import type { DayHours } from "@/server/domain/shop/opening-hours";

export const SUGGESTED_RENTAL_HOURS = 3;
const HOUR = 3600_000;
/** Pickup and return times step by half an hour (D-61). */
const STEP = 30;

/** All times are minutes after IST midnight on their date (0–1410, in steps of 30). */
export type SuggestedTimes = { day: IstDate; from: number; until: IstDate; to: number };

const split = (d: Date) => ({ date: istDateOf(d), minute: istMinuteOfDay(d) });

/** Next whole hour after `now`, as IST date + minute of the day. */
export function suggestPickup(now: Date) {
  const thisHour = istDateMinuteToUtc(istDateOf(now), Math.floor(istMinuteOfDay(now) / 60) * 60);
  return split(new Date(thisHour.getTime() + HOUR));
}

/** Return suggestion for a chosen pickup: `hours` later, on whatever date that lands. */
export function suggestReturn(day: IstDate, from: number, hours = SUGGESTED_RENTAL_HOURS) {
  return split(new Date(istDateMinuteToUtc(day, from).getTime() + hours * HOUR));
}

/**
 * The earliest half hour on `date`, not before `fromMinute`, at which at least one shop is open and still
 * has room for `minHours` before closing. `hours` = opening hours of every shop in the city.
 */
export function firstOpenMinute(date: IstDate, fromMinute: number, hours: DayHours[], minHours = 1): number | null {
  const weekday = istWeekday(istDateHourToUtc(date, 12));
  const today = hours.filter((h) => h.weekday === weekday);
  for (let m = Math.ceil(Math.max(0, fromMinute) / STEP) * STEP; m < 24 * 60; m += STEP) {
    if (today.some((d) => d.openMinute <= m && m + minHours * 60 <= d.closeMinute)) return m;
  }
  return null;
}

/** Latest closing time (on a half hour) among shops open at `minute` on `date`. */
function latestClose(date: IstDate, minute: number, hours: DayHours[]): number | null {
  const weekday = istWeekday(istDateHourToUtc(date, 12));
  const closes = hours
    .filter((d) => d.weekday === weekday && d.openMinute <= minute && minute < d.closeMinute)
    .map((d) => Math.floor(d.closeMinute / STEP) * STEP);
  return closes.length ? Math.max(...closes) : null;
}

/**
 * The form's starting values. `chosenDay`/`chosenFrom` are what the customer already picked (if anything);
 * a pickup day other than today/tomorrow is ignored. With `hours` (the shops' opening hours), a pickup the
 * customer didn't choose is moved to the first time a shop is open (today, else tomorrow), and the return
 * is kept inside that shop's hours.
 */
export function suggestSearchTimes(now: Date, chosenDay?: string, chosenFrom?: number, hours?: DayHours[]): SuggestedTimes {
  const today = istDateOf(now);
  const tomorrow = addIstDays(today, 1);
  const next = suggestPickup(now);
  let day = chosenDay === today || chosenDay === tomorrow ? chosenDay : next.date;
  let from = chosenFrom ?? (day === next.date ? next.minute : 10 * 60);

  if (chosenFrom === undefined && hours?.length) {
    const earliest = (d: IstDate) => firstOpenMinute(d, d === next.date ? next.minute : d === today ? 24 * 60 : 0, hours, 2);
    const sameDay = earliest(day);
    if (sameDay !== null) from = sameDay;
    else if (chosenDay === undefined && day !== tomorrow && earliest(tomorrow) !== null) {
      day = tomorrow;
      from = earliest(tomorrow)!;
    }
  }

  const back = suggestReturn(day, from);
  const close = hours?.length ? latestClose(day, from, hours) : null;
  // Keep the return inside the shop's hours (a return at 24:00 is shown as 00:00 the next day).
  const to = close !== null && (back.date !== day || back.minute > close) ? close : null;
  if (to === null) return { day, from, until: back.date, to: back.minute };
  return to === 24 * 60 ? { day, from, until: addIstDays(day, 1), to: 0 } : { day, from, until: day, to };
}
