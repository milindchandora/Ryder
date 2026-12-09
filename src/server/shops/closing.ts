/** D-41: close the shop for a while / reopen it. Callers check `shop.closeForAWhile` first. */
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import type { Db } from "@/server/db";
import { bookings, businessSettings, openingHours } from "@/server/db/schema";
import { closeUntil, CLOSE_OPTIONS, type CloseOption } from "@/server/domain/shop/closing";
import type { DayHours } from "@/server/domain/shop/opening-hours";

export async function closeShopForAWhile(db: Db, businessId: string, userId: string, option: string, now: Date) {
  if (!CLOSE_OPTIONS.includes(option as CloseOption)) return { ok: false as const, error: "Choose how long to close." };
  const rows = await db.select().from(openingHours).where(eq(openingHours.businessId, businessId));
  const hours = rows.map((r) => ({ weekday: r.weekday as DayHours["weekday"], openMinute: r.openMinute, closeMinute: r.closeMinute }));
  const until = closeUntil(option as CloseOption, now, hours);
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
