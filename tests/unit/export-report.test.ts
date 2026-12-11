import { describe, expect, it } from "vitest";
import { buildBookingReport, isListed, openHoursInRange, type ReportBooking } from "@/server/domain/export/report";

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
});
