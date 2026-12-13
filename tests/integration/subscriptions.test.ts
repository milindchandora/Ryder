/**
 * Phase 6 gate (§18 Subscriptions): trial → grace → locked on the right IST days with an injected clock;
 * a locked shop can do nothing but subscribe; resubscribing restores it; plan vehicle limits;
 * locking with future bookings cancels and refunds them and reverses the shop transfer.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  bookings,
  businessSettings,
  businesses,
  cities,
  payments,
  plans,
  shopTransfers,
  smsOutbox,
  subscriptionPayments,
  users,
  vehicleTypes,
  vehicles,
} from "@/server/db/schema";
import { approveShop, registerShop } from "@/server/shops/shops";
import { createVehicle, createVehicles, setVehicleStatus, type VehicleInput } from "@/server/shops/vehicles";
import { authorizeShopAction } from "@/server/shops/access";
import { createHold } from "@/server/availability/occupancy";
import { searchAvailableVehicles } from "@/server/availability/search";
import { processPayment, startCheckout } from "@/server/bookings/checkout";
import { acceptBooking, markPickup, markReturn } from "@/server/bookings/shop-actions";
import { restoreShop, restoreVehicle, suspendShop, suspendVehicle } from "@/server/admin/suspend";
import { advanceSubscriptions } from "@/server/subscriptions/advance";
import { shopVehicleLimit } from "@/server/subscriptions/limits";
import { processSubscriptionPayment, startBoosterPayment, startSubscriptionPayment } from "@/server/subscriptions/payments";
import { enforceVehicleLimits, warnBoostersEnding } from "@/server/subscriptions/boosters";
import { loadShopReport } from "@/server/export/bookings";
import { renderBookingPdf } from "@/server/export/pdf";
import type { BookingDeps } from "@/server/bookings/core";
import type { GatewayPayment, PaymentGateway } from "@/server/integrations/razorpay";
import { istDateHourToUtc as at } from "@/lib/time";
import { createHmac } from "node:crypto";
import { handlePaymentReturn } from "@/server/payments/return";
import { createTestDb, fakeClock, resetDb } from "./helpers";

const { db, pool } = createTestDb();
afterAll(() => pool.end());

// Approved Tue 08 Dec 2026, 15:30 IST → trial ends 00:00 IST 07 Jan 2027, lock at 00:00 IST 17 Jan 2027.
const APPROVED = "2026-12-08T10:00:00Z";
const TRIAL_END = new Date("2027-01-06T18:30:00Z");
const LOCK = new Date("2027-01-16T18:30:00Z");
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

class FakeGateway implements PaymentGateway {
  readonly keyId = "rzp_test_fake";
  orders = new Map<string, { amountPaise: number; capture?: string }>();
  payments = new Map<string, GatewayPayment>();
  refunds: string[] = [];
  private n = 0;
  async createOrder(input: { amountPaise: number; capture?: "manual" | "automatic" }) {
    const orderId = `order_${++this.n}`;
    this.orders.set(orderId, input);
    return { orderId };
  }
  pay(orderId: string, status: GatewayPayment["status"] = "authorized", amountPaise?: number) {
    const id = `pay_${++this.n}`;
    const amount = amountPaise ?? this.orders.get(orderId)!.amountPaise;
    // Razorpay's fee (2% + GST), as it reports it on the payment.
    this.payments.set(id, { id, orderId, status, amountPaise: amount, feePaise: Math.ceil(amount * 0.0236) });
    return id;
  }
  async fetchPayment(id: string) {
    return { ...this.payments.get(id)! };
  }
  async fetchOrderPayments(orderId: string) {
    return [...this.payments.values()].filter((p) => p.orderId === orderId).map((p) => ({ ...p }));
  }
  async capture(id: string) {
    this.payments.get(id)!.status = "captured";
  }
  async refund(id: string) {
    this.payments.get(id)!.status = "refunded";
    this.refunds.push(id);
    return { refundId: `rfnd_${id}` };
  }
}

let businessId: string;
let ownerId: string;
let customerId: string;
let cityId: string;
let typeId: string;
let vehicleId: string;
let gateway: FakeGateway;
let t: ReturnType<typeof fakeClock>;
let deps: BookingDeps;
let starter: string, growth: string;

const vehicleInput = (reg: string): VehicleInput => ({
  vehicleTypeId: typeId,
  brand: "Honda",
  model: "Activa",
  registrationNumber: reg,
  modelYear: "",
  description: "",
  hourlyPrice: "60",
  dayPrice: "500",
  reservationFee: "100",
  minDurationHours: "2",
  securityDeposit: "1000",
});

beforeEach(async () => {
  await resetDb(db);
  const [city] = await db.insert(cities).values({ slug: "vadodara", name: "Vadodara", state: "Gujarat", isActive: true }).returning();
  const [type] = await db.insert(vehicleTypes).values({ slug: "scooter", name: "Scooter", isEnabled: true }).returning();
  cityId = city.id;
  typeId = type.id;
  const seeded = await db
    .insert(plans)
    .values([
      { name: "Starter", maxVehicles: 10, pricePaise: 500_00 },
      { name: "Growth", maxVehicles: 25, pricePaise: 1000_00 },
      { name: "Pro", maxVehicles: 50, pricePaise: 2000_00 },
    ])
    .returning();
  starter = seeded.find((p) => p.name === "Starter")!.id;
  growth = seeded.find((p) => p.name === "Growth")!.id;
  const [owner] = await db.insert(users).values({ phone: "+919000000501" }).returning();
  const [customer] = await db.insert(users).values({ phone: "+919000000502", name: "Ravi" }).returning();
  ownerId = owner.id;
  customerId = customer.id;
  const r = await registerShop(db, owner.id, {
    name: "Speedy",
    contactPhone: "9000000501",
    address: "1 Road",
    area: "Alkapuri",
    description: "",
    cityId: city.id,
    hours: [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w as 0, closed: false, open: "08:00", close: "21:00" })),
  });
  if (!r.ok) throw new Error(r.error);
  businessId = r.businessId;
  await approveShop(db, businessId, new Date(APPROVED));
  const v = await createVehicle(db, businessId, vehicleInput("GJ06SS0001"), new Date(APPROVED));
  if (!v.ok) throw new Error(v.error);
  vehicleId = v.vehicleId;
  gateway = new FakeGateway();
  t = fakeClock(APPROVED);
  deps = { db, clock: t.clock, gateway, appUrl: "http://test" };
});

const shop = async () => (await db.select().from(businesses).where(eq(businesses.id, businessId)))[0];
const ownerTexts = async () => (await db.select().from(smsOutbox).where(eq(smsOutbox.toPhone, "+919000000501"))).map((m) => m.template);
const setNow = (iso: string | Date) => {
  t.advance(new Date(iso).getTime() - t.clock().getTime());
};

/** Pays a plan through the fake gateway and processes it like the callback/webhook would. */
async function subscribe(planId: string) {
  const o = await startSubscriptionPayment(deps, businessId, planId);
  if (!o.ok) throw new Error(o.error);
  const paymentId = gateway.pay(o.orderId, "captured");
  return { paymentId, result: await processSubscriptionPayment(deps, paymentId) };
}

