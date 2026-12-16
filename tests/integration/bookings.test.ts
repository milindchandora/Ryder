import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  bookingEvents,
  bookings,
  businessMembers,
  businessSettings,
  cities,
  payments,
  shopTransfers,
  smsOutbox,
  users,
  vehicleOccupancy,
  vehicleTypes,
  vehicles,
} from "@/server/db/schema";
import { approveShop, registerShop } from "@/server/shops/shops";
import { createVehicle } from "@/server/shops/vehicles";
import { createHold } from "@/server/availability/occupancy";
import { processPayment, startCheckout, startCheckoutAny } from "@/server/bookings/checkout";
import { createVehicles } from "@/server/shops/vehicles";
import { acceptBooking, declineBooking, markPickup, markReturn } from "@/server/bookings/shop-actions";
import { deliverSms, sweep } from "@/server/bookings/sweeper";
import type { BookingDeps } from "@/server/bookings/core";
import type { GatewayPayment, PaymentGateway } from "@/server/integrations/razorpay";
import type { SmsSender } from "@/server/integrations/sms";
import { istDateHourToUtc as at, istDateMinuteToUtc } from "@/lib/time";
import { createTestDb, fakeClock, resetDb } from "./helpers";

const { db, pool } = createTestDb();
afterAll(() => pool.end());

// Now: Wed 09 Dec 2026, 10:20 IST
const NOW = "2026-12-09T04:50:00Z";
const TODAY = "2026-12-09";
const MIN = 60_000;

/** Razorpay stand-in: orders and payments live in memory; the test decides when a customer "pays". */
class FakeGateway implements PaymentGateway {
  readonly keyId = "rzp_test_fake";
  orders = new Map<string, number>();
  payments = new Map<string, GatewayPayment>();
  captures: string[] = [];
  refunds: string[] = [];
  failCapture = false;
  private n = 0;

  async createOrder(input: { amountPaise: number }) {
    const orderId = `order_${++this.n}`;
    this.orders.set(orderId, input.amountPaise);
    return { orderId };
  }
  /** The customer completes Checkout: an authorized (not captured) payment. */
  pay(orderId: string, status: GatewayPayment["status"] = "authorized") {
    const id = `pay_${++this.n}`;
    this.payments.set(id, { id, orderId, status, amountPaise: this.orders.get(orderId)! });
    return id;
  }
  async fetchPayment(id: string) {
    return this.payments.get(id)!;
  }
  async fetchOrderPayments(orderId: string) {
    return [...this.payments.values()].filter((p) => p.orderId === orderId);
  }
  async capture(id: string) {
    if (this.failCapture) throw new Error("capture failed");
    this.payments.get(id)!.status = "captured";
    this.captures.push(id);
  }
  async refund(id: string) {
    this.payments.get(id)!.status = "refunded";
    this.refunds.push(id);
    return { refundId: `rfnd_${id}` };
  }
}

const sent: { to: string; text: string }[] = [];
const sms: SmsSender = {
  async sendOtp() {},
  async send(to, text) {
    sent.push({ to, text });
  },
};

let businessId: string;
let ownerId: string;
let customerId: string;
let vehicleId: string;
let gateway: FakeGateway;
let t: ReturnType<typeof fakeClock>;
let deps: BookingDeps;

beforeEach(async () => {
  await resetDb(db);
  sent.length = 0;
  const [city] = await db.insert(cities).values({ slug: "vadodara", name: "Vadodara", state: "Gujarat", isActive: true }).returning();
  const [type] = await db.insert(vehicleTypes).values({ slug: "scooter", name: "Scooter", isEnabled: true }).returning();
  const [owner] = await db.insert(users).values({ phone: "+919000000401" }).returning();
  const [customer] = await db.insert(users).values({ phone: "+919000000402", name: "Asha" }).returning();
  ownerId = owner.id;
  customerId = customer.id;
  const r = await registerShop(db, owner.id, {
    name: "Speedy",
    contactPhone: "9000000401",
    address: "1 Road",
    area: "Alkapuri",
    description: "",
    cityId: city.id,
    hours: [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w as 0, closed: false, open: "08:00", close: "21:00" })),
  });
  if (!r.ok) throw new Error(r.error);
  businessId = r.businessId;
  await approveShop(db, businessId, new Date(NOW));
  const v = await createVehicle(
    db,
    businessId,
    {
      vehicleTypeId: type.id,
      brand: "Honda",
      model: "Activa",
      registrationNumber: "GJ06AA0101",
      modelYear: "",
      description: "",
      hourlyPrice: "60",
      dayPrice: "500",
      reservationFee: "100",
      minDurationHours: "2",
      securityDeposit: "1000",
    },
    new Date(NOW),
  );
  if (!v.ok) throw new Error(v.error);
  vehicleId = v.vehicleId;
  gateway = new FakeGateway();
  t = fakeClock(NOW);
  deps = { db, clock: t.clock, gateway, appUrl: "http://test" };
});

const setMode = (mode: "MANUAL" | "AUTO") =>
  db.update(businessSettings).set({ acceptMode: mode }).where(eq(businessSettings.businessId, businessId));

const booking = async (id: string) => (await db.select().from(bookings).where(eq(bookings.id, id)))[0];
const payment = async (bookingId: string) => (await db.select().from(payments).where(eq(payments.bookingId, bookingId)))[0];
const outbox = async (bookingId: string) => (await db.select().from(smsOutbox).where(eq(smsOutbox.bookingId, bookingId))).map((m) => m.template);

