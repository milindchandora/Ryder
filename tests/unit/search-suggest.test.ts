import { describe, expect, it } from "vitest";
import { suggestSearchTimes } from "@/server/domain/availability/suggest";
import type { DayHours } from "@/server/domain/shop/opening-hours";

// IST = UTC + 5:30
const ist = (date: string, hh: number, mm = 0) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + ((hh * 60 + mm) - 330) * 60_000);

describe("search form suggestions", () => {
  it("daytime: next hour, return 3 hours later the same day", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 10, 20))).toEqual({ day: "2026-12-09", from: 660, until: "2026-12-09", to: 840 });
  });

  it("at 23:00: pickup 00:00 on 10 Dec, return 03:00 on 10 Dec", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 23, 0))).toEqual({ day: "2026-12-10", from: 0, until: "2026-12-10", to: 180 });
  });

  it("at 22:10: pickup 23:00 today, return 02:00 tomorrow", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 22, 10))).toEqual({ day: "2026-12-09", from: 1380, until: "2026-12-10", to: 120 });
  });

  it("evening pickup chosen by the customer: return rolls to the next day", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 10), "2026-12-10", 22 * 60)).toEqual({ day: "2026-12-10", from: 1320, until: "2026-12-11", to: 60 });
  });

  it("tomorrow chosen without a time: 10:00–13:00", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 10), "2026-12-10")).toEqual({ day: "2026-12-10", from: 600, until: "2026-12-10", to: 780 });
  });

  it("ignores a pickup day outside today/tomorrow", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 10, 20), "2026-12-20").day).toBe("2026-12-09");
  });
});

const everyDay = (open: number, close: number): DayHours[] =>
  [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w as DayHours["weekday"], openMinute: open * 60, closeMinute: close * 60 }));

describe("search suggestions follow the shops' opening hours", () => {
  const shop = everyDay(8, 21);

  it("a shop opening at 08:30 is suggested at 08:30", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 6, 10), undefined, undefined, [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w as DayHours["weekday"], openMinute: 510, closeMinute: 1260 })))).toMatchObject({ from: 510, to: 690 });
  });

  it("late at night (23:29), shops open 08–21: suggest tomorrow 08:00–11:00", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 23, 29), undefined, undefined, shop)).toEqual({ day: "2026-12-10", from: 480, until: "2026-12-10", to: 660 });
  });

  it("early morning (06:10): today at opening time", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 6, 10), undefined, undefined, shop)).toEqual({ day: "2026-12-09", from: 480, until: "2026-12-09", to: 660 });
  });

  it("evening (19:30): too late to fit 2 hours today → tomorrow 08:00", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 19, 30), undefined, undefined, shop)).toEqual({ day: "2026-12-10", from: 480, until: "2026-12-10", to: 660 });
  });

  it("the return is kept inside opening hours", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 16, 30), undefined, undefined, shop)).toEqual({ day: "2026-12-09", from: 1020, until: "2026-12-09", to: 1200 });
    expect(suggestSearchTimes(ist("2026-12-09", 17, 30), undefined, undefined, shop)).toEqual({ day: "2026-12-09", from: 1080, until: "2026-12-09", to: 1260 });
  });

  it("a shop open until midnight: return at 00:00 the next day", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 21, 30), undefined, undefined, everyDay(8, 24))).toEqual({ day: "2026-12-09", from: 1320, until: "2026-12-10", to: 0 });
  });

  it("the customer's own choice is kept", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 23, 29), "2026-12-10", 5 * 60, shop)).toMatchObject({ day: "2026-12-10", from: 300 });
  });
});

describe("times in the search URL (D-61)", () => {
  it("reads HH:MM on the hour or half hour, and bare hours from older links", async () => {
    const { parseTimeParam } = await import("@/server/listings/search-context");
    expect(parseTimeParam("10:30", -1)).toBe(630);
    expect(parseTimeParam("00:00", -1)).toBe(0);
    expect(parseTimeParam("23:30", -1)).toBe(1410);
    expect(parseTimeParam("10", -1)).toBe(600);
    for (const bad of ["10:15", "24:00", "25", "", "x", "10:3", undefined]) expect(parseTimeParam(bad, -1)).toBe(-1);
  }, 20_000); // the first import loads the database schema: slow on a busy machine, not a logic cost
});
