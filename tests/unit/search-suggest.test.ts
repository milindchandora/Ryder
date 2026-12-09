import { describe, expect, it } from "vitest";
import { suggestSearchTimes } from "@/server/domain/availability/suggest";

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
