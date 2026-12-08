/**
 * Late return charge (D-09, changed 2026-12-09; §10.4).
 * Each STARTED 15 minutes after the scheduled return costs `percentPerQuarter`% of the vehicle's hourly
 * price (default 25%). Lateness is counted in whole minutes, so returning within the first minute is free.
 * RYDER calculates it; staff collect it at the shop when marking the return.
 */
import type { Paise } from "@/lib/money";
import { formatPaise } from "@/lib/money";

export const LATE_QUARTER_MINUTES = 15;

/** Charge for one started quarter hour, in paise (rounded to the nearest paisa). */
export function latePerQuarterPaise(hourlyPricePaise: Paise, percentPerQuarter: number): Paise {
  return Math.round((hourlyPricePaise * percentPerQuarter) / 100);
}

export function lateQuarters(scheduledEnd: Date, returnedAt: Date): number {
  const lateMinutes = Math.floor((returnedAt.getTime() - scheduledEnd.getTime()) / 60_000);
  return lateMinutes <= 0 ? 0 : Math.ceil(lateMinutes / LATE_QUARTER_MINUTES);
}

/** The late charge for a return, or 0 when on time or when the shop has the charge switched off (percent null). */
export function lateChargePaise(
  scheduledEnd: Date,
  returnedAt: Date,
  hourlyPricePaise: Paise,
  percentPerQuarter: number | null,
): Paise {
  if (!percentPerQuarter) return 0;
  return lateQuarters(scheduledEnd, returnedAt) * latePerQuarterPaise(hourlyPricePaise, percentPerQuarter);
}

/** Customer-facing rule, e.g. "Late return: ₹15 for every 15 minutes late (started)". */
export function describeLateCharge(hourlyPricePaise: Paise, percentPerQuarter: number): string {
  return `Late return: ${formatPaise(latePerQuarterPaise(hourlyPricePaise, percentPerQuarter))} for every 15 minutes late (each started 15 minutes counts)`;
}
