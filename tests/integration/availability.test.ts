import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { bookingEvents, bookings, branches, businessSettings, businesses, cities, users, vehicleTypes, vehicles } from "@/server/db/schema";
import { approveShop, registerShop } from "@/server/shops/shops";
import { createVehicle } from "@/server/shops/vehicles";
import { createBlock, createHold, listOccupancy, removeBlock } from "@/server/availability/occupancy";
import { searchAvailableVehicles } from "@/server/availability/search";
import { istDateHourToUtc as at } from "@/lib/time";
import { createTestDb, fakeClock, resetDb } from "./helpers";

const { db, pool } = createTestDb();
afterAll(() => pool.end());

// Now: Wed 09 Dec 2026, 10:20 IST
const NOW = "2026-12-09T04:50:00Z";
const TODAY = "2026-12-09";
const TOMORROW = "2026-12-10";
const MIN = 60_000;

let cityId: string;
let businessId: string;
let ownerId: string;
let customerId: string;
let vehicleId: string;

beforeEach(async () => {
  await resetDb(db);
  [{ id: cityId }] = await db.insert(cities).values({ slug: "vadodara", name: "Vadodara", state: "Gujarat", isActive: true }).returning();
  const [type] = await db.insert(vehicleTypes).values({ slug: "scooter", name: "Scooter", isEnabled: true }).returning();
  const [owner] = await db.insert(users).values({ phone: "+919000000301" }).returning();
  const [customer] = await db.insert(users).values({ phone: "+919000000302" }).returning();
  ownerId = owner.id;
  customerId = customer.id;
  const r = await registerShop(db, owner.id, {
    name: "Speedy",
    contactPhone: "9000000301",
    address: "1 Road",
    area: "Alkapuri",
    description: "",
    cityId,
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
      registrationNumber: "GJ06AA0001",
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
});

const hold = (clock: () => Date, start: Date, end: Date, who = customerId) =>
  createHold({ db, clock }, { customerId: who, vehicleId, start, end });

describe("holds", () => {
  it("creates a 5-minute hold with prices copied onto the booking", async () => {
    const t = fakeClock(NOW);
    const r = await hold(t.clock, at(TODAY, 12), at(TODAY, 15));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.holdExpiresAt.toISOString()).toBe("2026-12-09T04:55:00.000Z");
    const [b] = await db.select().from(bookings).where(eq(bookings.id, r.bookingId));
    expect(b).toMatchObject({ status: "HOLD", minutes: 180, rentPaise: 18000, reservationFeePaise: 10000, balancePaise: 8000, acceptMode: "MANUAL", bufferMin: 30 });
    const events = await db.select().from(bookingEvents).where(eq(bookingEvents.bookingId, r.bookingId));
    expect(events).toHaveLength(1);

    // Later price changes don't touch the booking.
    await db.update(vehicles).set({ hourlyPricePaise: 9900 }).where(eq(vehicles.id, vehicleId));
    const [again] = await db.select().from(bookings).where(eq(bookings.id, r.bookingId));
    expect(again.rentPaise).toBe(18000);
  });

  it("20 parallel requests for the same slot → exactly 1 hold", async () => {
    const t = fakeClock(NOW);
    const people = await db
      .insert(users)
      .values(Array.from({ length: 20 }, (_, i) => ({ phone: `+91910000${String(i).padStart(4, "0")}` })))
      .returning();
    const results = await Promise.all(people.map((p) => hold(t.clock, at(TODAY, 12), at(TODAY, 15), p.id)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.reason === "SLOT_TAKEN")).toHaveLength(19);
    const [{ n }] = (await db.execute<{ n: string }>(sql`select count(*) as n from bookings`)).rows;
    expect(Number(n)).toBe(1);
  });

  it("a hold still blocks at 4:59 and frees the slot at 5:01", async () => {
    const t = fakeClock(NOW);
    const first = await hold(t.clock, at(TODAY, 12), at(TODAY, 15));
    expect(first.ok).toBe(true);

    t.advance(4 * MIN + 59_000);
    expect(await hold(t.clock, at(TODAY, 12), at(TODAY, 15))).toMatchObject({ ok: false, reason: "SLOT_TAKEN" });
    expect(await searchAvailableVehicles(db, t.clock(), { cityId, start: at(TODAY, 12), end: at(TODAY, 15) })).toHaveLength(0);

    t.advance(2_000); // 5:01
    expect(await searchAvailableVehicles(db, t.clock(), { cityId, start: at(TODAY, 12), end: at(TODAY, 15) })).toHaveLength(1);
    const second = await hold(t.clock, at(TODAY, 12), at(TODAY, 15));
    expect(second.ok).toBe(true);
    if (!first.ok) return;
    const [old] = await db.select().from(bookings).where(eq(bookings.id, first.bookingId));
    expect(old.status).toBe("EXPIRED");
    const events = await db.select().from(bookingEvents).where(eq(bookingEvents.bookingId, first.bookingId));
    expect(events.map((e) => e.toStatus)).toEqual(expect.arrayContaining(["HOLD", "EXPIRED"]));
  });

  it("the vehicle stays busy 30 minutes after each booking (D-61): a 14:00 return frees 14:30", async () => {
    const t = fakeClock(NOW);
    const half = (h: number) => new Date(at(TODAY, h).getTime() + 30 * MIN);
    expect((await hold(t.clock, at(TODAY, 12), at(TODAY, 14))).ok).toBe(true);
    expect(await hold(t.clock, at(TODAY, 14), at(TODAY, 16))).toMatchObject({ ok: false, reason: "SLOT_TAKEN" });
    expect(await searchAvailableVehicles(db, t.clock(), { cityId, start: at(TODAY, 14), end: at(TODAY, 16) })).toHaveLength(0);
    expect(await searchAvailableVehicles(db, t.clock(), { cityId, start: half(14), end: half(16) })).toHaveLength(1);
    expect(await hold(t.clock, half(14), half(16))).toMatchObject({ ok: true });
    // A booking before another one must also leave 30 minutes: a 19:00 return blocks a 19:00 pickup.
    expect((await hold(t.clock, at(TODAY, 19), at(TODAY, 21))).ok).toBe(true);
    expect(await hold(t.clock, at(TODAY, 17), at(TODAY, 19))).toMatchObject({ ok: false, reason: "SLOT_TAKEN" });
  });

  it("a shop's other buffer is respected (it stays a setting)", async () => {
    const t = fakeClock(NOW);
    await db.update(businessSettings).set({ bufferMin: 15 }).where(eq(businessSettings.businessId, businessId));
    expect((await hold(t.clock, at(TODAY, 12), at(TODAY, 14))).ok).toBe(true);
    expect(await hold(t.clock, at(TODAY, 14), at(TODAY, 16))).toMatchObject({ ok: false, reason: "SLOT_TAKEN" });
    expect((await hold(t.clock, at(TODAY, 15), at(TODAY, 17))).ok).toBe(true);
  });

  it("rejects requests that break the rules, on the server", async () => {
    const t = fakeClock(NOW);
    expect(await hold(t.clock, at("2026-12-11", 10), at("2026-12-11", 12))).toMatchObject({ ok: false, reason: "OUTSIDE_BOOKING_WINDOW" });
    expect(await hold(t.clock, at(TODAY, 9), at(TODAY, 12))).toMatchObject({ ok: false, reason: "PICKUP_IN_PAST" });
    expect(await hold(t.clock, new Date("2026-12-09T07:15:00Z"), at(TODAY, 15))).toMatchObject({ ok: false, reason: "NOT_ON_HALF_HOUR" });
    expect(await hold(t.clock, at(TODAY, 19), at(TODAY, 22))).toMatchObject({ ok: false, reason: "RETURN_OUTSIDE_HOURS" });
    await db.update(businesses).set({ status: "LOCKED" }).where(eq(businesses.id, businessId));
    expect(await hold(t.clock, at(TODAY, 12), at(TODAY, 15))).toMatchObject({ ok: false, reason: "SHOP_UNAVAILABLE" });
  });
});

describe("blocks (offline bookings)", () => {
  it("a block takes the vehicle out of search and refuses overlapping holds", async () => {
    const t = fakeClock(NOW);
    const b = await createBlock({ db, clock: t.clock }, businessId, ownerId, {
      vehicleId,
      start: at(TODAY, 13),
      end: at(TODAY, 15),
      reason: "WALK_IN",
      note: "Ravi 98xxxx",
    });
    expect(b.ok).toBe(true);
    expect(await hold(t.clock, at(TODAY, 12), at(TODAY, 14))).toMatchObject({ ok: false, reason: "SLOT_TAKEN" });
    expect(await searchAvailableVehicles(db, t.clock(), { cityId, start: at(TODAY, 14), end: at(TODAY, 16) })).toHaveLength(0);
    // A block occupies exactly its time: 15:00 pickup right after a block that ends 15:00. A block after a booking
    // keeps the booking's 30-minute gap (D-61): not at 17:00, from 17:30.
    expect((await hold(t.clock, at(TODAY, 15), at(TODAY, 17))).ok).toBe(true);
    const block = (start: Date, end: Date) => createBlock({ db, clock: t.clock }, businessId, ownerId, { vehicleId, start, end, reason: "PHONE", note: "" });
    expect(await block(at(TODAY, 17), at(TODAY, 18))).toMatchObject({ ok: false });
    expect(await block(new Date(at(TODAY, 17).getTime() + 30 * MIN), at(TODAY, 18))).toMatchObject({ ok: true });
    expect(
      await createBlock({ db, clock: t.clock }, businessId, ownerId, { vehicleId, start: at(TODAY, 16), end: at(TODAY, 18), reason: "PHONE", note: "" }),
    ).toMatchObject({ ok: false });

    const items = await listOccupancy(db, businessId, at(TODAY, 0), at(TOMORROW, 0), t.clock());
    expect(items.map((i) => i.kind)).toEqual(["BLOCK", "BOOKING", "BLOCK"]);

    if (!b.ok) return;
    expect((await removeBlock({ db, clock: t.clock }, businessId, ownerId, b.blockId)).ok).toBe(true);
    expect(await searchAvailableVehicles(db, t.clock(), { cityId, start: at(TODAY, 12), end: at(TODAY, 14) })).toHaveLength(1);
  });

  it("blocks can't overlap each other and must be in 15-minute steps", async () => {
    const t = fakeClock(NOW);
    const deps = { db, clock: t.clock };
    const ok = await createBlock(deps, businessId, ownerId, { vehicleId, start: at(TODAY, 11), end: at(TODAY, 12), reason: "MAINTENANCE", note: "" });
    expect(ok.ok).toBe(true);
    expect((await createBlock(deps, businessId, ownerId, { vehicleId, start: new Date(at(TODAY, 11).getTime() + 30 * MIN), end: at(TODAY, 13), reason: "OTHER", note: "" })).ok).toBe(false);
    expect((await createBlock(deps, businessId, ownerId, { vehicleId, start: at(TODAY, 12), end: new Date(at(TODAY, 13).getTime() + 7 * MIN), reason: "OTHER", note: "" })).ok).toBe(false);
    expect((await createBlock(deps, businessId, ownerId, { vehicleId, start: at(TODAY, 12), end: at(TODAY, 13), reason: "OTHER", note: "" })).ok).toBe(true); // touching
  });

  it("a shop can't block another shop's vehicle", async () => {
    const t = fakeClock(NOW);
    const r = await createBlock({ db, clock: t.clock }, "00000000-0000-0000-0000-000000000000", ownerId, {
      vehicleId,
      start: at(TODAY, 13),
      end: at(TODAY, 15),
      reason: "WALK_IN",
      note: "",
    });
    expect(r).toEqual({ ok: false, error: "Vehicle not found." });
  });
});

describe("search", () => {
  it("returns available vehicles with the rent for the requested hours", async () => {
    const t = fakeClock(NOW);
    const res = await searchAvailableVehicles(db, t.clock(), { cityId, start: at(TOMORROW, 9), end: at(TOMORROW, 19) });
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ minutes: 600, rentPaise: 50000, reservationFeePaise: 10000, area: "Alkapuri" });
  });

  it("hides vehicles that aren't active and shops that aren't approved", async () => {
    const t = fakeClock(NOW);
    const q = { cityId, start: at(TOMORROW, 9), end: at(TOMORROW, 12) };
    await db.update(vehicles).set({ status: "MAINTENANCE" }).where(eq(vehicles.id, vehicleId));
    expect(await searchAvailableVehicles(db, t.clock(), q)).toHaveLength(0);
    await db.update(vehicles).set({ status: "ACTIVE" }).where(eq(vehicles.id, vehicleId));
    await db.update(businesses).set({ status: "PENDING_APPROVAL" }).where(eq(businesses.id, businessId));
    expect(await searchAvailableVehicles(db, t.clock(), q)).toHaveLength(0);
  });

  it("an expired hold that was never cleaned up doesn't block the database either", async () => {
    const t = fakeClock(NOW);
    expect((await hold(t.clock, at(TODAY, 12), at(TODAY, 15))).ok).toBe(true);
    t.advance(6 * MIN);
    // a block over the same time: createBlock expires the stale hold first, then inserts
    const r = await createBlock({ db, clock: t.clock }, businessId, ownerId, { vehicleId, start: at(TODAY, 12), end: at(TODAY, 15), reason: "WALK_IN", note: "" });
    expect(r.ok).toBe(true);
  });
});

