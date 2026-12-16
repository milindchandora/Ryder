# RYDER

[![CI](https://github.com/milindchandora/Ryder/actions/workflows/ci.yml/badge.svg)](https://github.com/milindchandora/Ryder/actions/workflows/ci.yml)

**Every bike and scooter rental shop near you, in one app.** Compare vehicles and prices across shops, and book any vehicle from any shop by paying only its reservation fee online — the rest is paid at the shop. Each shop sets its own prices and fee. Shop owners get a dashboard for vehicles, prices, availability, staff and bookings; RYDER earns from a monthly shop subscription, not from commission.

Launching first in Vadodara, Gujarat.

> **Status:** in active development. Phases 1–7 of 9 are complete: login and roles, shops and vehicles, the availability engine that makes double bookings impossible, bookings with Razorpay payments (verified end to end in test mode), the mobile-first customer website (a real paid booking made on a phone), shop subscriptions, and the booking PDF, shop stats and admin panel. Phase 8 (hardening) is under way: security headers, browser tests, CI and error monitoring are done; login codes go out on WhatsApp; the live deploy waits for the production database. See the [build plan](RYDER_INSTRUCTIONS.md#part-c--build-order).

---

## What it does today

| For | Features |
|---|---|
| **Shop owners** | Register a shop · profile and opening hours (24-hour format) · add vehicles with hourly price, 24-hour price, reservation fee, minimum hours and deposit (money or a document) · add several of the same model at once, or "add another like this" · 2–6 photos per vehicle, chosen when it is added (served from Cloudinary in the right size for each screen) · late-return charge (on by default, can be switched off) · add or remove staff · day-by-day availability calendar · Google Maps directions link · one-tap "Open for bookings" switch · subscription page with a fuel gauge: recharge a month like a phone plan, or add extra vehicles for the rest of the month · booking PDF for any date range: totals, every day and every vehicle with its bookings (also while locked) · stats: rent earned and vehicles ranked by money and how busy they were |
| **Shops (owner and staff)** | Accept or decline booking requests within 10 minutes · mark pickup (after checking documents) and return · RYDER calculates the late charge and any wait discount |
| **Staff** | Log in with their own number · availability calendar · block time for walk-in, phone or WhatsApp customers in two taps (can't change prices or settings) |
| **RYDER admin** | Approve or reject new shops (approval starts a 30-day free trial with the largest plan's vehicle limit) · admin console with a sidebar: platform overview, shops by state with plan, vehicle limit and 30-day numbers, every vehicle (correct prices and fees), customers, bookings searchable by number, phone or vehicle · edit and add subscription plans, with rules that never hurt a shop already on one · suspend a shop or vehicle with a reason: upcoming bookings are cancelled and refunded at once · choose whether each shop confirms bookings by hand or automatically |
| **Customers** | Home page with a swipe row of vehicles for each shop · a Shops list · nearest shops first with distances (your location stays on your phone) · search every shop for today or tomorrow, on the hour or half hour, with results grouped by shop · identical vehicles of a shop shown as one card ("3 available") · each shop's own page: every model with "N of M free" for your times, pick any free one or a registration number, reserve right there · see the full price breakdown · reserve by paying only the vehicle's reservation fee (Razorpay) · 5-minute hold while paying · SMS updates · my bookings with directions |
| **Everyone** | Phone + OTP login, no passwords |

## Engineering highlights

- **Business rules are enforced twice: in code and in the database.** Example: rent can never be lower than the reservation fee. The app checks it with the real pricing formula, and a PostgreSQL `CHECK` constraint refuses any write that breaks it, even one that bypasses the app.
- **One permission check for every action.** Each server action goes through a single helper that checks login, role (Owner / Staff / Admin), shop membership and shop state. Staff can't change prices even if they craft a request by hand. This is covered by tests.
- **Login built from scratch, and kept small.** 6-digit OTPs are stored only as HMAC hashes, expire in 5 minutes, allow 5 attempts (counted atomically, so 20 parallel guesses can't beat the limit), and are rate-limited per phone and per IP. Sessions are random tokens; only their SHA-256 hash is stored.
- **Money is integer paise, time is IST.** No floating-point rupees anywhere. Times are stored in UTC and shown in India time through one helper module.
- **Pure business logic, separate from the framework.** Pricing, opening hours and permissions live in `src/server/domain/` with no Next.js imports, so a future mobile app can reuse them.
- **Uploads are checked by content, not by file name.** Photos are identified by their first bytes (JPG/PNG/WebP only), size-limited, resized in the browser, and stored under random keys that can't be used for path tricks.
- **Double bookings are impossible at the database level.** Bookings and shop blocks share one occupancy table guarded by a PostgreSQL exclusion constraint (`btree_gist`, `EXCLUDE USING gist (vehicle_id WITH =, occupied_range WITH &&)`). A test fires 20 parallel booking attempts for the same slot and requires exactly one to succeed.
- **5-minute checkout holds without background jobs.** A hold only counts while `now < hold_expires_at`; the next booking attempt for that vehicle expires stale holds in the same transaction, and every status change is written to an event log.
- **Payments that can't go wrong in either order.** Every reservation fee is authorized with Razorpay *manual capture*: the money is taken only when the shop accepts (or straight away for auto-confirm shops). Payments that are never captured are refunded by Razorpay automatically. The checkout callback and the signed webhook run the same idempotent function, so a payment arriving twice, late, or after the slot was taken is handled correctly. A late payment for a slot someone else took is refused by the database constraint, not by luck.
- **Side effects after commit.** SMS are written to an outbox table in the same transaction as the booking change and sent afterwards by a sweeper, with retries. A failed SMS never undoes a booking.
- **Fair late returns.** A late customer pays for every *started* 15 minutes; the next customer, who waited, gets back every *full* 15 minutes — capped at what the shop actually collected, so the shop never loses money.
- **Subscriptions that never cost anyone a paid day.** A recharge always starts where the paid time ends. Extra vehicles mid-month cost the plan's own price per vehicle for the days left, and end with the month; two days before, the owner gets a text, and afterwards the newest extra vehicles are switched off while their bookings still go ahead. Trial, grace and lock all change at 00:00 India time, and a lock cancels and refunds future bookings.
- **Load-tested at production size.** `npm run load:seed` fills a separate `ryder_load` database with 300 shops, 6,000 vehicles, 50,000 customers and about 1 million bookings over two years; `npm run load:check` times every busy page and job against targets. It found and fixed: a sweeper that read every booking each minute (8.6 s → 0.2 s, with partial indexes that hold only open bookings), a booking search that read the whole table (4 s → 0.08 s), a shops list with hundreds of small queries, and a PDF that never finished for a busy month (pages are now planned in code and drawn straight with pdfkit, with the font's shaping tables left out: 3 months of a busy shop, 116 pages, in about 2 seconds).
- **Time is injected.** Tests move a fake clock to prove a hold still blocks at 4:59 and frees the slot at 5:01, and that the booking window, opening hours the 10-minute answer window, reminders and late charges behave exactly as specified.

## Tech stack

**Next.js 16** (App Router, Server Actions, Cache Components) · **TypeScript** (strict) · **React 19** · **Tailwind CSS 4** · **PostgreSQL** · **Drizzle ORM** with SQL migrations · **Zod** · **Vitest** (unit tests and integration tests against a real database) · **Razorpay** (payments, test mode) · **pdfkit** (booking PDFs, drawn directly) · **Cloudinary** (vehicle photos) · **WhatsApp Cloud API** (login codes; booking SMS after DLT registration)

## Tests

```bash
npm run test:all        # 316 tests: unit + integration against a real PostgreSQL database
npm run load:seed       # fill the separate ryder_load database (~1M bookings, about 9 minutes)
npm run load:check      # time searches, pages, the sweeper and PDFs against targets
npm run verify:roles    # HTTP checks: each role can open only its own pages
npm run test:e2e        # real Chrome, app running: checkout to Razorpay, headers, shop swap/handover/return, owner pages
```

## How the project is organised

```
src/
  app/                 pages and server actions (customer, /business, /admin)
  server/domain/       business rules — pricing, availability, booking states, permissions (no framework code)
  server/shops/        shop, vehicle and staff operations
  server/availability/ holds, blocks, search and the occupancy table
  server/bookings/     checkout, payments, accept/decline, pickup/return, the background sweeper
  server/subscriptions/ trial → grace → lock, recharges, extra vehicles, plan vehicle limits
  server/auth/         OTP login, sessions, the access-check helper
  server/db/           schema and migrations
  server/integrations/ Razorpay, SMS and photo storage, behind small interfaces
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

SMS isn't connected in development: when you request an OTP, the code is printed in the terminal running `npm run dev`. With `SMS_PROVIDER=whatsapp` (and the `WHATSAPP_*` settings in `.env.example`) login codes go to the real phone on WhatsApp; booking SMS are kept in the outbox as skipped until DLT registration.

| Log in as | Phone |
|---|---|
| Admin | the `ADMIN_PHONE` in `.env.local` |
| Demo shop owner | 9000000001 |
| Demo shop staff | 9000000002 |
| Customer / new shop | any other valid mobile number |

---

Built by **Milind Chandora**.
