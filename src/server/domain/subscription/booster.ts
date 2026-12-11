/**
 * Vehicle booster (D-50): extra vehicles until the current paid month ends, like a data add-on.
 * Pure; the clock and plan come in.
 *
 * - Price per vehicle per month = the plan's price ÷ its vehicle limit, read from the Plan row
 *   (Starter ₹500 / 10 = ₹50, Growth ₹1,000 / 25 = ₹40, Pro ₹2,000 / 50 = ₹40).
 * - Charged only for the days left in the month: rate × vehicles × days left / 30, rounded up to a whole rupee.
 * - The plan and its end date never change.
 */
import { daysUntil, PERIOD_DAYS } from "./stages";
import type { PlanTerms } from "./quote";

/** Price of one extra vehicle for a whole month on this plan, in paise (rounded up to a whole paisa). */
export function boosterRatePaise(plan: PlanTerms): number {
  return Math.ceil(plan.pricePaise / plan.maxVehicles);
}

export type BoosterQuote = { vehicles: number; ratePaise: number; days: number; amountPaise: number; end: Date };

export function quoteBooster(input: { now: Date; plan: PlanTerms; monthEnd: Date; vehicles: number }): BoosterQuote {
  const { now, plan, monthEnd, vehicles } = input;
  if (!Number.isInteger(vehicles) || vehicles < 1) throw new Error("Add at least one vehicle.");
  const ratePaise = boosterRatePaise(plan);
  const days = Math.max(1, daysUntil(monthEnd, now));
  const amountPaise = Math.max(100, Math.ceil((ratePaise * vehicles * days) / PERIOD_DAYS / 100) * 100);
  return { vehicles, ratePaise, days, amountPaise, end: monthEnd };
}
