/**
 * RYDER database schema.
 * Phase 1: users, login, roles, reference data. Phase 2: shop profile, settings, opening hours, vehicles, photos.
 * Phase 3: bookings (holds for now), blocks, and the shared occupancy table. Phase 6 adds subscriptions.
 *
 * Rules (see RYDER_INSTRUCTIONS.md):
 * - All timestamps are `timestamptz` (stored as UTC).
 * - All money is integer paise.
 * - Cities, vehicle types and plans are DATA rows, never code enums.
 */
import { sql } from "drizzle-orm";
import { BOOKING_STATUSES } from "@/server/domain/booking/lifecycle";
import { DEPOSIT_KINDS } from "@/server/domain/pricing/deposit";
import {
  boolean,
  check,
  doublePrecision,
  customType,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const tsz = (name: string) => timestamp(name, { withTimezone: true });

// ─── People and login ─────────────────────────────────────────────────────────

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** E.164, e.g. +919876543210 */
  phone: text("phone").notNull().unique(),
  name: text("name"),
  /** RYDER platform admin. Owner/Staff roles come from business_members. */
  isAdmin: boolean("is_admin").notNull().default(false),
  createdAt: createdAt(),
});

/** One OTP sent to a phone. Only a hash of the code is stored. */
export const otpChallenges = pgTable(
  "otp_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    phone: text("phone").notNull(),
    codeHash: text("code_hash").notNull(),
    expiresAt: tsz("expires_at").notNull(),
    attempts: integer("attempts").notNull().default(0),
    consumedAt: tsz("consumed_at"),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [
    index("otp_challenges_phone_created_idx").on(t.phone, t.createdAt),
    index("otp_challenges_ip_created_idx").on(t.ip, t.createdAt),
  ],
);

/** A logged-in session. The cookie holds a random token; only its SHA-256 hash is stored. */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: tsz("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sessions_token_hash_idx").on(t.tokenHash), index("sessions_user_idx").on(t.userId)],
);

// ─── Reference data (rows, not code) ──────────────────────────────────────────

export const cities = pgTable("cities", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  state: text("state").notNull(),
  isActive: boolean("is_active").notNull().default(false),
  createdAt: createdAt(),
});

export const vehicleTypes = pgTable("vehicle_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  isEnabled: boolean("is_enabled").notNull().default(false),
  createdAt: createdAt(),
});

/**
 * D-63: settings for the whole platform, one row (id 1). `payment_fee_bps` is Razorpay's fee on a payment in
 * basis points, GST included (236 = 2.36%); the customer's convenience fee is worked out from it.
 */
export const platformSettings = pgTable(
  "platform_settings",
  {
    id: integer("id").primaryKey().default(1),
    paymentFeeBps: integer("payment_fee_bps").notNull().default(236),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("platform_settings_one_row", sql`${t.id} = 1`),
    check("platform_settings_fee_bps", sql`${t.paymentFeeBps} BETWEEN 0 AND 1000`),
  ],
);

export const plans = pgTable(
  "plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull().unique(),
    maxVehicles: integer("max_vehicles").notNull(),
    pricePaise: integer("price_paise").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    check("plans_max_vehicles_positive", sql`${t.maxVehicles} > 0`),
    check("plans_price_non_negative", sql`${t.pricePaise} >= 0`),
  ],
);

// ─── Businesses and roles ─────────────────────────────────────────────────────

export const businessStatus = pgEnum("business_status", [
  "PENDING_APPROVAL",
  "TRIAL",
  "ACTIVE",
  "GRACE",
  "LOCKED",
  "SUSPENDED",
  "REJECTED",
]);