/** Hold + order, then the customer pays. Returns the booking id and Razorpay payment id. */
async function checkoutAndPay(start = at(TODAY, 12), end = at(TODAY, 15), who = customerId) {
  const c = await startCheckout(deps, { customerId: who, vehicleId, start, end });
  if (!c.ok) throw new Error(c.error);
  const p = await payment(c.bookingId);
  const paymentId = gateway.pay(p.razorpayOrderId);
  return { bookingId: c.bookingId, paymentId };
}

describe("checkout", () => {
  it("copies a document deposit onto the booking (D-42)", async () => {
    await db.update(vehicles).set({ depositKind: "DOCUMENT", depositDocument: "Original Aadhaar", securityDepositPaise: 0 }).where(eq(vehicles.id, vehicleId));
    const c = await startCheckout(deps, { customerId, vehicleId, start: at(TODAY, 12), end: at(TODAY, 15) });
    if (!c.ok) throw new Error(c.error);
    expect(await booking(c.bookingId)).toMatchObject({ depositKind: "DOCUMENT", depositDocument: "Original Aadhaar", securityDepositPaise: 0 });
  });

  it("creates a hold and a Razorpay order for the vehicle's reservation fee", async () => {
    const c = await startCheckout(deps, { customerId, vehicleId, start: at(TODAY, 12), end: at(TODAY, 15) });
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    expect((await booking(c.bookingId)).status).toBe("HOLD");
    const p = await payment(c.bookingId);
    // D-63: ₹100 reservation fee + ₹3 convenience fee for Razorpay's 2.36%; the shop's share stays ₹100.
    expect(p).toMatchObject({ status: "CREATED", amountPaise: 10300 });
    expect((await booking(c.bookingId))).toMatchObject({ reservationFeePaise: 10000, convenienceFeePaise: 300 });
    expect(gateway.orders.get(p.razorpayOrderId)).toBe(10300);
  });

  it("refuses a taken slot before creating any order", async () => {
    await checkoutAndPay();
    const other = await startCheckout(deps, { customerId, vehicleId, start: at(TODAY, 13), end: at(TODAY, 16) });
    expect(other.ok).toBe(false);
    expect(gateway.orders.size).toBe(1);
  });
});

describe("MANUAL mode", () => {
  it("payment → waiting for the shop (authorized, not captured); both sides get an SMS", async () => {
    const { bookingId, paymentId } = await checkoutAndPay();
    expect(await processPayment(deps, paymentId)).toBe("PENDING_ACCEPTANCE");
    const b = await booking(bookingId);
    expect(b.status).toBe("PENDING_ACCEPTANCE");
    expect(b.acceptDeadline!.toISOString()).toBe("2026-12-09T05:00:00.000Z"); // + 10 minutes
    expect((await payment(bookingId)).status).toBe("AUTHORIZED");
    expect(gateway.captures).toHaveLength(0);
    expect(await outbox(bookingId)).toEqual(expect.arrayContaining(["shopNewRequest", "customerRequestSent"]));

    // The slot is now held for good, even after the 5 minutes.
    t.advance(6 * MIN);
    const late = await createHold({ db, clock: t.clock }, { customerId, vehicleId, start: at(TODAY, 12), end: at(TODAY, 15) });
    expect(late).toMatchObject({ ok: false, reason: "SLOT_TAKEN" });
  });

  it("processing the same payment twice (callback + webhook) changes nothing the second time", async () => {
    const { bookingId, paymentId } = await checkoutAndPay();
    await processPayment(deps, paymentId);
    expect(await processPayment(deps, paymentId)).toBe("ALREADY_DONE");
    const events = await db.select().from(bookingEvents).where(eq(bookingEvents.bookingId, bookingId));
    expect(events.map((e) => e.toStatus)).toEqual(["HOLD", "PENDING_ACCEPTANCE"]);
    expect(await outbox(bookingId)).toHaveLength(2);
  });

  it("shop accepts → captured, confirmed, fee passed to the shop (simulated), customer gets the confirmation", async () => {
    const { bookingId, paymentId } = await checkoutAndPay();
    await processPayment(deps, paymentId);
    t.advance(3 * MIN);
    expect(await acceptBooking(deps, businessId, bookingId, ownerId)).toEqual({ ok: true });
    expect((await booking(bookingId)).status).toBe("CONFIRMED");
    expect((await payment(bookingId)).status).toBe("CAPTURED");
    expect(gateway.captures).toEqual([paymentId]);
    const [transfer] = await db.select().from(shopTransfers).where(eq(shopTransfers.bookingId, bookingId));
    expect(transfer).toMatchObject({ businessId, amountPaise: 10000, mode: "SIMULATED", reversedAt: null });

    await deliverSms(deps, sms);
    const confirmation = sent.find((m) => m.text.includes("Confirmed!"))!;
    expect(confirmation.to).toBe("+919000000402");
    expect(confirmation.text).toContain("pay ₹80 at the shop");
    expect(confirmation.text).toContain("Deposit: ₹1,000 (returned)");
    expect(confirmation.text).toContain("₹15 for every 15 minutes late");
    expect(confirmation.text).toContain("google.com/maps");
  });

  it("shop declines → not captured, authorization released, customer told", async () => {
    const { bookingId, paymentId } = await checkoutAndPay();
    await processPayment(deps, paymentId);
    expect(await declineBooking(deps, businessId, bookingId, ownerId)).toEqual({ ok: true });
    expect((await booking(bookingId)).status).toBe("DECLINED");
    expect((await payment(bookingId)).status).toBe("RELEASED");
    expect(gateway.captures).toHaveLength(0);
    expect(await outbox(bookingId)).toContain("customerNotConfirmed");
    // The slot is free again.
    expect((await startCheckout(deps, { customerId, vehicleId, start: at(TODAY, 12), end: at(TODAY, 15) })).ok).toBe(true);
  });

  it("reminder at 5 minutes left, then no answer in 10 minutes → EXPIRED, released, both told", async () => {
    const { bookingId, paymentId } = await checkoutAndPay();
    await processPayment(deps, paymentId);

    t.advance(4 * MIN);
    expect((await sweep(deps, sms)).acceptReminders).toBe(0);
    t.advance(1 * MIN + 1000);
    expect((await sweep(deps, sms)).acceptReminders).toBe(1);
    expect((await sweep(deps, sms)).acceptReminders).toBe(0); // only once

    t.advance(5 * MIN);
    expect((await sweep(deps, sms)).requestsTimedOut).toBe(1);
    expect((await booking(bookingId)).status).toBe("EXPIRED");
    expect((await payment(bookingId)).status).toBe("RELEASED");
    expect(await outbox(bookingId)).toEqual(expect.arrayContaining(["shopRequestReminder", "customerNotConfirmed", "shopMissedRequest"]));
    expect(await acceptBooking(deps, businessId, bookingId, ownerId)).toMatchObject({ ok: false });
    expect(gateway.captures).toHaveLength(0);
  });

  it("accepting after the deadline (before the sweeper runs) is refused", async () => {
    const { bookingId, paymentId } = await checkoutAndPay();
    await processPayment(deps, paymentId);
    t.advance(10 * MIN);
    expect(await acceptBooking(deps, businessId, bookingId, ownerId)).toMatchObject({ ok: false });
    expect(gateway.captures).toHaveLength(0);
  });

  it("another shop can't accept or decline it", async () => {
    const { bookingId, paymentId } = await checkoutAndPay();
    await processPayment(deps, paymentId);
    const otherShop = "00000000-0000-0000-0000-000000000000";
    expect(await acceptBooking(deps, otherShop, bookingId, ownerId)).toMatchObject({ ok: false });
    expect(await declineBooking(deps, otherShop, bookingId, ownerId)).toMatchObject({ ok: false });
    expect((await booking(bookingId)).status).toBe("PENDING_ACCEPTANCE");
  });
});

