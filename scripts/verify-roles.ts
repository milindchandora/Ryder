/**
 * Phase 1 gate check: each role can open only its own area.
 * Creates a temporary session per role, requests each page from a running server, then cleans up.
 * Usage: start the app (npm run build && npx next start -p 3100), then:
 *   npx tsx --env-file=.env.local scripts/verify-roles.ts http://localhost:3100
 */
import { eq } from "drizzle-orm";
import { db } from "../src/server/db";
import { blocks, businesses, users } from "../src/server/db/schema";
import { createSession, deleteSessionByToken } from "../src/server/auth/session";
import { istDateOf } from "../src/lib/time";

const base = process.argv[2] ?? "http://localhost:3100";
const CUSTOMER_PHONE = "+919111111111";

const roles = {
  admin: process.env.ADMIN_PHONE ? `+91${process.env.ADMIN_PHONE.slice(-10)}` : "",
  owner: "+919000000001",
  staff: "+919000000002",
  customer: CUSTOMER_PHONE,
};

type Check = [keyof typeof roles | "guest", string, string | null, string | null];

// [role, path, text that MUST appear, text that must NOT appear]
function checks(shop: string, demoBlockDay: string): Check[] {
  const b = `/business/${shop}`;
  return [
    ["guest", "/", "Every rental shop near you", null],
    ["guest", "/search", "Find a vehicle in", null],
    ["guest", "/login", "Log in to RYDER", null],
    ["guest", "/business", "/login?next=%2Fbusiness", "Your shops"],
    ["guest", "/admin", "/login?next=%2Fadmin", "Platform overview"],
    ["guest", b, "/login", "Activa"],
    ["customer", "/", "Log out", null],
    ["customer", "/", "Every rental shop near you", "Open shop dashboard"],
    ["owner", "/", "Open shop dashboard", "Register your shop"],
    ["staff", "/", "Open shop dashboard", null],
    ["admin", "/", "Open admin panel", null],
    ["customer", "/business", "Register your shop", "Your shops"],
    ["customer", "/admin", null, "Platform overview"],
    ["customer", `${b}/vehicles`, null, "Activa"],
    ["staff", "/business", "Staff", "Register your shop"],
    ["staff", "/admin", null, "Platform overview"],
    ["staff", `${b}/vehicles`, "Activa", "Add vehicle"],
    ["staff", `${b}/calendar`, "Tap a free hour", null],
    ["customer", `${b}/calendar`, null, "Tap a free hour"],
    ["owner", `${b}/calendar?date=${demoBlockDay}`, "Demo walk-in customer", null],
    ["staff", `${b}/bookings`, "Waiting for your answer", null],
    ["owner", b, "Open for bookings", "Closed for new bookings"],
    ["owner", b, "How bookings are confirmed", null], // D-47: owners choose
    ["staff", b, null, "How bookings are confirmed"],
    ["staff", b, "Open for bookings", null],
    ["customer", b, null, "Open for bookings"],
    ["customer", `${b}/bookings`, null, "Waiting for your answer"],
    ["guest", "/bookings", "/login?next=%2Fbookings", "No bookings yet"],
    ["customer", "/bookings", "My bookings", null],
    ["staff", `${b}/vehicles/new`, null, "Registration number"],
    ["staff", `${b}/profile`, null, "Opening hours"],
    ["staff", `${b}/staff`, null, "Add staff"],
    // Phase 6: owners see plans and can pay; staff and customers can't open the page.
    ["owner", `${b}/subscription`, "days left", null],
    ["owner", `${b}/subscription`, "Starter", null],
    // Which buttons show depends on the shop's data (a month already in line hides them, D-50); this text always shows.
    ["owner", `${b}/subscription`, "charges no commission on bookings", null],
    ["owner", `${b}/subscription`, null, 'disabled=""'], // every plan's Pay button must be usable
    ["owner", b, `${b}/subscription`, null], // owners have the Subscription link…
    ["staff", b, null, `${b}/subscription`], // …staff don't
    ["staff", `${b}/subscription`, null, "charges no commission on bookings"],
    ["customer", `${b}/subscription`, null, "charges no commission on bookings"],
    ["admin", `${b}/subscription`, "charges no commission on bookings", null],
    // Phase 7: the booking PDF — owners and admins (also when locked, D-22), never staff or customers.
    ["owner", `${b}/export`, "Download PDF", null],
    ["owner", b, `${b}/export`, null],
    ["staff", b, null, `${b}/export`],
    ["staff", `${b}/export`, null, "Download PDF"],
    ["customer", `${b}/export`, null, "Download PDF"],
    ["admin", `${b}/export`, "Download PDF", null],
    ["owner", `${b}/export/pdf?from=${demoBlockDay}&to=${demoBlockDay}`, "%PDF-", null],
    ["staff", `${b}/export/pdf?from=${demoBlockDay}&to=${demoBlockDay}`, null, "%PDF-"],
    ["guest", `${b}/export/pdf?from=${demoBlockDay}&to=${demoBlockDay}`, null, "%PDF-"],
    // Phase 7: basic stats — owners and admins (shows money), never staff or customers.
    ["owner", `${b}/stats`, "Your vehicles, best first", null],
    ["owner", b, `${b}/stats`, null],
    ["staff", b, null, `${b}/stats`],
    ["staff", `${b}/stats`, null, "Your vehicles, best first"],
    ["customer", `${b}/stats`, null, "Your vehicles, best first"],
    ["admin", `${b}/stats?period=7d`, "Your vehicles, best first", null],
    ["owner", "/business", "Owner", "Register your shop"],
    ["owner", "/admin", null, "Platform overview"],
    ["owner", `${b}/vehicles`, "Add vehicle", null],
    ["owner", `${b}/vehicles/new`, "Registration number", null],
    ["owner", `${b}/profile`, "Opening hours", null],
    ["owner", `${b}/staff`, "Add staff", null],
    ["admin", "/admin", "Platform overview", null],
    ["admin", "/admin", "Vadodara", null],
    ["admin", "/admin", "/admin/approvals", null], // sidebar (layout A, Phase 7)
    ["admin", "/admin/shops", "Demo Rentals", null],
    ["admin", "/admin/shops?q=zzzz-no-such-shop", "No shops match.", "Demo Rentals"],
    ["admin", `/admin/shops/${shop}`, "Open shop dashboard", null],
    ["admin", `/admin/shops/${shop}`, "Shop settings", null],
    ["admin", `/admin/shops/${shop}`, "How bookings are confirmed", null],
    ["admin", `/admin/shops/${shop}`, "Open for bookings", null],
    ["admin", `/admin/shops/${shop}`, "Suspend", null], // D-55 (not pressed: the check only reads)
    ["admin", "/admin/vehicles", "Suspend", null],
    ["admin", `/admin/shops/${shop}?tab=vehicles`, "Activa", null],
    ["admin", `/admin/shops/${shop}?tab=subscription`, "Subscription page", null],
    ["admin", "/admin/vehicles", "Activa", null],
    ["admin", "/admin/customers", "Shop role", null],
    ["admin", "/admin/bookings", "newest pickup first", null],
    ["admin", "/admin/plans", "₹2,000", null],
    ["admin", "/admin/plans", "Add a plan", null],
    ["admin", "/admin/approvals", "Approvals", null],
    // Every admin page is admins only.
    ...(["/admin/approvals", "/admin/shops", `/admin/shops/${shop}`, "/admin/vehicles", "/admin/customers", "/admin/bookings", "/admin/plans"] as const).flatMap(
      (page): Check[] => [
        ["owner", page, null, "Platform overview"],
        ["staff", page, null, "Add a plan"],
        ["customer", page, null, "Shop role"],
        ["guest", page, "/login?next=%2Fadmin", "Demo Rentals"],
      ],
    ),
    ["admin", `${b}/profile`, "Opening hours", null],
    // Header links (§6, D-44): admins don't rent; shop people see their shop first.
    ["admin", "/admin", null, "My bookings"],
    ["admin", "/", null, "My bookings"],
    ["owner", "/", "My shop", null],
    ["staff", "/", "My shop", null],
    ["customer", "/", "My bookings", "My shop"],
  ];
}

