/**
 * What a recharge buys (D-48, D-50). Pure; the clock and plans are passed in.
 *
 * Every plan, bigger, same or smaller, is bought as a 30-day MONTH that starts after the covered time
 * (stages.nextPeriod), like a phone recharge: the new plan starts when the current one ends, so nobody loses
 * days they paid for. Extra vehicles before then are a booster (booster.ts). Only one month may wait in line.
 */
import { nextPeriod, type SubscriptionState } from "./stages";

export type PlanTerms = { maxVehicles: number; pricePaise: number };

export type Quote = { kind: "MONTH"; amountPaise: number; start: Date; end: Date };

export function quoteSubscription(input: {
  now: Date;
  state: Pick<SubscriptionState, "trialEndsAt" | "paidUntil">;
  target: PlanTerms;
}): Quote {
  const period = nextPeriod(input.state, input.now);
  return { kind: "MONTH", amountPaise: input.target.pricePaise, start: period.start, end: period.end };
}

/** D-50: a month already waiting to start blocks another one, so at most one recharge is ever in line. */
export function monthWaitingError(waitingStart: Date | null, startLabel: string): string | null {
  return waitingStart
    ? `Your next month is already paid and starts ${startLabel}. You can recharge again once it begins.`
    : null;
}