describe("AUTO mode", () => {
  it("payment → captured and confirmed straight away; shop gets 'new booking confirmed'", async () => {
    await setMode("AUTO");
    const { bookingId, paymentId } = await checkoutAndPay();
    expect(await processPayment(deps, paymentId)).toBe("CONFIRMED");
    expect((await booking(bookingId)).status).toBe("CONFIRMED");
    expect((await payment(bookingId)).status).toBe("CAPTURED");
    expect(await outbox(bookingId)).toEqual(expect.arrayContaining(["customerConfirmed", "shopNewConfirmed"]));
  });

  it("if the capture fails, the booking is not confirmed and the authorization is released", async () => {
    await setMode("AUTO");
    gateway.failCapture = true;
    const { bookingId, paymentId } = await checkoutAndPay();
    expect(await processPayment(deps, paymentId)).toBe("CAPTURE_FAILED");
    expect((await booking(bookingId)).status).toBe("EXPIRED");
    expect((await payment(bookingId)).status).toBe("RELEASED");
  });
});

describe("late payments (§10.5.3)", () => {
  it("paid after the hold expired and someone else took the slot → released, never captured", async () => {
    const { bookingId, paymentId } = await checkoutAndPay();
    t.advance(5 * MIN + 1000);
    const [other] = await db.insert(users).values({ phone: "+919000000499" }).returning();
    expect((await startCheckout(deps, { customerId: other.id, vehicleId, start: at(TODAY, 12), end: at(TODAY, 15) })).ok).toBe(true);

    expect(await processPayment(deps, paymentId)).toBe("RELEASED");
    expect((await booking(bookingId)).status).toBe("EXPIRED");
    expect((await payment(bookingId)).status).toBe("RELEASED");
    expect(gateway.captures).toHaveLength(0);
    expect(await outbox(bookingId)).toContain("customerNotConfirmed");
  });

  it("paid a little late but the slot is still free → the booking goes ahead", async () => {
    const { bookingId, paymentId } = await checkoutAndPay();
    t.advance(6 * MIN);
    expect(await processPayment(deps, paymentId)).toBe("PENDING_ACCEPTANCE");
    expect((await booking(bookingId)).status).toBe("PENDING_ACCEPTANCE");
  });

  it("paid after the sweeper expired the hold → released", async () => {
    const { bookingId, paymentId } = await checkoutAndPay();
    t.advance(21 * MIN);
    expect((await sweep(deps, sms)).holdsExpired).toBe(1);
    expect(await processPayment(deps, paymentId)).toBe("RELEASED");
    expect((await payment(bookingId)).status).toBe("RELEASED");
  });

  it("a failed attempt can be followed by a successful one on the same order", async () => {
    const c = await startCheckout(deps, { customerId, vehicleId, start: at(TODAY, 12), end: at(TODAY, 15) });
    if (!c.ok) throw new Error(c.error);
    const orderId = (await payment(c.bookingId)).razorpayOrderId;
    expect(await processPayment(deps, gateway.pay(orderId, "failed"))).toBe("FAILED");
    expect(await processPayment(deps, gateway.pay(orderId))).toBe("PENDING_ACCEPTANCE");
  });

  it("unpaid holds are tidied up after the grace period, and their slot is free", async () => {
    const c = await startCheckout(deps, { customerId, vehicleId, start: at(TODAY, 12), end: at(TODAY, 15) });
    if (!c.ok) throw new Error(c.error);
    t.advance(19 * MIN);
    expect((await sweep(deps, sms)).holdsExpired).toBe(0);
    t.advance(2 * MIN);
    expect((await sweep(deps, sms)).holdsExpired).toBe(1);
    const [occ] = await db.select().from(vehicleOccupancy).where(eq(vehicleOccupancy.bookingId, c.bookingId));
    expect(occ.isActive).toBe(false);
  });
});