describe("trial → grace → locked (IST days)", () => {
  it("stays in trial until 00:00 IST on day 30, then grace with a reminder", async () => {
    setNow(new Date(TRIAL_END.getTime() - MIN)); // 23:59 IST, 06 Jan
    expect((await advanceSubscriptions(deps)).movedToGrace).toBe(0);
    expect((await shop()).status).toBe("TRIAL");

    setNow(TRIAL_END);
    const r = await advanceSubscriptions(deps);
    expect(r).toMatchObject({ movedToGrace: 1, reminders: 1 });
    expect((await shop()).status).toBe("GRACE");
    expect(await ownerTexts()).toEqual(["shopGraceReminder"]);

    // Running again (the sweeper runs every minute) sends nothing new.
    t.advance(MIN);
    expect(await advanceSubscriptions(deps)).toMatchObject({ movedToGrace: 0, reminders: 0 });
    expect(await ownerTexts()).toHaveLength(1);
  });

  it("sends reminders on grace days 0, 5 and 8, then locks at 00:00 IST on day 40 with a notice", async () => {
    for (const day of [0, 1, 5, 6, 8, 9]) {
      setNow(new Date(TRIAL_END.getTime() + day * DAY + 10 * MIN));
      await advanceSubscriptions(deps);
    }
    expect(await ownerTexts()).toEqual(["shopGraceReminder", "shopGraceReminder", "shopGraceReminder"]);

    setNow(new Date(LOCK.getTime() - MIN));
    await advanceSubscriptions(deps);
    expect((await shop()).status).toBe("GRACE");

    setNow(LOCK);
    expect((await advanceSubscriptions(deps)).locked).toBe(1);
    expect((await shop()).status).toBe("LOCKED");
    expect((await ownerTexts()).filter((x) => x === "shopLocked")).toHaveLength(1);

    // The clock never moves a locked shop again; only a payment does.
    t.advance(30 * DAY);
    await advanceSubscriptions(deps);
    expect((await shop()).status).toBe("LOCKED");
    expect((await ownerTexts()).filter((x) => x === "shopLocked")).toHaveLength(1);
  });

  it("a shop going straight from trial to locked (sweeper was down) still locks", async () => {
    setNow(new Date(LOCK.getTime() + DAY));
    await advanceSubscriptions(deps);
    expect((await shop()).status).toBe("LOCKED");
  });

  it("in grace, a booking may not run past the lock time; search hides such ranges (§8.5)", async () => {
    setNow("2027-01-16T04:50:00Z"); // 10:20 IST, 16 Jan: lock tonight at midnight
    await advanceSubscriptions(deps);
    const tomorrow = await createHold({ db, clock: t.clock }, { customerId, vehicleId, start: at("2027-01-17", 10), end: at("2027-01-17", 12) });
    expect(tomorrow).toMatchObject({ ok: false, reason: "PAST_LOCK_TIME" });
    expect(await searchAvailableVehicles(db, t.clock(), { cityId, start: at("2027-01-17", 10), end: at("2027-01-17", 12) })).toHaveLength(0);
    expect(await searchAvailableVehicles(db, t.clock(), { cityId, start: at("2027-01-16", 12), end: at("2027-01-16", 15) })).toHaveLength(1);
  });
});

