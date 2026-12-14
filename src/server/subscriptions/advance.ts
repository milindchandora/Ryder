/**
 * The subscription clock (§11, D-20, D-21), run by the sweeper every minute. Safe to run twice or in parallel:
 * each status change only applies if the shop is still in the status it was read in, each reminder is
 * recorded under a primary key before it is queued, and each booking moves through `transition`.
 */
import { and, eq, gt, inArray, type SQL } from "drizzle-orm";
import { bookings, businessMembers, businesses, payments, subscriptionReminders, users, vehicles } from "@/server/db/schema";
import { formatIstDate } from "@/lib/time";
import { SMS } from "@/server/integrations/sms/templates";
import { coveredUntil, expectedStatus, graceDay, GRACE_DAYS, GRACE_REMINDER_DAYS, lockAt } from "@/server/domain/subscription/stages";
import { loadBookingContext, queueSms, transition, type BookingDeps, type DbOrTx } from "@/server/bookings/core";
import { refundCaptured } from "@/server/bookings/checkout";
import { reportError } from "@/lib/report-error";

export type SubscriptionReport = { movedToGrace: number; locked: number; restored: number; reminders: number; bookingsCancelled: number };

export async function advanceSubscriptions(deps: BookingDeps): Promise<SubscriptionReport> {
  const now = deps.clock();
  const report: SubscriptionReport = { movedToGrace: 0, locked: 0, restored: 0, reminders: 0, bookingsCancelled: 0 };

  const shops = await deps.db
    .select({ id: businesses.id, name: businesses.name, status: businesses.status, trialEndsAt: businesses.trialEndsAt, paidUntil: businesses.paidUntil })
    .from(businesses)
    .where(inArray(businesses.status, ["TRIAL", "ACTIVE", "GRACE"]));

  for (const shop of shops) {
    const next = expectedStatus(shop, now);
    if (next !== shop.status) {
      const moved = await deps.db.transaction(async (tx) => {
        const [row] = await tx
          .update(businesses)
          .set({ status: next })
          .where(and(eq(businesses.id, shop.id), eq(businesses.status, shop.status)))
          .returning({ id: businesses.id });
        if (!row) return false;
        if (next === "LOCKED") {
          const end = coveredUntil(shop)!;
          if (await claimReminder(tx, shop.id, end, GRACE_DAYS)) {
            await queueSms(tx, await ownerPhone(tx, shop.id), "shopLocked", SMS.shopLocked.text(shop.name, subscriptionLink(deps.appUrl, shop.id)));
          }
        }
        return true;
      });
      if (moved) {
        if (next === "GRACE") report.movedToGrace++;
        else if (next === "LOCKED") report.locked++;
        else report.restored++;
      }
    }

    const day = graceDay(shop, now);
    if (next === "GRACE" && day !== null && (GRACE_REMINDER_DAYS as readonly number[]).includes(day)) {
      const end = coveredUntil(shop)!;
      const sent = await deps.db.transaction(async (tx) => {
        if (!(await claimReminder(tx, shop.id, end, day))) return false;
        await queueSms(tx, await ownerPhone(tx, shop.id), "shopGraceReminder", SMS.shopGraceReminder.text(shop.name, formatIstDate(lockAt(shop)!), subscriptionLink(deps.appUrl, shop.id)));
        return true;
      });
      if (sent) report.reminders++;
    }
  }

  report.bookingsCancelled = await cancelPlatformBookings(deps);
  return report;
}

export const subscriptionLink = (appUrl: string, businessId: string) => `${appUrl}/business/${businessId}/subscription`;

/** Records a reminder as sent; false if it already was. */
export async function claimReminder(tx: DbOrTx, businessId: string, coverageEnd: Date, day: number): Promise<boolean> {
  const rows = await tx
    .insert(subscriptionReminders)
    .values({ businessId, coverageEnd, graceDay: day })
    .onConflictDoNothing()
    .returning({ businessId: subscriptionReminders.businessId });
  return rows.length > 0;
}

export async function ownerPhone(db: DbOrTx, businessId: string): Promise<string | null> {
  const [o] = await db
    .select({ phone: users.phone })
    .from(businessMembers)
    .innerJoin(users, eq(users.id, businessMembers.userId))
    .where(and(eq(businessMembers.businessId, businessId), eq(businessMembers.role, "OWNER")))
    .limit(1);
  return o?.phone ?? null;
}