/** A confirmed booking, made at NOW (10:20 IST), for the given hours today. */
/** A confirmed booking today; hours may be halves (15.5 = 15:30, D-61). */
async function confirmed(startHour: number, endHour: number, who = customerId) {
  await setMode("AUTO");
  const half = (h: number) => istDateMinuteToUtc(TODAY, h * 60);
  const { bookingId, paymentId } = await checkoutAndPay(half(startHour), half(endHour), who);
  expect(await processPayment(deps, paymentId)).toBe("CONFIRMED");
  return bookingId;
}

const setNow = (iso: string) => t.advance(new Date(iso).getTime() - t.clock().getTime());

describe("payments that never reached us (Back pressed while Razorpay redirected)", () => {
  it("the sweeper asks Razorpay and processes a paid checkout instead of expiring it", async () => {
    const { bookingId } = await checkoutAndPay(); // paid at Razorpay; our callback and webhook never ran
    t.advance(30_000);
    expect((await sweep(deps, sms)).missedPaymentsFound).toBe(0); // too new to ask about yet
    t.advance(MIN);
    expect((await sweep(deps, sms)).missedPaymentsFound).toBe(1);
    expect((await booking(bookingId)).status).toBe("PENDING_ACCEPTANCE");
    expect((await sweep(deps, sms)).missedPaymentsFound).toBe(0); // asking again changes nothing
  });

  it("opening the booking asks Razorpay at once; an unpaid checkout stays unpaid", async () => {
    const { checkBookingOrder } = await import("@/server/payments/reconcile");
    const c = await startCheckout(deps, { customerId, vehicleId, start: at(TODAY, 12), end: at(TODAY, 15) });
    if (!c.ok) throw new Error(c.error);
    expect(await checkBookingOrder(deps, c.bookingId)).toBe(false); // nothing paid yet
    expect((await booking(c.bookingId)).status).toBe("HOLD");

    gateway.pay((await payment(c.bookingId)).razorpayOrderId);
    expect(await checkBookingOrder(deps, c.bookingId, 20_000)).toBe(false); // the checkout page waits 20 s
    expect(await checkBookingOrder(deps, c.bookingId)).toBe(true);
    expect((await booking(c.bookingId)).status).toBe("PENDING_ACCEPTANCE");
  });

  it("a payment found after the hold ran out and the slot was taken is released, never captured", async () => {
    const { checkBookingOrder } = await import("@/server/payments/reconcile");
    const { bookingId } = await checkoutAndPay();
    t.advance(5 * MIN + 1000);
    const [other] = await db.insert(users).values({ phone: "+919000000498" }).returning();
    expect((await startCheckout(deps, { customerId: other.id, vehicleId, start: at(TODAY, 12), end: at(TODAY, 15) })).ok).toBe(true);
    expect((await booking(bookingId)).status).toBe("EXPIRED"); // the new checkout expired the old hold
    // The sweeper only looks at holds; opening the booking asks Razorpay and tells the customer.
    expect(await checkBookingOrder(deps, bookingId)).toBe(true);
    expect((await payment(bookingId)).status).toBe("RELEASED");
    expect(gateway.captures).toHaveLength(0);
  });
});