export const businesses = pgTable("businesses", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  cityId: uuid("city_id")
    .notNull()
    .references(() => cities.id),
  status: businessStatus("status").notNull().default("PENDING_APPROVAL"),
  /** Shop's public contact number, E.164. */
  contactPhone: text("contact_phone"),
  description: text("description"),
  /** D-19: the trial starts at approval. */
  approvedAt: tsz("approved_at"),
  trialEndsAt: tsz("trial_ends_at"),
  /** Phase 6 (D-48): the plan last paid for, and the end of the last paid month. Null until the first payment. */
  planId: uuid("plan_id").references(() => plans.id),
  paidUntil: tsz("paid_until"),
  /** D-55: set while a RYDER admin has suspended the shop; the reason is shown to the owner. */
  suspendedAt: tsz("suspended_at"),
  suspendedReason: text("suspended_reason"),
  createdAt: createdAt(),
});

export const memberRole = pgEnum("member_role", ["OWNER", "STAFF"]);

export const businessMembers = pgTable(
  "business_members",
  {
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.businessId, t.userId] }), index("business_members_user_idx").on(t.userId)],
);

// ─── Shop setup (Phase 2) ─────────────────────────────────────────────────────

export const acceptMode = pgEnum("accept_mode", ["MANUAL", "AUTO"]);

/** Per-shop settings (§7). Never hardcode these values in code — read them from here. */
export const businessSettings = pgTable(
  "business_settings",
  {
    businessId: uuid("business_id")
      .primaryKey()
      .references(() => businesses.id, { onDelete: "cascade" }),
    /** D-15: chosen by admin. */
    acceptMode: acceptMode("accept_mode").notNull().default("MANUAL"),
    /** D-03: starting fee for new vehicles. */
    defaultReservationFeePaise: integer("default_reservation_fee_paise").notNull().default(100_00),
    /** D-09 (changed 2026-12-09): on by default; the owner can switch it off. */
    lateChargeEnabled: boolean("late_charge_enabled").notNull().default(true),
    /** % of the hourly price charged for each started 15 minutes late (§10.4). */
    lateChargePercent: integer("late_charge_percent").notNull().default(25),
    /** D-61: the vehicle stays busy this long after each booking (30 min; was 0 under D-14). */
    bufferMin: integer("buffer_min").notNull().default(30),
    acceptTimeoutMin: integer("accept_timeout_min").notNull().default(10),
    /** 2 = today + tomorrow (D-12). */
    bookingWindowDays: integer("booking_window_days").notNull().default(2),
    /** D-41: closed for new bookings until this moment ("close for a while"). Null = open as usual. */
    closedUntil: tsz("closed_until"),
    closedByUserId: uuid("closed_by_user_id").references(() => users.id),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("settings_default_fee_positive", sql`${t.defaultReservationFeePaise} > 0`),
    check("settings_late_percent", sql`${t.lateChargePercent} BETWEEN 1 AND 100`),
    check("settings_buffer_non_negative", sql`${t.bufferMin} >= 0`),
    check("settings_timeout_positive", sql`${t.acceptTimeoutMin} > 0`),
    check("settings_window_positive", sql`${t.bookingWindowDays} > 0`),
  ],
);

/** A shop location. The MVP has exactly one per shop (multi-branch UI is out of scope). */
export const branches = pgTable(
  "branches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    cityId: uuid("city_id")
      .notNull()
      .references(() => cities.id),
    /** Street address shown to customers after booking. */
    address: text("address").notNull(),
    /** Neighbourhood shown in search, e.g. "Alkapuri". */
    area: text("area").notNull(),
    /** Owner's Google Maps "Share" link (D-36). Optional: directions fall back to the address. */
    mapsUrl: text("maps_url"),
    /** Shop position (D-71), set by the owner; both or neither. Used to sort shops nearest first for customers. */
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    createdAt: createdAt(),
  },
  (t) => [
    index("branches_business_idx").on(t.businessId),
    check(
      "branches_location_valid",
      sql`(${t.latitude} IS NULL) = (${t.longitude} IS NULL) AND (${t.latitude} IS NULL OR (${t.latitude} BETWEEN -90 AND 90 AND ${t.longitude} BETWEEN -180 AND 180))`,
    ),
  ],
);