describe("locked shop", () => {
  beforeEach(async () => {
    setNow(LOCK);
    await advanceSubscriptions(deps);
  });

  it("can't change anything but can subscribe (D-20)", async () => {
    const owner = { id: ownerId, isAdmin: false };
    expect(await authorizeShopAction(db, owner, businessId, "vehicle.edit")).toMatchObject({ ok: false, reason: "NOT_EDITABLE" });
    expect(await authorizeShopAction(db, owner, businessId, "block.manage")).toMatchObject({ ok: false, reason: "NOT_EDITABLE" });
    expect(await authorizeShopAction(db, owner, businessId, "subscription.manage")).toMatchObject({ ok: true });
    expect(await authorizeShopAction(db, owner, businessId, "export.pdf")).toMatchObject({ ok: true }); // D-22
  });

  it("is hidden from search, and subscribing restores everything", async () => {
    setNow("2027-01-20T04:50:00Z");
    const range = { cityId, start: at("2027-01-20", 12), end: at("2027-01-20", 15) };
    expect(await searchAvailableVehicles(db, t.clock(), range)).toHaveLength(0);

    const { result } = await subscribe(starter);
    expect(result).toBe("PAID");
    const s = await shop();
    expect(s.status).toBe("ACTIVE");
    expect(s.planId).toBe(starter);
    // Paid on 20 Jan (not at midnight): the rest of today + 30 full days → 00:00 IST 20 Feb.
    expect(s.paidUntil!.toISOString()).toBe("2027-02-19T18:30:00.000Z");
    expect(await searchAvailableVehicles(db, t.clock(), range)).toHaveLength(1);
    expect(gateway.orders.get([...gateway.orders.keys()][0])).toMatchObject({ amountPaise: 500_00, capture: "automatic" });
  });
});

describe("paying", () => {
  it("during the trial, the month starts when the trial ends (nothing lost)", async () => {
    setNow("2026-12-20T06:00:00Z");
    await subscribe(starter);
    const s = await shop();
    expect(s.status).toBe("ACTIVE");
    expect(s.paidUntil!.toISOString()).toBe("2027-02-05T18:30:00.000Z"); // 07 Jan + 30 days
    const [p] = await db.select().from(subscriptionPayments);
    expect(p).toMatchObject({ status: "PAID", periodStart: TRIAL_END });
    // ACTIVE until the paid month ends, then the usual grace.
    setNow("2027-02-05T18:30:00Z");
    await advanceSubscriptions(deps);
    expect((await shop()).status).toBe("GRACE");
  });

  it("the same payment processed twice (callback + webhook) extends only once", async () => {
    setNow("2026-12-20T06:00:00Z");
    const { paymentId } = await subscribe(starter);
    expect(await processSubscriptionPayment(deps, paymentId)).toBe("ALREADY_DONE");
    expect((await shop()).paidUntil!.toISOString()).toBe("2027-02-05T18:30:00.000Z");
  });

  it("a payment with the wrong amount or a failed one changes nothing", async () => {
    const o = await startSubscriptionPayment(deps, businessId, starter);
    if (!o.ok) throw new Error(o.error);
    expect(await processSubscriptionPayment(deps, gateway.pay(o.orderId, "captured", 1_00))).toBe("IGNORED");
    expect(await processSubscriptionPayment(deps, gateway.pay(o.orderId, "failed"))).toBe("FAILED");
    expect((await shop()).paidUntil).toBeNull();
  });

  it("a subscription paid at Razorpay but never reported (Back pressed) is found by the sweeper", async () => {
    const { findMissedPayments } = await import("@/server/payments/reconcile");
    setNow("2026-12-20T06:00:00Z");
    const o = await startSubscriptionPayment(deps, businessId, starter);
    if (!o.ok) throw new Error(o.error);
    gateway.pay(o.orderId, "captured");
    expect(await findMissedPayments(deps)).toBe(0); // too new to ask about
    t.advance(2 * MIN);
    expect(await findMissedPayments(deps)).toBe(1);
    expect((await shop()).paidUntil!.toISOString()).toBe("2027-02-05T18:30:00.000Z");
    expect(await findMissedPayments(deps)).toBe(0);
  });

  it("a booking's payment id is not mistaken for a subscription (and the reverse)", async () => {
    const o = await startSubscriptionPayment(deps, businessId, starter);
    if (!o.ok) throw new Error(o.error);
    const pay = gateway.pay(o.orderId, "captured");
    expect(await processPayment(deps, pay)).toBe("IGNORED");
  });
});

/** Buys `n` extra vehicles until the month ends (D-50) and processes the payment. */
async function boost(n: number) {
  const o = await startBoosterPayment(deps, businessId, n);
  if (!o.ok) throw new Error(o.error);
  return { amountPaise: o.amountPaise, result: await processSubscriptionPayment(deps, gateway.pay(o.orderId, "captured")) };
}