describe("open-for-bookings switch (D-41)", () => {
  it("off: no new holds or search results today; tomorrow, earlier bookings and switching on still work", async () => {
    const { closeShop, reopenShop } = await import("@/server/shops/closing");
    const t = fakeClock(NOW); // 10:20 IST, shop open 08:00–21:00
    const kept = await hold(t.clock, at(TODAY, 11), at(TODAY, 13));
    expect(kept.ok).toBe(true);

    const r = await closeShop(db, businessId, ownerId, t.clock());
    expect(r.until).toEqual(at(TODAY, 21));
    expect(await hold(t.clock, at(TODAY, 13), at(TODAY, 15))).toMatchObject({ ok: false, reason: "SHOP_CLOSED_FOR_NOW" });
    expect(await searchAvailableVehicles(db, t.clock(), { cityId, start: at(TODAY, 18), end: at(TODAY, 20) })).toHaveLength(0);
    // Tomorrow is not affected.
    expect(await searchAvailableVehicles(db, t.clock(), { cityId, start: at(TOMORROW, 10), end: at(TOMORROW, 12) })).toHaveLength(1);
    // The booking made before closing is untouched.
    if (kept.ok) expect((await db.select().from(bookings).where(eq(bookings.id, kept.bookingId)))[0].status).toBe("HOLD");

    await reopenShop(db, businessId, t.clock());
    expect((await hold(t.clock, new Date(at(TODAY, 13).getTime() + 30 * MIN), new Date(at(TODAY, 15).getTime() + 30 * MIN))).ok).toBe(true);
  });
});

