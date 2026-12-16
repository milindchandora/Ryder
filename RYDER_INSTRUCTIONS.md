# RYDER — Complete Project Instructions

> Version 31 · Last updated: 2026-12-16
> This is the **single source of truth** for RYDER. It replaces `RYDER_SPEC.md` (v1) and all earlier drafts.
> When the code project is created, place this file in the project root (and name it `CLAUDE.md`, or have `CLAUDE.md` point to it) so AI coding tools load it automatically.

## How to use this file
- **Part A** is the product: what to build and the business rules.
- **Part B** is engineering: how to build it.
- The **Decisions** (§3) are final. Don't change them without adding a new dated decision.
- For **Open Questions** (§4), use the stated default and mark the code `TODO(OQ-x)`. Never invent an answer.
- If anything is unclear or two rules seem to conflict: **stop and ask.**

---

# PART A — PRODUCT

## 1. Vision

RYDER is a vehicle rental marketplace and rental-management platform for India.

> **The idea in one line:** every rental shop near you in one app — compare their vehicles and prices side by side, and book any vehicle from any shop by paying only its reservation fee online (the rest is paid at the shop).

RYDER is **not** "rent a vehicle for ₹100". The reservation fee is set by each shop and differs per vehicle (D-03); the value is choice, comparison and a guaranteed booking from many shops in one place.

- **Customers** find, compare and reserve vehicles from many independent rental shops in one place.
- **Rental shops** manage vehicles, prices, availability, bookings, customers and staff from a dashboard.
- **RYDER admins** approve shops, configure shop settings, manage subscriptions and oversee the platform.

Launch is in **one city**, but nothing may be built only for that city. New cities, states, vehicle types and shops are added as **data**, never by changing code.

### Core promise
> If a vehicle is shown as available for a time range, the customer can trust that availability.

**Priority order:** 1. Accurate availability (no double bookings) · 2. Reliable bookings · 3. Security · 4. Simple shop management · 5. Simple customer experience · 6. Scalability.

---

## 2. Glossary

| Term | Meaning |
|---|---|
| **Business / Shop** | An independent rental company on RYDER |
| **Branch** | A physical pickup location of a shop. MVP: exactly one per shop, but stored as its own record |
| **Vehicle** | One physical vehicle (one registration number), treated as its own inventory item |
| **Booking** | A customer's reservation of one vehicle from a start date-time to an end date-time |
| **Block** | A period the shop marks a vehicle unavailable (walk-in/phone/WhatsApp booking, maintenance, etc.) |
| **Hold** | A 5-minute temporary reservation of a slot while the customer pays |
| **Reservation fee\*** | The amount the customer pays online to reserve. Set per vehicle by the owner (default ₹100). Goes to the shop, not to RYDER. Deducted from the total rent |
| **Balance** | Total rent − reservation fee. Paid by the customer at the shop |
| **Security deposit** | Money or a document (e.g. Aadhaar), chosen per vehicle by the owner (D-42). Shown on the listing; collected and returned offline by the shop |
| **Accept mode** | Per-shop setting: `MANUAL` (shop accepts/declines every request) or `AUTO` (every paid request is confirmed instantly) |
| **Hourly price / 24-hour price** | The two prices the owner enters for each vehicle |
| **Late return charge** | 25% of the vehicle's hourly price for every started 15 minutes late. On by default; the owner can switch it off |
| **Buffer** | Gap kept free after each booking: **30 minutes** (D-61) |
| **Wait discount** | Money off the balance for a customer who had to wait because the previous customer returned the vehicle late (D-40) |
| **Booking window** | Which days a customer can book: **today or tomorrow** only (IST calendar dates) |
| **Plan** | Subscription tier, defined by maximum number of active vehicles |
| **Trial / Grace / Locked** | A shop's account stages: 30 days free, then 10 days to pay, then locked (data kept) |

---

## 3. Decisions (final)

### Money and fees
| ID | Decision |
|---|---|
| D-01 | RYDER charges **no commission** on bookings. Revenue comes only from shop subscriptions. |
| D-02 | Customer pays a **reservation fee** online. 100% of it goes to the shop. RYDER keeps nothing. |
| D-03 | The **reservation fee is set per vehicle by the shop owner** (e.g. ₹100 for a scooter, ₹150 for a premium bike). The owner also sets a shop default (starts at ₹100) that new vehicles use. Admin can view and correct it. Never hardcoded. |
| D-04 | The reservation fee is **deducted from the total rent**. Balance at pickup = total rent − reservation fee. |
| D-05 | Wherever the reservation fee is shown to customers, it has an **asterisk (\*)** with the footnote: *"\*Reservation fee is set by the rental shop and is deducted from your total rent."* UI text never says a fixed "₹100"; it shows the vehicle's actual amount. |
| D-06 | **Rent can never be lower than the reservation fee.** The system blocks saving vehicle prices or fees that would allow it (see §10.3). |
| D-07 | Balance and security deposit are paid **directly to the shop at pickup** (offline). |
| D-08 | **Owners set each vehicle's pricing** with two prices in 24-hour format: an **hourly price** and a **24-hour price**. Long rentals use the formula in §10.2. |
| D-09 | **Late return charge (changed 2026-12-09):** for every **started 15 minutes** after the scheduled return, the customer pays **25% of the vehicle's hourly price** (e.g. ₹60/h → ₹15 per 15 min; 1–15 min late = ₹15, 16–30 = ₹30). **On by default; the owner can switch it off.** RYDER calculates it when staff mark the return; it's collected at the shop. The % is a shop setting (default 25), copied onto each booking (§10.4). |

### Booking
| ID | Decision |
|---|---|
| D-10 | Checkout creates a **5-minute hold**. If payment isn't completed in 5 minutes, the hold expires and the slot is free. |
| D-11 | Customers book with a **start date-time and end date-time**, in **whole hours only** (10:00, 11:00…). Rent is always a whole number of hours. *(Changed 2026-12-14 by D-61: half hours allowed.)* |
| D-12 | **Booking window: same day or the next day only.** The pickup date must be today or tomorrow (IST). The rental itself may last longer. |
| D-13 | Pickup and return times must be **inside the shop's opening hours**, which the owner enters in **24-hour format** (e.g. 08:00–21:00). |
| D-14 | **No buffer between bookings** (changed 2026-12-09, was 15 min): a vehicle returned at 12:00 can be booked from 12:00. The buffer stays a per-shop setting (default 0) in case it is ever needed. *(Changed 2026-12-14 by D-61: 30 minutes.)* |
| D-15 | **Accept mode is chosen per shop**: `MANUAL` or `AUTO`. Default: `MANUAL`. *(Changed 2026-12-11 by D-47: the owner chooses; admin can too.)* |
| D-16 | In `MANUAL` mode the shop has **10 minutes** to accept or decline. No response → request expires and the customer is refunded. |
| D-17 | **Cancellation policy will be added later.** Only the refund cases in §10.5 exist now. |

### Shops and subscriptions
| ID | Decision |
|---|---|
| D-18 | Subscription tiers by active vehicles: **₹500/month up to 10 · ₹1,000/month up to 25 · ₹2,000/month up to 50.** Tiers are data, editable by admin. |
| D-19 | New shops get a **30-day free trial**, starting when admin approves them. |
| D-20 | After the trial (or a lapsed subscription): **10-day grace period**, then **locked**. Locked = listings hidden, dashboard closed except "Subscribe" and PDF export; **RYDER keeps all data**. Subscribing later restores everything. |
| D-21 | When a shop gets locked, its **future bookings are cancelled and customers get a full refund** of the reservation fee. The money is recovered from the shop's share through Razorpay (§10.5). |
| D-22 | **Locked shops can still export PDFs of their past records.** |
| D-23 | Owners can **download booking details as a PDF for any date range**. |

### Accounts and notifications
| ID | Decision |
|---|---|
| D-24 | **Login is phone number + SMS OTP only**, for every role. Customers upload no documents; **documents are verified at the shop at pickup**. |
| D-25 | Roles: **Customer, Owner, Staff, Admin.** |
| D-26 | All times are **shown in IST** (Asia/Kolkata), in **24-hour format** in the shop dashboard. |
| D-27 | **All notifications are SMS only.** |