async function main() {
  await db.insert(users).values({ phone: CUSTOMER_PHONE }).onConflictDoNothing();
  const cookies: Record<string, string> = {};
  const tokens: string[] = [];
  for (const [role, phone] of Object.entries(roles)) {
    const [u] = await db.select().from(users).where(eq(users.phone, phone));
    if (!u) throw new Error(`No user for ${role} (${phone}) — run npm run db:seed`);
    const { token } = await createSession(db, u.id, new Date());
    tokens.push(token);
    cookies[role] = `ryder_session=${token}`;
  }

  const [shop] = await db.select().from(businesses).where(eq(businesses.name, "Demo Rentals"));
  if (!shop) throw new Error("Demo shop missing — run npm run db:seed");
  // The seed puts a demo walk-in block on "tomorrow" as of the day it ran; look up its real day.
  const [demoBlock] = await db.select().from(blocks).where(eq(blocks.note, "Demo walk-in customer"));
  if (!demoBlock) throw new Error("Demo walk-in block missing — run npm run db:seed");
  const demoBlockDay = istDateOf(demoBlock.startAt);

  let failed = 0;
  for (const [role, path, mustHave, mustNotHave] of checks(shop.id, demoBlockDay)) {
    const res = await fetch(base + path, {
      headers: role === "guest" ? {} : { cookie: cookies[role] },
      redirect: "manual",
    });
    const body = res.status >= 300 && res.status < 400 ? res.headers.get("location") ?? "" : await res.text();
    const ok = (!mustHave || body.includes(mustHave)) && (!mustNotHave || !body.includes(mustNotHave));
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${role.padEnd(8)} ${path.replace(shop.id, ":shop").padEnd(26)} (HTTP ${res.status})`);
  }

  // Only the sessions this script made — never log out a real browser of the same user.
  for (const t of tokens) await deleteSessionByToken(db, t);
  await db.delete(users).where(eq(users.phone, CUSTOMER_PHONE));
  console.log(failed ? `\n${failed} check(s) failed` : "\nAll role checks passed");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