describe("shop page (D-67)", () => {
  it("search narrowed to one shop; the shop listing and the Shops list (D-69) show only bookable shops and vehicles", async () => {
    const { getShopListing } = await import("@/server/listings/shop");
    const t = fakeClock(NOW);
    const range = { cityId, start: at(TOMORROW, 10), end: at(TOMORROW, 14) };
    expect(await searchAvailableVehicles(db, t.clock(), { ...range, businessId })).toHaveLength(1);
    expect(await searchAvailableVehicles(db, t.clock(), { ...range, businessId: "00000000-0000-0000-0000-000000000000" })).toHaveLength(0);

    const listing = await getShopListing(db, businessId);
    expect(listing).toMatchObject({ shop: { name: "Speedy", phone: "+919000000301" }, branch: { area: "Alkapuri" }, city: { id: cityId } });
    expect(listing?.catalog.map((v) => v.registrationNumber)).toEqual(["GJ06AA0001"]);
    expect(listing?.hours).toHaveLength(7);

    const { listShops } = await import("@/server/listings/shop");
    expect(await listShops(db, cityId)).toMatchObject([{ id: businessId, name: "Speedy", area: "Alkapuri", vehicles: 1, fromHourlyPaise: 6000, location: null }]);
    await db.update(branches).set({ latitude: 22.3115, longitude: 73.1665 }).where(eq(branches.businessId, businessId));
    expect((await listShops(db, cityId))[0].location).toEqual({ lat: 22.3115, lng: 73.1665 }); // D-71
    expect((await listShops(db, cityId))[0].hours).toHaveLength(7);

    await db.update(vehicles).set({ status: "INACTIVE" }).where(eq(vehicles.id, vehicleId));
    expect((await getShopListing(db, businessId))?.catalog).toEqual([]);
    expect(await listShops(db, cityId)).toEqual([]); // nothing to book there: left out of the Shops list
    await db.update(businesses).set({ status: "LOCKED" }).where(eq(businesses.id, businessId));
    expect(await getShopListing(db, businessId)).toBeNull();
  });
});

