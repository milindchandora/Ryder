/**
 * Plan vehicle limits against the database (§11). Callers pass a transaction: the shop's row is locked first,
 * so two vehicles added at the same moment can't both squeeze under the limit.
 */
import { and, count, desc, eq, sql } from "drizzle-orm";
import { businesses, plans, vehicles } from "@/server/db/schema";
import { activeVehicleLimit, vehicleLimitError } from "@/server/domain/subscription/limits";
import type { DbOrTx } from "@/server/bookings/core";

export async function largestPlanMax(db: DbOrTx): Promise<number | null> {
  const [p] = await db.select({ max: plans.maxVehicles }).from(plans).where(eq(plans.isActive, true)).orderBy(desc(plans.maxVehicles)).limit(1);
  return p?.max ?? null;
}

export async function countActiveVehicles(db: DbOrTx, businessId: string): Promise<number> {
  const [r] = await db.select({ n: count() }).from(vehicles).where(and(eq(vehicles.businessId, businessId), eq(vehicles.status, "ACTIVE")));
  return r.n;
}

/** The shop's ACTIVE vehicle limit, or null if no plans exist. */
export async function shopVehicleLimit(db: DbOrTx, businessId: string): Promise<number | null> {
  const [shop] = await db
    .select({ planMax: plans.maxVehicles })
    .from(businesses)
    .leftJoin(plans, eq(plans.id, businesses.planId))
    .where(eq(businesses.id, businessId))
    .limit(1);
  return activeVehicleLimit(shop?.planMax ?? null, await largestPlanMax(db));
}

/** Locks the shop row, then checks `adding` more ACTIVE vehicles fit. Returns the error to show, or null. */
export async function checkVehicleRoom(tx: DbOrTx, businessId: string, adding: number): Promise<string | null> {
  if (adding <= 0) return null;
  await tx.execute(sql`SELECT 1 FROM ${businesses} WHERE ${businesses.id} = ${businessId} FOR UPDATE`);
  return vehicleLimitError(await countActiveVehicles(tx, businessId), adding, await shopVehicleLimit(tx, businessId));
}
