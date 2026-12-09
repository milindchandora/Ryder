import { describe, expect, it } from "vitest";
import { closeUntil, isClosedNow } from "@/server/domain/shop/closing";
import { isClosedAt } from "@/server/domain/availability/rules";
import type { DayHours } from "@/server/domain/shop/opening-hours";

const ist = (date: string, hh: number, mm = 0) => new Date(Date.parse(`${date}T00:00:00Z`) + (hh * 60 + mm - 330) * 60_000);
const hours: DayHours[] = [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w as DayHours["weekday"], openMinute: 8 * 60, closeMinute: 21 * 60 }));
const NOW = ist("2026-12-09", 14, 20);

describe("close for a while (D-41)", () => {
  it("1/2/3 hours from now", () => {
    expect(closeUntil("1h", NOW, hours)).toEqual(ist("2026-12-09", 15, 20));
    expect(closeUntil("3h", NOW, hours)).toEqual(ist("2026-12-09", 17, 20));
  });

  it("rest of today = today's closing time, or midnight after closing", () => {
    expect(closeUntil("today", NOW, hours)).toEqual(ist("2026-12-09", 21));
    expect(closeUntil("today", ist("2026-12-09", 22), hours)).toEqual(ist("2026-12-10", 0));
  });

  it("blocks pickups before reopening only, and lapses on its own", () => {
    const until = ist("2026-12-09", 17, 20);
    expect(isClosedAt(until, NOW, ist("2026-12-09", 17))).toBe(true);
    expect(isClosedAt(until, NOW, ist("2026-12-09", 18))).toBe(false);
    expect(isClosedAt(until, ist("2026-12-09", 17, 30), ist("2026-12-09", 18))).toBe(false);
    expect(isClosedAt(null, NOW, ist("2026-12-09", 17))).toBe(false);
    expect(isClosedNow(until, NOW)).toBe(true);
    expect(isClosedNow(until, ist("2026-12-09", 17, 20))).toBe(false);
  });
});