/** Opening hours per weekday, minutes after IST midnight (D-13). No row = closed that day. */
export const openingHours = pgTable(
  "opening_hours",
  {
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    /** 0 = Sunday … 6 = Saturday */
    weekday: integer("weekday").notNull(),
    openMinute: integer("open_minute").notNull(),
    closeMinute: integer("close_minute").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.businessId, t.weekday] }),
    check("opening_hours_weekday", sql`${t.weekday} BETWEEN 0 AND 6`),
    check("opening_hours_range", sql`${t.openMinute} >= 0 AND ${t.openMinute} < ${t.closeMinute} AND ${t.closeMinute} <= 1440`),
  ],
);

/** SUSPENDED is set and lifted only by a RYDER admin (D-55); owners can't change it. */
export const vehicleStatus = pgEnum("vehicle_status", ["ACTIVE", "MAINTENANCE", "INACTIVE", "SUSPENDED"]);

/** D-42: the deposit is money (any amount, 0 = none) or a document left at the shop. */
export const depositKind = pgEnum("deposit_kind", DEPOSIT_KINDS);

export const vehicles = pgTable(
  "vehicles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    vehicleTypeId: uuid("vehicle_type_id")
      .notNull()
      .references(() => vehicleTypes.id),
    brand: text("brand").notNull(),
    model: text("model").notNull(),
    /** Normalized, e.g. GJ06AB1234. Unique across RYDER. */
    registrationNumber: text("registration_number").notNull().unique(),
    modelYear: integer("model_year"),
    description: text("description"),
    hourlyPricePaise: integer("hourly_price_paise").notNull(),
    /** The "24-hour price" (D-08). */
    dayPricePaise: integer("day_price_paise").notNull(),
    reservationFeePaise: integer("reservation_fee_paise").notNull(),
    minDurationHours: integer("min_duration_hours").notNull().default(1),
    securityDepositPaise: integer("security_deposit_paise").notNull().default(0),
    depositKind: depositKind("deposit_kind").notNull().default("MONEY"),
    /** For DOCUMENT deposits: what the customer leaves, e.g. "Original Aadhaar or college ID". */
    depositDocument: text("deposit_document"),
    /** Never means "booked" — availability is calculated (§7). */
    status: vehicleStatus("status").notNull().default("ACTIVE"),
    /** D-55: why a RYDER admin suspended this vehicle (status SUSPENDED); shown to the owner. */
    suspendedReason: text("suspended_reason"),
    createdAt: createdAt(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("vehicles_business_idx").on(t.businessId),
    check("vehicles_prices_positive", sql`${t.hourlyPricePaise} > 0 AND ${t.dayPricePaise} > 0`),
    check("vehicles_fee_positive", sql`${t.reservationFeePaise} > 0`),
    check("vehicles_min_duration", sql`${t.minDurationHours} >= 1`),
    check("vehicles_deposit_non_negative", sql`${t.securityDepositPaise} >= 0`),
    check(
      "vehicles_deposit_kind",
      sql`(${t.depositKind} = 'MONEY' AND ${t.depositDocument} IS NULL) OR (${t.depositKind} = 'DOCUMENT' AND ${t.depositDocument} IS NOT NULL AND ${t.securityDepositPaise} = 0)`,
    ),
    // D-06 backstop: rent for the minimum duration ≥ reservation fee (§10.2 formula, see domain/pricing/rent.ts).
    check(
      "vehicles_min_rent_covers_fee",
      sql`(${t.minDurationHours} / 24)::bigint * ${t.dayPricePaise}
          + least((${t.minDurationHours} % 24)::bigint * ${t.hourlyPricePaise}, ${t.dayPricePaise})
          >= ${t.reservationFeePaise}`,
    ),
  ],
);

export const vehiclePhotos = pgTable(
  "vehicle_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => vehicles.id, { onDelete: "cascade" }),
    /** Key in photo storage, e.g. vehicles/<vehicleId>/<photoId>.jpg */
    storageKey: text("storage_key").notNull().unique(),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("vehicle_photos_vehicle_idx").on(t.vehicleId, t.position)],
);

