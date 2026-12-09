/**
 * Default times for the search form: pickup at the next whole hour, return a few hours later.
 * Worked out as real moments, so late at night they roll over to the next date
 * (e.g. at 23:10 → pickup 00:00 tomorrow, return 03:00 tomorrow).
 */
import { addIstDays, istDateHourToUtc, istDateOf, toIstParts, type IstDate } from "@/lib/time";

export const SUGGESTED_RENTAL_HOURS = 3;
const HOUR = 3600_000;

export type SuggestedTimes = { day: IstDate; from: number; until: IstDate; to: number };

const split = (d: Date) => ({ date: istDateOf(d), hour: toIstParts(d).hour });

/** Next whole hour after `now`, as IST date + hour. */
export function suggestPickup(now: Date) {
  const thisHour = istDateHourToUtc(istDateOf(now), toIstParts(now).hour);
  return split(new Date(thisHour.getTime() + HOUR));
}

/** Return suggestion for a chosen pickup: `hours` later, on whatever date that lands. */
export function suggestReturn(day: IstDate, from: number, hours = SUGGESTED_RENTAL_HOURS) {
  return split(new Date(istDateHourToUtc(day, from).getTime() + hours * HOUR));
}

/**
 * The form's starting values. `chosenDay`/`chosenFrom` are what the customer already picked (if anything);
 * a pickup day other than today/tomorrow is ignored.
 */
export function suggestSearchTimes(now: Date, chosenDay?: string, chosenFrom?: number): SuggestedTimes {
  const today = istDateOf(now);
  const tomorrow = addIstDays(today, 1);
  const next = suggestPickup(now);
  const day = chosenDay === today || chosenDay === tomorrow ? chosenDay : next.date;
  const from = chosenFrom ?? (day === next.date ? next.hour : 10);
  const back = suggestReturn(day, from);
  return { day, from, until: back.date, to: back.hour };
}
