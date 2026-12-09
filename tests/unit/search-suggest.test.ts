import { describe, expect, it } from "vitest";
import { suggestSearchTimes } from "@/server/domain/availability/suggest";
import type { DayHours } from "@/server/domain/shop/opening-hours";

// IST = UTC + 5:30
const ist = (date: string, hh: number, mm = 0) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + ((hh * 60 + mm) - 330) * 60_000);

describe("search form suggestions", () => {
  it("daytime: next hour, return 3 hours later the same day", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 10, 20))).toEqual({ day: "2026-12-09", from: 11, until: "2026-12-09", to: 14 });
  });

  it("at 23:00: pickup 00:00 on 10 Dec, return 03:00 on 10 Dec", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 23, 0))).toEqual({ day: "2026-12-10", from: 0, until: "2026-12-10", to: 3 });
  });

  it("at 22:10: pickup 23:00 today, return 02:00 tomorrow", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 22, 10))).toEqual({ day: "2026-12-09", from: 23, until: "2026-12-10", to: 2 });
  });

  it("evening pickup chosen by the customer: return rolls to the next day", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 10), "2026-12-10", 22)).toEqual({ day: "2026-12-10", from: 22, until: "2026-12-11", to: 1 });
  });

  it("tomorrow chosen without a time: 10:00–13:00", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 10), "2026-12-10")).toEqual({ day: "2026-12-10", from: 10, until: "2026-12-10", to: 13 });
  });

  it("ignores a pickup day outside today/tomorrow", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 10, 20), "2026-12-20").day).toBe("2026-12-09");
  });
});

const everyDay = (open: number, close: number): DayHours[] =>
  [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w as DayHours["weekday"], openMinute: open * 60, closeMinute: close * 60 }));

describe("search suggestions follow the shops' opening hours", () => {
  const shop = everyDay(8, 21);

  it("late at night (23:29), shops open 08–21: suggest tomorrow 08:00–11:00", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 23, 29), undefined, undefined, shop)).toEqual({ day: "2026-12-10", from: 8, until: "2026-12-10", to: 11 });
  });

  it("early morning (06:10): today at opening time", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 6, 10), undefined, undefined, shop)).toEqual({ day: "2026-12-09", from: 8, until: "2026-12-09", to: 11 });
  });

  it("evening (19:30): too late to fit 2 hours today → tomorrow 08:00", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 19, 30), undefined, undefined, shop)).toEqual({ day: "2026-12-10", from: 8, until: "2026-12-10", to: 11 });
  });

  it("the return is kept inside opening hours", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 16, 30), undefined, undefined, shop)).toEqual({ day: "2026-12-09", from: 17, until: "2026-12-09", to: 20 });
    expect(suggestSearchTimes(ist("2026-12-09", 17, 30), undefined, undefined, shop)).toEqual({ day: "2026-12-09", from: 18, until: "2026-12-09", to: 21 });
  });

  it("a shop open until midnight: return at 00:00 the next day", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 21, 30), undefined, undefined, everyDay(8, 24))).toEqual({ day: "2026-12-09", from: 22, until: "2026-12-10", to: 0 });
  });

  it("the customer's own choice is kept", () => {
    expect(suggestSearchTimes(ist("2026-12-09", 23, 29), "2026-12-10", 5, shop)).toMatchObject({ day: "2026-12-10", from: 5 });
  });
});