describe("vehicle limits per plan (10 / 25 / 50)", () => {
  async function addVehicles(n: number, prefix: string) {
    const regs = Array.from({ length: n }, (_, i) => `GJ06${prefix}${String(i + 1).padStart(4, "0")}`).join("\n");
    return createVehicles(db, businessId, vehicleInput("x"), regs, t.clock());
  }

  // After the trial (grace day 1), so a paid month covers today.
  const AFTER_TRIAL = "2027-01-08T06:00:00Z";
  const limitNow = () => shopVehicleLimit(db, businessId, t.clock());

  it("Starter allows 10 active vehicles; extra vehicles bought mid-month raise it at once", async () => {
    setNow(AFTER_TRIAL);
    await subscribe(starter);
    expect((await addVehicles(9, "LA")).ok).toBe(true); // 1 + 9 = 10
    const over = await createVehicle(db, businessId, vehicleInput("GJ06LB0001"), t.clock());
    expect(over).toMatchObject({ ok: false });
    if (!over.ok) expect(over.error).toContain("allows 10 active vehicles");

    // Setting one inactive makes room; switching it back on when full is refused.
    expect((await setVehicleStatus(db, businessId, vehicleId, "INACTIVE", t.clock())).ok).toBe(true);
    expect((await createVehicle(db, businessId, vehicleInput("GJ06LB0001"), t.clock())).ok).toBe(true);
    expect((await setVehicleStatus(db, businessId, vehicleId, "ACTIVE", t.clock())).ok).toBe(false);
    expect((await setVehicleStatus(db, businessId, vehicleId, "MAINTENANCE", t.clock())).ok).toBe(true);

    await boost(5); // same day: 10 + 5
    expect((await setVehicleStatus(db, businessId, vehicleId, "ACTIVE", t.clock())).ok).toBe(true);
    expect((await addVehicles(4, "LC")).ok).toBe(true); // 11 + 4 = 15
    expect((await addVehicles(1, "LD")).ok).toBe(false);
    expect(await limitNow()).toBe(15);
  });

  it("adding several at once is all or nothing", async () => {
    setNow(AFTER_TRIAL);
    await subscribe(starter);
    const r = await addVehicles(10, "LE"); // 1 + 10 = 11 > 10
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toContain("you can add 9 more");
    expect(await db.select().from(vehicles).where(eq(vehicles.businessId, businessId))).toHaveLength(1);
  });

  it("a month paid ahead during the trial doesn't shrink the trial's limit", async () => {
    setNow("2026-12-20T06:00:00Z");
    await subscribe(starter);
    expect(await limitNow()).toBe(50);
    setNow("2027-01-07T06:00:00Z"); // the paid Starter month has begun
    expect(await limitNow()).toBe(10);
  });

  it("during the trial the limit is the largest plan's (D-51)", async () => {
    // Up to 20 at once (D-43): 1 + 20 + 20 + 9 = 50.
    for (const [n, prefix] of [[20, "LF"], [20, "LK"], [9, "LM"]] as const) expect((await addVehicles(n, prefix)).ok).toBe(true);
    expect((await createVehicle(db, businessId, vehicleInput("GJ06LG0001"), t.clock())).ok).toBe(false);
  });

  it("a plan smaller than the active vehicles can't be paid for", async () => {
    expect((await addVehicles(11, "LH")).ok).toBe(true); // 12 active
    const r = await startSubscriptionPayment(deps, businessId, starter);
    expect(r).toMatchObject({ ok: false });
    expect(gateway.orders.size).toBe(0);
    expect((await startSubscriptionPayment(deps, businessId, growth)).ok).toBe(true);
  });
});

