/**
 * Times RYDER's busiest reads and jobs against the ryder_load database (fill it first: npm run load:seed).
 * Each check runs once to warm up, then three times; the table shows the slowest, and marks anything over its target.
 * Targets: search < 300 ms, a page's data < 1 s, a sweeper tick < 1 s, a 3-month PDF < 5 s.
 *
 * Usage: npm run load:check
 * Creates one hold and lets the sweeper run (that's what is being timed); everything else only reads.
 */
import { resultsByShop } from "@/server/domain/availability/results-by-shop";
import { groupIdenticalVehicles } from "@/server/domain/availability/group";
import { rankShops } from "@/server/domain/shop/location";
import { openStatus } from "@/server/domain/shop/closing";
import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { loadDatabaseUrl, timed } from "./load-db";

process.env.DATABASE_URL = loadDatabaseUrl();

type Row = { name: string; ms: number; target: number; note: string };
const rows: Row[] = [];

async function check<T>(name: string, target: number, fn: () => Promise<T>, note: (v: T) => string = () => "", runs = 3) {
  let worst = 0;
  let last: T | undefined;
  if (runs > 1) await fn(); // warm-up, not counted: a live server has its caches warm
  for (let i = 0; i < runs; i++) {
    const { ms, value } = await timed(fn);
    worst = Math.max(worst, ms);
    last = value;
  }
  rows.push({ name, ms: worst, target, note: note(last as T) });
  process.stdout.write(".");
}

