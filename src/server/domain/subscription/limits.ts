/**
 * §11 / D-18: a shop can't have more ACTIVE vehicles than its plan allows. Pure; limits come from Plan rows.
 */

/**
 * The shop's ACTIVE vehicle limit now (D-49):
 * - paid time running now → the biggest plan among the payments covering today (an upgrade beats its month);
 * - free trial (even with a month paid ahead) → the largest plan's. TODO(OQ-7): trial limit not decided;
 * - grace or locked (nothing covers today) → the plan last paid for, else the largest plan's;
 * - null when no plans exist: no limit.
 */
export function activeVehicleLimit(input: {
  coveringMax: number | null;
  inTrial: boolean;
  lastPlanMax: number | null;
  largestPlanMax: number | null;
}): number | null {
  if (input.coveringMax !== null) return input.coveringMax;
  if (input.inTrial) return input.largestPlanMax;
  return input.lastPlanMax ?? input.largestPlanMax;
}

export function vehicleLimitError(activeNow: number, adding: number, limit: number | null): string | null {
  if (limit === null || activeNow + adding <= limit) return null;
  const left = Math.max(0, limit - activeNow);
  return (
    `Your plan allows ${limit} active vehicles and you have ${activeNow}` +
    (left > 0 ? `, so you can add ${left} more.` : ".") +
    " Set a vehicle to Inactive, or choose a bigger plan in Subscription."
  );
}

/** A shop can't move to a plan smaller than the number of vehicles it has active. */
export function planTooSmallError(activeNow: number, planMax: number): string | null {
  return activeNow > planMax
    ? `You have ${activeNow} active vehicles; this plan allows ${planMax}. Set some to Inactive first, or choose a bigger plan.`
    : null;
}
