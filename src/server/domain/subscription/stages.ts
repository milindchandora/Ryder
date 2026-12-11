/**
 * Subscription stages (§11, D-18 to D-21). Pure: no database or framework code; the clock is passed in.
 *
 *   approval day (IST) = day 0
 *   day 30, 00:00 IST   trial ends → GRACE (10 days, full access, reminders)
 *   day 40, 00:00 IST   not paid  → LOCKED (listings hidden, future bookings cancelled + refunded, data kept)
 *   any time            paid      → ACTIVE until the paid period ends, then the same GRACE → LOCKED path
 *
 * All boundaries are midnights in IST, so a shop's days change when the shop's calendar day does.
 */
import { addIstDays, istDateHourToUtc, istDateOf } from "@/lib/time";
import type { BusinessStatus } from "@/server/db/schema";

export const TRIAL_DAYS = 30; // D-19
export const GRACE_DAYS = 10; // D-20
/** One paid period. Owners pay a month at a time (D-48). */
export const PERIOD_DAYS = 30;
/** Grace days (0 = the day grace starts) on which the owner gets an SMS; the lock day sends its own (§11). */
export const GRACE_REMINDER_DAYS = [0, 5, 8] as const;

/** Midnight IST at the start of the IST day `days` after `date`'s IST day. */
export function istMidnightAfter(date: Date, days: number): Date {
  return istDateHourToUtc(addIstDays(istDateOf(date), days), 0);
}

/** D-19: the trial ends at 00:00 IST on day 30 after the approval day. */
export function trialEndsAt(approvedAt: Date): Date {
  return istMidnightAfter(approvedAt, TRIAL_DAYS);
}

export type SubscriptionState = {
  status: BusinessStatus;
  trialEndsAt: Date | null;
  /** End of the last paid period; null if the shop has never paid. */
  paidUntil: Date | null;
};

/** The end of the time the shop has covered: its paid period, else its trial. */
export function coveredUntil(s: Pick<SubscriptionState, "trialEndsAt" | "paidUntil">): Date | null {
  if (s.paidUntil && s.trialEndsAt) return s.paidUntil > s.trialEndsAt ? s.paidUntil : s.trialEndsAt;
  return s.paidUntil ?? s.trialEndsAt;
}

/** When an unpaid shop locks: 00:00 IST, 10 days after its covered time ends (D-20). */
export function lockAt(s: Pick<SubscriptionState, "trialEndsAt" | "paidUntil">): Date | null {
  const end = coveredUntil(s);
  return end ? istMidnightAfter(end, GRACE_DAYS) : null;
}

/** The states the subscription clock moves between. Pending, suspended and rejected shops are never moved by it. */
const CLOCKED: BusinessStatus[] = ["TRIAL", "ACTIVE", "GRACE"];

/**
 * Where the clock says this shop should be now. Returns the shop's own status when the clock doesn't apply
 * (pending, suspended, rejected, or already locked — only a payment unlocks).
 */
export function expectedStatus(s: SubscriptionState, now: Date): BusinessStatus {
  if (!CLOCKED.includes(s.status)) return s.status;
  const end = coveredUntil(s);
  const lock = lockAt(s);
  if (!end || !lock) return s.status;
  // Covered: paid (even if paid during the trial) → ACTIVE; otherwise still in the free trial.
  if (now < end) return s.paidUntil && now < s.paidUntil ? "ACTIVE" : "TRIAL";
  if (now < lock) return "GRACE";
  return "LOCKED";
}

/** Which grace day it is (0 on the day grace starts), or null outside grace. */
export function graceDay(s: Pick<SubscriptionState, "trialEndsAt" | "paidUntil">, now: Date): number | null {
  const end = coveredUntil(s);
  const lock = lockAt(s);
  if (!end || !lock || now < end || now >= lock) return null;
  return Math.floor((now.getTime() - end.getTime()) / (24 * 60 * 60 * 1000));
}

/**
 * A payment's new period. It starts where the covered time ends (a shop paying during its trial or before
 * its month runs out loses nothing), or now if that has passed; it gives 30 full days plus the rest of today.
 */
export function nextPeriod(s: Pick<SubscriptionState, "trialEndsAt" | "paidUntil">, now: Date): { start: Date; end: Date } {
  const end = coveredUntil(s);
  if (end && end > now) return { start: end, end: istMidnightAfter(end, PERIOD_DAYS) };
  const startsAtMidnight = istMidnightAfter(now, 0).getTime() === now.getTime();
  return { start: now, end: istMidnightAfter(now, startsAtMidnight ? PERIOD_DAYS : PERIOD_DAYS + 1) };
}

/** Days left in trial/paid time or grace, counted in whole IST days from today (for banners). */
export function daysUntil(when: Date, now: Date): number {
  const today = istDateHourToUtc(istDateOf(now), 0).getTime();
  const that = istDateHourToUtc(istDateOf(when), 0).getTime();
  return Math.round((that - today) / (24 * 60 * 60 * 1000));
}
