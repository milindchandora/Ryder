/**
 * §11 / D-18: a shop can't have more ACTIVE vehicles than its plan allows. Pure; limits come from Plan rows.
 */

/**
 * The shop's limit: its paid plan's, or — while it has never paid (trial) — the largest active plan's.
 * TODO(OQ-7): trial limit not decided; default = the largest plan. Null = no plans exist, so no limit.
 */
export function activeVehicleLimit(paidPlanMax: number | null, largestPlanMax: number | null): number | null {
  return paidPlanMax ?? largestPlanMax;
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
