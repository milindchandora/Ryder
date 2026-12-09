/**
 * D-41: "Close for a while" — the shop stops taking new bookings for a few hours with one click.
 * Bookings already made stay booked. It reopens on its own at the chosen time, or earlier with "Reopen now".
 * Pure: no database or framework code.
 */
import { istDateMinuteToUtc, istDateOf, istMinuteOfDay, istWeekday } from "@/lib/time";
import type { DayHours } from "./opening-hours";

export const CLOSE_OPTIONS = ["1h", "2h", "3h", "today"] as const;
export type CloseOption = (typeof CLOSE_OPTIONS)[number];

export const CLOSE_OPTION_LABEL: Record<CloseOption, string> = {
  "1h": "1 hour",
  "2h": "2 hours",
  "3h": "3 hours",
  today: "Rest of today",
};

/**
 * When the shop reopens for this option. "Rest of today" = today's closing time,
 * or midnight if the shop has no hours today or has already closed.
 */
export function closeUntil(option: CloseOption, now: Date, hours: DayHours[]): Date {
  if (option !== "today") return new Date(now.getTime() + Number(option.slice(0, -1)) * 3600_000);
  const today = istDateOf(now);
  const h = hours.find((d) => d.weekday === istWeekday(now));
  const close = h && h.closeMinute > istMinuteOfDay(now) ? h.closeMinute : 24 * 60;
  return istDateMinuteToUtc(today, close);
}

export function isClosedNow(closedUntil: Date | null, now: Date): closedUntil is Date {
  return !!closedUntil && now.getTime() < closedUntil.getTime();
}
