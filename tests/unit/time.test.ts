import { describe, expect, it } from "vitest";
import {
  addIstDays,
  formatIstDateTime,
  formatIstTime,
  istDateHourToUtc,
  istDateOf,
  isWholeHour,
  wholeHoursBetween,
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

describe("whole hours", () => {
  it("treats IST whole hours as whole hours, even though they are UTC half-hours", () => {
    expect(isWholeHour(new Date("2026-12-07T04:30:00Z"))).toBe(true); // 10:00 IST
    expect(isWholeHour(new Date("2026-12-07T05:00:00Z"))).toBe(false); // 10:30 IST
    expect(isWholeHour(new Date("2026-12-07T04:30:01Z"))).toBe(false);
  });

  it("counts hours between two IST whole hours", () => {
    const start = istDateHourToUtc("2026-12-07", 10);
    const end = istDateHourToUtc("2026-12-08", 12);
    expect(wholeHoursBetween(start, end)).toBe(26);
  });

  it("rejects end before start", () => {
    const t = istDateHourToUtc("2026-12-07", 10);
    expect(() => wholeHoursBetween(t, t)).toThrow();
  });
});

describe("formatting", () => {
  it("formats in 24-hour IST", () => {
    const d = istDateHourToUtc("2026-12-07", 14);
    expect(formatIstTime(d)).toBe("14:00");
    expect(formatIstDateTime(d)).toBe("07 Dec 2026, 14:00");
  });
});
