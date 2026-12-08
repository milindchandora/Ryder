/**
 * Time helpers. RYDER stores every timestamp in UTC and shows/parses times in IST.
 * IST is a fixed UTC+05:30 offset with no daylight saving, so no timezone library is needed.
 * UI code must use these helpers instead of formatting Dates directly.
 */

export const IST_OFFSET_MINUTES = 330;
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** A source of "now". Inject a fixed clock in tests instead of relying on real time. */
export type Clock = () => Date;
export const systemClock: Clock = () => new Date();

/** `YYYY-MM-DD` calendar date in IST. */
export type IstDate = string;

export interface IstParts {
  year: number;
  month: number; // 1–12
  day: number;
  hour: number; // 0–23
  minute: number;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function shifted(date: Date): Date {
  return new Date(date.getTime() + IST_OFFSET_MS);
}

export function toIstParts(date: Date): IstParts {
  const s = shifted(date);
  return {
    year: s.getUTCFullYear(),
    month: s.getUTCMonth() + 1,
    day: s.getUTCDate(),
    hour: s.getUTCHours(),
    minute: s.getUTCMinutes(),
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** IST weekday: 0 = Sunday … 6 = Saturday. */
export function istWeekday(date: Date): number {
  return shifted(date).getUTCDay();
}

/** Minutes after IST midnight (0–1439). */
export function istMinuteOfDay(date: Date): number {
  const s = shifted(date);
  return s.getUTCHours() * 60 + s.getUTCMinutes();
}

/** True when the moment is on a whole quarter hour in IST (10:00, 10:15, …). */
export function isQuarterHour(date: Date): boolean {
  return (date.getTime() + IST_OFFSET_MS) % (15 * 60 * 1000) === 0;
}

/** The IST calendar date of a moment, e.g. `2026-12-07`. */
export function istDateOf(date: Date): IstDate {
  const p = toIstParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

function parseIstDate(istDate: IstDate): { y: number; m: number; d: number } {
  const match = ISO_DATE_RE.exec(istDate);
  if (!match) throw new Error(`Invalid IST date: ${istDate}`);
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    throw new Error(`Invalid IST date: ${istDate}`);
  }
  return { y, m, d };
}

/** The UTC moment for a whole hour on an IST calendar date. Hour 24 means midnight of the next day. */
export function istDateHourToUtc(istDate: IstDate, hour: number): Date {
  if (!Number.isInteger(hour) || hour < 0 || hour > 24) {
    throw new Error(`Hour must be a whole number 0–24, got ${hour}`);
  }
  const { y, m, d } = parseIstDate(istDate);
  return new Date(Date.UTC(y, m - 1, d, hour) - IST_OFFSET_MS);
}

/** The UTC moment for a minute of an IST calendar date (0–1440; 1440 = midnight of the next day). */
export function istDateMinuteToUtc(istDate: IstDate, minute: number): Date {
  if (!Number.isInteger(minute) || minute < 0 || minute > 24 * 60) throw new Error(`Minute must be 0–1440, got ${minute}`);
  return new Date(istDateHourToUtc(istDate, 0).getTime() + minute * 60_000);
}

/** True for a real `YYYY-MM-DD` date. */
export function isIstDate(value: string): boolean {
  try {
    parseIstDate(value);
    return true;
  } catch {
    return false;
  }
}

/** Add whole days to an IST calendar date. */
export function addIstDays(istDate: IstDate, days: number): IstDate {
  const { y, m, d } = parseIstDate(istDate);
  return istDateOf(new Date(Date.UTC(y, m - 1, d, 12) - IST_OFFSET_MS + days * DAY_MS));
}

/**
 * True when the moment is exactly on a whole hour **in IST** (RYDER books in whole IST hours only).
 * Note: IST is UTC+05:30, so 10:00 IST is 04:30 UTC — checking whole UTC hours would be wrong.
 */
export function isWholeHour(date: Date): boolean {
  return (date.getTime() + IST_OFFSET_MS) % HOUR_MS === 0;
}

/** Whole hours between two moments. Throws if either is not on a whole hour or end ≤ start. */
export function wholeHoursBetween(start: Date, end: Date): number {
  if (!isWholeHour(start) || !isWholeHour(end)) {
    throw new Error("Start and end must be on whole hours");
  }
  const hours = (end.getTime() - start.getTime()) / HOUR_MS;
  if (hours <= 0) throw new Error("End must be after start");
  return hours;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 24-hour IST time, e.g. `14:00`. */
export function formatIstTime(date: Date): string {
  const p = toIstParts(date);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** IST date, e.g. `07 Dec 2026`. */
export function formatIstDate(date: Date): string {
  const p = toIstParts(date);
  return `${pad(p.day)} ${MONTHS[p.month - 1]} ${p.year}`;
}

/** IST date and 24-hour time, e.g. `07 Dec 2026, 14:00`. */
export function formatIstDateTime(date: Date): string {
  return `${formatIstDate(date)}, ${formatIstTime(date)}`;
}