/**
 * D-21 / §10.5.4, D-55: a locked or suspended shop, or a suspended vehicle, can't serve its bookings, so every
 * booking still waiting or confirmed (and not over yet) is cancelled. One whose time passed without pickup is a
 * no-show: left alone until the no-show policy exists (OQ-5). A captured fee is refunded and the shop's transfer
 * reversed; an authorization not yet captured is released (Razorpay auto-refunds it, D-39). Bookings already
 * picked up are left to finish. Runs every sweep, so a booking confirmed in the moment the shop locked is caught
 * on the next run; admin suspensions call it straight away.
 */
export async function cancelPlatformBookings(deps: BookingDeps): Promise<number> {
  // Two lookups instead of one OR across the joins, so each starts from the few closed shops or suspended
  // vehicles and uses an index (scale, 2026-12-14). A booking found by both is handled once.
  const open = (closed: SQL) =>
    deps.db
      .select({ id: bookings.id, status: bookings.status, shopStatus: businesses.status, vehicleStatus: vehicles.status })
      .from(bookings)
      .innerJoin(businesses, eq(businesses.id, bookings.businessId))
      .innerJoin(vehicles, eq(vehicles.id, bookings.vehicleId))
      .where(and(closed, inArray(bookings.status, ["PENDING_ACCEPTANCE", "CONFIRMED"]), gt(bookings.endAt, deps.clock())));
  const [byShop, byVehicle] = await Promise.all([
    open(inArray(bookings.businessId, deps.db.select({ id: businesses.id }).from(businesses).where(inArray(businesses.status, ["LOCKED", "SUSPENDED"])))),
    open(inArray(bookings.vehicleId, deps.db.select({ id: vehicles.id }).from(vehicles).where(eq(vehicles.status, "SUSPENDED")))),
  ]);
  const due = [...new Map([...byShop, ...byVehicle].map((r) => [r.id, r])).values()];

  let n = 0;
  for (const { id, status, shopStatus, vehicleStatus } of due) {
    const now = deps.clock();
    const from = status as "PENDING_ACCEPTANCE" | "CONFIRMED";
    const reason =
      shopStatus === "LOCKED"
        ? "The shop's account is closed (not subscribed)"
        : shopStatus === "SUSPENDED"
          ? "RYDER suspended the shop"
          : vehicleStatus === "SUSPENDED"
            ? "RYDER suspended the vehicle"
            : "Cancelled by RYDER";
    const cancelled = await deps.db.transaction(async (tx) => {
      const b = await transition(tx, id, from, "CANCELLED_BY_PLATFORM", { now, reason });
      if (!b) return false;
      await tx
        .update(payments)
        .set({ status: "RELEASED", releasedAt: now, updatedAt: now })
        .where(and(eq(payments.bookingId, id), eq(payments.status, "AUTHORIZED")));
      const ctx = (await loadBookingContext(tx, id))!;
      await queueSms(tx, ctx.customer.phone, "customerCancelledByPlatform", SMS.customerCancelledByPlatform.text(ctx.vehicle, b), id);
      return true;
    });
    if (!cancelled) continue;
    n++;
    // Outside the transaction: the refund calls Razorpay. refundCaptured is idempotent; if it fails here, the
    // next sweep retries it (see retryPlatformRefunds).
    try {
      await refundCaptured(deps, id, reason);
    } catch (e) {
      reportError("Refund for a cancelled booking failed; will retry", e, { bookingId: id });
    }
  }

  await retryPlatformRefunds(deps);
  return n;
}

/** A cancelled booking whose captured fee wasn't refunded yet (Razorpay was down) is retried. */
async function retryPlatformRefunds(deps: BookingDeps) {
  const left = await deps.db
    .select({ id: bookings.id })
    .from(bookings)
    .innerJoin(payments, eq(payments.bookingId, bookings.id))
    .where(and(eq(bookings.status, "CANCELLED_BY_PLATFORM"), eq(payments.status, "CAPTURED")));
  for (const { id } of left) {
    try {
      await refundCaptured(deps, id, "Cancelled by RYDER (retry)");
    } catch (e) {
      reportError("Refund retry failed", e, { bookingId: id });
    }
  }
}
