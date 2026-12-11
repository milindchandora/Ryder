/**
 * What a subscription payment buys (D-48, D-49). Pure; the clock and plans are passed in.
 *
 * - Same or smaller plan, or no paid time left → a MONTH: 30 days after the covered time (stages.nextPeriod).
 *   A smaller plan's lower limit therefore starts only when that month does: nobody loses days they paid for.
 * - Bigger plan while paid time is left → an UPGRADE: the bigger plan starts now (or when the paid time starts,
 *   if it's still the trial) until the paid time ends, for the price difference × days left / 30, rounded up
 *   to a whole rupee. The end date doesn't change; later months renew at the bigger plan.
 */
import { daysUntil, nextPeriod, PERIOD_DAYS, type SubscriptionState } from "./stages";

export type PlanTerms = { maxVehicles: number; pricePaise: number };

export type Quote =
  | { kind: "MONTH"; amountPaise: number; start: Date; end: Date }
  | { kind: "UPGRADE"; amountPaise: number; start: Date; end: Date; days: number };

export function quoteSubscription(input: {
  now: Date;
  state: Pick<SubscriptionState, "trialEndsAt" | "paidUntil">;
  /** Start of the paid time still to come or running now (earliest paid period that ends after now), if any. */
  paidFrom: Date | null;
  /** The plan the shop last paid for (what its paid time is on). */
  current: PlanTerms | null;
  target: PlanTerms;
}): Quote {
  const { now, state, current, target } = input;
  const paidLeft = !!state.paidUntil && state.paidUntil > now && !!input.paidFrom;
  const bigger = !!current && target.maxVehicles > current.maxVehicles && target.pricePaise > current.pricePaise;
  if (paidLeft && bigger) {
    const start = input.paidFrom! > now ? input.paidFrom! : now;
    const days = Math.max(1, daysUntil(state.paidUntil!, start));
    const diff = target.pricePaise - current!.pricePaise;
    const amountPaise = Math.max(100, Math.ceil((diff * days) / PERIOD_DAYS / 100) * 100);
    return { kind: "UPGRADE", amountPaise, start, end: state.paidUntil!, days };
  }
  const period = nextPeriod(state, now);
  return { kind: "MONTH", amountPaise: target.pricePaise, start: period.start, end: period.end };
}