describe("home swipe rows (D-70)", () => {
  it("one card per model, cheapest first, at most perShop; another shop's vehicles stay out", async () => {
    const { shopShowcase } = await import("@/server/listings/shop");
    const [v] = await db.select().from(vehicles).where(eq(vehicles.id, vehicleId));
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- copy every column except these
    const { id, createdAt, updatedAt, ...base } = v;
    await db.insert(vehicles).values([
      { ...base, registrationNumber: "GJ06AA0002" }, // same model: no second card
      { ...base, registrationNumber: "GJ06BB0001", brand: "TVS", model: "Jupiter", hourlyPricePaise: 5000 },
      { ...base, registrationNumber: "GJ06CC0001", brand: "Bajaj", model: "Pulsar", hourlyPricePaise: 9000, dayPricePaise: 90000 },
    ]);
    const rows = await shopShowcase(db, [businessId], 8);
    expect(rows.get(businessId)?.map((m) => m.model)).toEqual(["Jupiter", "Activa", "Pulsar"]);
    expect((await shopShowcase(db, [businessId], 2)).get(businessId)).toHaveLength(2);
    expect((await shopShowcase(db, ["00000000-0000-0000-0000-000000000000"], 8)).size).toBe(0);
    expect((await shopShowcase(db, [], 8)).size).toBe(0);
  });
});