// ─── Bookings, blocks and occupancy (Phase 3) ─────────────────────────────────

/** PostgreSQL tstzrange, read/written as its text form, e.g. ["2026-12-09 04:30:00+00","2026-12-09 06:45:00+00"). */
const tstzrange = customType<{ data: string }>({ dataType: () => "tstzrange" });

export const bookingStatus = pgEnum("booking_status", BOOKING_STATUSES);

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => users.id),
    status: bookingStatus("status").notNull(),
    startAt: tsz("start_at").notNull(),
    endAt: tsz("end_at").notNull(),
    /** Rental length in minutes, whole half hours (D-61). */
    minutes: integer("minutes").notNull(),
    /** D-10: set while the booking is a HOLD. */
    holdExpiresAt: tsz("hold_expires_at"),
    // Copies taken when the booking is created (§7) — later price or setting changes never alter them.
    hourlyPricePaise: integer("hourly_price_paise").notNull(),
    dayPricePaise: integer("day_price_paise").notNull(),
    rentPaise: integer("rent_paise").notNull(),
    reservationFeePaise: integer("reservation_fee_paise").notNull(),
    balancePaise: integer("balance_paise").notNull(),
    securityDepositPaise: integer("security_deposit_paise").notNull(),
    depositKind: depositKind("deposit_kind").notNull().default("MONEY"),
    depositDocument: text("deposit_document"),
    acceptMode: acceptMode("accept_mode").notNull(),
    bufferMin: integer("buffer_min").notNull(),
    /** Late charge % per started 15 minutes at booking time; null = the shop had it switched off. */
    lateChargePercent: integer("late_charge_percent"),
    /** D-63: online payment charge the customer pays on top of the reservation fee; covers Razorpay's fee. */
    convenienceFeePaise: integer("convenience_fee_paise").notNull().default(0),
    // MANUAL mode: the shop must answer before this (D-16).
    acceptDeadline: tsz("accept_deadline"),
    acceptReminderSentAt: tsz("accept_reminder_sent_at"),
    pickupReminderSentAt: tsz("pickup_reminder_sent_at"),
    vehicleNotBackAlertSentAt: tsz("vehicle_not_back_alert_sent_at"),
    /** D-65: "next customer right after you, return on time" SMS, sent once 30 min before the return. */
    returnReminderSentAt: tsz("return_reminder_sent_at"),
    // Pickup (§9: documents must be verified first).
    pickedUpAt: tsz("picked_up_at"),
    pickedUpByUserId: uuid("picked_up_by_user_id").references(() => users.id),
    documentsVerified: boolean("documents_verified").notNull().default(false),
    /** D-40: discount for waiting on a late previous customer, taken off the balance at pickup. */
    waitDiscountPaise: integer("wait_discount_paise").notNull().default(0),
    waitDiscountFromBookingId: uuid("wait_discount_from_booking_id"),
    // Return (§10.4).
    returnedAt: tsz("returned_at"),
    returnedByUserId: uuid("returned_by_user_id").references(() => users.id),
    lateChargeCalculatedPaise: integer("late_charge_calculated_paise"),
    lateChargeCollectedPaise: integer("late_charge_collected_paise"),
    createdAt: createdAt(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("bookings_vehicle_idx").on(t.vehicleId, t.startAt),
    index("bookings_business_idx").on(t.businessId, t.startAt),
    index("bookings_customer_idx").on(t.customerId, t.createdAt),
    // Scale (load test 2026-12-14): the sweeper and shop pages look up open bookings by status every minute;
    // this index holds only those, so it stays small however many finished bookings pile up.
    index("bookings_open_idx")
      .on(t.status, t.businessId, t.startAt)
      .where(sql`${t.status} IN ('HOLD', 'PENDING_ACCEPTANCE', 'CONFIRMED', 'ACTIVE')`),
    // Admin lists and platform totals order and filter every booking by pickup time.
    index("bookings_start_idx").on(t.startAt),
    // The sweeper retries refunds of bookings RYDER cancelled every minute; those are few, so index only them.
    index("bookings_platform_cancelled_idx").on(t.id).where(sql`${t.status} = 'CANCELLED_BY_PLATFORM'`),
    check("bookings_range", sql`${t.startAt} < ${t.endAt}`),
    check("bookings_convenience_fee", sql`${t.convenienceFeePaise} >= 0`),
    check("bookings_minutes_half_hours", sql`${t.minutes} > 0 AND ${t.minutes} % 30 = 0`),
    check("bookings_money", sql`${t.rentPaise} >= ${t.reservationFeePaise} AND ${t.balancePaise} = ${t.rentPaise} - ${t.reservationFeePaise}`),
    check("bookings_wait_discount", sql`${t.waitDiscountPaise} >= 0 AND ${t.waitDiscountPaise} <= ${t.balancePaise}`),
    check("bookings_late_collected", sql`${t.lateChargeCollectedPaise} IS NULL OR (${t.lateChargeCollectedPaise} >= 0 AND ${t.lateChargeCollectedPaise} <= ${t.lateChargeCalculatedPaise})`),
    check("bookings_active_needs_documents", sql`${t.status} NOT IN ('ACTIVE', 'COMPLETED') OR ${t.documentsVerified}`),
  ],
);

