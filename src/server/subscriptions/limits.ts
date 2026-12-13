/**
 * Plan vehicle limits against the database (§11). Callers pass a transaction: the shop's row is locked first,
 * so two vehicles added at the same moment can't both squeeze under the limit.
 */
import { and, count, desc, eq, gt, inArray, lte, max, ne, sql, sum } from "drizzle-orm";
import { businesses, plans, subscriptionPayments, vehicles } from "@/server/db/schema";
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

/** The shop's ACTIVE vehicle limit at `now`, or null if no plans exist (D-50, see activeVehicleLimit). */
export async function shopVehicleLimit(db: DbOrTx, businessId: string, now: Date): Promise<number | null> {
  return (await shopVehicleLimits(db, [businessId], now)).get(businessId) ?? null;
}

/** ACTIVE vehicles per shop, in one query (shops with none are left out). */
export async function countActiveVehiclesByShop(db: DbOrTx, businessIds: string[]): Promise<Map<string, number>> {
  if (businessIds.length === 0) return new Map();
  const rows = await db
    .select({ businessId: vehicles.businessId, n: count() })
    .from(vehicles)
    .where(and(inArray(vehicles.businessId, businessIds), eq(vehicles.status, "ACTIVE")))
    .groupBy(vehicles.businessId);
  return new Map(rows.map((r) => [r.businessId, r.n]));
}

/** `shopVehicleLimit` for many shops at once: three queries whatever the number of shops (admin lists). */
export async function shopVehicleLimits(db: DbOrTx, businessIds: string[], now: Date): Promise<Map<string, number | null>> {
  if (businessIds.length === 0) return new Map();
  const shops = await db
    .select({ id: businesses.id, planMax: plans.maxVehicles, trialEndsAt: businesses.trialEndsAt })
    .from(businesses)
    .leftJoin(plans, eq(plans.id, businesses.planId))
    .where(inArray(businesses.id, businessIds));
  const coversNow = and(
    inArray(subscriptionPayments.businessId, businessIds),
    eq(subscriptionPayments.status, "PAID"),
    lte(subscriptionPayments.periodStart, now),
    gt(subscriptionPayments.periodEnd, now),
  );
  // One after another, never Promise.all: `db` may be a transaction, which runs one query at a time.
  const covering = await db
    .select({ businessId: subscriptionPayments.businessId, max: max(plans.maxVehicles) })
    .from(subscriptionPayments)
    .innerJoin(plans, eq(plans.id, subscriptionPayments.planId))
    .where(and(coversNow, ne(subscriptionPayments.kind, "BOOSTER")))
    .groupBy(subscriptionPayments.businessId);
  const boost = await db
    .select({ businessId: subscriptionPayments.businessId, n: sum(subscriptionPayments.extraVehicles).mapWith(Number) })
    .from(subscriptionPayments)
    .where(and(coversNow, eq(subscriptionPayments.kind, "BOOSTER")))
    .groupBy(subscriptionPayments.businessId);
  const largest = await largestPlanMax(db);
  const coveringOf = new Map(covering.map((r) => [r.businessId, r.max]));
  const boostOf = new Map(boost.map((r) => [r.businessId, r.n]));
  const shopOf = new Map(shops.map((r) => [r.id, r]));
  return new Map(
    businessIds.map((id) => {
      const shop = shopOf.get(id);
      return [
        id,
        activeVehicleLimit({
          coveringMax: coveringOf.get(id) ?? null,
          boosterVehicles: boostOf.get(id) ?? 0,
          inTrial: !!shop?.trialEndsAt && now < shop.trialEndsAt,
          lastPlanMax: shop?.planMax ?? null,
          largestPlanMax: largest,
        }),
      ];
    }),
  );
}

/** Locks the shop row, then checks `adding` more ACTIVE vehicles fit. Returns the error to show, or null. */
export async function checkVehicleRoom(tx: DbOrTx, businessId: string, adding: number, now: Date): Promise<string | null> {
  if (adding <= 0) return null;
  await tx.execute(sql`SELECT 1 FROM ${businesses} WHERE ${businesses.id} = ${businessId} FOR UPDATE`);
  return vehicleLimitError(await countActiveVehicles(tx, businessId), adding, await shopVehicleLimit(tx, businessId, now));
}