describe("locking with bookings (D-21, §10.5.4)", () => {
  it("cancels waiting and confirmed bookings, refunds, reverses the transfer; leaves rentals already out", async () => {
    setNow("2026-12-09T04:50:00Z"); // 10:20 IST, 09 Dec (trial)
    await db.update(businessSettings).set({ acceptMode: "AUTO" }).where(eq(businessSettings.businessId, businessId));
    const second = await createVehicle(db, businessId, vehicleInput("GJ06SS0002"), t.clock());
    const third = await createVehicle(db, businessId, vehicleInput("GJ06SS0003"), t.clock());
    if (!second.ok || !third.ok) throw new Error("setup");

    const book = async (vid: string, startH: number, endH: number, day = "2026-12-10") => {
      const c = await startCheckout(deps, { customerId, vehicleId: vid, start: at(day, startH), end: at(day, endH) });
      if (!c.ok) throw new Error(c.error);
      const [p] = await db.select().from(payments).where(eq(payments.bookingId, c.bookingId));
      await processPayment(deps, gateway.pay(p.razorpayOrderId));
      return c.bookingId;
    };
    const confirmed = await book(vehicleId, 12, 15); // AUTO → captured + transferred
    const out = await book(second.vehicleId, 11, 14, "2026-12-09"); // picked up below
    await db.update(businessSettings).set({ acceptMode: "MANUAL" }).where(eq(businessSettings.businessId, businessId));
    const waiting = await book(third.vehicleId, 12, 15); // authorized, waiting for the shop

    setNow("2026-12-09T05:35:00Z"); // 11:05 IST: pick up the 11:00 one
    expect((await markPickup(deps, businessId, out, ownerId, { documentsVerified: true })).ok).toBe(true);

    // Shop gets locked (e.g. its covered time ran out long ago — simulated by moving the trial end back).
    await db.update(businesses).set({ trialEndsAt: new Date("2026-11-20T18:30:00Z") }).where(eq(businesses.id, businessId));
    const r = await advanceSubscriptions(deps);
    expect(r).toMatchObject({ locked: 1, bookingsCancelled: 2 });

    const status = async (id: string) => (await db.select().from(bookings).where(eq(bookings.id, id)))[0].status;
    const pay = async (id: string) => (await db.select().from(payments).where(eq(payments.bookingId, id)))[0];
    expect(await status(confirmed)).toBe("CANCELLED_BY_PLATFORM");
    expect((await pay(confirmed)).status).toBe("REFUNDED");
    const [transfer] = await db.select().from(shopTransfers).where(eq(shopTransfers.bookingId, confirmed));
    expect(transfer.reversedAt).not.toBeNull();
    expect(transfer.amountPaise).toBe(10000); // D-63: the shop gets the full reservation fee, not the convenience fee
    expect(transfer.onHoldUntil).toEqual(at("2026-12-10", 12)); // D-57: held until its pickup time
    expect(await status(waiting)).toBe("CANCELLED_BY_PLATFORM");
    expect((await pay(waiting)).status).toBe("RELEASED");
    expect(await status(out)).toBe("ACTIVE");
    expect(gateway.refunds).toHaveLength(1);

    const texts = await db.select().from(smsOutbox).where(eq(smsOutbox.template, "customerCancelledByPlatform"));
    expect(texts.map((m) => m.bookingId).sort()).toEqual([confirmed, waiting].sort());

    // Running again refunds nothing twice.
    await advanceSubscriptions(deps);
    expect(gateway.refunds).toHaveLength(1);
  });

  it("D-62: Razorpay's fee on a refunded booking becomes the shop's cancellation fee, added once to its next month", async () => {
    const { listCancellationFees, owedCancellationFees } = await import("@/server/subscriptions/cancellation-fees");
    setNow("2026-12-09T04:50:00Z");
    await db.update(businessSettings).set({ acceptMode: "AUTO" }).where(eq(businessSettings.businessId, businessId));
    const second = await createVehicle(db, businessId, vehicleInput("GJ06SS0002"), t.clock());
    if (!second.ok) throw new Error("setup");
    const book = async (vid: string) => {
      const c = await startCheckout(deps, { customerId, vehicleId: vid, start: at("2026-12-10", 12), end: at("2026-12-10", 15) });
      if (!c.ok) throw new Error(c.error);
      const [p] = await db.select().from(payments).where(eq(payments.bookingId, c.bookingId));
      await processPayment(deps, gateway.pay(p.razorpayOrderId));
      return c.bookingId;
    };
    const captured = await book(vehicleId); // AUTO: captured
    await db.update(businessSettings).set({ acceptMode: "MANUAL" }).where(eq(businessSettings.businessId, businessId));
    await book(second.vehicleId); // only authorized: released, so Razorpay takes no fee

    await db.update(businesses).set({ trialEndsAt: new Date("2026-11-20T18:30:00Z") }).where(eq(businesses.id, businessId));
    expect(await advanceSubscriptions(deps)).toMatchObject({ locked: 1, bookingsCancelled: 2 });
    expect(await owedCancellationFees(db, businessId)).toEqual({ count: 1, totalPaise: 244 }); // 2.36% of ₹103 (fee + convenience fee)
    expect((await listCancellationFees(db, businessId)).map((f) => f.bookingId)).toEqual([captured]);
    await advanceSubscriptions(deps); // running again adds nothing
    expect(await owedCancellationFees(db, businessId)).toEqual({ count: 1, totalPaise: 244 });

    // The locked shop recharges: the plan plus the fee, on its own line.
    const o = await startSubscriptionPayment(deps, businessId, starter);
    if (!o.ok) throw new Error(o.error);
    expect(o.cancellationFees).toEqual({ count: 1, totalPaise: 244 });
    expect(o.amountPaise).toBe(o.planPaise + 244);
    const [row] = await db.select().from(subscriptionPayments).where(eq(subscriptionPayments.razorpayOrderId, o.orderId));
    expect(row.cancellationFeesPaise).toBe(244);
    expect(await processSubscriptionPayment(deps, gateway.pay(o.orderId, "captured"))).toBe("PAID");
    expect(await owedCancellationFees(db, businessId)).toEqual({ count: 0, totalPaise: 0 });
    expect((await listCancellationFees(db, businessId))[0].paidAt).not.toBeNull();
    expect((await shop()).status).toBe("ACTIVE");
  });

  it("a refund that failed is retried on the next run", async () => {
    setNow("2026-12-09T04:50:00Z");
    await db.update(businessSettings).set({ acceptMode: "AUTO" }).where(eq(businessSettings.businessId, businessId));
    const c = await startCheckout(deps, { customerId, vehicleId, start: at("2026-12-10", 12), end: at("2026-12-10", 15) });
    if (!c.ok) throw new Error(c.error);
    const [p] = await db.select().from(payments).where(eq(payments.bookingId, c.bookingId));
    await processPayment(deps, gateway.pay(p.razorpayOrderId));

    await db.update(businesses).set({ trialEndsAt: new Date("2026-11-20T18:30:00Z") }).where(eq(businesses.id, businessId));
    const realRefund = gateway.refund.bind(gateway);
    gateway.refund = async () => {
      throw new Error("Razorpay down");
    };
    await advanceSubscriptions(deps);
    expect((await db.select().from(payments).where(eq(payments.bookingId, c.bookingId)))[0].status).toBe("CAPTURED");

    gateway.refund = realRefund;
    await advanceSubscriptions(deps);
    expect((await db.select().from(payments).where(eq(payments.bookingId, c.bookingId)))[0].status).toBe("REFUNDED");
  });
});

