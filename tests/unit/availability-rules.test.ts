import { describe, expect, it } from "vitest";
import { checkBookingRequest, occupiedUntil, rangesOverlap, type BookingShop, type BookingVehicle } from "@/server/domain/availability/rules";
import type { DayHours } from "@/server/domain/shop/opening-hours";
import { assertTransition, canTransition, occupiesSlot } from "@/server/domain/booking/lifecycle";
import { istDateHourToUtc as at } from "@/lib/time";

const d = (iso: string) => new Date(iso);
// Now: Wed 09 Dec 2026, 10:20 IST
const NOW = d("2026-12-09T04:50:00Z");
const TODAY = "2026-12-09";
const TOMORROW = "2026-12-10";
const allWeek: DayHours[] = [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w as DayHours["weekday"], openMinute: 8 * 60, closeMinute: 21 * 60 }));
const shop: BookingShop = { status: "TRIAL", hours: allWeek, bookingWindowDays: 2, lockAt: null };
const vehicle: BookingVehicle = { status: "ACTIVE", minDurationHours: 2 };
const check = (start: Date, end: Date, s: Partial<BookingShop> = {}, v: Partial<typeof vehicle> = {}) =>
  checkBookingRequest(NOW, start, end, { ...vehicle, ...v }, { ...shop, ...s });

describe("range overlap (§8.1–8.3)", () => {
  const [a, b, c, e] = [d("2026-12-09T10:00Z"), d("2026-12-09T12:00Z"), d("2026-12-09T14:00Z"), d("2026-12-09T16:00Z")];
  it("overlapping ranges conflict", () => expect(rangesOverlap(a, c, b, e)).toBe(true));
  it("touching ranges are allowed (end is excluded)", () => expect(rangesOverlap(a, b, b, c)).toBe(false));
  it("a contained range conflicts", () => expect(rangesOverlap(a, e, b, c)).toBe(true));
  it("a containing range conflicts", () => expect(rangesOverlap(b, c, a, e)).toBe(true));
  it("a buffer, if a shop has one, extends a booking; with none, ranges just touch", () => {
    expect(occupiedUntil(at(TODAY, 12), 0).toISOString()).toBe(at(TODAY, 12).toISOString());
    const end = at(TODAY, 20);
    const busyUntil = occupiedUntil(end, 15);
    expect(busyUntil.toISOString()).toBe(new Date(end.getTime() + 15 * 60_000).toISOString());
    expect(rangesOverlap(at(TODAY, 16), busyUntil, at(TODAY, 17), at(TODAY, 19))).toBe(true); // 17–19 ❌
    expect(rangesOverlap(at(TODAY, 16), busyUntil, busyUntil, at(TODAY, 22))).toBe(false); // 20:15– ✅
  });
});

