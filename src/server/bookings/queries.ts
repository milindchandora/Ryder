/** Read-only booking lists for the shop dashboard and the customer's "My bookings". */
import { and, asc, desc, eq, gte, inArray, lt, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/server/db";
import { bookings, businesses, payments, users, vehicles } from "@/server/db/schema";

const row = {
  booking: bookings,
  /** D-65: start of the confirmed booking right after this one's gap on the same vehicle, if any. */
  nextRightAfterAt: sql<string | null>`(SELECT nb.start_at FROM bookings nb WHERE nb.vehicle_id = ${bookings.vehicleId} AND nb.status = 'CONFIRMED'
    AND nb.start_at = ${bookings.endAt} + make_interval(mins => ${bookings.bufferMin}) LIMIT 1)`,
  vehicle: { brand: vehicles.brand, model: vehicles.model, registrationNumber: vehicles.registrationNumber },
  customer: { name: users.name, phone: users.phone },
};

export type ShopBookingRow = Awaited<ReturnType<typeof listShopBookings>>["upcoming"][number];

/** Shop dashboard: requests waiting for an answer, vehicles out, upcoming, and recent history. */
export async function listShopBookings(db: Db, businessId: string, now: Date) {
  const base = () =>
    db
      .select(row)
      .from(bookings)
      .innerJoin(vehicles, eq(vehicles.id, bookings.vehicleId))
      .innerJoin(users, eq(users.id, bookings.customerId));
  const shop = eq(bookings.businessId, businessId);
  const [pending, out, upcoming, recent] = await Promise.all([
    base().where(and(shop, eq(bookings.status, "PENDING_ACCEPTANCE"))).orderBy(asc(bookings.acceptDeadline)),
    base().where(and(shop, eq(bookings.status, "ACTIVE"))).orderBy(asc(bookings.endAt)),
    base().where(and(shop, eq(bookings.status, "CONFIRMED"))).orderBy(asc(bookings.startAt)),
    base()
      .where(
        and(
          shop,
          inArray(bookings.status, ["COMPLETED", "DECLINED", "EXPIRED", "CANCELLED_BY_PLATFORM"]),
          gte(bookings.startAt, new Date(now.getTime() - 7 * 24 * 3600_000)),
          // Expired holds that were never paid are noise for the shop.
          or(ne(bookings.status, "EXPIRED"), inArray(bookings.id, db.select({ id: payments.bookingId }).from(payments).where(inArray(payments.status, ["AUTHORIZED", "RELEASED"])))),
        ),
      )
      .orderBy(desc(bookings.startAt))
      .limit(30),
  ]);
  return { pending, out, upcoming, recent };
}

export async function countPendingRequests(db: Db, businessId: string) {
  const rows = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.businessId, businessId), eq(bookings.status, "PENDING_ACCEPTANCE")));
  return rows.length;
}

/** A customer's own bookings, newest first. Unpaid holds that expired are left out. */
export async function listCustomerBookings(db: Db, customerId: string) {
  return db
    .select({
      booking: bookings,
      vehicle: { brand: vehicles.brand, model: vehicles.model, registrationNumber: vehicles.registrationNumber },
      shopName: businesses.name,
      paymentStatus: payments.status,
    })
    .from(bookings)
    .innerJoin(vehicles, eq(vehicles.id, bookings.vehicleId))
    .innerJoin(businesses, eq(businesses.id, bookings.businessId))
    .leftJoin(payments, eq(payments.bookingId, bookings.id))
    .where(
      and(
        eq(bookings.customerId, customerId),
        or(ne(bookings.status, "EXPIRED"), inArray(payments.status, ["AUTHORIZED", "RELEASED", "CAPTURED", "REFUNDED"])),
      ),
    )
    .orderBy(desc(bookings.startAt))
    .limit(50);
}

/** The previous customer of this vehicle, if they still have it (for "vehicle not back yet" at pickup). */
export async function vehicleStillOut(db: Db, vehicleId: string, before: Date) {
  const [b] = await db
    .select({ id: bookings.id, endAt: bookings.endAt })
    .from(bookings)
    .where(and(eq(bookings.vehicleId, vehicleId), eq(bookings.status, "ACTIVE"), lt(bookings.startAt, before)))
    .limit(1);
  return b ?? null;
}
