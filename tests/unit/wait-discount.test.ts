import { describe, expect, it } from "vitest";
import { waitDiscountPaise } from "@/server/domain/booking/wait-discount";

// ₹60/h at 25% → ₹15 (1500 paise) per 15 minutes.
const base = { perQuarterPaise: 1500, collectedAvailablePaise: 100_00, balancePaise: 100_00 };

describe("wait discount (D-40): full 15 minutes only, never more than collected or owed", () => {
  it.each([
    [0, 0],
    [14, 0],
    [15, 1500],
    [29, 1500],
    [30, 3000],
    [44, 3000],
    [45, 4500],
  ])("waited %i min → %i paise", (waitMinutes, expected) => {
    expect(waitDiscountPaise({ ...base, waitMinutes })).toBe(expected);
  });

  it("is capped by the late charge actually collected", () => {
    expect(waitDiscountPaise({ ...base, waitMinutes: 45, collectedAvailablePaise: 2000 })).toBe(2000);
  });

  it("is capped by the balance the waiting customer owes", () => {
    expect(waitDiscountPaise({ ...base, waitMinutes: 45, balancePaise: 1000 })).toBe(1000);
  });

  it("is never negative", () => {
    expect(waitDiscountPaise({ ...base, waitMinutes: -10 })).toBe(0);
    expect(waitDiscountPaise({ ...base, waitMinutes: 30, collectedAvailablePaise: -500 })).toBe(0);
  });

  it("the late customer always pays at least what the waiting customer gets back", () => {
    // Late customer: each STARTED quarter; waiting customer: each FULL quarter.
    for (let m = 1; m <= 120; m++) {
      const paid = Math.ceil(m / 15) * 1500;
      expect(waitDiscountPaise({ ...base, waitMinutes: m, collectedAvailablePaise: paid })).toBeLessThanOrEqual(paid);
    }
  });
});
