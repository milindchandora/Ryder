import { describe, expect, it } from "vitest";
import { SMS } from "@/server/integrations/sms/templates";

const v = { brand: "Honda", model: "Activa 6G", registrationNumber: "GJ06AB1234" };
const b = { startAt: new Date("2026-12-12T04:30:00Z"), endAt: new Date("2026-12-12T08:30:00Z"), reservationFeePaise: 150_00, balancePaise: 330_00 };

describe("refund SMS (D-56)", () => {
  it("every refund text tells the customer the amount and when to expect it", () => {
    for (const text of [SMS.customerNotConfirmed.text(v, b), SMS.customerCancelledByPlatform.text(v, b)]) {
      expect(text).toContain("₹150");
      expect(text).toContain("usually reaches your account in 5-7 working days");
    }
  });
});