/** Every booking status change: who, when, from → to, why (§17). */
export const bookingEvents = pgTable(
  "booking_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    fromStatus: bookingStatus("from_status"),
    toStatus: bookingStatus("to_status").notNull(),
    /** Null when the system did it (e.g. hold expiry). */
    actorUserId: uuid("actor_user_id").references(() => users.id),
    reason: text("reason"),
    createdAt: createdAt(),
  },
  (t) => [index("booking_events_booking_idx").on(t.bookingId, t.createdAt)],
);

export const blockReason = pgEnum("block_reason", ["WALK_IN", "PHONE", "WHATSAPP", "MAINTENANCE", "OTHER"]);

/** Time the shop takes a vehicle off RYDER: offline bookings (walk-in, phone, WhatsApp) or maintenance (§8). */
export const blocks = pgTable(
  "blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    startAt: tsz("start_at").notNull(),
    endAt: tsz("end_at").notNull(),
    reason: blockReason("reason").notNull(),
    /** Shop's own note, e.g. customer name and phone for a walk-in. */
    note: text("note"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    removedAt: tsz("removed_at"),
    removedByUserId: uuid("removed_by_user_id").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("blocks_vehicle_idx").on(t.vehicleId, t.startAt), check("blocks_range", sql`${t.startAt} < ${t.endAt}`)],
);

export const occupancyKind = pgEnum("occupancy_kind", ["BOOKING", "BLOCK"]);

/**
 * One row per booking or block that may hold a vehicle's time. The exclusion constraint
 * `vehicle_occupancy_no_overlap` (migration 0003) makes double booking impossible in the database:
 * no two ACTIVE rows for the same vehicle may have overlapping `occupied_range`.
 */
export const vehicleOccupancy = pgTable(
  "vehicle_occupancy",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    kind: occupancyKind("kind").notNull(),
    bookingId: uuid("booking_id")
      .unique()
      .references(() => bookings.id, { onDelete: "cascade" }),
    blockId: uuid("block_id")
      .unique()
      .references(() => blocks.id, { onDelete: "cascade" }),
    /** [start, end + buffer) for bookings, [start, end) for blocks. */
    occupiedRange: tstzrange("occupied_range").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    /** Copied from the booking while it's a HOLD: a hold only counts while now < this (§17). */
    holdExpiresAt: tsz("hold_expires_at"),
  },
  (t) => [
    index("vehicle_occupancy_vehicle_idx").on(t.vehicleId),
    check(
      "occupancy_one_source",
      sql`(${t.kind} = 'BOOKING' AND ${t.bookingId} IS NOT NULL AND ${t.blockId} IS NULL)
          OR (${t.kind} = 'BLOCK' AND ${t.blockId} IS NOT NULL AND ${t.bookingId} IS NULL)`,
    ),
  ],
);

