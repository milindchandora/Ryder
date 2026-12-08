/**
 * D-40: when a previous customer returns the vehicle late and the next customer had to wait,
 * the next customer gets a discount off the balance they pay at the shop.
 *
 * The late customer pays for every STARTED 15 minutes (rounded up); the waiting customer gets back only
 * for every FULL 15 minutes (rounded down), at the same rate. On top of that the discount is capped at the
 * late charge the shop actually collected (minus anything already given back) and at the balance due —
 * so the shop can never pay out more than it received.
 */
import { LATE_QUARTER_MINUTES } from "@/server/domain/pricing/late";

export function waitDiscountPaise(input: {
  /** Minutes from the booked pickup time until the vehicle came back. */
  waitMinutes: number;
  /** The late booking's charge per 15 minutes (0 if that shop had the late charge off). */
  perQuarterPaise: number;
  /** Late charge collected from the late customer, minus discounts already given from it. */
  collectedAvailablePaise: number;
  /** What the waiting customer still owes at the shop. */
  balancePaise: number;
}): number {
  const fullQuarters = Math.floor(Math.max(0, input.waitMinutes) / LATE_QUARTER_MINUTES);
  return Math.max(0, Math.min(fullQuarters * input.perQuarterPaise, input.collectedAvailablePaise, input.balancePaise));
}
