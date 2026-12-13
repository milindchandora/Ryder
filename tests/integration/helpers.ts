import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "@/server/db/schema";
import type { Db } from "@/server/db";
import type { Clock } from "@/lib/time";

export function createTestDb(): { db: Db; pool: Pool } {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 5 });
  return { db: drizzle({ client: pool, schema }) as unknown as Db, pool };
}

/** Empties every table, keeping the schema. */
export async function resetDb(db: Db) {
  await db.execute(sql`
    TRUNCATE cancellation_fees, subscription_reminders, subscription_payments, sms_outbox, shop_transfers, payments, webhook_events, vehicle_occupancy, booking_events, bookings, blocks, vehicle_photos, vehicles, opening_hours, branches, business_settings, sessions, otp_challenges, business_members, businesses, users, plans, vehicle_types, cities
    RESTART IDENTITY CASCADE
  `);
}

/** A clock tests can move forward by hand. */
export function fakeClock(start: string) {
  let now = new Date(start);
  const clock: Clock = () => new Date(now);
  return {
    clock,
    advance(ms: number) {
      now = new Date(now.getTime() + ms);
    },
  };
}
