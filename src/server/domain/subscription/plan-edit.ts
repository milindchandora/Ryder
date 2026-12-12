/**
 * Admin edits to subscription plans (D-18: plans are data, editable by admin; OQ-1: admin can add tiers).
 * Pure. Rules chosen so an edit never hurts a shop that already relies on a plan:
 * - Price changes apply to payments made from now on; paid months keep what was paid.
 * - A plan's vehicle limit can be raised, never lowered: shops on it may already run that many vehicles.
 * - The largest live plan can't be switched off: the free trial uses its limit (D-51), so trial shops would
 *   suddenly be over their limit. Add a bigger plan first.
 * - At least one plan stays on, so shops can always pay.
 */
export type PlanRow = { id: string; name: string; maxVehicles: number; pricePaise: number; isActive: boolean };
export type PlanInput = { name: string; maxVehicles: number; pricePaise: number; isActive: boolean };

export function checkPlanEdit(plans: PlanRow[], id: string | null, next: PlanInput): string | null {
  const name = next.name.trim();
  if (!name || name.length > 40) return "Give the plan a name (up to 40 letters).";
  if (plans.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) return "Another plan already has this name.";
  if (!Number.isInteger(next.maxVehicles) || next.maxVehicles < 1 || next.maxVehicles > 10_000) return "Vehicles must be a whole number from 1.";
  if (!Number.isInteger(next.pricePaise) || next.pricePaise < 100 || next.pricePaise > 100_000_00) {
    return "Price must be between ₹1 and ₹1,00,000 a month.";
  }
  if (id === null) return null; // a new plan: nothing relies on it yet

  const current = plans.find((p) => p.id === id);
  if (!current) return "Plan not found.";
  if (next.maxVehicles < current.maxVehicles) {
    return `The vehicle limit can only go up (now ${current.maxVehicles}): shops on this plan may already use them.`;
  }
  if (current.isActive && !next.isActive) {
    const live = plans.filter((p) => p.isActive && p.id !== id);
    if (live.length === 0) return "Keep at least one plan on, so shops can pay.";
    const largest = Math.max(...plans.filter((p) => p.isActive).map((p) => p.maxVehicles));
    if (current.maxVehicles >= largest && !live.some((p) => p.maxVehicles >= current.maxVehicles)) {
      return "This is the largest plan: the free trial uses its limit. Add a bigger plan before switching it off.";
    }
  }
  return null;
}
