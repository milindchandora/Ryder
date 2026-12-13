/**
 * D-65: bookings back to back on one vehicle: the next one starts exactly when the earlier one's 30-minute gap
 * ends (end + buffer), so a late return makes the next customer wait. Used for the on-screen notices, the
 * confirmation SMS lines and the one return reminder. Lookups use the (vehicle_id, start_at) index.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { bookings } from "@/server/db/schema";
import type { DbOrTx } from "./core";

type B = { id: string; vehicleId: string; startAt: Date; endAt: Date; bufferMin: number };

/** The confirmed booking that starts right after this one's gap, if any. */
export async function nextRightAfter(db: DbOrTx, b: B) {
  const [n] = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.vehicleId, b.vehicleId),
        eq(bookings.status, "CONFIRMED"),
        eq(bookings.startAt, new Date(b.endAt.getTime() + b.bufferMin * 60_000)),
      ),
    )
    .limit(1);
  return n ?? null;
}

/** The confirmed or running booking whose gap ends exactly when this one starts, if any. */
export async function previousRightBefore(db: DbOrTx, b: B) {
  const [p] = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.vehicleId, b.vehicleId),
        inArray(bookings.status, ["CONFIRMED", "ACTIVE"]),
        sql`${bookings.endAt} + make_interval(mins => ${bookings.bufferMin}) = ${b.startAt.toISOString()}::timestamptz`,
      ),
    )
    .limit(1);
  return p ?? null;
}
