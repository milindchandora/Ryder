/** D-63: the one row of platform-wide settings (created with its defaults if missing). */
import { eq } from "drizzle-orm";
import { platformSettings } from "@/server/db/schema";
import type { DbOrTx } from "@/server/bookings/core";

export async function getPlatformSettings(db: DbOrTx) {
  const [row] = await db.select().from(platformSettings).where(eq(platformSettings.id, 1)).limit(1);
  if (row) return row;
  await db.insert(platformSettings).values({ id: 1 }).onConflictDoNothing();
  return (await db.select().from(platformSettings).where(eq(platformSettings.id, 1)).limit(1))[0];
}

/** Admin only (checked by the caller): Razorpay's rate in basis points, e.g. 236 = 2.36%. */
export async function setPaymentFeeBps(db: DbOrTx, bps: number, now: Date) {
  await getPlatformSettings(db);
  await db.update(platformSettings).set({ paymentFeeBps: bps, updatedAt: now }).where(eq(platformSettings.id, 1));
}
