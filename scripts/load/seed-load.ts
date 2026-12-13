/**
 * Fills the ryder_load database with production-sized data, to measure RYDER at scale:
 * ~300 shops in one city, ~6,000 vehicles, 50,000 customers, ~1M bookings over 2 years
 * (with payments, occupancy rows, shop transfers, events and sent SMS), plus maintenance blocks.
 *
 * Usage: npm run load:seed            (creates ryder_load if missing, migrates, wipes it, fills it)
 * Never touches the dev or test database (see load-db.ts). All phone numbers are fake (+91 6/7/8/9 ranges
 * with zero padding) and all registration numbers start with LD.
 */
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { databaseName, loadDatabaseUrl } from "./load-db";

const SHOPS = 300;
const CUSTOMERS = 50_000;
const HISTORY_DAYS = 730;
/** Chance that a vehicle has a booking in each of its two daily slots. Tuned for ~1M bookings. */
const SLOT_CHANCE = 0.21;

const url = loadDatabaseUrl();
const name = databaseName(url);

async function ensureDatabase() {
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const c = new Client({ connectionString: admin.toString() });
  await c.connect();
  const exists = await c.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
  if (exists.rowCount === 0) await c.query(`CREATE DATABASE "${name}"`);
  await c.end();
}

// Today's IST midnight as timestamptz.
const T0 = `(date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`;

