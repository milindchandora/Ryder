/**
 * D-55: an admin suspends or restores a shop or one vehicle (§5 Admin, §10.5.4). Callers check the admin first.
 *
 * - Suspending hides it from search at once (search and holds only take TRIAL/ACTIVE/GRACE shops and ACTIVE
 *   vehicles), and every booking still waiting or confirmed and not over is cancelled and refunded straight
 *   away (cancelPlatformBookings, the same step that runs for locked shops). Rentals already out finish.
 * - Restoring a shop puts it where its dates say (trial, active, payment due or locked): suspension doesn't
 *   stop or add to its trial or paid time. A restored vehicle comes back INACTIVE, so the owner switches it on
 *   when it's ready, within the plan's vehicle limit.
 */
import { and, eq, inArray, ne } from "drizzle-orm";
import { businesses, vehicles } from "@/server/db/schema";
import { SMS } from "@/server/integrations/sms/templates";
import { expectedStatus } from "@/server/domain/subscription/stages";
import { queueSms, type BookingDeps } from "@/server/bookings/core";
import { cancelPlatformBookings, ownerPhone } from "@/server/subscriptions/advance";
import type { Result } from "@/server/shops/shops";

const fail = (error: string) => ({ ok: false as const, error });

/** A suspension must say why: the owner sees it. */
export function cleanReason(reason: string): string | null {
  const r = reason.trim().replace(/\s+/g, " ");
  return r.length >= 3 && r.length <= 200 ? r : null;
}
const REASON_ERROR = "Write the reason (3–200 letters); the owner will see it.";

/** States a shop can be suspended from: approved, not already suspended. */
const SUSPENDABLE = ["TRIAL", "ACTIVE", "GRACE", "LOCKED"] as const;

export async function suspendShop(deps: BookingDeps, businessId: string, reasonInput: string): Promise<Result<{ cancelled: number }>> {
  const reason = cleanReason(reasonInput);
  if (!reason) return fail(REASON_ERROR);
  const now = deps.clock();
  const done = await deps.db.transaction(async (tx) => {
    const [shop] = await tx
      .update(businesses)
      .set({ status: "SUSPENDED", suspendedAt: now, suspendedReason: reason })
      .where(and(eq(businesses.id, businessId), inArray(businesses.status, SUSPENDABLE)))
      .returning({ name: businesses.name });
    if (!shop) return false;
    await queueSms(tx, await ownerPhone(tx, businessId), "shopSuspended", SMS.shopSuspended.text(shop.name, reason));
    return true;
  });
  if (!done) return fail("Only an approved shop that isn't suspended yet can be suspended.");
  return { ok: true, cancelled: await cancelPlatformBookings(deps) };
}

export async function restoreShop(deps: BookingDeps, businessId: string): Promise<Result<{ status: string }>> {
  const now = deps.clock();
  return deps.db.transaction(async (tx) => {
    const [shop] = await tx.select().from(businesses).where(eq(businesses.id, businessId)).for("update").limit(1);
    if (!shop || shop.status !== "SUSPENDED") return fail("This shop isn't suspended.");
    // Where the subscription clock puts it, as if it had never been stopped (any clocked state gives the same answer).
    const status = expectedStatus({ ...shop, status: "TRIAL" }, now);
    await tx.update(businesses).set({ status, suspendedAt: null, suspendedReason: null }).where(eq(businesses.id, businessId));
    await queueSms(tx, await ownerPhone(tx, businessId), "shopRestored", SMS.shopRestored.text(shop.name, `${deps.appUrl}/business/${businessId}`));
    return { ok: true as const, status };
  });
}

export async function suspendVehicle(deps: BookingDeps, vehicleId: string, reasonInput: string): Promise<Result<{ cancelled: number }>> {
  const reason = cleanReason(reasonInput);
  if (!reason) return fail(REASON_ERROR);
  const now = deps.clock();
  const done = await deps.db.transaction(async (tx) => {
    const [v] = await tx
      .update(vehicles)
      .set({ status: "SUSPENDED", suspendedReason: reason, updatedAt: now })
      .where(and(eq(vehicles.id, vehicleId), ne(vehicles.status, "SUSPENDED")))
      .returning();
    if (!v) return false;
    await queueSms(tx, await ownerPhone(tx, v.businessId), "shopVehicleSuspended", SMS.shopVehicleSuspended.text(v, reason));
    return true;
  });
  if (!done) return fail("This vehicle is already suspended.");
  return { ok: true, cancelled: await cancelPlatformBookings(deps) };
}

export async function restoreVehicle(deps: BookingDeps, vehicleId: string): Promise<Result> {
  const now = deps.clock();
  return deps.db.transaction(async (tx) => {
    const [v] = await tx
      .update(vehicles)
      .set({ status: "INACTIVE", suspendedReason: null, updatedAt: now })
      .where(and(eq(vehicles.id, vehicleId), eq(vehicles.status, "SUSPENDED")))
      .returning();
    if (!v) return fail("This vehicle isn't suspended.");
    await queueSms(
      tx,
      await ownerPhone(tx, v.businessId),
      "shopVehicleRestored",
      SMS.shopVehicleRestored.text(v, `${deps.appUrl}/business/${v.businessId}/vehicles/${v.id}`),
    );
    return { ok: true as const };
  });
}