### Engineering (added during build)
| ID | Date | Decision |
|---|---|---|
| D-28 | 2026-12-07 | **Login uses our own small OTP + session code instead of Better Auth.** Phone-only OTP is simple, and owning it keeps every rule (5-min expiry, 5 attempts, rate limits) visible and tested. Sessions live in the database; the cookie holds a random token and only its hash is stored. |
| D-29 | 2026-12-07 | **Next.js 16 with Cache Components on** (the framework's future default). Every page part that reads the login cookie renders inside `<Suspense>`. Data is fresh on every request unless explicitly cached; availability and bookings must never be cached. |
| D-30 | 2026-12-07 | **Local development uses PostgreSQL 19 installed on Windows** (`ryder` database, plus `ryder_test` for integration tests). Production database host to be chosen before Phase 8. |
| D-31 | 2026-12-08 | **Rent ≥ fee is checked with the real formula:** rent for the minimum duration (§10.2, including the 24-hour cap) must be ≥ the fee. This also blocks a 24-hour price below the fee. Enforced in code and by a database CHECK. |
| D-32 | 2026-12-08 | **Shop sign-up:** any logged-in number with no shop can register one (name, city, area, address, shop phone, opening hours). It starts `PENDING_APPROVAL`; the owner can add vehicles and staff before approval, but nothing is listed until approved. One shop per phone number for now. |
| D-33 | 2026-12-08 | **Shop setup is editable in `PENDING_APPROVAL`, `TRIAL`, `ACTIVE`, `GRACE`** and read-only in `LOCKED`, `SUSPENDED`, `REJECTED`. |
| D-34 | 2026-12-08 | **Vehicle photos:** up to 6 per vehicle (at least 2, D-75), JPG/PNG/WebP checked by file content, max 5 MB (the browser shrinks photos to 1600 px first). Stored in a local folder in development; Cloudflare R2 must be configured before Phase 8. Registration numbers are unique across RYDER. |
| D-35 | 2026-12-08 | **Payments start in Razorpay test mode; no GST/company needed yet.** The pilot runs on test keys; live keys and company details are added later without code changes. **Route isn't available in test mode**, so payouts to shops go through a small `ShopPayouts` interface: in test mode it records a *simulated* transfer (and reversal) in our database; the Razorpay Route version is plugged in when the live account has Route activated. |
| D-36 | 2026-12-09 | **Every shop has "Get directions".** Owners may paste their Google Maps share link (only Google Maps links are accepted); customers tap it to open directions. Without a link, directions are built from the written address, so every shop always has one. Shown in the dashboard now, and to customers on the shop/vehicle page and in the booking confirmation (Phases 4–5). |
| D-37 | 2026-12-09 | **Blocks occupy exactly [start, end) and use 15-minute steps;** bookings use whole hours. With no buffer (D-14), bookings and blocks may touch end-to-start. *(D-61: half hours, and a block can't start in the 30 minutes after a booking.)* |
| D-38 | 2026-12-09 | **Background jobs run as one "sweeper" instead of Inngest.** Every minute it expires unpaid holds (after a 15-minute grace for late payments), times out unanswered requests, sends the 5-minute reminder, pickup reminders and "vehicle not back" alerts, and sends queued SMS. Production calls `/api/cron/tick` (protected by `CRON_SECRET`); in development it runs inside the server every 30 seconds. Each step is safe to run twice. SMS go into an outbox table in the same transaction as the change, and are sent afterwards (§17). |
| D-39 | 2026-12-09 | **Every reservation-fee payment uses Razorpay manual capture** (MANUAL and AUTO alike) with a 30-minute capture window. AUTO captures straight after payment; MANUAL captures when the shop accepts. A payment we never capture (declined, timed out, paid after the slot was taken) is **auto-refunded by Razorpay** when the window ends; we record it as `RELEASED`. A captured fee that must be returned is refunded through the Refunds API (`REFUNDED`). Answers §15's "before building payments" question 2; question 1 (UPI with manual capture) is checked in the test account. |
| D-40 | 2026-12-09 | **Wait discount.** If a customer returns a vehicle late and the next customer had to wait, the next customer gets **the same rate per *full* 15 minutes waited**, taken off the balance at pickup. It is capped at the late charge the shop actually collected from the late customer (minus discounts already given from it) and at the balance due. Because the late customer pays per *started* 15 minutes and the waiting customer gets back per *full* 15 minutes, the shop never pays out more than it collected. Shown to staff at pickup and to the customer on their booking. |
| D-41 | 2026-12-09, changed 2026-12-10 | **"Open for bookings" switch.** The owner or staff can turn the shop off for new bookings with one tap, and back on any time. Off = no new bookings until the end of the current opening hours (if today's hours are over: the next opening hours, e.g. tomorrow's); it then **turns itself back on**, so a forgotten switch never keeps the shop closed for days. Outside opening hours the shop is closed anyway, without the switch. While off, no customer can book a pickup before that time; the shop disappears from search for those times and customers see when it reopens. **Bookings already made stay booked** (cancelling would need the cancellation policy, D-17); the shop is reminded how many. Opening hours: a closing time of **00:00 means midnight** at the end of the day. *(Was: close for 1 h / 2 h / 3 h / rest of today.)* |
| D-42 | 2026-12-09 | **Security deposit is the owner's choice, per vehicle:** **money** (any amount; 0 = no deposit) **or a document** the customer leaves at the shop (the owner writes which, e.g. "Original Aadhaar or college ID"). Customers see it on the listing, at checkout, on their booking and in the confirmation SMS. Copied onto each booking. Handled offline at the shop, as before (§10.6). |
| D-43 | 2026-12-10 | **Several vehicles of the same model.** Each physical vehicle stays its own record (own registration number, availability and bookings). To make many easy: the owner can **add up to 20 at once** by pasting registration numbers (one per line; all are added or none), **"Add another like this"** copies a vehicle's details and photos, and an edit can be **applied to all vehicles of the same model** (prices, fee, minimum hours, deposit; never registration or photos). Customers see identical vehicles of one shop (same type, brand, model, prices, fee and deposit) as **one card with "N available"**; reserving it takes whichever is free, trying the next if one was just taken (or the one the customer picked, D-45). |
| D-44 | 2026-12-11 | **Who may rent.** Admin accounts can't book. A shop's owner and staff can't book their **own** shop's vehicles (they add a Block instead), but may rent from **other** shops like any customer, because login is by phone number and one number is one account. Checked on the server. In the header, shop people see **"My shop" first** and "My bookings" after it, quieter; admins see no "My bookings". |
| D-45 | 2026-12-11 | **Pick a specific vehicle of a same-model card.** On a card with several identical vehicles the customer may choose **"Any free one"** (default) or one **registration number** (no separate photos). A picked vehicle that was just taken is not swapped for another; the customer is told and can pick again. The customer sees the vehicle number at checkout, on their booking and in SMS; the shop already sees it. |
| D-46 | 2026-12-11 | **Light and dark theme for everyone.** A sun/moon switch in the header for customers, owners, staff and admins. The choice is remembered on that device; with no choice yet, RYDER follows the device's own setting. Design: one brand colour (deep teal) on a neutral base; dark mode swaps the colour variables, so every page follows. |
| D-47 | 2026-12-11 | **Owners choose the accept mode themselves** (replaces "admin sets it" in D-15). In the dashboard's Booking settings the owner picks automatic or "I accept each booking"; it saves at once. Staff see it but can't change it; the admin can still set it for any shop (Admin → Shop settings). Bookings already made keep the mode they were made with (§7). |
| D-48 | 2026-12-12 | **Owners pay a prepaid month, not an auto-renewing Razorpay Subscription.** On the Subscription page the owner picks a plan and pays one month through a one-time Razorpay order (automatic capture). A payment covers 30 days: it starts where the trial or paid month ends (paying early loses nothing), or now if that has passed (then the rest of today is free). Paying makes the shop `ACTIVE`, including from `GRACE` or `LOCKED`. All trial/grace/lock boundaries are **00:00 IST**: the trial ends at the start of day 30 after the approval day, the lock comes 10 days after the covered time ends. Reminder SMS go out on grace days 0, 5 and 8, plus a lock notice (§11's days 30, 35, 38, 40). A shop can't pay for a plan smaller than its active vehicle count. When a shop locks, bookings still waiting or confirmed and not yet over are cancelled and refunded; rentals already picked up finish normally; a confirmed booking whose time passed without pickup is left for the no-show policy (OQ-5). |
| D-49 | 2026-12-12, replaced by D-50 the same day | ~~**Upgrades start at once; you pay only the difference.**~~ *(Kept for the record; payments made under it still count.)* A shop with paid time left that picks a **bigger** plan pays (new price − current price) × days left / 30, rounded up to a whole rupee (e.g. Starter → Growth with 17 days left = ₹284). The bigger vehicle limit starts as soon as it's paid; the end date doesn't change, and later months renew at the bigger plan's full price. Picking the **same or a smaller** plan buys the next 30-day month; a smaller limit starts only when that month begins, so nobody loses days they paid for. An upgrade covers **all** the paid time left, months paid ahead included (two Starter months → Growth = ₹500 × 2 = ₹1,000), so the limit never drops back. **No upgrades during the free trial**: the trial already has the largest limit (OQ-7), so a bigger plan is bought as a month until paid time begins. The vehicle limit in force is the biggest plan among the payments covering today; during the free trial it stays the largest plan's even if a month is paid ahead. The pay popup shows the current and upcoming plan with start and end dates, and for an upgrade the sum (e.g. "₹500 extra × 2 paid months = ₹1,000"). |
| D-50 | 2026-12-12 | **Recharge like a phone, plus extra vehicles mid-month** (replaces D-49; too complex for owners). The plans stay as in D-18. **Every plan, bigger, same or smaller, is a recharge** of 30 days that starts when the current time ends (D-48); **only one month may wait in line** at a time. A shop with a paid month running that needs more vehicles before then buys **extra vehicles** on the Subscription page: a −/+ counter shows the price, which is **the plan's price ÷ its vehicle limit per vehicle per month** (Starter ₹500/10 = **₹50**, Growth ₹1,000/25 = **₹40**, Pro ₹2,000/50 = **₹40**; read from the Plan, never hardcoded), charged **only for the days left** and rounded up to a whole rupee (5 vehicles on Starter with 17 days left = ₹142). They start as soon as paid and **end with the current month**; plan and dates don't change. At most the plan's own size at once. Not during the free trial (it already has the largest limit, D-51) or in grace (recharge first). **2 days before** extra vehicles end, if the vehicles then active wouldn't fit, the owner gets one SMS; when they end (or a smaller month begins), the **newest** extra vehicles are set to `INACTIVE` automatically (bookings already made still go ahead) and the owner gets an SMS. A plan smaller than the active vehicles still can't be recharged (D-48). |
| D-51 | 2026-12-12 | **The free trial has the largest plan's vehicle limit** (50 today, read from the Plan rows), so new owners get used to every part of RYDER. Answers OQ-7. A month paid ahead during the trial doesn't shrink it. |
| D-52 | 2026-12-12 | **Booking PDF: one file for every vehicle, by date range** (owner's choice of layout). The owner picks a range (quick picks: this month, last month, last 7 days; any From–To, up to 366 days; changed to 92 days by D-59) and downloads an A4 landscape PDF: **page 1** has the totals (bookings served, total rent, fees paid online, balance at the shop after wait discounts, late charges collected), **one row per vehicle** (bookings, hours rented, money, how busy it was: hours rented ÷ hours the shop was open) and the number of bookings per status; **then each vehicle** with its own bookings table and subtotal. A booking belongs to the range by its pickup day (IST). Listed: every booking that reached the shop; left out: checkouts still being paid and ones that expired unpaid. Money counts only confirmed, picked-up and completed bookings; declined, missed and cancelled ones are listed with their status (fee refunded). Owner and admin only, in every shop state including `LOCKED` (D-22). No vehicle or status filter, to keep it simple (§12's filters dropped). Large ranges are generated straight away for now; background generation + SMS link (§12) comes later. |
| D-53 | 2026-12-12 | **Booking PDF by day, and basic stats.** (1) The booking PDF (D-52) gets a **day-by-day part** after page 1: each day that had bookings, with its opening hours, lists **all** its bookings in pickup order whatever the vehicle (time, vehicle and number, customer and phone, hours, status, rent, fee, balance, late charge) and a day total; the vehicle-by-vehicle part follows. A "Today" quick pick is added to the download screen. (2) **Stats page** for owners and admins (not staff: it shows money; closed while locked), layout chosen by the owner: period Today / 7 days / 30 days / This month; a total-rent card (bookings served, paid online, at the shop, late); **vehicles ranked by rent**, each with bookings and busy %. **No tips or advice** on the page (owner's choice): just the numbers. Same rules as the PDF, so both always agree. |
| D-54 | 2026-12-12 | **Admin panel: sidebar console** (layout A, owner's choice). `/admin` has a sidebar: **Overview** (shops by state, active vehicles, accounts, this month's subscriptions, served bookings and rent), **Approvals** (count on the menu), **Shops** (filter by state, search name/area/phone; plan, active vehicles / limit, 30-day bookings and rent; each shop opens a page with Overview + settings, Vehicles, Bookings, Subscription), **Vehicles** (search number/model/shop; Edit opens the shop's own vehicle form, so the rent ≥ fee checks are the same), **Customers** (search name/phone; bookings and shop roles), **Bookings** (search booking #, phone, vehicle number, shop; filter by status; unpaid checkouts left out), **Plans** (edit and add, OQ-1). **Plan edits never hurt a shop:** a new price counts for payments from now on; a vehicle limit can go up, never down; the largest plan can't be taken off sale (the trial uses its limit, D-51) until a bigger one exists; one plan always stays on sale. Lists show up to 200 rows; search narrows them. |
| D-55 | 2026-12-12 | **Admin suspends a shop or a vehicle** (§5, §10.5.4). The admin writes a reason (shown to the owner, sent by SMS). **At once:** it leaves search, and every booking still waiting or confirmed and not over is cancelled: a captured fee is refunded and the shop's transfer reversed, an uncaptured one released (same step as a lock, D-21); customers get the "cancelled by RYDER" SMS. Rentals already picked up finish. **A suspended shop** sees only Bookings (to mark returns) and the booking PDF; it can't pay (a payment doesn't lift a suspension). **Restoring a shop** puts it where its dates say (trial, active, payment due or locked); suspension doesn't stop or add to trial or paid time. **A suspended vehicle** gets status `SUSPENDED`, which only an admin sets or lifts; the owner sees the reason and can't switch it on. **Restoring a vehicle** sets it `INACTIVE`; the owner switches it on within the plan's limit. **Also fixed:** a locked shop's staff can still open Bookings to mark rentals already out as returned (before, the page was closed). Refund risks: a shop share already paid out to its bank (OQ-4), Razorpay keeping its fee on refunds (confirm before live), 5–7 working days for the customer's bank. |
| D-56 | 2026-12-12 | **Refund costs and timing.** (1) **RYDER pays Razorpay's fee** on a refunded payment; the shop's share and the customer's refund are never reduced by it. It only arises when a *captured* fee is refunded (a confirmed booking cancelled by RYDER on lock or suspension); declined, missed and late-paid requests are never captured, so they cost no fee. Confirm Razorpay's fee rule before live keys. (2) **Every refund SMS tells the customer when to expect the money:** "It usually reaches your account in 5-7 working days" (bank timing). (3) The booking window stays **today and tomorrow** (D-12 unchanged; today-only was considered and dropped). |
| D-57 | 2026-12-12 | **The shop's share is held until pickup.** When a reservation fee is captured, the shop's transfer is created **on hold until the booking's pickup time** (Razorpay Route `on_hold_until`; recorded on the simulated payout until Route is live, D-35). So when RYDER cancels before pickup (lock or suspension, §10.5.4) the share is still with Razorpay and the reversal always works; after release it waits in the shop's Razorpay balance until the next settlement, which also covers a cancellation just after pickup time. A booking confirmed after its pickup time is released at once. Shops are paid at most about a day later than without the hold; a no-show's share is still released at pickup time (OQ-5). Mostly closes OQ-4's risk. Confirm with Razorpay that holds cost nothing extra. Booking window stays today + tomorrow (D-12). |
| D-58 | 2026-12-14 | **Built and checked for production size.** RYDER is sold to real shops, so it is tested against a separate load database (`ryder_load`, never the dev or test one) with 300 shops, 6,000 vehicles, 50,000 customers and about 1 million bookings over two years. Targets: search < 0.3 s, any page's data < 1 s, a sweeper tick < 1 s. Rules that follow: anything that runs every minute or on every page reads only open bookings through an index, never the whole history; lists never run one query per row; long PDFs are paginated in code (each page laid out once). Every new list, job or report is added to `npm run load:check`. Load-test data is generated, never copied from real customers. |
| D-59 | 2026-12-14 | **Booking PDF: at most 3 months, and fast.** One PDF covers any range up to **92 days** (any three calendar months); the 1-year option is dropped (owner's choice), so no background generation is needed (§12). Quick picks: Today, This month, Last month, Last 7 days, Last 3 months. The PDF is drawn directly with **pdfkit** (the library the old renderer used underneath, now used on its own), pages planned in code, and Noto Sans loaded without its shaping tables (our text is Latin, digits and ₹): a busy shop's 3 months, 116 pages, take about 2 seconds instead of minutes. Layout and contents unchanged (D-52, D-53). |
| D-60 | 2026-12-14 | **Booking PDF: summary and day by day only.** The vehicle-by-vehicle part (D-52) is dropped (owner's choice): page 1 already has each vehicle's totals, and the day-by-day part (D-53) lists every booking with its vehicle and number. A busy shop's 3 months is about half the pages it was. |
| D-61 | 2026-12-14 | **Half hours, and a 30-minute gap after every booking** (owner's choice; replaces D-11's whole hours and D-14's no buffer). (1) Pickup and return may be **on the hour or the half hour** (10:00, 10:30…), checked on the server; a half hour costs **half the hourly price** (rounded up to a whole paisa), still capped by the 24-hour price (§10.2). The minimum rental stays in whole hours. (2) The vehicle **stays busy 30 minutes after each booking** (`buffer_min` = 30 for every shop, still a setting): a vehicle returned at 12:00 can next be picked up at 12:30, and a booking must end 30 minutes before the next one starts. Blocks still occupy exactly their own time (D-37), but can't start inside a booking's 30 minutes. Bookings already made keep the gap they were made with. (3) The wait discount (D-40) and the "vehicle still out" alert are unchanged: the next customer only waits if the late return eats the whole gap. Bookings store their length in **minutes**; screens show "2 h 30 min". |
| D-62 | 2026-12-14 | **Cancellation fees: the shop pays Razorpay's fee on bookings RYDER cancels** (owner's choice; refines D-56). When RYDER cancels a booking whose fee was already captured (the shop was locked or suspended, §10.5.4) and refunds the customer in full, Razorpay keeps its own fee on that payment. **RYDER pays it at once** and notes it for the shop (the exact fee Razorpay reports on the payment, GST included, never a hardcoded rate). What the shop owes is **added to its next monthly plan payment on a highlighted line of its own** ("Cancellation fees, N cancelled bookings"), not to extra-vehicle purchases; paying the month clears them. Owners see a **"Cancellation fees"** panel on the Subscription page (each booking, amount, owed or paid); admins see the amount owed on the shop's Subscription tab. Declined, missed and late-paid requests are never captured, so they cost nothing and add no fee. RYDER pays Razorpay's fee on normal bookings (but see D-63). |
| D-63 | 2026-12-14 | **Online payment charge paid by the customer** (owner's choice). Razorpay takes about 2% + GST on every reservation-fee payment; instead of RYDER or the shop paying it, the customer pays it on top: **charge = the exact amount that covers Razorpay's fee on the whole payment, rounded up to a whole rupee** (fee × rate ÷ (1 − rate); e.g. ₹100 fee at 2.36% → ₹3, so the customer pays ₹103). The rate is a platform setting (`platform_settings.payment_fee_bps`, 2.36% to start), which the admin edits under Admin → Plans; never hardcoded. It is copied onto each booking (`convenience_fee_paise`). **Shown as its own line, with its reason** (changed the same day, owner's choice; was "only in the total"): on the vehicle page, at checkout and on the booking, under the reservation fee come "Online payment charge ₹3" and "Total to pay online now ₹103", and a note says the payment company (Razorpay) keeps a small part of every online payment, this charge covers only that, RYDER and the shop keep none of it, and it comes back with the fee if the booking doesn't go ahead. The Reserve and Pay buttons show the online total; Razorpay's window names both parts. The fee keeps its asterisk (D-05) and the balance is unchanged. **The shop still gets its full reservation fee** (D-02), and the balance is still rent − fee (D-04). **Refunds return the charge too** (declined, missed, late-paid, cancelled by RYDER). Subscription and extra-vehicle payments are not charged it. |
| D-64 | 2026-12-14 | **Give a waiting customer another vehicle** (owner's request). When the booked vehicle isn't back (the previous customer is late) or can't go out, the owner or staff may move a **confirmed booking, before pickup,** to another of the shop's `ACTIVE` vehicles that is free for the rest of the booking (from the booked start, or from now if that has passed, to the end + the 30-minute gap) and not still out with someone. The booked times don't change. **Rent is recalculated with the new vehicle's prices:** same prices, nothing changes; a **dearer** vehicle only after staff tick that the customer agreed, and the difference is paid at the shop with the balance; a cheaper one lowers the balance. The **reservation fee already paid stays as it is** (no new payment or refund online), and a vehicle whose rent would fall below it isn't offered (D-06). The booking takes the new vehicle's hourly and 24-hour prices and deposit, so the **late return rule stays the same** and uses the new vehicle's hourly price; the late customer still pays their own late charge. The customer gets an SMS with the new vehicle and amounts; the change is written to the booking's history. Screen: "Give another vehicle" on the shop's booking page (open by itself when the booked vehicle is still out). |
| D-65 | 2026-12-14 | **Bookings back to back, and as few SMS as possible** (owner's choice). Two bookings are *back to back* when the next one starts exactly when the earlier one's 30-minute gap ends (D-61), so a late return makes the next customer wait. **SMS kept to the essentials:** (1) **one** reminder to the rider 30 minutes before the return, only when someone is booked right after ("Another customer is booked on … right after you. Please return it by 12:00", with the late rule if on); (2) **ride started** when staff hand the vehicle over (return time, late rule); (3) **ride completed** when it's returned (late charge paid, if any). No SMS when the later booking is made and none to staff for this: instead the **confirmation SMS gets one more line** when the booking is back to back ("please return it by …" for the earlier customer; "if the vehicle comes back late, you get ₹15 off for every 15 minutes you wait" for the later one, D-40). **On screen:** the customer's booking page shows the same notes; the shop's booking list shows a "Next customer 12:30" badge, and the booking page says the same. |
| D-66 | 2026-12-14 | **Live on Vercel; errors go to Sentry without personal data** (owner's choice of host). RYDER is deployed on **Vercel**; Vercel Cron calls `/api/cron/tick` every minute (D-38). Its `x-forwarded-for` header can't be faked by visitors, so the OTP limit per address (§17) reads it. **Security headers** on every response: a Content Security Policy allowing scripts, frames and data only from RYDER and Razorpay, no framing of RYDER by other sites, nosniff, a strict referrer policy, no camera or microphone, location only for RYDER's own pages (D-71), HTTPS-only in production. **Sentry** reports errors from the server and from phones' browsers, plus errors RYDER catches and retries (payments, refunds, SMS given up, sweeper). It is **off until `NEXT_PUBLIC_SENTRY_DSN` is set**. Privacy (§17): no cookies, headers, request bodies, query strings or user details are sent, and phone numbers, OTP-like codes, Razorpay ids, keys and tokens are masked everywhere in a report, including the code lines around an error; no session replay. Browser reports go through RYDER's own server (no Sentry domain in the policy, not dropped by ad-blockers). **Browser tests** (Playwright, in the installed Chrome) cover search → reserve → checkout → Razorpay window, the security headers, the shop's swap → handover → return, and the owner's subscription page and booking PDF; they make and remove their own test data only. |
| D-67 | 2026-12-15 | **Shop page: "Pick and go"** (design 4, owner's choice). Every shop has its own page (`/shops/[id]`) for the customer's chosen times: name, area, an **Open now · till 21:00** badge (or when it opens next; a shop with "Open for bookings" off counts as closed, D-41), **Directions**, **Call shop** (the shop's contact number) and **Rules**, and the times with **Change**. Below, **every model the shop lists** as a card with **"N of M free"** for those times (models with something free first, cheapest first; fully taken ones last, greyed, with their numbers). A model is the same as a search card (D-43). The first free model is open; opening a model shows its prices, deposit, minimum, rent for the times, reservation fee\* and balance, its late rule, **"Which one?"** chips (**Any free one** or a registration number, D-45; taken numbers crossed out) and **Reserve — pay ₹103** (the online total, with a short charge line; the full reason once under Good to know, D-63). Reserving uses the same checkout as the vehicle page. "Good to know": opening hours, how the shop confirms, ID and licence at pickup, balance and deposit at the shop, late charges. The vehicle page links to it ("All vehicles at this shop"); home and search results link to it (D-70, D-72). Distance is shown when the customer shares their location (D-71). |
| D-68 | 2026-12-15 | **All current SMS stay** (owner's choice): "request sent" and the 1-hour pickup reminder are kept alongside D-65's essentials. |
| D-69 | 2026-12-15 | **"Shops" button and list; a lean shop page** (owner's request). Every page's header has a **Shops** button on the right, before the account links (logged in or not). It opens **`/shops`**: every bookable shop in the city with at least one listed vehicle, by name: area, **Open · till 21:00** (or when it opens), number of vehicles and the lowest hourly price; tapping one opens its page (D-67) with the customer's times. **The shop page shows only what's needed to choose:** each model's hourly price, rent for the times, "pay now" fee\*, deposit, "Which one?" and Reserve with the online total and a one-line charge note; the 24-hour price, minimum, late rule and photos are on the vehicle's own page ("More details and photos"). |
| D-70 | 2026-12-15 | **Home: a swipe row per shop** (design 2, owner's choice). Below the headline and the search box, the home page shows **up to 10 shops**, each with its name, area, "open till 21:00" or "closed now", **"All N →"** to its page (D-67), and a row of its models to swipe sideways (one card per model as in search, D-43: photo, model, brand, hourly price; cheapest first, at most 8), each opening the vehicle's page. Shops open now come first, then those with more vehicles, then by name. With more than 10 shops, **"See all N shops →"** opens the Shops list (D-69). "How it works" and "Own a rental shop?" stay below. With the customer's location, nearest shops come first (D-71). |
| D-71 | 2026-12-15 | **Nearest shops first** (owner's request). **Shops:** each shop's position (latitude, longitude) is stored on its branch. The owner sets it on Profile & settings, by standing at the shop and tapping **"Use my current location"** or by typing the numbers; with nothing typed, a full Google Maps link that carries a position fills it in (short share links don't). Optional; both numbers or none; checked in code and by a database CHECK. **Customers:** "📍 Show shops near me" on home and the Shops list asks the phone for its position, which stays **only in a cookie on that phone** (rounded to about 100 m, kept 6 hours, "Stop" removes it); **RYDER never saves where a customer is**. With it, home rows and the Shops list go **nearest first** (in 0.5 km steps; inside a step a shop open now comes first; shops without a position come last) and show the straight-line distance ("400 m", "1.2 km"); the shop page says "1.2 km away". Without it the order stays as before (open now, more vehicles, name). The browser may ask for location only on RYDER's own pages (Permissions-Policy `geolocation=(self)`, changing D-66). No map is shown yet. |
| D-72 | 2026-12-16 | **Search results by shop, 10 at a time** (owner's choice). Results show **one card per shop** that has something free for the chosen times: name, area, distance (when the customer shared their location, D-71), open till / closed now and **"N free"**, then its **cheapest 4 models** (photo, model, total rent for the times, hourly price; "2 free" on a model with several) each opening the vehicle page, and **"See all N models →"** / **"Open the shop →"** to the shop page (D-67). **10 shops at a time** with **"Show 10 more shops"**. Order: **Nearest first** when the location is on (the default then), else **Lowest price** (the shop with the cheapest rent for these times first). The total-rent filter stays; the shop dropdown is gone (coming from a shop page shows only that shop, with "Show all shops"); "Highest price" is dropped. One line under the cards says prices are the total rent and only the reservation fee\* is paid online. **Faster search** (D-58): only the needed vehicle columns are read, the booking rules are checked once per shop and minimum length instead of per vehicle, and independent queries run side by side (whole city on the load database: about 0.25 s, was about 0.5 s). |
| D-73 | 2026-12-16 | **Give another vehicle: say why, and both agree** (owner's request; refines D-64). (1) Under the vehicles offered, the shop sees **every other vehicle that can't be given and why**: booked from–to (plus the 30-minute gap), blocked from–to, still out with another customer (due back …), switched off / under maintenance / suspended, or its rent would be below the reservation fee paid. A booking whose time is over says so instead of "nothing free". (2) **Two steps:** pick the vehicle, then a confirm screen (booked vehicle and rent → new vehicle, new rent and difference, balance at the shop) where the staff member or owner ticks **"I agree to give this vehicle to the customer"** and **"The customer agreed to this vehicle and the new rent"**, then **"Yes, we both agree — give this vehicle"**. Both ticks are needed for **every** change, not only a dearer one, and are checked on the server; the booking's history records that staff and customer agreed. The customer agrees in person at the shop (they are there waiting); no approval on the customer's phone. |
| D-74 | 2026-12-16 | **Vehicle photos on Cloudinary** (owner's choice; R2 needs a card, the owner has none yet; changes D-34's "R2 before Phase 8"). `STORAGE_PROVIDER=cloudinary` with `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (server only). Free plan, no card: 25 credits a month (1 credit = 1 GB stored, 1 GB viewed or 1,000 resizes), which the pilot stays far below. Uploads and deletes are **signed on the server** with plain web requests (no SDK); errors never include Cloudinary's reply or the secret. Each photo keeps RYDER's own key and is stored as `ryder/vehicles/<id>/<id>`. **Shown from Cloudinary's servers in the size each screen needs**, format and quality chosen per phone (WebP/AVIF): 480 px wide on home, search, shop and owner pages, 1200 px on the vehicle page. Removing a photo also clears Cloudinary's cached copies. The security policy allows images from `res.cloudinary.com`. The browser still shrinks photos to 1600 px and the server still checks the file type (D-34). Moving to Cloudflare R2 later is a copy job behind the same storage interface. **Before going live:** Vercel's free plan doesn't allow business use, so hosting needs Vercel Pro (a card, debit works). |
| D-75 | 2026-12-16 | **Every vehicle has 2 to 6 photos** (owner's choice; adds a minimum to D-34's 6). **The Add vehicle form asks for the photos** (owner's choice: in the form, not after saving): 2–6, shrunk on the phone and previewed with ×; without 2 nothing is saved. Several vehicles added at once (D-43) **share the photos chosen once**: each vehicle gets its own copy, so removing a photo from one never touches another; all or nothing, so if an upload fails no vehicle is added. "Add another like this" starts with the vehicle's photos in the form; the owner can remove any of them and add others before saving (still 2–6). Photos are removed with a small bin icon on the photo (owner's choice), after a "Remove this photo?" check. **Removing is refused if it would leave fewer than 2** (the page hides the bin icon then and says: add the new photo first, then remove the old one). Adding and removing lock the vehicle, so two at once can't pass 6 or go below 2. Vehicles saved before this rule with fewer than 2 photos stay listed; their page asks the owner to add the rest. Checked on the server; the limits live in one place (`PHOTO_LIMITS`). |
| D-76 | 2026-12-16 | **Login codes by Fast2SMS; booking SMS wait for DLT** (owner's choice; answers OQ-6 for the pilot). Until DLT registration, login codes are sent through **Fast2SMS's OTP API** (`SMS_PROVIDER=fast2sms`, `FAST2SMS_API_KEY`, `FAST2SMS_OTP_ID`, server only), about ₹0.35 a code, with the same 6-digit code, 5-minute expiry, 5 attempts and rate limits (§17); RYDER makes the code, Fast2SMS only delivers it. **Booking SMS are not sent yet** (they need DLT templates): they are still written to the outbox and marked `SKIPPED` ("Not sent: booking SMS are off until DLT registration"), so nothing is lost and they can be checked later; customers and shops see the same details on their booking pages. If a code can't be sent, the login page says "Couldn't send the code. Please try again in a minute." and the error goes to Sentry (without the number). After DLT, a provider that sends both (e.g. MSG91) replaces it behind the same `SmsSender` interface, without other code changes. |
| D-77 | 2026-12-16 | **Login codes on WhatsApp** (owner's choice: free to start, cheapest per code; changes D-24's "SMS OTP" and D-27 for login codes only). Fast2SMS's OTP service turned out to need DLT templates too (D-76), so login codes go through **Meta's WhatsApp Cloud API** (`SMS_PROVIDER=whatsapp`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_OTP_TEMPLATE`, `WHATSAPP_OTP_LANGUAGE`; server only) with an approved **Authentication** template ("123456 is your verification code.", a security note, "expires in 5 minutes", **Copy code** button), about ₹0.12–0.15 a code. RYDER still makes and checks the code (6 digits, 5 minutes, 5 attempts, rate limits, §17); Meta only delivers it. The login page says the code was sent on WhatsApp. **Development** uses Meta's free test number (sends only to the few numbers added there); **before real customers** a separate SIM for RYDER, never the owner's own WhatsApp number, and a permanent system-user token. Booking messages stay off and SKIPPED until DLT (D-76). **Risks:** a customer without WhatsApp can't log in, and Meta can limit or suspend the number; before launch an SMS fallback ("Didn't get it? Send by SMS") is added once DLT is done. WhatsApp offers to customers are out of the MVP; if ever added, only with opt-in and from a different number, so login codes are never put at risk. |

---

## 4. Open Questions (use the default; don't invent)

| ID | Question | Default until decided |
|---|---|---|
| OQ-1 | Subscription tiers above 50 vehicles? | Admin can add tiers (Admin → Plans, D-54); none seeded |
| OQ-2 | **Data retention:** how long does RYDER keep a locked shop's data (including its customers' names and phone numbers) before deleting it? | Keep indefinitely; set a period before launch (e.g. delete customer personal data after 12 months locked) |
| OQ-4 | If the shop's Razorpay share was already paid out to its bank before a lock-refund, how is it recovered? | Mostly prevented by holding the share until pickup (D-57). If it still happens: refund the customer first; admin is alerted to recover the amount from the shop |
| OQ-5 | Cancellation / no-show policy | Added later (D-17) |
| OQ-6 | Booking SMS and an SMS fallback for login codes: DLT registration (individual/proprietor) | Pilot: login codes on WhatsApp (D-77), booking SMS skipped (D-76); register DLT before launch |

---

## 5. MVP Scope

### IN the MVP
- One launch city (stored as data)
- Vehicle types: **bikes and scooters**
- Bookings for today or tomorrow, on the hour or half hour (D-61), an hour or longer
- **Customer website:** search, results, filters, vehicle details, shop profile, OTP login, checkout, reservation-fee payment, confirmation, booking history
- **Shop dashboard:** profile and opening hours, vehicles, prices, late return charge on/off, availability calendar, blocks, bookings (accept/decline in `MANUAL` mode, pickup, return), customers, staff, subscription, PDF export, basic stats
- **Admin panel:** shop approvals, shops with settings, vehicles, customers, bookings, subscription plans, suspend shops/vehicles, platform stats
- Subscription billing: trial → grace → lock
- SMS notifications

### OUT of the MVP (don't build without approval)
cancellation/refund policy beyond §10.5 · reviews and ratings · disputes · multiple branches UI · cars and other categories · mobile apps · delivery · GPS · loyalty/promotions/coupons · advanced analytics · email/WhatsApp/push · third-party integrations.

---

## 6. Roles & Permissions

| Action | Customer | Staff | Owner | Admin |
|---|:-:|:-:|:-:|:-:|
| Search and book vehicles | ✅ | other shops only (D-44) | other shops only (D-44) | ❌ (D-44) |
| View own bookings | ✅ | – | – | ✅ |
| Accept / decline requests (`MANUAL` mode) | – | ✅ | ✅ | ✅ |
| Mark pickup (with "documents verified") / return | – | ✅ | ✅ | ✅ |
| Create / edit blocks | – | ✅ | ✅ | ✅ |
| Turn "Open for bookings" off / on (D-41) | – | ✅ | ✅ | ✅ |
| Add / edit vehicles, hourly and 24-hour prices | – | ❌ | ✅ | ✅ |
| Turn late return charge on/off | – | ❌ | ✅ | ✅ |
| Edit shop profile and opening hours | – | ❌ | ✅ | ✅ |
| Invite / remove staff | – | ❌ | ✅ | ✅ |
| Manage subscription | – | ❌ | ✅ | ✅ |
| Download booking PDF (also while locked) | – | ❌ | ✅ | ✅ |
| Set **reservation fee** (shop default + per vehicle) | – | ❌ | ✅ | ✅ |
| Set **accept mode** (D-47) | – | ❌ (view only) | ✅ | ✅ |
| Approve / suspend shops; manage plans | – | – | – | ✅ |

Staff and owners only ever see their **own shop's** data. This is checked on the server for every request.

---

## 7. Data Model

```
City ─< Branch >─ Business ─< BusinessMember (OWNER | STAFF) >─ User
                     │
                     ├─< Vehicle ─< Booking >─ User (CUSTOMER)
                     │      └─< Block
                     ├── BusinessSettings
                     │     accept_mode (MANUAL|AUTO), default_reservation_fee_paise (10000),
                     │     opening_hours (per weekday, 24-hour format),
                     │     late_charge_enabled (true), late_charge_percent (25),
                     │     buffer_min (30, D-61), accept_timeout_min (10), booking_window_days (2 = today + tomorrow)
                     └─< Subscription >─ Plan (name, max_vehicles, price_paise)
VehicleType (bike, scooter, car…)   ← database rows, not code enums
```

- **Vehicle fields:** type, brand, model, registration number, model year, photos, description, **hourly price**, **24-hour price**, **reservation fee**, minimum rental duration, security deposit, status, branch.
- `Vehicle.status` = `ACTIVE | MAINTENANCE | INACTIVE`. It never means "booked". Availability is **always calculated** from bookings and blocks.
- Each booking **stores a copy** of the prices, reservation fee, accept mode and late-charge % at the time of booking. Later changes never alter past bookings.
- **Business states:** `PENDING_APPROVAL → TRIAL → ACTIVE ⇄ GRACE → LOCKED`, plus `SUSPENDED` and `REJECTED`.

---

## 8. Availability Rules

1. A booking or block covers `[start, end)`: start included, end excluded.
2. A booking occupies the vehicle for `[start, end + buffer)`; the buffer is 30 minutes (D-61).
3. Two ranges conflict if `existingStart < newEnd AND newStart < existingEnd`.
4. Slot-occupying bookings: `HOLD`, `PENDING_ACCEPTANCE`, `CONFIRMED`, `ACTIVE`. All active blocks also occupy.
5. A vehicle appears in search for a range only if **all** are true:
   - vehicle is `ACTIVE`
   - shop is in `TRIAL`, `ACTIVE` or `GRACE` (not `LOCKED`, `SUSPENDED`, `PENDING_APPROVAL`, `REJECTED`)
   - pickup date is today or tomorrow (IST), pickup is in the future, and start/end are on the hour or half hour (D-61)
   - the range is at least the vehicle's minimum duration
   - pickup and return are inside the shop's opening hours
   - the range does not run past the shop's scheduled lock time (if unpaid in grace)
   - nothing conflicting occupies the range
6. **Double bookings are blocked by the database itself** (Part B §17).
7. *Example:* Vehicle #17 booked 16:00–20:00 (busy until 20:30). 17:00–19:00 ❌ · 20:00–22:00 ❌ · 20:30–22:00 ✅ · 13:00–15:30 ✅ · 13:00–16:00 ❌.

**Offline bookings:** walk-in, phone and WhatsApp bookings must be entered as a **Block**. Creating a block must take ≤ 3 taps from the calendar.

---

## 9. Booking Lifecycle

```
                          payment succeeds
   [HOLD] ──────────────────────┬───────────────────────────────┐
     │ 5 min, no payment        │ accept_mode = MANUAL          │ accept_mode = AUTO
     ▼                          ▼                               │
 [EXPIRED]            [PENDING_ACCEPTANCE]                      │
                        │        │       │                      │
               accepted │ declined│      │ no response in 10 min│
                        ▼        ▼       ▼                      ▼
                  [CONFIRMED] [DECLINED] [EXPIRED]         [CONFIRMED]
                        │      refunded   refunded
                pickup  ▼
                    [ACTIVE] ──return──► [COMPLETED]

  CONFIRMED ──shop locked or suspended──► [CANCELLED_BY_PLATFORM] → refunded
```
`CANCELLED` (by customer or shop) and `NO_SHOW` will be defined with the cancellation policy (D-17).

| Event | SMS |
|---|---|
| Payment succeeds, `MANUAL` | **Shop:** "New booking request — accept/decline within 10 min: \<link\>". **Customer:** "Request sent to shop, waiting for confirmation." |
| 5 min with no response (`MANUAL`) | **Shop:** reminder with link |
| Payment succeeds, `AUTO` | **Shop:** "New booking confirmed: \<details\>". **Customer:** confirmation |
| Shop accepts | **Customer:** confirmation: shop address, time, reservation fee paid, balance due, late return rule with the amount per 15 minutes (if on) |
| Shop declines / no response in 10 min | **Customer:** "Not confirmed, your reservation fee has been refunded." **Shop** (on timeout): "You missed a request." |
| Shop locked or suspended with future bookings | **Customer:** "Your booking was cancelled by RYDER and your reservation fee is being refunded." |
| 1 hour before start | **Customer:** pickup reminder |
| Vehicle still out when its next booking is due | **Shop:** alert |

At pickup, staff must tick **"documents verified"** before the booking can become `ACTIVE`.

---

## 10. Money

### 10.1 General
- RYDER calculates the rent and shows a full breakdown **before** payment. The shop sees the identical breakdown.
- All amounts are saved on the booking when it's created and never recalculated.

### 10.2 Rental price (owner-set)
For each vehicle the owner enters an **hourly price** and a **24-hour price**.
```
minutes      = booking length, in whole half hours (D-61)
full_days    = floor(minutes / 1440)
half_hours   = (minutes mod 1440) / 30
rent = full_days × price_24h + min(ceil(half_hours × hourly_price / 2), price_24h)
```
*Example:* hourly ₹60, 24-hour ₹500.
- 3 h → ₹180
- 10 h → ₹500 (capped: 10 × 60 = ₹600 is more than the 24-hour price)
- 26 h → ₹500 + ₹120 = ₹620
- 2 h 30 min → ₹150 (a half hour costs half the hourly price)

Minimum duration is enforced.

### 10.3 Reservation fee
- Amount = the vehicle's `reservation_fee_paise`, **set by the owner**. New vehicles start with the shop's default (₹100 unless the owner changes it).
- **Rent can never be lower than the fee (D-06):** saving a vehicle is blocked unless the **rent for its minimum duration (§10.2 formula) ≥ reservation_fee** (D-31). Error: *"Minimum rent must be at least the reservation fee."*
- **Customer display (D-05):**
  ```
  Total rent                       ₹480
  Reservation fee (pay now)        ₹150*
  Balance (pay at shop)            ₹330
  Security deposit (at shop)       ₹1,000
  *Reservation fee is set by the rental shop and is deducted from your total rent.
  ```
- **Payment handling:**
  - `MANUAL` mode: payment is **authorized** at checkout and **captured only when the shop accepts**. On decline or timeout it is released.
  - `AUTO` mode: payment is captured immediately.
  - Once captured, the fee is **transferred to the shop's linked account** (Razorpay Route).

### 10.4 Late return charge (on by default, owner can switch off)
```
late_minutes = whole minutes after the scheduled return (returning within the first minute is free)
quarters     = ceil(late_minutes / 15)                 ← each started 15 minutes counts
late_charge  = quarters × round(hourly_price × late_charge_percent / 100)     (default 25%)
```
*Example:* hourly ₹60 → ₹15 per quarter. 10 min late = ₹15 · 20 min = ₹30 · 45 min = ₹45 · 61 min = ₹75.
- **On by default** for every shop; the owner can switch it off in Profile & settings. The % is a setting (default 25), not hardcoded.
- The % in force is **copied onto each booking**, so later changes never affect existing bookings.
- Customers see the rule with the vehicle's own amount ("₹15 for every 15 minutes late") on the vehicle page, at checkout and in the confirmation SMS.
- When staff mark a return, RYDER shows the **calculated late charge**; it is collected at the shop with the balance and saved on the booking for records and PDF exports.
- No buffer between bookings (D-14), so a late return can delay the next customer: the shop gets an alert (§9) when a vehicle is still out at its next pickup time.
- When off, nothing about late charges is shown.
- **Wait discount (D-40):** the next customer, if they waited, gets `floor(wait_minutes / 15) × the late booking's per-quarter charge` off their balance, capped at what was collected and at the balance. *Example:* returned 40 min late → late customer pays ₹45 (3 started quarters); the next customer waited 40 min → gets ₹30 (2 full quarters).

### 10.5 Refunds that are already decided
1. Shop **declines** → authorization released (customer not charged).
2. Shop **doesn't respond in 10 minutes** → same as decline.
3. Payment arrives **after the hold expired** and the slot was taken → automatic full refund.
4. Shop **locked or suspended** with `CONFIRMED` future bookings → bookings cancelled, full refund to the customer from Razorpay, and the shop's transfer is **reversed from its linked account** (OQ-4 if already paid out).

Everything else waits for the cancellation policy (D-17).

### 10.6 Security deposit
Money (any amount, or none) or a document kept at the shop, chosen per vehicle by the owner (D-42). Display only; collected and returned offline.

---

## 11. Subscriptions

| Plan (seed data) | Max active vehicles | Price/month |
|---|---|---|
| Starter | 10 | ₹500 |
| Growth | 25 | ₹1,000 |
| Pro | 50 | ₹2,000 |

```
Day 0    Admin approves shop → TRIAL (30 days)
Day 30   Trial ends → GRACE (10 days): full access, banner + SMS on days 30, 35, 38, 40
Day 40   Not paid → LOCKED:
           • listings hidden
           • future bookings cancelled + refunded (§10.5)
           • shop sees only "Subscribe" and "Export PDF"
           • ALL data kept
Any day  Shop subscribes → ACTIVE, everything restored
```
- A lapsed paid subscription follows the same GRACE → LOCKED path.
- During grace, customers can't book any slot that runs past the scheduled lock time. With the today/tomorrow booking window, this means lock-refunds should rarely happen.
- A shop can't have more `ACTIVE` vehicles than its plan allows. To add more, it sets others `INACTIVE` or upgrades.

---

## 12. Booking PDF Export
- Owners and admin choose **any date range**, optionally filtered by vehicle and status.
- **Available in every shop state, including `LOCKED`** (past records).
- **Contents:** shop name, date range, generated time (IST). Per booking: ID, vehicle (model + registration), customer name and phone, start, end, status, total rent, reservation fee, balance, late charge collected (if any). Totals at the end.
- Times in IST (24-hour format), amounts in ₹.
- One PDF covers at most 3 months (D-59), generated straight away; no background generation is needed.

---

## 13. Notifications
- **SMS only**, through one provider, with templates registered under India's **TRAI DLT** rules.
- OTP uses the same provider.
- SMS can't have buttons, so action SMS contain a **short secure link** (login required).
- A failed SMS is logged and retried. It never blocks or undoes a booking change.

---

## 14. Screens (MVP)

**Customer:** Home → Search (city, pickup today/tomorrow + hour, return date + hour, vehicle type) → Results (filters: price, type, shop) → Vehicle details (photos, price breakdown with fee\*, deposit, min duration, late charge note if on, shop info, opening hours) → OTP login → Checkout with 5:00 countdown → Payment → "Waiting for shop" (`MANUAL`) or "Confirmed" (`AUTO`) → My bookings.

**Shop dashboard:** Home (pending requests with 10-min countdown at the top; today's pickups and returns) · Bookings · Availability calendar + blocks · Vehicles (hourly + 24-hour price, reservation fee) · Customers · Staff · Profile & opening hours (24-hour format) · Late return charge (on/off) · Subscription · PDF export · Basic stats.

**Admin:** Approvals · Shops (state, plan, accept mode) · Vehicles (view/correct fees and prices) · Customers · Bookings · Plans · Platform stats.

---

# PART B — ENGINEERING

## 15. Tech Stack

| Layer | Choice |
|---|---|
| Language | **TypeScript**, strict mode |
| Web app | **Next.js (App Router)**: one app with `/` (customer), `/business`, `/admin` |
| UI | **Tailwind CSS + shadcn/ui** |
| Database | **PostgreSQL**, India region (Neon or Supabase, Mumbai). *Not MongoDB:* Postgres can block overlapping bookings inside the database |
| ORM | **Drizzle ORM** + SQL migrations |
| Background jobs | **Sweeper + cron** (D-38): hold expiry, 10-min response timeout, reminders, alerts, SMS outbox; later subscription stages, lock refunds, PDFs |
| Auth | Phone + SMS OTP with our own database sessions (D-28) |
| SMS | **MSG91** (DLT-ready), behind one wrapper |
| Payments | **Razorpay**: manual capture (`MANUAL` mode), **Route** (fee → shop, transfer reversal on lock), **Subscriptions** (plans) |
| Storage | **Cloudinary** for vehicle photos (D-74); Cloudflare R2 later, behind the same interface |
| PDF | **pdfkit**, drawn directly (D-59) |
| Validation | **Zod** on every input and webhook |
| Tests | **Vitest** (with a real Postgres) + **Playwright** |
| Monitoring | **Sentry**, with personal data masked (D-66) |
| Hosting | **Vercel** (D-66) + managed Postgres; Vercel Cron calls the sweeper (D-38) |

Ask before adding any other major dependency or service.

> **Before building payments:** confirm with Razorpay that (1) manual capture + Route works for every payment method offered, especially UPI; (2) how uncaptured authorizations are released; (3) how transfer reversals work once a shop has been paid out. Record the answers as new decisions.

## 16. Project Structure
```
src/
  app/(customer)/   app/business/   app/admin/   app/api/ (webhooks)
  server/
    domain/         availability/ booking/ pricing/ subscription/ export/   ← all business rules, no framework code
    db/             schema, migrations, queries
    jobs/           background jobs
    integrations/   razorpay/ sms/ storage/   (thin wrappers)
    auth/           sessions, role checks
  components/  lib/ (time, money)
tests/
```
Business rules live **only** in `server/domain`, so a future mobile app can reuse them. UI code contains no pricing, availability or permission logic.

## 17. Rules That Must Never Be Broken

**Availability**
- The database enforces no overlaps:
  ```sql
  CREATE EXTENSION IF NOT EXISTS btree_gist;
  -- bookings and blocks share one occupancy table
  ALTER TABLE vehicle_occupancy ADD CONSTRAINT no_overlap
    EXCLUDE USING gist (vehicle_id WITH =, occupied_range WITH &&)
    WHERE (is_active);
  -- occupied_range = tstzrange(start_at, end_at + buffer, '[)')
  ```
- When creating a hold, one transaction first expires this vehicle's stale holds, then inserts. If the constraint fails, show "slot no longer available". Never retry silently.
- A hold is valid only while `now() < hold_expires_at`.
- The booking window (today/tomorrow IST), whole-hour times and opening hours are checked on the **server**, not only in the date picker.

**Booking state**
- All status changes go through **one function** that checks the transition is allowed (§9).
- Every change writes a `booking_event` row (who, when, from → to, reason).

**Money**
- Store money as **integer paise**. Never floats.
- Copy prices, fee and settings onto the booking at creation.
- **Never hardcode** the reservation fee, buffer, timeout, booking window, plan prices or limits. Read them from `Vehicle`, `BusinessSettings` or `Plan`.
- UI must never contain the literal text "₹100". The fee is always rendered from data, followed by `*` and the footnote (D-05).
- Enforce `minimum rent ≥ reservation fee` on the server on every vehicle save and every booking.

**Time**
- Store `timestamptz` (UTC). Show and parse in **Asia/Kolkata** through `lib/time` helpers only. Shop dashboard uses 24-hour format.
- Inject the clock in tests.

**Data**
- No city, vehicle type or plan in code. Data only.
- Locking a shop **never deletes** data.

**Security**
- Every server action and API route checks login, role and shop ownership through one helper.
- Verify Razorpay webhook signatures. Webhooks must be **idempotent**.
- OTP: 5-minute expiry, max 5 attempts, rate-limited by phone and IP.
- Never log OTPs, payment details or secrets. Secrets only in environment variables.

**SMS**
- Sent from background jobs after the database change is committed.
- All templates in one file with their DLT template IDs.

## 18. Required Tests
- **Availability:** overlap, touching ranges (allowed), contained, containing; the 30-minute gap after a booking (D-61); blocks; **20 parallel requests → exactly 1 hold**; hold at 4:59 still blocks, at 5:01 frees; pickup after tomorrow (IST) rejected; pickup in the past rejected; non-whole-hour times rejected; outside opening hours rejected; slot past lock time rejected.
- **Lifecycle:** every allowed and forbidden transition; `MANUAL` accept / decline / 10-min timeout; `AUTO` confirms instantly; late webhook after hold expiry → refund; lock with future bookings → cancel + refund + transfer reversal.
- **Pricing:** the §10.2 examples (3 h, 10 h cap, 26 h); late charge per started 15 minutes (§10.4 examples); minimum duration; per-vehicle reservation fee; vehicle save rejected when minimum rent < fee.
- **Subscriptions:** trial → grace → locked on the correct IST days; locked shop can export PDF but nothing else; resubscribe restores; vehicle limit per plan (10/25/50).
- **Permissions:** staff can't do owner actions (including fees and accept mode); no access across shops.

## 19. Definition of Done
- [ ] Matches this file; assumptions marked `TODO(OQ-x)` or raised with the user
- [ ] Types, lint and all tests pass
- [ ] New rules have tests (§18)
- [ ] Permission check on every new server entry point
- [ ] IST display, paise storage, nothing hardcoded
- [ ] Database changes are migrations
- [ ] Nothing from the OUT-of-MVP list was built

## 20. Working Style
- Small, focused changes; don't touch unrelated code.
- Ask before coding when something is unclear.
- When a new decision is made, add it to §3 with the date, and remove it from §4 if it was an open question.
- Keep it simple: no features, settings or abstractions that weren't asked for.

---

# PART C — BUILD ORDER

Build in this order. Don't start a phase until the previous phase's **gate** passes.

| Phase | Build | Gate (must be true to move on) |
|---|---|---|
| 0 | Business setup (company, Razorpay + Route, MSG91 + DLT, domain, terms/privacy, pilot shops) | Runs alongside phases 1–5; must be done before phase 8 |
| 1 | Foundation: repo, Next.js, Postgres, Drizzle, OTP login, roles, `lib/time`, `lib/money`, seed data, CI, Sentry | Owner, staff, admin and customer can log in and see only their own area |
| 2 | Shops and vehicles: signup, admin approval, profile, opening hours, vehicles, photos, prices, fees, staff, late-charge text | A shop can be approved and list vehicles; rent ≥ fee rule enforced |
| 3 | **Availability engine:** occupancy table, exclusion constraint, blocks, calendar, search | All availability tests pass, including 20 parallel requests → 1 hold |
| 4 | Bookings and payments: hold, checkout, Razorpay, webhooks, MANUAL/AUTO, 10-min timeout, Route, refunds, SMS, pickup/return | Full booking works end to end in Razorpay test mode |
| 5 | Customer website: home, search, results, details, checkout, my bookings (mobile-first) | A customer completes a booking on a phone |
| 6 | Subscriptions: plans, trial/grace/lock jobs, vehicle limits, lock refunds, restore | All subscription tests pass using an injected clock |
| 7 | PDF export, basic stats, admin panel completion | Owner exports any date range, including while locked |
| 8 | Hardening: security review, end-to-end tests, backups, monitoring, live payments + live SMS on staging | Pilot shops have tested it for 1–2 weeks with no double booking |
| 9 | Launch in one city | – |