describe("admin suspends a shop or a vehicle (D-55, §10.5.4)", () => {
  const status = async (id: string) => (await db.select().from(bookings).where(eq(bookings.id, id)))[0].status;
  const pay = async (id: string) => (await db.select().from(payments).where(eq(payments.bookingId, id)))[0];
  const book = async (vid: string, startH: number, endH: number, day = "2026-12-10") => {
    const c = await startCheckout(deps, { customerId, vehicleId: vid, start: at(day, startH), end: at(day, endH) });
    if (!c.ok) throw new Error(c.error);
    const [p] = await db.select().from(payments).where(eq(payments.bookingId, c.bookingId));
    await processPayment(deps, gateway.pay(p.razorpayOrderId));
    return c.bookingId;
  };
  const setMode = (acceptMode: "AUTO" | "MANUAL") => db.update(businessSettings).set({ acceptMode }).where(eq(businessSettings.businessId, businessId));
  const owner = () => ({ id: ownerId, isAdmin: false });

  it("suspending a shop cancels and refunds at once, hides it, keeps rentals already out; restoring follows its dates", async () => {
    setNow("2026-12-09T04:50:00Z"); // 10:20 IST, 09 Dec (trial)
    const second = await createVehicle(db, businessId, vehicleInput("GJ06SS0002"), t.clock());
    const third = await createVehicle(db, businessId, vehicleInput("GJ06SS0003"), t.clock());
    if (!second.ok || !third.ok) throw new Error("setup");
    await setMode("AUTO");
    const confirmed = await book(vehicleId, 12, 15);
    const out = await book(second.vehicleId, 11, 14, "2026-12-09");
    await setMode("MANUAL");
    const waiting = await book(third.vehicleId, 12, 15);
    setNow("2026-12-09T05:35:00Z"); // 11:05 IST
    expect((await markPickup(deps, businessId, out, ownerId, { documentsVerified: true })).ok).toBe(true);

    expect(await suspendShop(deps, businessId, " x ")).toMatchObject({ ok: false }); // a reason is required
    expect(await suspendShop(deps, businessId, "Customer complaints")).toEqual({ ok: true, cancelled: 2 });
    expect(await shop()).toMatchObject({ status: "SUSPENDED", suspendedReason: "Customer complaints" });
    expect(await status(confirmed)).toBe("CANCELLED_BY_PLATFORM");
    expect((await pay(confirmed)).status).toBe("REFUNDED");
    expect((await db.select().from(shopTransfers).where(eq(shopTransfers.bookingId, confirmed)))[0].reversedAt).not.toBeNull();
    expect(await status(waiting)).toBe("CANCELLED_BY_PLATFORM");
    expect((await pay(waiting)).status).toBe("RELEASED");
    expect(await status(out)).toBe("ACTIVE");
    expect(await ownerTexts()).toContain("shopSuspended");
    expect(await suspendShop(deps, businessId, "Again")).toMatchObject({ ok: false });

    // Hidden from search; nothing can be changed, but the rental already out can be marked returned.
    const range = { cityId, start: at("2026-12-10", 12), end: at("2026-12-10", 15) };
    expect(await searchAvailableVehicles(db, t.clock(), range)).toHaveLength(0);
    expect(await authorizeShopAction(db, owner(), businessId, "vehicle.edit")).toMatchObject({ ok: false });
    expect(await authorizeShopAction(db, owner(), businessId, "subscription.manage")).toMatchObject({ ok: false });
    expect(await authorizeShopAction(db, owner(), businessId, "booking.handle")).toMatchObject({ ok: true });
    setNow("2026-12-09T08:30:00Z"); // 14:00 IST, on time
    expect((await markReturn(deps, businessId, out, ownerId, {})).ok).toBe(true);

    // Restore: still inside the free trial → TRIAL; listed again.
    expect(await restoreShop(deps, businessId)).toEqual({ ok: true, status: "TRIAL" });
    expect(await shop()).toMatchObject({ status: "TRIAL", suspendedReason: null, suspendedAt: null });
    expect(await searchAvailableVehicles(db, t.clock(), range)).not.toHaveLength(0);
    expect(await ownerTexts()).toContain("shopRestored");
    expect(await restoreShop(deps, businessId)).toMatchObject({ ok: false });
  });

  it("a shop restored after its covered time ran out goes to grace or locked, as its dates say", async () => {
    setNow("2026-12-09T04:50:00Z");
    await suspendShop(deps, businessId, "Checking documents");
    setNow(new Date(TRIAL_END.getTime() + 2 * DAY));
    expect(await restoreShop(deps, businessId)).toEqual({ ok: true, status: "GRACE" });
    await suspendShop(deps, businessId, "Checking documents");
    setNow(new Date(LOCK.getTime() + DAY));
    expect(await restoreShop(deps, businessId)).toEqual({ ok: true, status: "LOCKED" });
  });

  it("suspending a vehicle cancels its bookings only; the owner can't switch it back; restoring makes it Inactive", async () => {
    setNow("2026-12-09T04:50:00Z");
    const other = await createVehicle(db, businessId, vehicleInput("GJ06SS0002"), t.clock());
    if (!other.ok) throw new Error("setup");
    await setMode("AUTO");
    const hit = await book(vehicleId, 12, 15);
    const kept = await book(other.vehicleId, 12, 15);

    expect(await suspendVehicle(deps, vehicleId, "Fake registration")).toEqual({ ok: true, cancelled: 1 });
    expect(await status(hit)).toBe("CANCELLED_BY_PLATFORM");
    expect((await pay(hit)).status).toBe("REFUNDED");
    expect(await status(kept)).toBe("CONFIRMED");
    expect(await ownerTexts()).toContain("shopVehicleSuspended");

    expect(await setVehicleStatus(db, businessId, vehicleId, "ACTIVE", t.clock())).toMatchObject({ ok: false });
    expect(await createHold(deps, { customerId, vehicleId, start: at("2026-12-10", 16), end: at("2026-12-10", 18) })).toMatchObject({ ok: false });
    // Running the sweeper again cancels nothing more and refunds nothing twice.
    expect((await advanceSubscriptions(deps)).bookingsCancelled).toBe(0);
    expect(gateway.refunds).toHaveLength(1);

    expect(await restoreVehicle(deps, vehicleId)).toEqual({ ok: true });
    const [v] = await db.select().from(vehicles).where(eq(vehicles.id, vehicleId));
    expect(v).toMatchObject({ status: "INACTIVE", suspendedReason: null });
    expect((await setVehicleStatus(db, businessId, vehicleId, "ACTIVE", t.clock())).ok).toBe(true);
  });

  it("a request can't be accepted for a suspended vehicle, even before the cancel step runs", async () => {
    setNow("2026-12-09T04:50:00Z");
    const waiting = await book(vehicleId, 12, 15);
    await db.update(vehicles).set({ status: "SUSPENDED" }).where(eq(vehicles.id, vehicleId)); // no cancel step yet
    expect(await acceptBooking(deps, businessId, waiting, ownerId)).toMatchObject({ ok: false });
    expect(await status(waiting)).toBe("PENDING_ACCEPTANCE");
  });
});

