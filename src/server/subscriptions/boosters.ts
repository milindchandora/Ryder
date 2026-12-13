/**
 * When boosters end (D-50), run by the sweeper with the subscription clock. Safe to run twice or in parallel.
 *
 * - 2 days before a booster ends, if the vehicles active then wouldn't fit, the owner gets one SMS.
 * - A shop with more ACTIVE vehicles than its limit allows (a booster ended, or a smaller month began) has
 *   its newest ones set to INACTIVE. Bookings already made on them still go ahead: only search hides them.
 */
import { and, count, desc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { formatIstDate } from "@/lib/time";
import { businesses, subscriptionPayments, vehicles } from "@/server/db/schema";
import { SMS } from "@/server/integrations/sms/templates";
import { queueSms, type BookingDeps } from "@/server/bookings/core";
import { countActiveVehicles, shopVehicleLimit, shopVehicleLimits } from "./limits";
import { claimReminder, ownerPhone, subscriptionLink } from "./advance";

export const BOOSTER_WARNING_DAYS = 2;
/** The booster warning is recorded in subscription_reminders under this "grace day" (grace days are ≥ 0). */
export const BOOSTER_WARNING_KEY = -BOOSTER_WARNING_DAYS;

export async function warnBoostersEnding(deps: BookingDeps): Promise<number> {
  const now = deps.clock();
  const soon = new Date(now.getTime() + BOOSTER_WARNING_DAYS * 24 * 60 * 60 * 1000);
  const ending = await deps.db
    .selectDistinct({ businessId: subscriptionPayments.businessId, end: subscriptionPayments.periodEnd, name: businesses.name })
    .from(subscriptionPayments)
    .innerJoin(businesses, eq(businesses.id, subscriptionPayments.businessId))
    .where(
      and(
        eq(subscriptionPayments.kind, "BOOSTER"),
        eq(subscriptionPayments.status, "PAID"),
        gt(subscriptionPayments.periodEnd, now),
        lte(subscriptionPayments.periodEnd, soon),
        lte(subscriptionPayments.periodStart, now),
        inArray(businesses.status, ["ACTIVE", "GRACE"]),
      ),
    );

  let sent = 0;
  for (const b of ending) {
    const end = b.end!;
    const limitThen = await shopVehicleLimit(deps.db, b.businessId, end);
    const active = await countActiveVehicles(deps.db, b.businessId);
    if (limitThen === null || active <= limitThen) continue;
    const ok = await deps.db.transaction(async (tx) => {
      if (!(await claimReminder(tx, b.businessId, end, BOOSTER_WARNING_KEY))) return false;
      const lastDay = formatIstDate(new Date(end.getTime() - 1));
      await queueSms(
        tx,
        await ownerPhone(tx, b.businessId),
        "shopBoosterEnding",
        SMS.shopBoosterEnding.text(b.name, active - limitThen, lastDay, subscriptionLink(deps.appUrl, b.businessId)),
      );
      return true;
    });
    if (ok) sent++;
  }
  return sent;
}

export async function enforceVehicleLimits(deps: BookingDeps): Promise<number> {
  const shops = await deps.db
    .select({ id: businesses.id, name: businesses.name, active: count(vehicles.id) })
    .from(businesses)
    .innerJoin(vehicles, and(eq(vehicles.businessId, businesses.id), eq(vehicles.status, "ACTIVE")))
    .where(inArray(businesses.status, ["TRIAL", "ACTIVE", "GRACE"]))
    .groupBy(businesses.id, businesses.name);

  // Scale: every shop's limit in three queries, then only shops over it are locked and checked again.
  const limits = await shopVehicleLimits(deps.db, shops.map((x) => x.id), deps.clock());
  let off = 0;
  for (const shop of shops) {
    const now = deps.clock();
    const limit = limits.get(shop.id) ?? null;
    if (limit === null || shop.active <= limit) continue;
    off += await deps.db.transaction(async (tx) => {
      // Same lock as adding a vehicle (checkVehicleRoom), then count again.
      await tx.execute(sql`SELECT 1 FROM ${businesses} WHERE ${businesses.id} = ${shop.id} FOR UPDATE`);
      const excess = (await countActiveVehicles(tx, shop.id)) - ((await shopVehicleLimit(tx, shop.id, now)) ?? Infinity);
      if (excess <= 0) return 0;
      const newest = await tx
        .select({ id: vehicles.id })
        .from(vehicles)
        .where(and(eq(vehicles.businessId, shop.id), eq(vehicles.status, "ACTIVE")))
        .orderBy(desc(vehicles.createdAt), desc(vehicles.registrationNumber))
        .limit(excess);
      await tx
        .update(vehicles)
        .set({ status: "INACTIVE", updatedAt: now })
        .where(inArray(vehicles.id, newest.map((v) => v.id)));
      await queueSms(tx, await ownerPhone(tx, shop.id), "shopVehiclesSwitchedOff", SMS.shopVehiclesSwitchedOff.text(shop.name, newest.length, subscriptionLink(deps.appUrl, shop.id)));
      return newest.length;
    });
  }
  return off;
}
