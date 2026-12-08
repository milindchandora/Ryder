# RYDER

**Online booking for local bike and scooter rental shops.** Customers find a vehicle near them, reserve it for today or tomorrow with a small online fee, and pay the rest at the shop. Shop owners get a dashboard for their vehicles, prices, staff and bookings. RYDER earns from a monthly shop subscription, not from commission.

Launching first in Vadodara, Gujarat.

> **Status:** in active development. Phases 1–2 of 9 are done (login, roles, shops, vehicles). The availability engine, which makes double bookings impossible, is next. See the [build plan](RYDER_INSTRUCTIONS.md#part-c--build-order).

---

## What it does today

| For | Features |
|---|---|
| **Shop owners** | Register a shop · profile and opening hours (24-hour format) · add vehicles with hourly price, 24-hour price, reservation fee, minimum hours and deposit · photo upload · optional late-return rule in their own words · add or remove staff |
| **Staff** | Log in with their own number, view the shop's vehicles (can't change prices or settings) |
| **RYDER admin** | Approve or reject new shops (approval starts a 30-day free trial) · choose whether each shop confirms bookings by hand or automatically · view and correct any shop |
| **Everyone** | Phone + OTP login, no passwords |

## Engineering highlights

- **Business rules are enforced twice: in code and in the database.** Example: rent can never be lower than the reservation fee. The app checks it with the real pricing formula, and a PostgreSQL `CHECK` constraint refuses any write that breaks it, even one that bypasses the app.
- **One permission check for every action.** Each server action goes through a single helper that checks login, role (Owner / Staff / Admin), shop membership and shop state. Staff can't change prices even if they craft a request by hand. This is covered by tests.
- **Login built from scratch, and kept small.** 6-digit OTPs are stored only as HMAC hashes, expire in 5 minutes, allow 5 attempts (counted atomically, so 20 parallel guesses can't beat the limit), and are rate-limited per phone and per IP. Sessions are random tokens; only their SHA-256 hash is stored.
- **Money is integer paise, time is IST.** No floating-point rupees anywhere. Times are stored in UTC and shown in India time through one helper module.
- **Pure business logic, separate from the framework.** Pricing, opening hours and permissions live in `src/server/domain/` with no Next.js imports, so a future mobile app can reuse them.
- **Uploads are checked by content, not by file name.** Photos are identified by their first bytes (JPG/PNG/WebP only), size-limited, resized in the browser, and stored under random keys that can't be used for path tricks.
- **Coming next:** a PostgreSQL exclusion constraint (`btree_gist` over time ranges) so two bookings for the same vehicle can never overlap, tested with 20 parallel booking attempts that must produce exactly one hold.

## Tech stack

**Next.js 16** (App Router, Server Actions, Cache Components) · **TypeScript** (strict) · **React 19** · **Tailwind CSS 4** · **PostgreSQL** · **Drizzle ORM** with SQL migrations · **Zod** · **Vitest** (unit tests and integration tests against a real database) · planned: Razorpay (payments), MSG91 (SMS), Cloudflare R2 (photos), Inngest (background jobs)

## Tests

```bash
npm run test:all        # 57 tests: unit + integration against a real PostgreSQL database
npm run verify:roles    # 26 HTTP checks: each role can open only its own pages
```

## How the project is organised

```
src/
  app/                 pages and server actions (customer, /business, /admin)
  server/domain/       business rules — pricing, opening hours, permissions (no framework code)
  server/shops/        shop, vehicle and staff operations
  server/auth/         OTP login, sessions, the access-check helper
  server/db/           schema and migrations
  server/integrations/ SMS and photo storage, behind small interfaces
  lib/                 IST time and paise money helpers
tests/                 unit and integration tests
RYDER_INSTRUCTIONS.md  product rules, decisions log and build plan
```

The full product specification, every decision and its date, and the phase-by-phase build plan are in **[RYDER_INSTRUCTIONS.md](RYDER_INSTRUCTIONS.md)**.

## Run it locally

Needs Node.js 24 and PostgreSQL 16 or newer.

1. Create the database: `psql -U postgres -c "CREATE DATABASE ryder;"`
2. `cp .env.example .env.local` and fill in the values.
3. `npm install`
4. `npm run db:migrate && npm run db:seed`
5. `npm run dev` → open http://localhost:3000

SMS isn't connected in development: when you request an OTP, the code is printed in the terminal running `npm run dev`.

| Log in as | Phone |
|---|---|
| Admin | the `ADMIN_PHONE` in `.env.local` |
| Demo shop owner | 9000000001 |
| Demo shop staff | 9000000002 |
| Customer / new shop | any other valid mobile number |

---

Built by **Milind Chandora**.
