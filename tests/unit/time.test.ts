import { describe, expect, it } from "vitest";
import {
  addIstDays,
  formatIstDateTime,
  formatIstTime,
  istDateHourToUtc,
  istDateOf,
  formatDuration,
  isOnHalfHour,
} from "@/lib/time";

describe("IST conversion", () => {
  it("converts an IST hour to the right UTC moment", () => {
    expect(istDateHourToUtc("2026-12-07", 10).toISOString()).toBe("2026-12-07T04:30:00.000Z");
  });

  it("treats IST midnight as the previous UTC day", () => {
    expect(istDateHourToUtc("2026-12-07", 0).toISOString()).toBe("2026-12-06T18:30:00.000Z");
  });

  it("hour 24 is midnight of the next day", () => {
    expect(istDateHourToUtc("2026-12-07", 24).getTime()).toBe(
      istDateHourToUtc("2026-12-08", 0).getTime(),
    );
  });

  it("gives the IST calendar date, which differs from UTC late at night", () => {
    // 20:00 UTC on 7 Dec is 01:30 IST on 8 Dec
    expect(istDateOf(new Date("2026-12-07T20:00:00Z"))).toBe("2026-12-08");
  });

  it("rejects invalid dates and hours", () => {
    expect(() => istDateHourToUtc("2026-02-30", 10)).toThrow();
    expect(() => istDateHourToUtc("2026-12-07", 10.5)).toThrow();
    expect(() => istDateHourToUtc("2026-12-07", 25)).toThrow();
  });

  it("adds days across month and year ends", () => {
    expect(addIstDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addIstDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addIstDays("2026-12-07", -7)).toBe("2026-11-30");
  });
});

describe("half hours (D-61)", () => {
  it("checks the hour or half hour in IST, not UTC", () => {
    expect(isOnHalfHour(new Date("2026-12-07T04:30:00Z"))).toBe(true); // 10:00 IST
    expect(isOnHalfHour(new Date("2026-12-07T05:00:00Z"))).toBe(true); // 10:30 IST
    expect(isOnHalfHour(new Date("2026-12-07T05:15:00Z"))).toBe(false); // 10:45 IST
    expect(isOnHalfHour(new Date("2026-12-07T04:30:01Z"))).toBe(false);
  });

  it("writes rental lengths and times of day for people", () => {
    expect(formatDuration(180)).toBe("3 h");
    expect(formatDuration(150)).toBe("2 h 30 min");
    expect(formatDuration(30)).toBe("30 min");
    expect(formatDuration(26 * 60 + 30)).toBe("26 h 30 min");
  });
});

describe("formatting", () => {
  it("formats in 24-hour IST", () => {
    const d = istDateHourToUtc("2026-12-07", 14);
    expect(formatIstTime(d)).toBe("14:00");
    expect(formatIstDateTime(d)).toBe("07 Dec 2026, 14:00");
  });
});
