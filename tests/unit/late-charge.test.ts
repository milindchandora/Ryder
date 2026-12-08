import { describe, expect, it } from "vitest";
import { describeLateCharge, lateChargePaise, lateQuarters, latePerQuarterPaise } from "@/server/domain/pricing/late";

const END = new Date("2026-12-09T06:30:00Z"); // 12:00 IST
const after = (minutes: number, seconds = 0) => new Date(END.getTime() + minutes * 60_000 + seconds * 1000);
const HOURLY = 60_00; // ₹60

describe("late return charge — 25% of hourly per started 15 minutes (D-09, §10.4)", () => {
  it("is ₹15 per quarter for a ₹60/hour vehicle", () => {
    expect(latePerQuarterPaise(HOURLY, 25)).toBe(15_00);
  });
  it("on time or early costs nothing; the first minute is free", () => {
    expect(lateChargePaise(END, END, HOURLY, 25)).toBe(0);
    expect(lateChargePaise(END, after(-30), HOURLY, 25)).toBe(0);
    expect(lateChargePaise(END, after(0, 59), HOURLY, 25)).toBe(0);
  });
  it("each started 15 minutes counts", () => {
    expect(lateQuarters(END, after(1))).toBe(1);
    expect(lateChargePaise(END, after(1), HOURLY, 25)).toBe(15_00); // 1 min → 25%
    expect(lateChargePaise(END, after(15), HOURLY, 25)).toBe(15_00); // 15 min → 25%
    expect(lateChargePaise(END, after(16), HOURLY, 25)).toBe(30_00); // 16 min → 50%
    expect(lateChargePaise(END, after(30), HOURLY, 25)).toBe(30_00);
    expect(lateChargePaise(END, after(45), HOURLY, 25)).toBe(45_00); // 75%
    expect(lateChargePaise(END, after(60), HOURLY, 25)).toBe(60_00); // a full hour late = the hourly price
    expect(lateChargePaise(END, after(61), HOURLY, 25)).toBe(75_00);
  });
  it("is zero when the shop has it switched off", () => {
    expect(lateChargePaise(END, after(40), HOURLY, null)).toBe(0);
  });
  it("rounds odd amounts to the nearest paisa", () => {
    expect(latePerQuarterPaise(55_55, 25)).toBe(13_89); // ₹55.55 × 25% = ₹13.8875
  });
  it("describes the rule for customers from the vehicle's own price", () => {
    expect(describeLateCharge(HOURLY, 25)).toBe("Late return: ₹15 for every 15 minutes late (each started 15 minutes counts)");
  });
});
