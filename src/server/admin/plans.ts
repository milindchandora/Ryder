/** Saves admin plan edits (rules in domain/subscription/plan-edit.ts). Callers check the admin first. */
import { eq, sql } from "drizzle-orm";
import { plans } from "@/server/db/schema";
import { checkPlanEdit, type PlanInput } from "@/server/domain/subscription/plan-edit";
import type { DbOrTx } from "@/server/bookings/core";
import type { Result } from "@/server/shops/shops";

/** Creates a plan (id null) or updates one. Plans are locked while checking, so two edits can't break a rule together. */
export async function savePlan(db: DbOrTx, id: string | null, input: PlanInput): Promise<Result> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE ${plans} IN SHARE ROW EXCLUSIVE MODE`);
    const rows = await tx.select().from(plans);
    const error = checkPlanEdit(rows, id, input);
    if (error) return { ok: false as const, error };
    const values = { name: input.name.trim(), maxVehicles: input.maxVehicles, pricePaise: input.pricePaise, isActive: input.isActive };
    if (id === null) await tx.insert(plans).values(values);
    else await tx.update(plans).set(values).where(eq(plans.id, id));
    return { ok: true as const };
  });
}