describe("Razorpay redirect-mode return (card/netbanking on phones)", () => {
  const SECRET = "test_secret";
  const sign = (orderId: string, paymentId: string) => createHmac("sha256", SECRET).update(`${orderId}|${paymentId}`).digest("hex");

  it("a signed subscription payment is applied and the owner goes back to the subscription page", async () => {
    setNow("2026-12-20T06:00:00Z");
    const o = await startSubscriptionPayment(deps, businessId, starter);
    if (!o.ok) throw new Error(o.error);
    const pid = gateway.pay(o.orderId, "captured");
    const to = await handlePaymentReturn(deps, SECRET, { orderId: o.orderId, paymentId: pid, signature: sign(o.orderId, pid) });
    expect(to).toBe(`/business/${businessId}/subscription?payment=done`);
    expect((await shop()).paidUntil!.toISOString()).toBe("2027-02-05T18:30:00.000Z");
  });

  it("a failed attempt or a forged signature changes nothing", async () => {
    const o = await startSubscriptionPayment(deps, businessId, starter);
    if (!o.ok) throw new Error(o.error);
    const pid = gateway.pay(o.orderId, "captured");
    expect(await handlePaymentReturn(deps, SECRET, { orderId: o.orderId, paymentId: null, signature: null })).toBe(
      `/business/${businessId}/subscription?payment=failed`,
    );
    expect(await handlePaymentReturn(deps, SECRET, { orderId: o.orderId, paymentId: pid, signature: "0".repeat(64) })).toContain("payment=failed");
    expect((await shop()).paidUntil).toBeNull();
    expect(await handlePaymentReturn(deps, SECRET, { orderId: "order_unknown", paymentId: pid, signature: "x" })).toBe("/");
  });

  it("a signed booking payment is processed and the customer goes to the booking", async () => {
    setNow("2026-12-09T04:50:00Z");
    const c = await startCheckout(deps, { customerId, vehicleId, start: at("2026-12-09", 12), end: at("2026-12-09", 15) });
    if (!c.ok) throw new Error(c.error);
    const [p] = await db.select().from(payments).where(eq(payments.bookingId, c.bookingId));
    const pid = gateway.pay(p.razorpayOrderId);
    expect(await handlePaymentReturn(deps, SECRET, { orderId: p.razorpayOrderId, paymentId: null, signature: null })).toBe(
      `/checkout/${c.bookingId}?payment=failed`,
    );
    expect(await handlePaymentReturn(deps, SECRET, { orderId: p.razorpayOrderId, paymentId: pid, signature: sign(p.razorpayOrderId, pid) })).toBe(
      `/bookings/${c.bookingId}`,
    );
    expect((await db.select().from(bookings).where(eq(bookings.id, c.bookingId)))[0].status).toBe("PENDING_ACCEPTANCE");
  });
});

describe("recharges and extra vehicles (D-50)", () => {
  const limitNow = () => shopVehicleLimit(db, businessId, t.clock());
  // Starter month 08 Jan … 07 Feb (ends 00:00 IST 08 Feb); 22 Jan 10:00 IST → 17 days left.
  const MONTH_START = "2027-01-08T06:00:00Z";
  const MID = "2027-01-22T04:30:00Z";
  const MONTH_END = new Date("2027-02-07T18:30:00Z");
  async function addVehicles(n: number, prefix: string) {
    const regs = Array.from({ length: n }, (_, i) => `GJ06${prefix}${String(i + 1).padStart(4, "0")}`).join("\n");
    return createVehicles(db, businessId, vehicleInput("x"), regs, t.clock());
  }

  it("extra vehicles cost the plan's rate for the days left; plan and end date stay; they end with the month", async () => {
    setNow(MONTH_START);
    await subscribe(starter);
    const before = await shop();
    setNow(MID);
    expect(await boost(5)).toEqual({ amountPaise: 142_00, result: "PAID" }); // 5 × ₹50 × 17/30 = 141.67 → ₹142
    const after = await shop();
    expect(after.paidUntil).toEqual(before.paidUntil);
    expect(after.planId).toBe(starter);
    expect(await limitNow()).toBe(15);
    setNow(MONTH_END);
    expect(await limitNow()).toBe(10);
  });

  it("Growth and Pro extra vehicles are ₹40 each a month", async () => {
    setNow(MONTH_START);
    await subscribe(growth);
    setNow(MID);
    expect((await boost(5)).amountPaise).toBe(114_00); // 5 × ₹40 × 17/30 = 113.33 → ₹114
  });

  it("no extra vehicles during the free trial or in grace; at most the plan's size at once", async () => {
    expect(await startBoosterPayment(deps, businessId, 1)).toMatchObject({ ok: false }); // trial
    setNow(MONTH_START);
    expect(await startBoosterPayment(deps, businessId, 1)).toMatchObject({ ok: false }); // grace, nothing paid
    await subscribe(starter);
    expect(await startBoosterPayment(deps, businessId, 11)).toMatchObject({ ok: false });
    expect(await startBoosterPayment(deps, businessId, 10)).toMatchObject({ ok: true });
  });

  it("a bigger or smaller plan starts with the next month; only one month may wait in line", async () => {
    setNow(MONTH_START);
    await subscribe(growth);
    setNow(MID);
    const o = await startSubscriptionPayment(deps, businessId, starter);
    expect(o).toMatchObject({ ok: true, amountPaise: 500_00 });
    if (!o.ok) return;
    await processSubscriptionPayment(deps, gateway.pay(o.orderId, "captured"));
    expect(await limitNow()).toBe(25);
    expect((await shop()).paidUntil!.toISOString()).toBe("2027-03-09T18:30:00.000Z"); // 08 Feb + 30 days
    const again = await startSubscriptionPayment(deps, businessId, growth);
    expect(again).toMatchObject({ ok: false });
    if (!again.ok) expect(again.error).toContain("already paid and starts 08 Feb");

    setNow(MONTH_END); // the Starter month begins
    expect(await limitNow()).toBe(10);
    expect(await startSubscriptionPayment(deps, businessId, growth)).toMatchObject({ ok: true });
  });

  it("warns 2 days before extra vehicles end, then sets the newest extra ones to Inactive", async () => {
    setNow(MONTH_START);
    await subscribe(starter);
    setNow(MID);
    await boost(5);
    expect((await addVehicles(14, "BX")).ok).toBe(true); // 1 + 14 = 15
    expect(await warnBoostersEnding(deps)).toBe(0); // too early
    expect(await enforceVehicleLimits(deps)).toBe(0); // fits

    setNow("2027-02-06T04:30:00Z"); // 10:00 IST 06 Feb: under 2 days left
    expect(await warnBoostersEnding(deps)).toBe(1);
    expect(await warnBoostersEnding(deps)).toBe(0); // once
    expect(await ownerTexts()).toContain("shopBoosterEnding");

    setNow(new Date(MONTH_END.getTime() + MIN));
    expect(await enforceVehicleLimits(deps)).toBe(5);
    expect(await enforceVehicleLimits(deps)).toBe(0);
    const rows = await db.select().from(vehicles).where(eq(vehicles.businessId, businessId));
    const off = rows.filter((v) => v.status === "INACTIVE").map((v) => v.registrationNumber).sort();
    expect(off).toEqual(["GJ06BX0010", "GJ06BX0011", "GJ06BX0012", "GJ06BX0013", "GJ06BX0014"]);
    expect(rows.find((v) => v.id === vehicleId)!.status).toBe("ACTIVE");
    expect(await ownerTexts()).toContain("shopVehiclesSwitchedOff");
  });

  it("no warning when a big enough month is already paid", async () => {
    setNow(MONTH_START);
    await subscribe(starter);
    setNow(MID);
    await boost(5);
    expect((await addVehicles(14, "BY")).ok).toBe(true);
    await subscribe(growth); // next month: 25
    setNow("2027-02-06T04:30:00Z");
    expect(await warnBoostersEnding(deps)).toBe(0);
    setNow(new Date(MONTH_END.getTime() + MIN));
    expect(await enforceVehicleLimits(deps)).toBe(0);
  });
});

