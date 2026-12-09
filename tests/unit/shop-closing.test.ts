import { describe, expect, it } from "vitest";
import { closeUntil, isClosedNow, nextOpeningAfter } from "@/server/domain/shop/closing";
import { isClosedAt } from "@/server/domain/availability/rules";
import type { DayHours } from "@/server/domain/shop/opening-hours";

const ist = (date: string, hh: number, mm = 0) => new Date(Date.parse(`${date}T00:00:00Z`) + (hh * 60 + mm - 330) * 60_000);
const day = (w: number, open = 8, close = 21): DayHours => ({ weekday: w as DayHours["weekday"], openMinute: open * 60, closeMinute: close * 60 });
const hours: DayHours[] = [0, 1, 2, 3, 4, 5, 6].map((w) => day(w));
// 2026-12-09 is a Wednesday (weekday 3).
const NOW = ist("2026-12-09", 14, 20);

describe("open-for-bookings switch (D-41)", () => {
  it("off during opening hours → closed until today's closing time", () => {
    expect(closeUntil(NOW, hours)).toEqual(ist("2026-12-09", 21));
    expect(closeUntil(ist("2026-12-09", 7), hours)).toEqual(ist("2026-12-09", 21)); // before opening: today
  });

  it("off after today's hours → covers tomorrow's hours; skips days the shop is shut", () => {
    expect(closeUntil(ist("2026-12-09", 22), hours)).toEqual(ist("2026-12-10", 21));
    const noThursday = hours.filter((h) => h.weekday !== 4);
    expect(closeUntil(ist("2026-12-09", 22), noThursday)).toEqual(ist("2026-12-11", 21));
    expect(closeUntil(ist("2026-12-09", 22), [])).toEqual(ist("2026-12-10", 22));
  });

  it("a closing time of 00:00 means midnight", () => {
    const lateShop = [0, 1, 2, 3, 4, 5, 6].map((w) => day(w, 8, 24));
    expect(closeUntil(ist("2026-12-09", 23), lateShop)).toEqual(ist("2026-12-10", 0));
  });

  it("tells when pickups are possible again", () => {
    expect(nextOpeningAfter(ist("2026-12-09", 21), hours)).toEqual(ist("2026-12-10", 8));
    expect(nextOpeningAfter(ist("2026-12-09", 6), hours)).toEqual(ist("2026-12-09", 8));
    expect(nextOpeningAfter(NOW, [])).toBeNull();
  });

  it("blocks pickups before it turns back on only, and lapses on its own", () => {
    const until = ist("2026-12-09", 21);
    expect(isClosedAt(until, NOW, ist("2026-12-09", 17))).toBe(true);
    expect(isClosedAt(until, NOW, ist("2026-12-10", 9))).toBe(false); // tomorrow's bookings still possible
    expect(isClosedAt(until, ist("2026-12-09", 21), ist("2026-12-09", 22))).toBe(false);
    expect(isClosedAt(null, NOW, ist("2026-12-09", 17))).toBe(false);
    expect(isClosedNow(until, NOW)).toBe(true);
    expect(isClosedNow(until, ist("2026-12-09", 21))).toBe(false);
  });
});
