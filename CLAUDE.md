@AGENTS.md
@RYDER_INSTRUCTIONS.md

# Working in this repo

## Commands
- `npm run dev` — start the app at http://localhost:3000 (dev OTPs are printed in this terminal)
- `npm test` — unit tests · `npm run typecheck` · `npm run lint`
- `npm run db:generate` — create a migration after changing `src/server/db/schema.ts`
- `npm run db:migrate` — apply migrations · `npm run db:seed` — seed reference data, admin and demo shop
- `npm run db:studio` — browse the database

## Where things live
- Business rules: `src/server/domain/` (no Next.js imports there)
- Who-can-do-what: `src/server/auth/dal.ts` — every private page/action goes through it
- Time (IST) and money (paise): `src/lib/time.ts`, `src/lib/money.ts`
- Pages that read the session must render inside `<Suspense>` (Cache Components is on)

## Commands (more)
- `npm run test:integration` — tests against the real `ryder_test` database · `npm run test:all` — everything
- `npm run verify:roles http://localhost:3100` — with the app running, checks each role sees only its own area

## Progress
- **Phase 1 — Foundation: gate passed 2026-12-07.** Remaining Phase 1 items: CI and Sentry (do when the code is pushed to GitHub).
- **Phase 2 — Shops and vehicles: gate passed 2026-12-08** (57 tests, 26 role checks). Sign-up → admin approval → trial; profile, opening hours, default fee, late-charge text, vehicles with prices/fee/photos, staff. Shop services live in `src/server/shops/`; rules in `src/server/domain/{pricing,shop}/`.
  - Deferred on purpose: plan vehicle limit (Phase 6), suspend shop/vehicle (needs refunds, Phase 4/6), R2 photo storage (before Phase 8).
- **Phase 3 — Availability engine: gate passed 2026-12-09** (89 tests incl. 20 parallel holds → 1, 29 role checks). `vehicle_occupancy` + exclusion constraint (migration 0003), holds with 5-min expiry, blocks (15-min steps, no buffer), search, calendar with quick block. Code: `src/server/availability/`, rules in `src/server/domain/availability/`, states in `src/server/domain/booking/lifecycle.ts`.
  - Also added: Google Maps link per shop (D-36).
- **Phase 4 — Bookings and payments: gate passed 2026-12-10** (166 tests, 40 role checks; incl. "Open for bookings" switch D-41, deposit choice D-42, same-model vehicles D-43). Gate: a real test-mode card payment in the browser (Activa, MANUAL shop) went Authorized → Captured on accept, and a declined request was released. UPI QR/app payments can only be checked with live keys (before Phase 8). Checkout → Razorpay manual capture → MANUAL accept/decline/10-min timeout or AUTO confirm; refunds; simulated shop payouts (D-35); pickup (documents) and return (late charge); wait discount (D-40); sweeper + SMS outbox (D-38). Code: `src/server/bookings/`; customer pages `/search`, `/checkout/[id]`, `/bookings`; shop `/business/[id]/bookings`. Webhook `/api/webhooks/razorpay` (needs RAZORPAY_WEBHOOK_SECRET + public URL), cron `/api/cron/tick`.
- **After the gate (2026-12-11):** who may rent + header order (D-44), pick a vehicle by number (D-45), payment window closes with the 5-min hold, only UPI/cards/netbanking offered; shop calendar grouped by model. 171 tests, 45 role checks. Run tests from PowerShell (Git Bash's drive-letter case makes Vitest load twice).
- **Phase 5 — Customer website: in progress (2026-12-11).** Done: design tokens + light/dark switch (D-46, `src/app/globals.css`, `src/components/theme*.ts(x)`), home with search, results as photo cards with shop/budget/order filters, vehicle details page `/vehicles/[id]` (photos, prices, deposit, late rule, shop, hours, directions, "Which one?"), restyled login, checkout, My bookings, booking page (live countdown + auto-refresh while waiting for the shop). Shared search parsing: `src/server/listings/`. Gate = a customer completes a booking on a phone (owner to do). Also since then: phones on Wi-Fi can use the dev server (allowedDevOrigins), admin "Shop settings" (open switch + accept mode), owners choose accept mode (D-47).
- **Phase 6 — Subscriptions: gate passed 2026-12-12** (220 tests incl. the §18 subscription gate tests with an injected clock): rules in `src/server/domain/subscription/` (IST-midnight trial/grace/lock, paid periods, plan limits); migration 0011 (`businesses.plan_id`, `paid_until`, `subscription_payments`, `subscription_reminders`); sweeper step `src/server/subscriptions/advance.ts` (TRIAL/ACTIVE → GRACE → LOCKED, reminders once, lock cancels + refunds); `lockAt` in search and holds; plan vehicle limits in `src/server/shops/vehicles.ts`; prepaid monthly payment (D-48) `src/server/subscriptions/payments.ts` + webhook; owner page `/business/[id]/subscription` with the fuel-gauge design the owner chose (2026-12-12); Razorpay redirect mode (`/api/payments/razorpay/callback`) so card/netbanking work on phones; locked shops see only Subscription. Every plan is a recharge that starts when the current time ends, one month in line at most; extra vehicles mid-month at the plan's price per vehicle for the days left, ending with the month, then the newest extras go Inactive (D-50, replaces D-49; `src/server/domain/subscription/{quote,booster}.ts`, `src/server/subscriptions/boosters.ts`, migrations 0012–0013). Pay popup with current/upcoming dates. Trial limit = largest plan (D-51).
- **Phase 7 — PDF export, stats, admin: in progress (2026-12-12).** Done: booking PDF (D-52) — owner page `/business/[id]/export` (date range), PDF route `/business/[id]/export/pdf?from&to` (@react-pdf/renderer, Noto Sans for ₹), report rules `src/server/domain/export/report.ts`, loader `src/server/export/`; works while locked. Day-by-day part in the PDF and Stats page `/business/[id]/stats` (vehicles ranked by rent, D-53). Admin panel with sidebar (D-54): `/admin`, `/admin/{approvals,shops,shops/[id],vehicles,customers,bookings,plans}`; reads in `src/server/admin/`, plan rules `src/server/domain/subscription/plan-edit.ts`. Suspend/restore shop and vehicle with refunds (D-55, `src/server/admin/suspend.ts`, migration 0014). 248 tests (refund SMS say 5-7 working days; RYDER pays Razorpay fee on refunds, D-56; shop share held until pickup, D-57, migration 0015). Next: the Phase 7 gate (owner exports any date range, including while locked).