// ─── Payments, payouts, notifications (Phase 4) ───────────────────────────────

/**
 * CREATED: order made, nothing paid yet · AUTHORIZED: customer paid, money held, not captured ·
 * CAPTURED: money taken · RELEASED: never captured — Razorpay auto-refunds it at the order's expiry (D-39) ·
 * REFUNDED: captured, then refunded · FAILED: the attempt failed (the customer may retry on the same order).
 */
export const paymentStatus = pgEnum("payment_status", ["CREATED", "AUTHORIZED", "CAPTURED", "RELEASED", "REFUNDED", "FAILED"]);

/** The reservation-fee payment for one booking (one Razorpay order). */
export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .unique()
      .references(() => bookings.id),
    razorpayOrderId: text("razorpay_order_id").notNull().unique(),
    razorpayPaymentId: text("razorpay_payment_id").unique(),
    amountPaise: integer("amount_paise").notNull(),
    status: paymentStatus("status").notNull().default("CREATED"),
    capturedAt: tsz("captured_at"),
    releasedAt: tsz("released_at"),
    refundId: text("refund_id"),
    refundedAt: tsz("refunded_at"),
    createdAt: createdAt(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
  },
  (t) => [check("payments_amount_positive", sql`${t.amountPaise} > 0`)],
);

/** Razorpay webhook events already handled (webhooks can arrive more than once). */
export const webhookEvents = pgTable("webhook_events", {
  eventId: text("event_id").primaryKey(),
  event: text("event").notNull(),
  receivedAt: createdAt(),
});

export const transferMode = pgEnum("transfer_mode", ["SIMULATED", "ROUTE"]);

/**
 * The reservation fee passed on to the shop (D-02). SIMULATED until Razorpay Route is active (D-35).
 * `reversedAt` is set when it is taken back for a platform refund (§10.5).
 */
export const shopTransfers = pgTable("shop_transfers", {
  id: uuid("id").primaryKey().defaultRandom(),
  bookingId: uuid("booking_id")
    .notNull()
    .unique()
    .references(() => bookings.id),
  businessId: uuid("business_id")
    .notNull()
    .references(() => businesses.id),
  amountPaise: integer("amount_paise").notNull(),
  mode: transferMode("mode").notNull(),
  externalId: text("external_id"),
  transferredAt: tsz("transferred_at").notNull(),
  /** D-57: Razorpay holds the shop's share until the booking's pickup time, so a RYDER cancellation can always reverse it. */
  onHoldUntil: tsz("on_hold_until"),
  reversedAt: tsz("reversed_at"),
});

export const smsStatus = pgEnum("sms_status", ["PENDING", "SENT", "FAILED", "SKIPPED"]);

/** SMS waiting to be sent. Written in the same transaction as the change it reports; sent afterwards (§17). */
export const smsOutbox = pgTable(
  "sms_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    toPhone: text("to_phone").notNull(),
    template: text("template").notNull(),
    body: text("body").notNull(),
    bookingId: uuid("booking_id").references(() => bookings.id),
    status: smsStatus("status").notNull().default("PENDING"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: createdAt(),
    sentAt: tsz("sent_at"),
  },
  (t) => [index("sms_outbox_pending_idx").on(t.status, t.createdAt)],
);

// ─── Subscriptions (Phase 6) ──────────────────────────────────────────────────

export const subscriptionPaymentStatus = pgEnum("subscription_payment_status", ["CREATED", "PAID", "FAILED"]);
/**
 * MONTH: a 30-day month (D-48). BOOSTER: extra vehicles until the current month ends (D-50).
 * UPGRADE: the old mid-month upgrade (D-49, replaced by D-50); kept so earlier payments still read.
 */
