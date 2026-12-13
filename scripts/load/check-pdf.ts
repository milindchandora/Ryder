/**
 * Part of npm run load:check: times the booking PDF for one range (shop id, days before today). Runs in its own process because
 * the PDF library can't load under the react-server condition the rest of the check needs.
 * Prints one JSON line per check.
 */
import { loadDatabaseUrl, timed } from "./load-db";

process.env.DATABASE_URL = loadDatabaseUrl();

async function main() {
  const { db } = await import("../../src/server/db");
  const { sql } = await import("drizzle-orm");
  const time = await import("../../src/lib/time");
  const { loadShopReport } = await import("../../src/server/export/bookings");
  const { renderBookingPdf } = await import("../../src/server/export/pdf");

  const shopId = process.argv[2];
  const days = Number(process.argv[3]);
  if (!shopId || !Number.isInteger(days)) throw new Error("Pass the shop id and the number of days before today.");
  const today = time.istDateOf(new Date());
  const target = days > 31 ? 15000 : 5000;
  const label = `${days + 1} days`;
  {
    const range = { from: time.addIstDays(today, -days), to: today };
    const data = await loadShopReport(db, shopId, range);
    const { ms, value } = await timed(() => renderBookingPdf(data, new Date()));
    const pages = (value.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    console.log(JSON.stringify({ name: `PDF render: ${label}`, ms, target, note: `${Math.round(value.length / 1024)} KB, ${pages} pages` }));
  }
  await db.execute(sql`SELECT 1`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