describe("pickup and return", () => {
  it("pickup needs 'documents verified' and is allowed from 1 hour before the start", async () => {
    const id = await confirmed(12, 15); // 12:00 IST = 06:30Z
    expect(await markPickup(deps, businessId, id, ownerId, { documentsVerified: false })).toMatchObject({ ok: false });
    setNow("2026-12-09T05:29:00Z"); // 10:59 IST
    expect(await markPickup(deps, businessId, id, ownerId, { documentsVerified: true })).toMatchObject({ ok: false });
    setNow("2026-12-09T05:30:00Z"); // 11:00 IST
    expect(await markPickup(deps, businessId, id, ownerId, { documentsVerified: true })).toEqual({ ok: true });
    const b = await booking(id);
    expect(b).toMatchObject({ status: "ACTIVE", documentsVerified: true, pickedUpByUserId: ownerId, waitDiscountPaise: 0 });
  });

  it("on-time return → no late charge", async () => {
    const id = await confirmed(12, 15);
    setNow("2026-12-09T06:30:00Z");
    await markPickup(deps, businessId, id, ownerId, { documentsVerified: true });
    setNow("2026-12-09T09:30:30Z"); // 15:00:30 IST — under a minute
    expect(await markReturn(deps, businessId, id, ownerId, {})).toEqual({ ok: true });
    expect(await booking(id)).toMatchObject({ status: "COMPLETED", lateChargeCalculatedPaise: 0, lateChargeCollectedPaise: 0 });
  });

  it("20 minutes late → 2 started quarters × ₹15 = ₹30; staff may record less, never more", async () => {
    const id = await confirmed(12, 15);
    setNow("2026-12-09T06:30:00Z");
    await markPickup(deps, businessId, id, ownerId, { documentsVerified: true });
    setNow("2026-12-09T09:50:00Z"); // 15:20 IST
    expect(await markReturn(deps, businessId, id, ownerId, { collectedPaise: 3100 })).toMatchObject({ ok: false });
    expect(await markReturn(deps, businessId, id, ownerId, { collectedPaise: 1500 })).toEqual({ ok: true });
    expect(await booking(id)).toMatchObject({ lateChargeCalculatedPaise: 3000, lateChargeCollectedPaise: 1500 });
  });

  it("late charge switched off → nothing charged", async () => {
    await db.update(businessSettings).set({ lateChargeEnabled: false }).where(eq(businessSettings.businessId, businessId));
    const id = await confirmed(12, 15);
    setNow("2026-12-09T06:30:00Z");
    await markPickup(deps, businessId, id, ownerId, { documentsVerified: true });
    setNow("2026-12-09T10:30:00Z"); // an hour late
    await markReturn(deps, businessId, id, ownerId, {});
    expect((await booking(id)).lateChargeCalculatedPaise).toBe(0);
  });
});

describe("wait discount (D-40)", () => {
  /** First customer 12–15, second 15:30–19:30 right after the 30-minute gap (balance ₹140); the first comes back at `returnIso`. */
  async function lateThenNext(returnIso: string, collected?: number, nextEnd = 19.5) {
    const [second] = await db.insert(users).values({ phone: "+919000000403" }).returning();
    const first = await confirmed(12, 15);
    const next = await confirmed(15.5, nextEnd, second.id);
    setNow("2026-12-09T06:30:00Z");
    await markPickup(deps, businessId, first, ownerId, { documentsVerified: true });
    setNow(returnIso);
    expect(await markReturn(deps, businessId, first, ownerId, { collectedPaise: collected })).toEqual({ ok: true });
    expect(await markPickup(deps, businessId, next, ownerId, { documentsVerified: true })).toEqual({ ok: true });
    return { first, next: await booking(next) };
  }

  it("waited 40 min: late customer pays 5 started quarters (₹75), next customer gets 2 full quarters (₹30)", async () => {
    const { first, next } = await lateThenNext("2026-12-09T10:40:00Z"); // 16:10 IST: 70 min late, 40 min after 15:30
    expect((await booking(first)).lateChargeCollectedPaise).toBe(7500);
    expect(next.waitDiscountPaise).toBe(3000);
    expect(next.waitDiscountFromBookingId).toBe(first);
  });

  it("waited under 15 minutes → no discount (the late customer still pays ₹15)", async () => {
    const { next } = await lateThenNext("2026-12-09T10:10:00Z"); // 15:40 IST: waited 10 min
    expect(next.waitDiscountPaise).toBe(0);
  });

  it("never more than the shop actually collected", async () => {
    const { next } = await lateThenNext("2026-12-09T10:40:00Z", 1000); // collected only ₹10 of ₹75
    expect(next.waitDiscountPaise).toBe(1000);
  });

  it("never more than the balance the waiting customer owes", async () => {
    const { next } = await lateThenNext("2026-12-09T10:40:00Z", undefined, 17.5); // 2 h: balance only ₹20
    expect(next.waitDiscountPaise).toBe(2000);
  });

  it("nothing collected → no discount", async () => {
    const { next } = await lateThenNext("2026-12-09T10:40:00Z", 0);
    expect(next.waitDiscountPaise).toBe(0);
  });
});

describe("reminders and alerts", () => {
  it("pickup reminder 1 hour before, once", async () => {
    const id = await confirmed(13, 15); // 13:00 IST = 07:30Z
    setNow("2026-12-09T06:29:00Z");
    expect((await sweep(deps, sms)).pickupReminders).toBe(0);
    setNow("2026-12-09T06:30:00Z");
    expect((await sweep(deps, sms)).pickupReminders).toBe(1);
    expect((await sweep(deps, sms)).pickupReminders).toBe(0);
    expect(await outbox(id)).toContain("customerPickupReminder");
  });

  it("vehicle still out when the next customer is due → the shop is alerted once", async () => {
    const [second] = await db.insert(users).values({ phone: "+919000000404" }).returning();
    const first = await confirmed(12, 15);
    const next = await confirmed(15.5, 17.5, second.id);
    setNow("2026-12-09T06:30:00Z");
    await markPickup(deps, businessId, first, ownerId, { documentsVerified: true });
    setNow("2026-12-09T09:59:00Z"); // 15:29 IST
    expect((await sweep(deps, sms)).notBackAlerts).toBe(0);
    setNow("2026-12-09T10:01:00Z"); // 15:31 IST
    expect((await sweep(deps, sms)).notBackAlerts).toBe(1);
    expect((await sweep(deps, sms)).notBackAlerts).toBe(0);
    expect(await outbox(next)).toContain("shopVehicleNotBack");
  });

  it("queued SMS are sent after the change; a failing send is retried, not lost", async () => {
    const { bookingId, paymentId } = await checkoutAndPay();
    await processPayment(deps, paymentId);
    let fail = true;
    const flaky: SmsSender = {
      async sendOtp() {},
      async send(to, text) {
        if (fail) throw new Error("provider down");
        sent.push({ to, text });
      },
    };
    expect(await deliverSms(deps, flaky)).toBe(0);
    fail = false;
    expect(await deliverSms(deps, flaky)).toBe(2);
    const rows = await db.select().from(smsOutbox).where(eq(smsOutbox.bookingId, bookingId));
    expect(rows.every((r) => r.status === "SENT" && r.attempts === 2)).toBe(true);
  });

  it("a login-codes-only provider keeps booking SMS as SKIPPED, never sends them (D-76)", async () => {
    const { bookingId, paymentId } = await checkoutAndPay();
    await processPayment(deps, paymentId);
    let calls = 0;
    const otpOnly: SmsSender = {
      sendsMessages: false,
      async sendOtp() {},
      async send() {
        calls++;
      },
    };
    expect(await deliverSms(deps, otpOnly)).toBe(0);
    expect(calls).toBe(0);
    const rows = await db.select().from(smsOutbox).where(eq(smsOutbox.bookingId, bookingId));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.status === "SKIPPED" && r.attempts === 0 && r.lastError?.includes("DLT"))).toBe(true);
    // A skipped SMS is never picked up again, even by a sender that can send.
    expect(await deliverSms(deps, sms)).toBe(0);
  });
});