export const subscriptionPaymentKind = pgEnum("subscription_payment_kind", ["MONTH", "UPGRADE", "BOOSTER"]);

/** D-48: one prepaid month of a plan, paid through a one-time Razorpay order. */
export const subscriptionPayments = pgTable(
  "subscription_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id),
    kind: subscriptionPaymentKind("kind").notNull().default("MONTH"),
    /** BOOSTER only: how many extra vehicles it adds. */
    extraVehicles: integer("extra_vehicles"),
    amountPaise: integer("amount_paise").notNull(),
    razorpayOrderId: text("razorpay_order_id").notNull().unique(),
    razorpayPaymentId: text("razorpay_payment_id"),
    status: subscriptionPaymentStatus("status").notNull().default("CREATED"),
    /** Set when paid: the month this payment covers. */
    periodStart: tsz("period_start"),
    periodEnd: tsz("period_end"),
    /** D-62: part of `amount_paise` that pays the shop's cancellation fees (a MONTH only). */
    cancellationFeesPaise: integer("cancellation_fees_paise").notNull().default(0),
    createdAt: createdAt(),
    paidAt: tsz("paid_at"),
  },
  (t) => [
    index("subscription_payments_business_idx").on(t.businessId, t.createdAt),
    check("subscription_payments_amount_positive", sql`${t.amountPaise} > 0`),
    check("subscription_payments_extra_positive", sql`${t.extraVehicles} IS NULL OR ${t.extraVehicles} > 0`),
    check("subscription_payments_cancellation_fees", sql`${t.cancellationFeesPaise} >= 0 AND ${t.cancellationFeesPaise} <= ${t.amountPaise}`),
  ],
);

/**
 * D-62: Razorpay keeps its fee when RYDER refunds a captured reservation fee (a booking cancelled by RYDER).
 * RYDER pays it at once and charges it back to the shop with its next monthly plan payment.
 */
export const cancellationFees = pgTable(
  "cancellation_fees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id),
    bookingId: uuid("booking_id")
      .notNull()
      .unique()
      .references(() => bookings.id),
    /** Razorpay's fee on the refunded payment (GST included), as Razorpay reported it. */
    amountPaise: integer("amount_paise").notNull(),
    createdAt: createdAt(),
    /** The monthly payment that paid it; null while the shop still owes it. */
    subscriptionPaymentId: uuid("subscription_payment_id").references(() => subscriptionPayments.id),
    paidAt: tsz("paid_at"),
  },
  (t) => [
    index("cancellation_fees_owed_idx").on(t.businessId, t.createdAt).where(sql`${t.subscriptionPaymentId} IS NULL`),
    check("cancellation_fees_amount_positive", sql`${t.amountPaise} > 0`),
  ],
);

/**
 * Grace reminders already sent, so each goes out once (§11: days 30, 35, 38, 40).
 * `coverageEnd` is the end of the trial or paid month the reminder is about; `graceDay` 10 = the lock notice.
 */
export const subscriptionReminders = pgTable(
  "subscription_reminders",
  {
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id),
    coverageEnd: tsz("coverage_end").notNull(),
    graceDay: integer("grace_day").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.businessId, t.coverageEnd, t.graceDay] })],
);

export type User = typeof users.$inferSelect;
export type Business = typeof businesses.$inferSelect;
export type MemberRole = (typeof memberRole.enumValues)[number];
export type BusinessStatus = (typeof businessStatus.enumValues)[number];
export type Vehicle = typeof vehicles.$inferSelect;
export type VehicleStatus = (typeof vehicleStatus.enumValues)[number];
export type AcceptMode = (typeof acceptMode.enumValues)[number];
export type BusinessSettings = typeof businessSettings.$inferSelect;
export type Booking = typeof bookings.$inferSelect;
export type Block = typeof blocks.$inferSelect;
export type BlockReason = (typeof blockReason.enumValues)[number];
export type Payment = typeof payments.$inferSelect;
export type SubscriptionPayment = typeof subscriptionPayments.$inferSelect;
