import { describe, expect, it } from "vitest";
import { buildBookingReport, isListed, leastRented, openHoursInRange, rankVehicles, type ReportBooking } from "@/server/domain/export/report";

const d = (iso: string) => new Date(iso);
const base: ReportBooking = {
  id: "b1",
  vehicleId: "v1",
  status: "COMPLETED",
  startAt: d("2026-12-10T04:30:00Z"),
  endAt: d("2026-12-10T08:30:00Z"),
  hours: 4,
  acceptDeadline: null,
  customerName: "Ravi",
  customerPhone: "+919825011223",
  rentPaise: 240_00,
  reservationFeePaise: 100_00,
  balancePaise: 140_00,
  waitDiscountPaise: 0,
  lateChargeCollectedPaise: null,
};
const vehicles = [
  { id: "v1", label: "Honda Activa 6G", registrationNumber: "GJ06DR0001", terms: "" },
  { id: "v2", label: "Honda Activa 6G", registrationNumber: "GJ06DR0002", terms: "" },
];

describe("booking report (§12)", () => {
  it("leaves out checkouts still being paid and ones that expired unpaid; keeps requests the shop missed", () => {
    expect(isListed({ status: "HOLD", acceptDeadline: null })).toBe(false);
    expect(isListed({ status: "EXPIRED", acceptDeadline: null })).toBe(false);
    expect(isListed({ status: "EXPIRED", acceptDeadline: d("2026-12-10T04:40:00Z") })).toBe(true);
    expect(isListed({ status: "DECLINED", acceptDeadline: d("2026-12-10T04:40:00Z") })).toBe(true);
  });

  it("totals per vehicle and overall count only served bookings; balance is after the wait discount; late charge collected", () => {
    const r = buildBookingReport({
      vehicles,
      openHours: 13 * 2,
      bookings: [
        { ...base, id: "a", lateChargeCollectedPaise: 15_00, waitDiscountPaise: 0 },
        { ...base, id: "b", startAt: d("2026-12-11T04:30:00Z"), waitDiscountPaise: 30_00 },
        { ...base, id: "c", vehicleId: "v2", status: "DECLINED", acceptDeadline: d("2026-12-10T04:40:00Z") },
        { ...base, id: "d", vehicleId: "v2", status: "HOLD" },
      ],
    });
    expect(r).toMatchObject({ listed: 3, counted: 2, hours: 8 });
    expect(r.money).toEqual({ rentPaise: 480_00, feePaise: 200_00, balancePaise: 250_00, latePaise: 15_00 });
    expect(r.sections[0]).toMatchObject({ counted: 2, hours: 8, busyPercent: 31 }); // 8 of 26 h
    expect(r.sections[1]).toMatchObject({ counted: 0, hours: 0, busyPercent: 0, money: { rentPaise: 0 } });
    expect(r.sections[1].bookings.map((b) => b.id)).toEqual(["c"]);
    expect(r.busyPercent).toBe(15); // 8 of 2 vehicles × 26 h
    expect(r.statusCounts).toEqual([
      { status: "COMPLETED", count: 2 },
      { status: "DECLINED", count: 1 },
    ]);
  });

  it("day by day: each IST day lists all its bookings in pickup order, any vehicle, with a day total", () => {
    const r = buildBookingReport({
      vehicles,
      openHours: 26,
      bookings: [
        // 11 Dec 17:00 IST, on v2, and 11 Dec 10:00 IST, on v1: listed by time, not by vehicle.
        { ...base, id: "late", vehicleId: "v2", startAt: d("2026-12-11T11:30:00Z") },
        { ...base, id: "early", startAt: d("2026-12-11T04:30:00Z"), lateChargeCollectedPaise: 15_00 },
        { ...base, id: "declined", vehicleId: "v2", status: "DECLINED", acceptDeadline: d("2026-12-10T04:40:00Z") },
        // 10 Dec 23:30 UTC is 11 Dec 05:00 IST: belongs to the 11th.
        { ...base, id: "night", startAt: d("2026-12-10T23:30:00Z") },
        { ...base, id: "hold", status: "HOLD" },
      ],
    });
    expect(r.days.map((x) => x.date)).toEqual(["2026-12-10", "2026-12-11"]);
    expect(r.days[0]).toMatchObject({ counted: 0, hours: 0, money: { rentPaise: 0 } });
    expect(r.days[0].bookings.map((b) => b.id)).toEqual(["declined"]);
    expect(r.days[1].bookings.map((b) => b.id)).toEqual(["night", "early", "late"]);
    expect(r.days[1]).toMatchObject({ counted: 3, hours: 12, money: { rentPaise: 720_00, feePaise: 300_00, balancePaise: 420_00, latePaise: 15_00 } });
  });

  it("a range with no bookings or no opening hours still builds", () => {
    const r = buildBookingReport({ vehicles, openHours: 0, bookings: [] });
    expect(r).toMatchObject({ listed: 0, counted: 0, busyPercent: null, statusCounts: [] });
  });

  it("open hours add up each day's weekday hours; closed days count 0", () => {
    const minutes = new Map([
      [1, 13 * 60],
      [2, 13 * 60],
    ]);
    expect(openHoursInRange([{ weekday: 1 }, { weekday: 2 }, { weekday: 0 }], minutes)).toBe(26);
  });

  it("stats: vehicles ranked by rent, inactive ones without bookings left out; the least rented one is pointed out", () => {
    const fleet = [
      { id: "v1", label: "Activa", registrationNumber: "A1", terms: "", active: true },
      { id: "v2", label: "Jupiter", registrationNumber: "A2", terms: "", active: true },
      { id: "v3", label: "Pulsar", registrationNumber: "A3", terms: "", active: true },
      { id: "v4", label: "Old", registrationNumber: "A4", terms: "", active: false },
    ];
    const r = buildBookingReport({
      vehicles: fleet,
      openHours: 40,
      bookings: [
        { ...base, id: "a", vehicleId: "v2", hours: 10, rentPaise: 600_00 },
        { ...base, id: "b", vehicleId: "v1", hours: 8, rentPaise: 480_00 },
        { ...base, id: "c", vehicleId: "v1", hours: 8, rentPaise: 480_00 },
      ],
    });
    const ranked = rankVehicles(r.sections);
    expect(ranked.map((s) => s.vehicle.id)).toEqual(["v1", "v2", "v3"]); // ₹960, ₹600, ₹0; v4 inactive, no bookings
    expect(r.busyPercent).toBe(16); // 26 h of 4 vehicles × 40 h
    expect(leastRented(ranked, r.busyPercent)?.vehicle.id).toBe("v3"); // 0% < half of 16%
    expect(leastRented(ranked.slice(0, 2), r.busyPercent)).toBeNull(); // v2 at 25% isn't below half
    expect(leastRented(ranked, 0)).toBeNull(); // nothing rented: no tip
    expect(leastRented(ranked.slice(0, 1), r.busyPercent)).toBeNull(); // one vehicle: nothing to compare
  });
});