const STEPS: [string, string][] = [
  [
    "reference data",
    `
    INSERT INTO cities (slug, name, state, is_active) VALUES ('load-city', 'Load City', 'Gujarat', true);
    INSERT INTO vehicle_types (slug, name, is_enabled) VALUES ('bike', 'Bike', true), ('scooter', 'Scooter', true);
    INSERT INTO plans (name, max_vehicles, price_paise) VALUES ('Starter', 10, 50000), ('Growth', 25, 100000), ('Pro', 50, 200000);
    INSERT INTO users (phone, name, is_admin) VALUES ('+916000000000', 'Load Admin', true);
    `,
  ],
  [
    "users",
    `
    INSERT INTO users (phone, name, created_at)
      SELECT '+917' || lpad(g::text, 9, '0'), 'Customer ' || g, now() - (g % 700) * interval '1 day'
      FROM generate_series(1, ${CUSTOMERS}) g;
    INSERT INTO users (phone, name) SELECT '+918' || lpad(g::text, 9, '0'), 'Owner ' || g FROM generate_series(1, ${SHOPS}) g;
    INSERT INTO users (phone, name) SELECT '+919' || lpad(g::text, 9, '0'), 'Staff ' || g FROM generate_series(1, ${SHOPS * 2}) g;
    CREATE TEMP TABLE cust AS
      SELECT row_number() OVER (ORDER BY phone) AS n, id FROM users WHERE phone LIKE '+917%';
    CREATE INDEX ON cust (n);
    `,
  ],
  [
    "shops",
    `
    CREATE TEMP TABLE shop AS
    SELECT g AS n, gen_random_uuid() AS id, gen_random_uuid() AS branch_id,
      (CASE WHEN g <= 240 THEN 'ACTIVE' WHEN g <= 265 THEN 'TRIAL' WHEN g <= 280 THEN 'GRACE'
            WHEN g <= 290 THEN 'LOCKED' WHEN g <= 295 THEN 'SUSPENDED' ELSE 'PENDING_APPROVAL' END) AS status,
      4 + (g * 13 % 33) AS nveh,
      (CASE WHEN g % 3 = 0 THEN 'AUTO' ELSE 'MANUAL' END) AS accept_mode
    FROM generate_series(1, ${SHOPS}) g;

    -- Dates follow the real rules (IST midnights, D-48), so the sweeper finds nothing to change.
    ALTER TABLE shop ADD approved_at timestamptz, ADD trial_ends_at timestamptz, ADD paid_until timestamptz, ADD last_day timestamptz;
    UPDATE shop SET approved_at = ${T0} - CASE status
        WHEN 'ACTIVE' THEN 200 + (n * 37 % 530)
        WHEN 'TRIAL' THEN n % 25
        WHEN 'GRACE' THEN 35
        WHEN 'LOCKED' THEN 100
        WHEN 'SUSPENDED' THEN 300
        ELSE 0 END * interval '1 day'
      WHERE status <> 'PENDING_APPROVAL';
    UPDATE shop SET trial_ends_at = approved_at + interval '30 days' WHERE approved_at IS NOT NULL;
    UPDATE shop SET paid_until = ${T0} + (1 + n % 28) * interval '1 day' WHERE status IN ('ACTIVE', 'SUSPENDED');
    UPDATE shop SET paid_until = ${T0} - interval '50 days' WHERE status = 'LOCKED';
    -- Last day with bookings: a locked shop stopped at its lock; everyone else runs to tomorrow.
    UPDATE shop SET last_day = CASE WHEN status = 'LOCKED' THEN paid_until + interval '9 days' ELSE ${T0} + interval '1 day' END;

    INSERT INTO businesses (id, name, city_id, status, contact_phone, approved_at, trial_ends_at, plan_id, paid_until,
                            suspended_at, suspended_reason, created_at)
    SELECT s.id, 'Load Rentals ' || lpad(s.n::text, 3, '0'), (SELECT id FROM cities WHERE slug = 'load-city'),
      s.status::business_status, '+918' || lpad(s.n::text, 9, '0'), s.approved_at, s.trial_ends_at,
      CASE WHEN s.paid_until IS NULL THEN NULL
           ELSE (SELECT id FROM plans WHERE name = CASE WHEN s.nveh <= 10 THEN 'Starter' WHEN s.nveh <= 25 THEN 'Growth' ELSE 'Pro' END) END,
      s.paid_until,
      CASE WHEN s.status = 'SUSPENDED' THEN now() - interval '3 days' END,
      CASE WHEN s.status = 'SUSPENDED' THEN 'Load test: suspended shop' END,
      coalesce(s.approved_at, now()) - interval '2 days'
    FROM shop s;

    INSERT INTO branches (id, business_id, city_id, address, area)
    SELECT s.branch_id, s.id, (SELECT id FROM cities WHERE slug = 'load-city'), 'Shop ' || s.n || ', Main Road',
      (ARRAY['Alkapuri','Fatehgunj','Sayajigunj','Karelibaug','Gotri','Manjalpur','Akota','Nizampura','Waghodia Road','Vasna','Sama','Gorwa'])[1 + s.n % 12]
    FROM shop s;

    INSERT INTO business_settings (business_id, accept_mode) SELECT id, accept_mode::accept_mode FROM shop;
    INSERT INTO opening_hours (business_id, weekday, open_minute, close_minute)
      SELECT s.id, w, 480, 1260 FROM shop s CROSS JOIN generate_series(0, 6) w;

    INSERT INTO business_members (business_id, user_id, role)
      SELECT s.id, u.id, 'OWNER' FROM shop s JOIN users u ON u.phone = '+918' || lpad(s.n::text, 9, '0');
    INSERT INTO business_members (business_id, user_id, role)
      SELECT s.id, u.id, 'STAFF' FROM shop s CROSS JOIN generate_series(0, 1) k
      JOIN users u ON u.phone = '+919' || lpad((s.n * 2 - k)::text, 9, '0');
    ALTER TABLE shop ADD staff_id uuid;
    UPDATE shop s SET staff_id = u.id FROM users u WHERE u.phone = '+919' || lpad((s.n * 2)::text, 9, '0');

    -- Paid months, back to back, ending at paid_until, never before the trial ended.
    INSERT INTO subscription_payments (business_id, plan_id, kind, amount_paise, razorpay_order_id, razorpay_payment_id,
                                       status, period_start, period_end, created_at, paid_at)
    SELECT b.id, b.plan_id, 'MONTH', p.price_paise, 'order_loadsub_' || s.n || '_' || k, 'pay_loadsub_' || s.n || '_' || k,
      'PAID', b.paid_until - k * interval '30 days', b.paid_until - (k - 1) * interval '30 days',
      b.paid_until - k * interval '30 days' - interval '2 days', b.paid_until - k * interval '30 days' - interval '2 days'
    FROM shop s JOIN businesses b ON b.id = s.id JOIN plans p ON p.id = b.plan_id
    CROSS JOIN generate_series(1, 26) k
    WHERE b.paid_until - k * interval '30 days' >= b.trial_ends_at;
    `,
  ],
  [
    "vehicles",
    `
    CREATE TEMP TABLE veh AS
    SELECT gen_random_uuid() AS id, s.id AS business_id, s.branch_id, s.status AS shop_status, s.accept_mode,
      s.approved_at, s.last_day, s.staff_id,
      row_number() OVER (ORDER BY s.n, k) AS gn, k
    FROM shop s CROSS JOIN LATERAL generate_series(1, s.nveh) k;
    ALTER TABLE veh ADD hourly int, ADD day int, ADD fee int, ADD status text, ADD dep_kind text, ADD dep int;
    UPDATE veh SET hourly = 4000 + (gn * 7 % 6) * 1000;
    UPDATE veh SET day = hourly * 10,
      fee = CASE WHEN hourly >= 5000 AND gn % 4 = 0 THEN 15000 ELSE 10000 END,
      status = CASE WHEN k % 17 = 0 THEN 'INACTIVE' WHEN k % 53 = 0 THEN 'MAINTENANCE' ELSE 'ACTIVE' END,
      dep_kind = CASE WHEN gn % 5 = 0 THEN 'DOCUMENT' ELSE 'MONEY' END,
      dep = CASE WHEN gn % 5 = 0 THEN 0 WHEN gn % 3 = 0 THEN 0 ELSE 100000 END;

    INSERT INTO vehicles (id, business_id, branch_id, vehicle_type_id, brand, model, registration_number, model_year,
                          hourly_price_paise, day_price_paise, reservation_fee_paise, min_duration_hours,
                          security_deposit_paise, deposit_kind, deposit_document, status, created_at)
    SELECT v.id, v.business_id, v.branch_id,
      (SELECT id FROM vehicle_types WHERE slug = CASE WHEN v.gn % 2 = 0 THEN 'bike' ELSE 'scooter' END),
      (ARRAY['Honda','TVS','Bajaj','Hero','Suzuki','Royal Enfield'])[(1 + v.gn % 6)::int],
      (ARRAY['Activa 6G','Jupiter','Pulsar 150','Splendor+','Access 125','Classic 350'])[(1 + v.gn % 6)::int],
      'LD' || lpad(v.gn::text, 8, '0'), 2020 + (v.gn % 6)::int,
      v.hourly, v.day, v.fee, 3, v.dep, v.dep_kind::deposit_kind,
      CASE WHEN v.dep_kind = 'DOCUMENT' THEN 'Original Aadhaar or college ID' END,
      v.status::vehicle_status, coalesce(v.approved_at, now())
    FROM veh v;
    `,
  ],
  [
    "bookings (generate)",
    `
    -- Two slots per vehicle per day that can never overlap, on the hour or half hour (D-61): 08:00–10:00 start
    -- for 3–4 h (back by 14:00, busy until 14:30 with the 30-minute gap), 15:00–17:00 start for 3–4 h (back by
    -- 21:00, the closing time). Opening hours are 08:00–21:00.
    CREATE TEMP TABLE bk AS
    SELECT gen_random_uuid() AS id, v.id AS vehicle_id, v.business_id, v.shop_status, v.accept_mode, v.staff_id,
      v.hourly, v.day, v.fee, v.dep, v.dep_kind, v.status AS vehicle_status,
      d AS day_start, slot,
      (CASE WHEN slot = 1 THEN 480 ELSE 900 END + floor(random() * 5) * 30)::int AS start_min,
      ((6 + floor(random() * 3)) * 30)::int AS minutes,
      (1 + floor(random() * ${CUSTOMERS}))::int AS cust_n,
      random() AS r1, random() AS r2, random() AS r3
    FROM veh v
    CROSS JOIN LATERAL generate_series(greatest(v.approved_at, ${T0} - ${HISTORY_DAYS} * interval '1 day'),
                                       v.last_day, interval '1 day') d
    CROSS JOIN (VALUES (1), (2)) AS slots(slot)
    WHERE v.approved_at IS NOT NULL AND random() < ${SLOT_CHANCE};

    ALTER TABLE bk ADD start_at timestamptz, ADD end_at timestamptz, ADD created_at timestamptz,
      ADD status text, ADD paid boolean, ADD rent int, ADD late_min int, ADD customer_id uuid;
    UPDATE bk SET start_at = day_start + start_min * interval '1 minute',
                  end_at = day_start + (start_min + minutes) * interval '1 minute',
                  rent = least(ceil(minutes / 30 * hourly / 2.0)::int, day);
    UPDATE bk SET created_at = start_at - (1 + floor(r3 * 30)) * interval '1 hour';
    -- Not created in the future: bookings for later today/tomorrow were made a little while ago.
    UPDATE bk SET created_at = least(created_at, now() - (5 + floor(r3 * 600)) * interval '1 minute');
    UPDATE bk SET customer_id = c.id FROM cust c WHERE c.n = bk.cust_n;

    -- Statuses as the real flow leaves them.
    UPDATE bk SET status = CASE
        WHEN end_at <= now() THEN CASE
          WHEN r1 < 0.05 THEN 'EXPIRED_UNPAID'
          WHEN r1 < 0.10 THEN CASE WHEN accept_mode = 'AUTO' THEN 'COMPLETED' WHEN r1 < 0.08 THEN 'DECLINED' ELSE 'EXPIRED' END
          WHEN r1 < 0.105 THEN 'CANCELLED_BY_PLATFORM'
          WHEN r1 < 0.11 THEN 'CONFIRMED'  -- confirmed but never picked up (no-show, OQ-5)
          ELSE 'COMPLETED' END
        WHEN start_at <= now() THEN CASE WHEN r1 < 0.85 THEN 'ACTIVE' ELSE 'CONFIRMED' END
        ELSE CASE
          WHEN r1 < 0.08 THEN 'EXPIRED_UNPAID'
          WHEN r1 < 0.10 THEN CASE WHEN accept_mode = 'MANUAL' THEN 'PENDING_ACCEPTANCE' ELSE 'CONFIRMED' END
          WHEN r1 < 0.11 THEN 'HOLD'
          ELSE 'CONFIRMED' END
      END;
    -- Shops that can't serve now: their open bookings were cancelled by RYDER (D-21, D-55).
    UPDATE bk SET status = 'CANCELLED_BY_PLATFORM'
      WHERE shop_status IN ('SUSPENDED', 'LOCKED') AND status IN ('CONFIRMED', 'PENDING_ACCEPTANCE', 'HOLD') AND end_at > now() - interval '3 days';
    -- Vehicles switched off have nothing coming up.
    UPDATE bk SET status = 'EXPIRED_UNPAID' WHERE vehicle_status <> 'ACTIVE' AND end_at > now() AND status <> 'EXPIRED_UNPAID';
    -- Only a hold made in the last minutes is still a hold.
    UPDATE bk SET created_at = now() - interval '2 minutes' WHERE status = 'HOLD';
    UPDATE bk SET created_at = now() - interval '3 minutes' WHERE status = 'PENDING_ACCEPTANCE';
    UPDATE bk SET paid = status NOT IN ('EXPIRED_UNPAID', 'HOLD');
    UPDATE bk SET late_min = CASE WHEN status = 'COMPLETED' AND r2 < 0.10 THEN 1 + floor(r3 * 40)::int ELSE 0 END;
    `,
  ],
  [
    "bookings (insert)",
    `
    INSERT INTO bookings (id, business_id, vehicle_id, customer_id, status, start_at, end_at, minutes, hold_expires_at,
      hourly_price_paise, day_price_paise, rent_paise, reservation_fee_paise, balance_paise, security_deposit_paise,
      deposit_kind, deposit_document, accept_mode, buffer_min, late_charge_percent, accept_deadline,
      accept_reminder_sent_at, pickup_reminder_sent_at, picked_up_at, picked_up_by_user_id, documents_verified,
      returned_at, returned_by_user_id, late_charge_calculated_paise, late_charge_collected_paise, created_at, updated_at)
    SELECT id, business_id, vehicle_id, customer_id,
      (CASE status WHEN 'EXPIRED_UNPAID' THEN 'EXPIRED' ELSE status END)::booking_status,
      start_at, end_at, minutes,
      CASE WHEN status IN ('HOLD', 'EXPIRED_UNPAID') THEN created_at + interval '5 minutes' END,
      hourly, day, rent, fee, rent - fee, dep, dep_kind::deposit_kind,
      CASE WHEN dep_kind = 'DOCUMENT' THEN 'Original Aadhaar or college ID' END,
      accept_mode::accept_mode, 30, 25,
      CASE WHEN accept_mode = 'MANUAL' AND paid THEN created_at + interval '12 minutes' END,
      CASE WHEN status = 'PENDING_ACCEPTANCE' THEN NULL WHEN accept_mode = 'MANUAL' AND paid THEN created_at + interval '10 minutes' END,
      CASE WHEN paid AND start_at - interval '1 hour' <= now() THEN start_at - interval '1 hour' END,
      CASE WHEN status IN ('ACTIVE', 'COMPLETED') THEN start_at + (r2 * 15) * interval '1 minute' END,
      CASE WHEN status IN ('ACTIVE', 'COMPLETED') THEN staff_id END,
      status IN ('ACTIVE', 'COMPLETED'),
      CASE WHEN status = 'COMPLETED' THEN end_at + CASE WHEN late_min > 0 THEN late_min ELSE -floor(r3 * 20) END * interval '1 minute' END,
      CASE WHEN status = 'COMPLETED' THEN staff_id END,
      CASE WHEN status = 'COMPLETED' THEN ceil(late_min / 15.0)::int * round(hourly * 25 / 100.0)::int END,
      CASE WHEN status = 'COMPLETED' THEN ceil(late_min / 15.0)::int * round(hourly * 25 / 100.0)::int END,
      created_at, greatest(created_at, least(end_at, now()))
    FROM bk;
    `,
  ],
  [
    "payments, transfers",
    `
    INSERT INTO payments (booking_id, razorpay_order_id, razorpay_payment_id, amount_paise, status, captured_at,
                          released_at, refund_id, refunded_at, created_at, updated_at)
    SELECT id, 'order_load_' || replace(id::text, '-', ''),
      CASE WHEN paid THEN 'pay_load_' || replace(id::text, '-', '') END,
      fee,
      (CASE
        WHEN NOT paid THEN 'CREATED'
        WHEN status = 'PENDING_ACCEPTANCE' THEN 'AUTHORIZED'
        WHEN status IN ('DECLINED', 'EXPIRED') THEN 'RELEASED'
        WHEN status = 'CANCELLED_BY_PLATFORM' THEN 'REFUNDED'
        ELSE 'CAPTURED' END)::payment_status,
      CASE WHEN paid AND status IN ('CONFIRMED', 'ACTIVE', 'COMPLETED', 'CANCELLED_BY_PLATFORM') THEN created_at + interval '2 minutes' END,
      CASE WHEN status IN ('DECLINED', 'EXPIRED') THEN created_at + interval '45 minutes' END,
      CASE WHEN status = 'CANCELLED_BY_PLATFORM' THEN 'rfnd_load_' || replace(id::text, '-', '') END,
      CASE WHEN status = 'CANCELLED_BY_PLATFORM' THEN least(start_at, now()) END,
      created_at, created_at
    FROM bk;

    INSERT INTO shop_transfers (booking_id, business_id, amount_paise, mode, transferred_at, on_hold_until, reversed_at)
    SELECT id, business_id, fee, 'SIMULATED', created_at + interval '2 minutes', greatest(start_at, created_at + interval '2 minutes'),
      CASE WHEN status = 'CANCELLED_BY_PLATFORM' THEN least(start_at, now()) END
    FROM bk WHERE paid AND status IN ('CONFIRMED', 'ACTIVE', 'COMPLETED', 'CANCELLED_BY_PLATFORM');
    `,
  ],
  [
    "occupancy, blocks",
    `
    -- Every booking got an occupancy row at its hold; only slot-holding statuses keep it active (§8.4).
    INSERT INTO vehicle_occupancy (vehicle_id, kind, booking_id, occupied_range, is_active, hold_expires_at)
    SELECT vehicle_id, 'BOOKING', id, tstzrange(start_at, end_at + interval '30 minutes', '[)'),
      status IN ('HOLD', 'PENDING_ACCEPTANCE', 'CONFIRMED', 'ACTIVE'),
      CASE WHEN status = 'HOLD' THEN created_at + interval '5 minutes' END
    FROM bk;

    -- Morning maintenance before opening (06:00–08:00) on ~3% of vehicle-days; never overlaps a booking.
    CREATE TEMP TABLE blk AS
    SELECT gen_random_uuid() AS id, v.id AS vehicle_id, v.business_id, v.staff_id,
      d + interval '6 hours' AS start_at, d + interval '8 hours' AS end_at
    FROM veh v
    CROSS JOIN LATERAL generate_series(greatest(v.approved_at, ${T0} - ${HISTORY_DAYS} * interval '1 day'), v.last_day, interval '1 day') d
    WHERE v.approved_at IS NOT NULL AND random() < 0.03;
    INSERT INTO blocks (id, business_id, vehicle_id, start_at, end_at, reason, note, created_by_user_id, created_at)
      SELECT id, business_id, vehicle_id, start_at, end_at, 'MAINTENANCE', 'Service', staff_id, start_at - interval '1 day' FROM blk;
    INSERT INTO vehicle_occupancy (vehicle_id, kind, block_id, occupied_range, is_active)
      SELECT vehicle_id, 'BLOCK', id, tstzrange(start_at, end_at, '[)'), true FROM blk;
    `,
  ],
  [
    "events, SMS",
    `
    INSERT INTO booking_events (booking_id, from_status, to_status, actor_user_id, reason, created_at)
      SELECT id, NULL, 'HOLD', customer_id, NULL, created_at FROM bk;
    INSERT INTO booking_events (booking_id, from_status, to_status, actor_user_id, reason, created_at)
      SELECT id, 'HOLD', (CASE WHEN status = 'EXPIRED_UNPAID' THEN 'EXPIRED' WHEN status = 'PENDING_ACCEPTANCE' THEN 'PENDING_ACCEPTANCE'
                               WHEN status IN ('DECLINED', 'EXPIRED') THEN 'PENDING_ACCEPTANCE' ELSE 'CONFIRMED' END)::booking_status,
        NULL, NULL, created_at + interval '2 minutes'
      FROM bk WHERE status <> 'HOLD';
    INSERT INTO booking_events (booking_id, from_status, to_status, actor_user_id, reason, created_at)
      SELECT id, (CASE WHEN status IN ('DECLINED', 'EXPIRED') THEN 'PENDING_ACCEPTANCE' ELSE 'CONFIRMED' END)::booking_status,
        (CASE WHEN status = 'COMPLETED' THEN 'ACTIVE' ELSE status END)::booking_status, staff_id, NULL, created_at + interval '10 minutes'
      FROM bk WHERE status IN ('DECLINED', 'EXPIRED', 'ACTIVE', 'COMPLETED', 'CANCELLED_BY_PLATFORM');

    INSERT INTO sms_outbox (to_phone, template, body, booking_id, status, attempts, created_at, sent_at)
      SELECT '+917' || lpad(cust_n::text, 9, '0'), 'customerConfirmed', 'Load test message', id, 'SENT', 1,
        created_at + interval '2 minutes', created_at + interval '3 minutes'
      FROM bk WHERE paid;
    `,
  ],
  ["analyze", `ANALYZE;`],
];

async function main() {
  await ensureDatabase();
  const c = new Client({ connectionString: url });
  await c.connect();
  console.log(`Load database: ${name}`);
  await migrate(drizzle({ client: c }), { migrationsFolder: "src/server/db/migrations" });

  const tables = await c.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
  await c.query(`TRUNCATE ${tables.rows.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);

  const started = performance.now();
  for (const [label, sql] of STEPS) {
    const t = performance.now();
    await c.query(sql);
    console.log(`  ${label.padEnd(22)} ${((performance.now() - t) / 1000).toFixed(1)} s`);
  }

  const counts = await c.query(`
    SELECT (SELECT count(*) FROM businesses) AS shops, (SELECT count(*) FROM vehicles) AS vehicles,
           (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM bookings) AS bookings,
           (SELECT count(*) FROM vehicle_occupancy WHERE is_active) AS live_occupancy,
           (SELECT count(*) FROM booking_events) AS events, (SELECT pg_size_pretty(pg_database_size(current_database()))) AS size`);
  console.log("\nCounts:", counts.rows[0]);
  console.log(`Done in ${((performance.now() - started) / 1000).toFixed(0)} s.`);
  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
