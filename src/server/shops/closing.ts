/** D-41: the "Open for bookings" switch. Callers check `shop.closeForAWhile` first. */
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import type { Db } from "@/server/db";
import { bookings, businessSettings, openingHours } from "@/server/db/schema";
import { closeUntil } from "@/server/domain/shop/closing";
import type { DayHours } from "@/server/domain/shop/opening-hours";

async function loadHours(db: Db, businessId: string): Promise<DayHours[]> {
  const rows = await db.select().from(openingHours).where(eq(openingHours.businessId, businessId));
  return rows.map((r) => ({ weekday: r.weekday as DayHours["weekday"], openMinute: r.openMinute, closeMinute: r.closeMinute }));
}

/** Switch off: no new bookings until the end of the current (or next) opening hours. */
export async function closeShop(db: Db, businessId: string, userId: string, now: Date) {
  const until = closeUntil(now, await loadHours(db, businessId));
  await db
    .update(businessSettings)
    .set({ closedUntil: until, closedByUserId: userId, updatedAt: now })
    .where(eq(businessSettings.businessId, businessId));
  return { ok: true as const, until };
}

export async function reopenShop(db: Db, businessId: string, now: Date) {
  await db
    .update(businessSettings)
    .set({ closedUntil: null, closedByUserId: null, updatedAt: now })
    .where(eq(businessSettings.businessId, businessId));
  return { ok: true as const };
}

/** Bookings already made whose pickup falls while the shop is closed — they stay booked. */
export async function pickupsWhileClosed(db: Db, businessId: string, now: Date, until: Date) {
  const rows = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(
      and(
        eq(bookings.businessId, businessId),
        inArray(bookings.status, ["PENDING_ACCEPTANCE", "CONFIRMED"]),
        gte(bookings.startAt, new Date(now.getTime() - 3600_000)),
        lt(bookings.startAt, until),
      ),
    );
  return rows.length;
}