describe("one card for several identical vehicles", () => {
  it("each customer gets a different free vehicle; when all are taken the next one is told", async () => {
    const [type] = await db.select().from(vehicleTypes);
    const more = await createVehicles(
      db, businessId,
      { vehicleTypeId: type.id, brand: "Honda", model: "Activa", registrationNumber: "", modelYear: "", description: "", hourlyPrice: "60", dayPrice: "500", reservationFee: "100", minDurationHours: "2", securityDeposit: "1000" },
      "GJ06AA0102",
      new Date(NOW),
    );
    if (!more.ok) throw new Error(more.error);
    const ids = [vehicleId, ...more.vehicleIds];
    const people = await db.insert(users).values([{ phone: "+919000000411" }, { phone: "+919000000412" }, { phone: "+919000000413" }]).returning();

    const results = await Promise.all(
      people.map((p) => startCheckoutAny(deps, { customerId: p.id, vehicleIds: ids, start: at(TODAY, 12), end: at(TODAY, 15) })),
    );
    const ok = results.filter((r) => r.ok);
    expect(ok).toHaveLength(2);
    expect(results.filter((r) => !r.ok)).toHaveLength(1);
    const held = await Promise.all(ok.map(async (r) => (r.ok ? (await booking(r.bookingId)).vehicleId : "")));
    expect(new Set(held)).toEqual(new Set(ids));
  });

  it("a rule problem (e.g. pickup in the past) is reported straight away, not retried on every vehicle", async () => {
    const r = await startCheckoutAny(deps, { customerId, vehicleIds: [vehicleId, vehicleId], start: at(TODAY, 9), end: at(TODAY, 12) });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("passed") });
    expect(gateway.orders.size).toBe(0);
  });
});


describe("who may rent (§6, D-44)", () => {
  const slot = { start: at(TODAY, 12), end: at(TODAY, 15) };

  it("an admin can't book", async () => {
    const [admin] = await db.insert(users).values({ phone: "+919000000421", isAdmin: true }).returning();
    const r = await startCheckout(deps, { customerId: admin.id, vehicleId, ...slot });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("Admin") });
    expect(gateway.orders.size).toBe(0);
    expect(await db.select().from(vehicleOccupancy)).toHaveLength(0);
  });

  it("an owner can't book their own shop's vehicle (they add a block instead)", async () => {
    const r = await startCheckoutAny(deps, { customerId: ownerId, vehicleIds: [vehicleId], ...slot });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("block") });
    expect(gateway.orders.size).toBe(0);
  });

  it("a shop's staff can't book there either, but an owner may rent from another shop", async () => {
    const [staff] = await db.insert(users).values({ phone: "+919000000422" }).returning();
    await db.insert(businessMembers).values({ businessId, userId: staff.id, role: "STAFF" });
    expect(await startCheckout(deps, { customerId: staff.id, vehicleId, ...slot })).toMatchObject({ ok: false });

    const [otherOwner] = await db.insert(users).values({ phone: "+919000000423" }).returning();
    const [city] = await db.select().from(cities);
    const other = await registerShop(db, otherOwner.id, {
      name: "Other",
      contactPhone: "9000000423",
      address: "2 Road",
      area: "Fatehgunj",
      description: "",
      cityId: city.id,
      hours: [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w as 0, closed: false, open: "08:00", close: "21:00" })),
    });
    if (!other.ok) throw new Error(other.error);
    expect(await startCheckout(deps, { customerId: otherOwner.id, vehicleId, ...slot })).toMatchObject({ ok: true });
  });
});