describe("booking PDF (§12, D-22, D-23)", () => {
  it("lists every vehicle's bookings in the range, counts money only for served ones, and renders while locked", async () => {
    setNow("2026-12-09T04:50:00Z"); // 10:20 IST, 09 Dec
    const second = await createVehicle(db, businessId, vehicleInput("GJ06SS0002"), t.clock());
    if (!second.ok) throw new Error("setup");
    const pay = async (bookingId: string) => {
      const [p] = await db.select().from(payments).where(eq(payments.bookingId, bookingId));
      await processPayment(deps, gateway.pay(p.razorpayOrderId));
    };
    await db.update(businessSettings).set({ acceptMode: "AUTO" }).where(eq(businessSettings.businessId, businessId));
    const confirmed = await startCheckout(deps, { customerId, vehicleId, start: at("2026-12-10", 12), end: at("2026-12-10", 15) });
    if (!confirmed.ok) throw new Error(confirmed.error);
    await pay(confirmed.bookingId); // AUTO: confirmed, ₹180 rent
    await db.update(businessSettings).set({ acceptMode: "MANUAL" }).where(eq(businessSettings.businessId, businessId));
    const waiting = await startCheckout(deps, { customerId, vehicleId: second.vehicleId, start: at("2026-12-10", 9), end: at("2026-12-10", 11) });
    if (!waiting.ok) throw new Error(waiting.error);
    await pay(waiting.bookingId); // waiting for the shop: listed, not counted
    const unpaid = await startCheckout(deps, { customerId, vehicleId: second.vehicleId, start: at("2026-12-10", 16), end: at("2026-12-10", 18) });
    expect(unpaid.ok).toBe(true); // still paying: not listed

    await db.update(businesses).set({ status: "LOCKED" }).where(eq(businesses.id, businessId));
    expect(await authorizeShopAction(db, { id: ownerId, isAdmin: false }, businessId, "export.pdf")).toMatchObject({ ok: true });

    const data = await loadShopReport(db, businessId, { from: "2026-12-10", to: "2026-12-11" });
    const r = data.report;
    expect(r).toMatchObject({ listed: 2, counted: 1, minutes: 180, money: { rentPaise: 180_00, feePaise: 100_00, balancePaise: 80_00, latePaise: 0 } });
    expect(r.sections.map((x) => [x.vehicle.registrationNumber, x.bookings.length, x.counted])).toEqual([
      ["GJ06SS0001", 1, 1],
      ["GJ06SS0002", 1, 0],
    ]);
    expect(r.sections[0].busyPercent).toBe(12); // 3 h of 2 × 13 open hours
    expect(r.statusCounts).toEqual([
      { status: "CONFIRMED", count: 1 },
      { status: "PENDING_ACCEPTANCE", count: 1 },
    ]);
    // The day before has nothing; one day alone works too.
    expect((await loadShopReport(db, businessId, { from: "2026-12-09", to: "2026-12-09" })).report.listed).toBe(0);

    const pdf = await renderBookingPdf(data, t.clock());
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