describe("booking request checks (§8.5)", () => {
  it("accepts a valid request today and tomorrow", () => {
    expect(check(at(TODAY, 12), at(TODAY, 15))).toEqual({ ok: true, minutes: 180 });
    expect(check(at(TOMORROW, 8), at(TOMORROW, 21))).toEqual({ ok: true, minutes: 780 });
  });
  it("allows multi-day rentals that start in the window", () => {
    expect(check(at(TOMORROW, 9), at("2026-12-12", 9))).toEqual({ ok: true, minutes: 2880 });
  });
  it("rejects pickup after tomorrow (IST)", () => {
    expect(check(at("2026-12-11", 9), at("2026-12-11", 12))).toEqual({ ok: false, reason: "OUTSIDE_BOOKING_WINDOW" });
  });
  it("rejects pickup in the past", () => {
    expect(check(at(TODAY, 10), at(TODAY, 13))).toEqual({ ok: false, reason: "PICKUP_IN_PAST" });
    expect(check(at("2026-12-08", 12), at("2026-12-08", 15))).toEqual({ ok: false, reason: "PICKUP_IN_PAST" });
  });
  it("allows half hours (D-61) and rejects times that aren't on an IST hour or half hour", () => {
    expect(check(d("2026-12-09T07:00:00Z"), at(TODAY, 15))).toEqual({ ok: true, minutes: 150 }); // 12:30 IST → 15:00
    expect(check(at(TODAY, 12), d("2026-12-09T10:00:00Z"))).toEqual({ ok: true, minutes: 210 }); // 12:00 → 15:30 IST
    expect(check(d("2026-12-09T07:15:00Z"), at(TODAY, 15))).toEqual({ ok: false, reason: "NOT_ON_HALF_HOUR" }); // 12:45 IST
    expect(check(at(TODAY, 12), d("2026-12-09T09:45:00Z"))).toEqual({ ok: false, reason: "NOT_ON_HALF_HOUR" }); // 15:15 IST
  });
  it("rejects pickup or return outside opening hours", () => {
    expect(check(at(TOMORROW, 7), at(TOMORROW, 10))).toEqual({ ok: false, reason: "PICKUP_OUTSIDE_HOURS" });
    expect(check(at(TODAY, 21), at(TODAY, 23))).toEqual({ ok: false, reason: "PICKUP_OUTSIDE_HOURS" });
    expect(check(at(TODAY, 19), at(TODAY, 22))).toEqual({ ok: false, reason: "RETURN_OUTSIDE_HOURS" });
    expect(check(at(TODAY, 18), at(TODAY, 21))).toEqual({ ok: true, minutes: 180 }); // return right at closing
    const closedThursday = allWeek.filter((h) => h.weekday !== 4);
    expect(check(at(TOMORROW, 10), at(TOMORROW, 12), { hours: closedThursday })).toEqual({ ok: false, reason: "PICKUP_OUTSIDE_HOURS" });
  });
  it("a shop open until 24:00 accepts a midnight return", () => {
    const lateShop = allWeek.map((h) => ({ ...h, closeMinute: 24 * 60 }));
    expect(check(at(TODAY, 20), at(TOMORROW, 0), { hours: lateShop })).toEqual({ ok: true, minutes: 240 });
  });
  it("enforces the vehicle's minimum duration", () => {
    expect(check(at(TODAY, 12), at(TODAY, 13))).toEqual({ ok: false, reason: "TOO_SHORT" });
  });
  it("rejects a slot that runs past the shop's lock time", () => {
    expect(check(at(TOMORROW, 10), at(TOMORROW, 14), { status: "GRACE", lockAt: at(TOMORROW, 12) })).toEqual({ ok: false, reason: "PAST_LOCK_TIME" });
    expect(check(at(TOMORROW, 10), at(TOMORROW, 12), { status: "GRACE", lockAt: at(TOMORROW, 12) }).ok).toBe(true);
  });
  it("only active vehicles in trial/active/grace shops can be booked", () => {
    expect(check(at(TODAY, 12), at(TODAY, 15), {}, { status: "MAINTENANCE" })).toEqual({ ok: false, reason: "VEHICLE_UNAVAILABLE" });
    for (const status of ["PENDING_APPROVAL", "LOCKED", "SUSPENDED", "REJECTED"] as const) {
      expect(check(at(TODAY, 12), at(TODAY, 15), { status })).toEqual({ ok: false, reason: "SHOP_UNAVAILABLE" });
    }
  });
});

describe("booking lifecycle (§9)", () => {
  it("allows the documented transitions", () => {
    expect(canTransition("HOLD", "PENDING_ACCEPTANCE")).toBe(true);
    expect(canTransition("HOLD", "CONFIRMED")).toBe(true);
    expect(canTransition("HOLD", "EXPIRED")).toBe(true);
    expect(canTransition("PENDING_ACCEPTANCE", "DECLINED")).toBe(true);
    expect(canTransition("CONFIRMED", "ACTIVE")).toBe(true);
    expect(canTransition("ACTIVE", "COMPLETED")).toBe(true);
  });
  it("forbids everything else", () => {
    expect(canTransition("EXPIRED", "CONFIRMED")).toBe(false);
    expect(canTransition("HOLD", "ACTIVE")).toBe(false);
    expect(canTransition("COMPLETED", "ACTIVE")).toBe(false);
    expect(() => assertTransition("DECLINED", "CONFIRMED")).toThrow();
  });
  it("knows which statuses hold the slot", () => {
    expect(occupiesSlot("HOLD")).toBe(true);
    expect(occupiesSlot("ACTIVE")).toBe(true);
    expect(occupiesSlot("EXPIRED")).toBe(false);
    expect(occupiesSlot("COMPLETED")).toBe(false);
  });
});
