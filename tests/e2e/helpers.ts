/** Temporary test customer + session, made and removed by the e2e tests themselves (never real users' data). */
import { Client } from "pg";
import { newSessionToken } from "../../src/server/auth/otp-policy";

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
