import { describe, expect, it } from "vitest";
import { activeVehicleLimit, planTooSmallError, vehicleLimitError } from "@/server/domain/subscription/limits";
import {
  coveredUntil,
  daysUntil,
  expectedStatus,
  graceDay,
  lockAt,
  nextPeriod,
  trialEndsAt,
  type SubscriptionState,
} from "@/server/domain/subscription/stages";

const d = (iso: string) => new Date(iso);
const MS = 1;
const DAY = 24 * 60 * 60 * 1000;

describe("trial → grace → locked on IST days (§11)", () => {
  // Approved Tue 8 Dec 2026, 15:30 IST → day 0 = 8 Dec
  const approved = d("2026-12-08T10:00:00Z");
  const trialEnd = trialEndsAt(approved);
  const trial: SubscriptionState = { status: "TRIAL", trialEndsAt: trialEnd, paidUntil: null };

  it("the trial ends at 00:00 IST on day 30, the lock comes 10 days later", () => {
    expect(trialEnd.toISOString()).toBe("2027-01-06T18:30:00.000Z"); // 7 Jan 00:00 IST
    expect(lockAt(trial)?.toISOString()).toBe("2027-01-16T18:30:00.000Z"); // 17 Jan 00:00 IST
  });

  it("days follow the IST calendar: approval at 00:30 IST counts from that IST day", () => {
    expect(trialEndsAt(d("2026-12-08T19:00:00Z")).toISOString()).toBe("2027-01-07T18:30:00.000Z"); // approved 9 Dec 00:30 IST
    expect(trialEndsAt(d("2026-12-08T18:29:00Z")).toISOString()).toBe("2027-01-06T18:30:00.000Z"); // approved 8 Dec 23:59 IST
  });

  it("status at each boundary", () => {
    expect(expectedStatus(trial, new Date(trialEnd.getTime() - MS))).toBe("TRIAL");
    expect(expectedStatus(trial, trialEnd)).toBe("GRACE");
    const lock = lockAt(trial)!;
    expect(expectedStatus({ ...trial, status: "GRACE" }, new Date(lock.getTime() - MS))).toBe("GRACE");
    expect(expectedStatus({ ...trial, status: "GRACE" }, lock)).toBe("LOCKED");
  });

  it("reminders on grace days 0, 5 and 8 (days 30, 35, 38 after approval)", () => {
    expect(graceDay(trial, new Date(trialEnd.getTime() - MS))).toBeNull();
    expect(graceDay(trial, trialEnd)).toBe(0);
    expect(graceDay(trial, new Date(trialEnd.getTime() + 5 * DAY))).toBe(5);
    expect(graceDay(trial, new Date(trialEnd.getTime() + 8 * DAY + 3_600_000))).toBe(8);
    expect(graceDay(trial, lockAt(trial)!)).toBeNull();
  });

  it("only a payment unlocks: the clock never moves locked, pending, suspended or rejected shops", () => {
    const late = new Date(trialEnd.getTime() + 100 * DAY);
    for (const status of ["LOCKED", "PENDING_APPROVAL", "SUSPENDED", "REJECTED"] as const) {
      expect(expectedStatus({ ...trial, status }, late)).toBe(status);
    }
  });
});

describe("paid periods", () => {
  const trialEnd = d("2027-01-06T18:30:00Z"); // 7 Jan 00:00 IST

  it("paying during the trial loses nothing: the month starts when the trial ends, and the shop is ACTIVE now", () => {
    const now = d("2026-12-20T06:00:00Z");
    const p = nextPeriod({ trialEndsAt: trialEnd, paidUntil: null }, now);
    expect(p.start).toEqual(trialEnd);
    expect(p.end.toISOString()).toBe("2027-02-05T18:30:00.000Z"); // 6 Feb 00:00 IST
    expect(expectedStatus({ status: "TRIAL", trialEndsAt: trialEnd, paidUntil: p.end }, now)).toBe("ACTIVE");
  });

  it("paying in grace or after a lock: 30 full days plus the rest of today", () => {
    const now = d("2027-01-10T10:00:00Z"); // 10 Jan 15:30 IST
    const p = nextPeriod({ trialEndsAt: trialEnd, paidUntil: null }, now);
    expect(p.start).toEqual(now);
    expect(p.end.toISOString()).toBe("2027-02-09T18:30:00.000Z"); // 10 Feb 00:00 IST
    const atMidnight = d("2027-01-09T18:30:00Z"); // 10 Jan 00:00 IST exactly
    expect(nextPeriod({ trialEndsAt: trialEnd, paidUntil: null }, atMidnight).end.toISOString()).toBe("2027-02-08T18:30:00.000Z");
  });

  it("a paid month that runs out follows the same grace → lock path", () => {
    const paidUntil = d("2027-02-05T18:30:00Z");
    const s: SubscriptionState = { status: "ACTIVE", trialEndsAt: trialEnd, paidUntil };
    expect(coveredUntil(s)).toEqual(paidUntil);
    expect(expectedStatus(s, new Date(paidUntil.getTime() - MS))).toBe("ACTIVE");
    expect(expectedStatus(s, paidUntil)).toBe("GRACE");
    expect(lockAt(s)?.toISOString()).toBe("2027-02-15T18:30:00.000Z");
    expect(expectedStatus({ ...s, status: "GRACE" }, lockAt(s)!)).toBe("LOCKED");
  });

  it("paying again before the month ends adds a month after it", () => {
    const paidUntil = d("2027-02-05T18:30:00Z");
    const p = nextPeriod({ trialEndsAt: trialEnd, paidUntil }, d("2027-02-01T05:00:00Z"));
    expect(p.start).toEqual(paidUntil);
    expect(p.end.toISOString()).toBe("2027-03-07T18:30:00.000Z");
  });

  it("days left are counted in IST calendar days", () => {
    expect(daysUntil(trialEnd, d("2027-01-06T18:29:00Z"))).toBe(1); // 6 Jan 23:59 IST → tomorrow
    expect(daysUntil(trialEnd, d("2027-01-05T19:00:00Z"))).toBe(1); // 6 Jan 00:30 IST
    expect(daysUntil(trialEnd, d("2027-01-05T18:00:00Z"))).toBe(2); // 5 Jan 23:30 IST
  });
});

describe("plan vehicle limits (§11)", () => {
  it("uses the paid plan's limit, else the largest plan's during the trial (OQ-7), else none", () => {
    expect(activeVehicleLimit(10, 50)).toBe(10);
    expect(activeVehicleLimit(null, 50)).toBe(50);
    expect(activeVehicleLimit(null, null)).toBeNull();
  });

  it("refuses going over the limit and says how many fit", () => {
    expect(vehicleLimitError(9, 1, 10)).toBeNull();
    expect(vehicleLimitError(10, 1, 10)).toMatch(/allows 10 active vehicles and you have 10\./);
    expect(vehicleLimitError(8, 3, 10)).toMatch(/you can add 2 more/);
    expect(vehicleLimitError(500, 1, null)).toBeNull();
  });

  it("a plan smaller than the active vehicles can't be chosen", () => {
    expect(planTooSmallError(10, 10)).toBeNull();
    expect(planTooSmallError(11, 10)).toMatch(/11 active vehicles/);
  });
});