describe("choosing one vehicle of a same-model card (D-45)", () => {
  it("holds exactly the chosen vehicle; if it was just taken, says so instead of giving another", async () => {
    const [type] = await db.select().from(vehicleTypes);
    const more = await createVehicles(
      db, businessId,
      { vehicleTypeId: type.id, brand: "Honda", model: "Activa", registrationNumber: "", modelYear: "", description: "", hourlyPrice: "60", dayPrice: "500", reservationFee: "100", minDurationHours: "2", securityDeposit: "1000" },
      "GJ06AA0102",
      new Date(NOW),
    );
    if (!more.ok) throw new Error(more.error);
    const second = more.vehicleIds[0];
    const r = await startCheckoutAny(deps, { customerId, vehicleIds: [second], start: at(TODAY, 12), end: at(TODAY, 15) });
    if (!r.ok) throw new Error(r.error);
    expect((await booking(r.bookingId)).vehicleId).toBe(second);

    const [late] = await db.insert(users).values({ phone: "+919000000431" }).returning();
    const again = await startCheckoutAny(deps, { customerId: late.id, vehicleIds: [second], start: at(TODAY, 12), end: at(TODAY, 15) });
    expect(again).toMatchObject({ ok: false });
  });
});

describe("give another vehicle (D-64)", () => {
  async function addVehicle(reg: string, hourly: string, day: string, fee = "50") {
    const [type] = await db.select().from(vehicleTypes).limit(1);
    const v = await createVehicle(
      db,
      businessId,
      { vehicleTypeId: type.id, brand: "Honda", model: reg.endsWith("1") ? "Activa" : "Shine", registrationNumber: reg, modelYear: "", description: "", hourlyPrice: hourly, dayPrice: day, reservationFee: fee, minDurationHours: "1", securityDeposit: "2000" },
      new Date(NOW),
    );
    if (!v.ok) throw new Error(v.error);
    return v.vehicleId;
  }

  /** First customer 12–15 is 1 hour late; the next booked 15:30–19:30 (₹240) is waiting at 16:00. */
  async function waiting() {
    const [second] = await db.insert(users).values({ phone: "+919000000404", name: "Ravi" }).returning();
    const first = await confirmed(12, 15);
    const next = await confirmed(15.5, 19.5, second.id);
    setNow("2026-12-09T06:30:00Z");
    await markPickup(deps, businessId, first, ownerId, { documentsVerified: true });
    setNow("2026-12-09T10:30:00Z"); // 16:00 IST, the Activa isn't back
    return { first, next };
  }

  it("lists free vehicles with their rent; skips ones cheaper than the fee paid, busy ones and the booked one", async () => {
    const twin = await addVehicle("GJ06AA0201", "60", "500"); // same prices
    const dear = await addVehicle("GJ06AA0202", "80", "600"); // 4 h = ₹320
    await addVehicle("GJ06AA0203", "20", "100", "20"); // 4 h = ₹80, below the ₹100 fee already paid
    const busy = await addVehicle("GJ06AA0204", "60", "500");
    const { next } = await waiting();
    const [other] = await db.insert(users).values({ phone: "+919000000405" }).returning();
    const h = await createHold({ db, clock: t.clock }, { customerId: other.id, vehicleId: busy, start: istDateMinuteToUtc(TODAY, 17 * 60), end: istDateMinuteToUtc(TODAY, 18 * 60) });
    expect(h.ok).toBe(true);
    const { swapOptions } = await import("@/server/bookings/swap");
    const opts = await swapOptions(db, businessId, next, t.clock());
    expect(opts.map((o) => [o.vehicleId, o.rentPaise, o.differencePaise])).toEqual([
      [twin, 24000, 0],
      [dear, 32000, 8000],
    ]);
    // D-73: every other vehicle is listed with the reason it can't be given.
    const { swapChoices } = await import("@/server/bookings/swap");
    const choices = await swapChoices(db, businessId, next, t.clock());
    expect(choices.closed).toBeNull();
    expect(choices.notOffered.map((v) => [v.registrationNumber, v.reason])).toEqual([
      ["GJ06AA0203", "its rent for this booking would be less than the reservation fee already paid"],
      ["GJ06AA0204", expect.stringMatching(/^booked .*17:00–18:00, plus the 30-minute gap$/)],
    ]);
    // Once the booking's time is over, nothing is offered and the page says why.
    setNow("2026-12-09T15:00:00Z");
    expect(await swapChoices(db, businessId, next, t.clock())).toMatchObject({ closed: expect.stringMatching(/time is over/), options: [] });
  });

  it("every change needs both the staff's and the customer's agreement; then the booking, its time and the SMS move to it", async () => {
    const dear = await addVehicle("GJ06AA0202", "80", "600");
    const { first, next } = await waiting();
    const { swapVehicle } = await import("@/server/bookings/swap");
    expect(await swapVehicle(deps, businessId, next, ownerId, { vehicleId: dear, customerAgreed: false, staffAgreed: true })).toMatchObject({ ok: false });
    expect(await swapVehicle(deps, businessId, next, ownerId, { vehicleId: dear, customerAgreed: true, staffAgreed: false })).toMatchObject({ ok: false });
    expect((await booking(next)).vehicleId).toBe(vehicleId);
    expect(await swapVehicle(deps, businessId, next, ownerId, { vehicleId: dear, customerAgreed: true, staffAgreed: true })).toEqual({ ok: true });
    const b = await booking(next);
    expect(b).toMatchObject({ vehicleId: dear, status: "CONFIRMED", rentPaise: 32000, reservationFeePaise: 10000, balancePaise: 22000, hourlyPricePaise: 8000, securityDepositPaise: 200000 });
    const [occ] = await db.select().from(vehicleOccupancy).where(eq(vehicleOccupancy.bookingId, next));
    expect(occ.vehicleId).toBe(dear);
    expect(await outbox(next)).toContain("customerVehicleChanged");
    const events = await db.select().from(bookingEvents).where(eq(bookingEvents.bookingId, next));
    expect(events.some((e) => e.reason?.startsWith("Vehicle changed") && e.reason.endsWith("staff and customer agreed") && e.actorUserId === ownerId)).toBe(true);
    // The late customer still pays their late charge; the swapped customer's pickup and return work as usual.
    setNow("2026-12-09T10:40:00Z");
    expect(await markReturn(deps, businessId, first, ownerId, {})).toEqual({ ok: true });
    expect((await booking(first)).lateChargeCalculatedPaise).toBe(7500);
    expect(await markPickup(deps, businessId, next, ownerId, { documentsVerified: true })).toEqual({ ok: true });
    setNow("2026-12-09T14:20:00Z"); // 19:50 IST, 20 min late: 2 quarters × 25% of ₹80
    await markReturn(deps, businessId, next, ownerId, {});
    expect((await booking(next)).lateChargeCalculatedPaise).toBe(4000);
  });

  it("a same-price vehicle changes nothing but the vehicle; a vehicle taken meanwhile is refused", async () => {
    const twin = await addVehicle("GJ06AA0201", "60", "500");
    const other2 = await addVehicle("GJ06AA0205", "60", "500");
    const { next } = await waiting();
    const { swapVehicle } = await import("@/server/bookings/swap");
    const [other] = await db.insert(users).values({ phone: "+919000000406" }).returning();
    await createHold({ db, clock: t.clock }, { customerId: other.id, vehicleId: other2, start: istDateMinuteToUtc(TODAY, 18 * 60), end: istDateMinuteToUtc(TODAY, 19 * 60) });
    expect(await swapVehicle(deps, businessId, next, ownerId, { vehicleId: other2, customerAgreed: true, staffAgreed: true })).toEqual({
      ok: false,
      error: "That vehicle was just booked for this time. Pick another.",
    });
    expect((await booking(next)).vehicleId).toBe(vehicleId);
    expect(await swapVehicle(deps, businessId, next, ownerId, { vehicleId: twin, customerAgreed: true, staffAgreed: true })).toEqual({ ok: true });
    expect(await booking(next)).toMatchObject({ vehicleId: twin, rentPaise: 24000, balancePaise: 14000 });
  });

  it("only the booking's own shop, and only before pickup", async () => {
    const twin = await addVehicle("GJ06AA0201", "60", "500");
    const { first, next } = await waiting();
    const { swapVehicle } = await import("@/server/bookings/swap");
    expect(await swapVehicle(deps, "00000000-0000-0000-0000-000000000000", next, ownerId, { vehicleId: twin, customerAgreed: true, staffAgreed: true })).toMatchObject({ ok: false });
    expect(await swapVehicle(deps, businessId, first, ownerId, { vehicleId: twin, customerAgreed: true, staffAgreed: true })).toMatchObject({ ok: false }); // already out
  });
});