async function main() {
  // Bring ryder_load up to the latest migrations first (only ever this database, see load-db.ts).
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  const applied = async () =>
    Number((await client.query("SELECT count(*) FROM drizzle.__drizzle_migrations").catch(() => ({ rows: [{ count: 0 }] }))).rows[0].count);
  const before = await applied();
  await migrate(drizzle({ client }), { migrationsFolder: "src/server/db/migrations" });
  // A migration that rewrites rows (e.g. 0018 on ~1M bookings) leaves dead rows and old statistics behind,
  // which made later checks look several times slower than they are. Clean up before measuring.
  if ((await applied()) !== before) {
    process.stdout.write("New migrations applied: VACUUM ANALYZE… ");
    await client.query("VACUUM ANALYZE");
    console.log("done");
  }
  await client.end();

  const { db } = await import("../../src/server/db");
  const { sql } = await import("drizzle-orm");
  const time = await import("../../src/lib/time");
  const { searchAvailableVehicles } = await import("../../src/server/availability/search");
  const { getShopListing, listShops, shopShowcase } = await import("../../src/server/listings/shop");
  const { createHold, listOccupancy } = await import("../../src/server/availability/occupancy");
  const { sweep } = await import("../../src/server/bookings/sweeper");
  const { listShopBookings, listCustomerBookings, countPendingRequests } = await import("../../src/server/bookings/queries");
  const admin = await import("../../src/server/admin/queries");
  const { loadShopReport } = await import("../../src/server/export/bookings");

  const now = new Date();
  const today = time.istDateOf(now);
  const tomorrow = time.addIstDays(today, 1);
  const monthStart = time.istDateHourToUtc(`${today.slice(0, 8)}01`, 0);

  const pick = async <T>(q: ReturnType<typeof sql>) => (await db.execute(q)).rows[0] as T;
  const city = await pick<{ id: string }>(sql`SELECT id FROM cities WHERE slug = 'load-city'`);
  const shop = await pick<{ id: string; name: string }>(sql`
    SELECT b.id, b.name FROM businesses b JOIN bookings k ON k.business_id = b.id
    WHERE b.status = 'ACTIVE' GROUP BY b.id ORDER BY count(*) DESC LIMIT 1`);
  const customer = await pick<{ id: string; phone: string }>(sql`
    SELECT u.id, u.phone FROM users u JOIN bookings k ON k.customer_id = u.id GROUP BY u.id ORDER BY count(*) DESC LIMIT 1`);

  const start = time.istDateHourToUtc(tomorrow, 10);
  const end = time.istDateHourToUtc(tomorrow, 14);
  let freeVehicle: string | undefined;

  await check("Search: whole city, tomorrow 10–14", 300, async () => searchAvailableVehicles(db, new Date(), { cityId: city.id, start, end }), (r) => {
    freeVehicle = r[0]?.vehicleId;
    return `${r.length} free`;
  });
  await check("Shop page: one shop, tomorrow 10–14", 300, async () => {
    const listing = await getShopListing(db, shop.id);
    const free = await searchAvailableVehicles(db, new Date(), { cityId: city.id, start, end, businessId: shop.id });
    return { listed: listing?.catalog.length ?? 0, free: free.length };
  }, (r) => `${r.free} of ${r.listed} free`);
  await check("Search results by shop (D-72), nearest first", 300, async () => {
    const [found, shops] = await Promise.all([searchAvailableVehicles(db, new Date(), { cityId: city.id, start, end }), listShops(db, city.id)]);
    const ranked = rankShops(shops.map((s) => ({ ...s, status: openStatus(new Date(), s.hours, s.closedUntil) })), { lat: 22.307, lng: 73.181 });
    return resultsByShop(ranked, groupIdenticalVehicles(found), "near");
  }, (r) => `${r.length} shops with something free`);
  await check("Shops list (whole city)", 300, () => listShops(db, city.id), (r) => `${r.length} shops`);
  await check("Home: shops + swipe rows (10 shops)", 300, async () => {
    const shops = await listShops(db, city.id);
    return shopShowcase(db, shops.slice(0, 10).map((s) => s.id), 8);
  }, (r) => `${[...r.values()].reduce((n, m) => n + m.length, 0)} cards`);
  if (freeVehicle) {
    const vehicleId = freeVehicle;
    await check("Hold (checkout step 1)", 300, async () => createHold({ db, clock: () => new Date() }, { customerId: customer.id, vehicleId, start, end }), (r) => (r.ok ? "held" : `refused: ${r.reason}`), 1);
  }

  const noopGateway = {
    keyId: "load",
    createOrder: async () => ({ orderId: "order_load_noop" }),
    fetchPayment: async (id: string) => ({ id, orderId: null, status: "authorized" as const, amountPaise: 1 }),
    fetchOrderPayments: async () => [],
    capture: async () => {},
    refund: async () => ({ refundId: "rfnd_load_noop" }),
  };
  const quietSms = { sendOtp: async () => {}, send: async () => {} };
  const deps = { db, clock: () => new Date(), gateway: noopGateway, appUrl: "http://localhost" };
  await check("Sweeper tick (first)", 1000, () => sweep(deps, quietSms), (r) => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([, n]) => n))), 1);
  await check("Sweeper tick (steady)", 1000, () => sweep(deps, quietSms), (r) => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([, n]) => n))));

  await check("Shop: bookings page", 1000, () => listShopBookings(db, shop.id, new Date()), (r) => Object.entries(r).map(([k, v]) => `${k} ${v.length}`).join(", "));
  await check("Shop: pending count", 300, () => countPendingRequests(db, shop.id));
  await check("Shop: calendar (2 days)", 1000, () => listOccupancy(db, shop.id, time.istDateHourToUtc(today, 0), time.istDateHourToUtc(time.addIstDays(today, 2), 0), new Date()), (r) => `${r.length} items`);
  await check("Customer: my bookings (busiest)", 1000, () => listCustomerBookings(db, customer.id), (r) => `${r.length} rows`);

  const month = { from: time.addIstDays(today, -29), to: today };
  const quarter = { from: time.addIstDays(today, -91), to: today };
  await check("Stats / PDF data: 30 days", 1000, () => loadShopReport(db, shop.id, month), (r) => `${r.report.counted} served`);
  await check("Stats / PDF data: 92 days", 1000, () => loadShopReport(db, shop.id, quarter), (r) => `${r.report.counted} served`, 1);
  // The PDF library needs the normal React build, so it runs in a child process without react-server.
  // Each PDF gets 3 minutes; one that doesn't finish is reported, not waited on.
  for (const days of [29, 91]) {
    const limit = 180_000;
    try {
      const out = execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/load/check-pdf.ts", shop.id, String(days)], {
        encoding: "utf8",
        timeout: limit,
        killSignal: "SIGKILL",
      });
      for (const line of out.split("\n").filter((l) => l.startsWith("{"))) rows.push(JSON.parse(line) as Row);
    } catch {
      rows.push({ name: `PDF render: ${days + 1} days`, ms: limit, target: 5000, note: "did not finish within 3 minutes" });
    }
    process.stdout.write(".");
  }

  await check("Admin: overview", 1000, () => admin.platformOverview(db, new Date(), monthStart));
  await check("Admin: approvals count", 300, () => admin.countPendingShops(db));
  await check("Admin: shops list", 1000, () => admin.listShops(db, { now: new Date() }), (r) => `${r.length} rows`);
  await check("Admin: shop status counts", 300, () => admin.shopStatusCounts(db));
  await check("Admin: one shop", 1000, () => admin.getShopForAdmin(db, shop.id, new Date()));
  await check("Admin: vehicles list", 1000, () => admin.listVehicles(db, {}), (r) => `${r.length} rows`);
  await check("Admin: vehicles search", 1000, () => admin.listVehicles(db, { q: "LD0000" }), (r) => `${r.length} rows`);
  await check("Admin: customers list", 1000, () => admin.listCustomers(db, {}), (r) => `${r.length} rows`);
  await check("Admin: customers search phone", 1000, () => admin.listCustomers(db, { q: customer.phone.slice(-6) }), (r) => `${r.length} rows`);
  await check("Admin: bookings list", 1000, () => admin.listBookings(db, {}), (r) => `${r.length} rows`);
  await check("Admin: bookings by status", 1000, () => admin.listBookings(db, { status: "DECLINED" }), (r) => `${r.length} rows`);
  await check("Admin: bookings search phone", 1000, () => admin.listBookings(db, { q: customer.phone.slice(-6) }), (r) => `${r.length} rows`);
  await check("Admin: bookings of one shop", 1000, () => admin.listBookings(db, { businessId: shop.id }), (r) => `${r.length} rows`);

  console.log(`\n\nShop: ${shop.name} · customer ${customer.phone}\n`);
  let slow = 0;
  for (const r of rows) {
    const over = r.ms > r.target;
    if (over) slow++;
    console.log(`${over ? "SLOW" : " ok "}  ${r.name.padEnd(36)} ${String(Math.round(r.ms)).padStart(6)} ms  (target ${r.target})  ${r.note}`);
  }
  console.log(slow ? `\n${slow} check(s) over target.` : "\nAll checks within target.");
  process.exit(slow ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
