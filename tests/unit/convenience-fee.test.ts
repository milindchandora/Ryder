import { describe, expect, it } from "vitest";
import { convenienceFeePaise } from "@/server/domain/pricing/convenience";

describe("convenience fee (D-63)", () => {
  it("covers Razorpay's 2.36% in whole rupees: ₹100 → ₹3, ₹150 → ₹4, ₹200 → ₹5", () => {
    expect(convenienceFeePaise(100_00, 236)).toBe(3_00);
    expect(convenienceFeePaise(150_00, 236)).toBe(4_00);
    expect(convenienceFeePaise(200_00, 236)).toBe(5_00);
  });

  it("always leaves at least the reservation fee after Razorpay's cut, for any fee and rate", () => {
    for (const bps of [100, 200, 236, 300]) {
      for (let fee = 1_00; fee <= 2000_00; fee += 7_00) {
        const total = fee + convenienceFeePaise(fee, bps);
        expect(total - Math.ceil((total * bps) / 10_000)).toBeGreaterThanOrEqual(fee);
      }
    }
  });

  it("is zero when the rate is zero, and refuses nonsense rates", () => {
    expect(convenienceFeePaise(100_00, 0)).toBe(0);
    expect(() => convenienceFeePaise(100_00, -1)).toThrow();
    expect(() => convenienceFeePaise(100_00, 10_000)).toThrow();
  });
});
