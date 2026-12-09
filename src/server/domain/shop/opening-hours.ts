/**
 * Opening hours in 24-hour format (D-13). Stored as minutes after IST midnight.
 * A weekday with no entry is closed. Closing time 24:00 (typed as 00:00 or 24:00) means "open until midnight".
 * Overnight hours (e.g. 20:00–02:00) are not supported.
 */

/** 0 = Sunday … 6 = Saturday (same as Date#getUTCDay on an IST-shifted date). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Display order: Monday first. */
export const WEEKDAYS: { day: Weekday; label: string; short: string }[] = [
  { day: 1, label: "Monday", short: "Mon" },
  { day: 2, label: "Tuesday", short: "Tue" },
  { day: 3, label: "Wednesday", short: "Wed" },
  { day: 4, label: "Thursday", short: "Thu" },
  { day: 5, label: "Friday", short: "Fri" },
  { day: 6, label: "Saturday", short: "Sat" },
  { day: 0, label: "Sunday", short: "Sun" },
];

export type DayHours = { weekday: Weekday; openMinute: number; closeMinute: number };

const HHMM_RE = /^([01]?\d|2[0-4]):([0-5]\d)$/;

/** "08:00" → 480. Accepts "24:00" (= 1440) only. Returns null if invalid. */
export function parseHhmm(value: string): number | null {
  const m = HHMM_RE.exec(value.trim());
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return minutes <= 24 * 60 ? minutes : null;
}

/** 480 → "08:00" */
export function formatMinutes(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function isValidDayHours(openMinute: number, closeMinute: number): boolean {
  return (
    Number.isInteger(openMinute) &&
    Number.isInteger(closeMinute) &&
    openMinute >= 0 &&
    closeMinute <= 24 * 60 &&
    openMinute < closeMinute
  );
}

/** Parse an open/close pair typed by the owner. Returns an error message or the minutes. */
export function parseDayHours(open: string, close: string): { openMinute: number; closeMinute: number } | string {
  const openMinute = parseHhmm(open);
  const closeMinute = parseHhmm(close);
  if (openMinute === null || closeMinute === null) return "Use 24-hour format, e.g. 08:00 and 21:00.";
  // A closing time of 00:00 means midnight at the end of the day (e.g. 08:00–00:00, or 00:00–00:00 = all day).
  const closeAt = closeMinute === 0 ? 24 * 60 : closeMinute;
  if (closeAt < openMinute) return "Closing time must be after opening time. Shops open past midnight should close at 00:00 for now.";
  if (!isValidDayHours(openMinute, closeAt)) return "Closing time must be after opening time.";
  return { openMinute, closeMinute: closeAt };
}

/** "Mon–Sat 08:00–21:00 · Sun closed" style summary. */
export function summarizeHours(hours: DayHours[]): string {
  const byDay = new Map(hours.map((h) => [h.weekday, h]));
  const parts: string[] = [];
  let i = 0;
  while (i < WEEKDAYS.length) {
    const h = byDay.get(WEEKDAYS[i].day);
    const text = h ? `${formatMinutes(h.openMinute)}–${formatMinutes(h.closeMinute)}` : "closed";
    let j = i;
    while (j + 1 < WEEKDAYS.length) {
      const n = byDay.get(WEEKDAYS[j + 1].day);
      const nText = n ? `${formatMinutes(n.openMinute)}–${formatMinutes(n.closeMinute)}` : "closed";
      if (nText !== text) break;
      j++;
    }
    const days = i === j ? WEEKDAYS[i].short : `${WEEKDAYS[i].short}–${WEEKDAYS[j].short}`;
    parts.push(`${days} ${text}`);
    i = j + 1;
  }
  return parts.join(" · ");
}