describe("bookings back to back (D-65): few SMS", () => {
  it("both confirmations get one extra line; no extra SMS is sent for it", async () => {
    const [b2, b3] = await db.insert(users).values([{ phone: "+919000000407" }, { phone: "+919000000408" }]).returning();
    const middle = await confirmed(15.5, 18.5); // nobody around it yet → a plain confirmation
    const sms = async (id: string) => db.select().from(smsOutbox).where(eq(smsOutbox.bookingId, id));
    expect((await sms(middle)).map((m) => m.template)).toEqual(["customerConfirmed", "shopNewConfirmed"]);
    expect((await sms(middle))[0].body).not.toContain("right after you");
    // Booked before it, ending at 15:00 (gap to 15:30): told to return on time, in the same SMS.
    const early = await confirmed(12, 15, b2.id);
    expect((await sms(early)).map((m) => m.template)).toEqual(["customerConfirmed", "shopNewConfirmed"]);
    expect((await sms(early))[0].body).toContain("right after you, so please return it by 15:00");
    // Booked after it, from 19:00: told about the wait discount, in the same SMS.
    const late = await confirmed(19, 21, b3.id);
    expect((await sms(late))[0].body).toContain("you get ₹15 off for every 15 minutes you wait");
  });

  it("one reminder 30 min before the return, only when someone is booked right after; plus ride started and completed", async () => {
    const [second] = await db.insert(users).values({ phone: "+919000000409" }).returning();
    const first = await confirmed(12, 15);
    setNow("2026-12-09T06:30:00Z");
    await markPickup(deps, businessId, first, ownerId, { documentsVerified: true });
    setNow("2026-12-09T09:05:00Z"); // 14:35 IST: nobody after → no reminder
    expect((await sweep(deps, sms)).returnReminders).toBe(0);
    await confirmed(15.5, 18, second.id); // now someone books right after the gap
    expect((await sweep(deps, sms)).returnReminders).toBe(1);
    expect((await sweep(deps, sms)).returnReminders).toBe(0); // once
    setNow("2026-12-09T09:35:00Z"); // 15:05 IST
    await markReturn(deps, businessId, first, ownerId, {});
    const templates = await outbox(first);
    expect(templates).toEqual(expect.arrayContaining(["customerRideStarted", "customerReturnReminder", "customerRideCompleted"]));
    expect(templates.filter((x) => x === "customerReturnReminder")).toHaveLength(1);
    const done = (await db.select().from(smsOutbox).where(eq(smsOutbox.bookingId, first))).find((m) => m.template === "customerRideCompleted")!;
    expect(done.body).toContain("Late charge paid: ₹15");
  });
});
