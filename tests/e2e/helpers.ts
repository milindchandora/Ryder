/** Temporary test customer + session, made and removed by the e2e tests themselves (never real users' data). */
import { Client } from "pg";
import { hashSessionToken, newSessionToken } from "../../src/server/auth/otp-policy";

export const E2E_PHONE = "+919000000098";

export async function withDb<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Creates the test customer (if missing) and a session for it; returns the cookie value. */
export async function testCustomerSession(): Promise<string> {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO users (phone, name) VALUES ($1, 'E2E Test') ON CONFLICT (phone) DO UPDATE SET name = 'E2E Test' RETURNING id`,
      [E2E_PHONE],
    );
    const { token, tokenHash } = newSessionToken();
    await c.query(`INSERT INTO sessions (user_id, token_hash, expires_at, created_at) VALUES ($1, $2, now() + interval '1 hour', now())`, [
      rows[0].id,
      tokenHash,
    ]);
    return token;
  });
}

/** Removes everything the test customer made: its bookings (with payments, SMS, events), sessions and the user. */
export async function removeTestCustomer(): Promise<void> {
  await withDb(async (c) => {
    const ids = `SELECT b.id FROM bookings b JOIN users u ON u.id = b.customer_id WHERE u.phone = $1`;
    await c.query("BEGIN");
    await c.query(`DELETE FROM shop_transfers WHERE booking_id IN (${ids})`, [E2E_PHONE]);
    await c.query(`DELETE FROM payments WHERE booking_id IN (${ids})`, [E2E_PHONE]);
    await c.query(`DELETE FROM sms_outbox WHERE booking_id IN (${ids})`, [E2E_PHONE]);
    await c.query(`DELETE FROM bookings WHERE id IN (${ids})`, [E2E_PHONE]);
    await c.query(`DELETE FROM users WHERE phone = $1`, [E2E_PHONE]); // sessions go with it
    await c.query("COMMIT");
  });
}

/** IST calendar date `days` from today, YYYY-MM-DD. */
export function istDate(days: number): string {
  const d = new Date(Date.now() + 5.5 * 3600_000 + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** A session of the test's own for an existing user (e.g. the demo owner); delete it with `endSession`. */
export async function sessionFor(phone: string): Promise<{ token: string; userId: string }> {
  return withDb(async (c) => {
    const { rows } = await c.query(`SELECT id FROM users WHERE phone = $1`, [phone]);
    if (!rows[0]) throw new Error(`No user ${phone}: run npm run db:seed`);
    const { token, tokenHash } = newSessionToken();
    await c.query(`INSERT INTO sessions (user_id, token_hash, expires_at, created_at) VALUES ($1, $2, now() + interval '1 hour', now())`, [rows[0].id, tokenHash]);
    return { token, userId: rows[0].id };
  });
}

/** Removes only the session this test made, never the user's other logins. */
export async function endSession(token: string): Promise<void> {
  await withDb((c) => c.query(`DELETE FROM sessions WHERE token_hash = $1`, [hashSessionToken(token)]));
}

/**
 * A paid, confirmed booking for the test customer at `shopName`, starting at the next half hour for 2 hours, on
 * the first vehicle that is free then (stored like a real one: occupancy with the gap, captured payment, history).
 * Returns the booking and the vehicles that stayed free, for swapping.
 */
export async function confirmedTestBooking(shopName: string): Promise<{ businessId: string; bookingId: string; vehicleId: string }> {
  await testCustomerSession(); // makes sure the customer exists
  return withDb(async (c) => {
    const { rows: [shop] } = await c.query(
      `SELECT b.id, s.buffer_min, s.late_charge_enabled, s.late_charge_percent FROM businesses b JOIN business_settings s ON s.business_id = b.id WHERE b.name = $1`,
      [shopName],
    );
    if (!shop) throw new Error(`No shop "${shopName}": run npm run db:seed`);
    const { rows: [cust] } = await c.query(`SELECT id FROM users WHERE phone = $1`, [E2E_PHONE]);
    const start = new Date(Math.ceil(Date.now() / 1_800_000) * 1_800_000);
    const end = new Date(start.getTime() + 2 * 3_600_000);
    const { rows: vehicles } = await c.query(`SELECT * FROM vehicles WHERE business_id = $1 AND status = 'ACTIVE' ORDER BY registration_number`, [shop.id]);
    for (const v of vehicles) {
      const rent = Math.min(2 * v.hourly_price_paise, v.day_price_paise);
      await c.query("BEGIN");
      try {
        const { rows: [b] } = await c.query(
          `INSERT INTO bookings (business_id, vehicle_id, customer_id, status, start_at, end_at, minutes, hourly_price_paise, day_price_paise,
             rent_paise, reservation_fee_paise, balance_paise, security_deposit_paise, deposit_kind, deposit_document, accept_mode, buffer_min,
             late_charge_percent, created_at, updated_at)
           VALUES ($1,$2,$3,'CONFIRMED',$4,$5,120,$6,$7,$8::int,$9::int,$8::int-$9::int,$10,$11,$12,'AUTO',$13,$14,now(),now()) RETURNING id`,
          [shop.id, v.id, cust.id, start, end, v.hourly_price_paise, v.day_price_paise, rent, v.reservation_fee_paise, v.security_deposit_paise,
           v.deposit_kind, v.deposit_document, shop.buffer_min, shop.late_charge_enabled ? shop.late_charge_percent : null],
        );
        await c.query(
          `INSERT INTO vehicle_occupancy (vehicle_id, kind, booking_id, occupied_range)
           VALUES ($1, 'BOOKING', $2, tstzrange($3::timestamptz, $4::timestamptz + make_interval(mins => $5::int), '[)'))`,
          [v.id, b.id, start, end, shop.buffer_min],
        );
        await c.query(
          `INSERT INTO payments (booking_id, razorpay_order_id, razorpay_payment_id, amount_paise, status, captured_at)
           VALUES ($1::uuid, 'order_e2e_' || replace($1::uuid::text, '-', ''), 'pay_e2e_' || replace($1::uuid::text, '-', ''), $2, 'CAPTURED', now())`,
          [b.id, v.reservation_fee_paise],
        );
        await c.query(`INSERT INTO booking_events (booking_id, to_status, reason) VALUES ($1, 'CONFIRMED', 'End-to-end test booking')`, [b.id]);
        await c.query("COMMIT");
        return { businessId: shop.id, bookingId: b.id, vehicleId: v.id };
      } catch (e) {
        await c.query("ROLLBACK");
        if ((e as { code?: string }).code !== "23P01") throw e; // this vehicle is busy then: try the next
      }
    }
    throw new Error(`No free vehicle at "${shopName}" for the next 2 hours`);
  });
}
