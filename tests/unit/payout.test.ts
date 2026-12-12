import { describe, expect, it } from "vitest";
import { payoutHoldUntil } from "@/server/domain/booking/payout";

describe("shop payout held until pickup (D-57)", () => {
  it("holds until the pickup time; a booking confirmed after pickup started is released at once", () => {
    const pickup = new Date("2026-12-13T04:30:00Z");
    expect(payoutHoldUntil(pickup, new Date("2026-12-12T15:00:00Z"))).toEqual(pickup);
    const late = new Date("2026-12-13T04:35:00Z");
    expect(payoutHoldUntil(pickup, late)).toEqual(late);
  });
});
