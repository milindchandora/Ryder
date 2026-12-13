/** Admin panel reads (§14 Admin) and plan edits, against a real database. */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { bookings, cities, plans, users, vehicleTypes } from "@/server/db/schema";
import { approveShop, registerShop } from "@/server/shops/shops";
import { createVehicle } from "@/server/shops/vehicles";
import { getShopForAdmin, listBookings, listCustomers, listPlansForAdmin, listShops, listVehicles, platformOverview } from "@/server/admin/queries";
import { savePlan } from "@/server/admin/plans";
import { createTestDb, resetDb } from "./helpers";

const { db, pool } = createTestDb();
afterAll(() => pool.end());

const NOW = new Date("2026-12-12T08:30:00Z"); // 14:00 IST
const APPROVED = new Date("2026-12-08T10:00:00Z");
let shopId: string, otherId: string, vehicleId: string, customerId: string;

async function shop(phone: string, name: string, area: string) {
  const [owner] = await db.insert(users).values({ phone, name: `${name} owner` }).returning();
  const [city] = await db.select().from(cities).limit(1);
  const r = await registerShop(db, owner.id, {
    name,
    contactPhone: phone.slice(-10),
    address: "1 Road",
    area,
    description: "",
    cityId: city.id,
    hours: [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w as 0, closed: false, open: "08:00", close: "21:00" })),
  });
  if (!r.ok) throw new Error(r.error);
  return r.businessId;
}

beforeEach(async () => {
  await resetDb(db);
  await db.insert(cities).values({ slug: "vadodara", name: "Vadodara", state: "Gujarat", isActive: true });
  const [type] = await db.insert(vehicleTypes).values({ slug: "scooter", name: "Scooter", isEnabled: true }).returning();
  await db.insert(plans).values([
    { name: "Starter", maxVehicles: 10, pricePaise: 500_00 },
    { name: "Pro", maxVehicles: 50, pricePaise: 2000_00 },
  ]);
  shopId = await shop("+919000000601", "Speedy Rentals", "Alkapuri");
  otherId = await shop("+919000000602", "Gotri Wheels", "Gotri");
  await approveShop(db, shopId, APPROVED);
  const v = await createVehicle(
    db,
    shopId,
    {
      vehicleTypeId: type.id,
      brand: "Honda",
      model: "Activa",
      registrationNumber: "GJ06AD0001",
      modelYear: "",
      description: "",
      hourlyPrice: "60",
      dayPrice: "500",
      reservationFee: "100",
      minDurationHours: "2",
      securityDeposit: "1000",
    },
    APPROVED,
  );
  if (!v.ok) throw new Error(v.error);
  vehicleId = v.vehicleId;
  const [c] = await db.insert(users).values({ phone: "+919825011223", name: "Ravi" }).returning();
  customerId = c.id;
  const row = (status: "CONFIRMED" | "DECLINED" | "HOLD", start: string, deadline: Date | null = null) => ({
    businessId: shopId,
    vehicleId,
    customerId,
    status,
    startAt: new Date(start),
    endAt: new Date(new Date(start).getTime() + 4 * 3600_000),
    minutes: 240,
    hourlyPricePaise: 60_00,
    dayPricePaise: 500_00,
    rentPaise: 240_00,
    reservationFeePaise: 100_00,
    balancePaise: 140_00,
    securityDepositPaise: 1000_00,
    acceptMode: "MANUAL" as const,
    bufferMin: 0,
    acceptDeadline: deadline,
  });
  await db.insert(bookings).values([
    row("CONFIRMED", "2026-12-11T04:30:00Z", APPROVED),
    row("DECLINED", "2026-12-11T10:30:00Z", APPROVED),
    row("HOLD", "2026-12-12T10:30:00Z"),
  ]);
});

describe("admin panel reads", () => {
  it("overview counts shops by state, vehicles, people and this month's served bookings", async () => {
    const o = await platformOverview(db, NOW, new Date("2026-11-30T18:30:00Z"));
    expect(o).toMatchObject({ shops: 2, activeVehicles: 1, monthBookings: 1, monthRentPaise: 240_00, monthSubscriptionPaise: 0 });
    expect(o.states).toEqual({ TRIAL: 1, PENDING_APPROVAL: 1 });
  });

  it("shops: filter by state, search by name, area or phone; served bookings and limit per shop", async () => {
    const all = await listShops(db, { now: NOW });
    expect(all.map((s) => s.name).sort()).toEqual(["Gotri Wheels", "Speedy Rentals"]);
    const speedy = all.find((s) => s.id === shopId)!;
    expect(speedy).toMatchObject({ status: "TRIAL", activeVehicles: 1, vehicleLimit: 50, bookings30: 1, rent30Paise: 240_00 });
    expect(speedy.owner?.phone).toBe("+919000000601");
    expect((await listShops(db, { now: NOW, status: "PENDING_APPROVAL" })).map((s) => s.id)).toEqual([otherId]);
    expect((await listShops(db, { now: NOW, q: "gotri" })).map((s) => s.id)).toEqual([otherId]);
    expect((await listShops(db, { now: NOW, q: "90000 00601" })).map((s) => s.id)).toEqual([shopId]);
    expect(await listShops(db, { now: NOW, q: "100%" })).toEqual([]); // % is taken literally
  });

  it("one shop's page has owner, limit and 30-day numbers; an unknown shop is null", async () => {
    expect(await getShopForAdmin(db, shopId, NOW)).toMatchObject({ name: "Speedy Rentals", activeVehicles: 1, vehicleLimit: 50, bookings30: 1 });
    expect(await getShopForAdmin(db, "00000000-0000-4000-8000-000000000000", NOW)).toBeNull();
  });

  it("vehicles: search by number (spaces ignored), model or shop", async () => {
    expect((await listVehicles(db, { q: "gj06 ad" })).map((v) => v.registrationNumber)).toEqual(["GJ06AD0001"]);
    expect(await listVehicles(db, { q: "activa" })).toHaveLength(1);
    expect(await listVehicles(db, { q: "speedy" })).toHaveLength(1);
    expect(await listVehicles(db, { businessId: otherId })).toEqual([]);
  });

  it("bookings: unpaid checkouts are left out; search by booking #, phone, vehicle number; filter by status", async () => {
    const listed = await listBookings(db, {});
    expect(listed.map((b) => b.status).sort()).toEqual(["CONFIRMED", "DECLINED"]);
    const confirmed = listed.find((b) => b.status === "CONFIRMED")!;
    expect((await listBookings(db, { q: `#${confirmed.id.slice(0, 8).toUpperCase()}` })).map((b) => b.id)).toEqual([confirmed.id]);
    expect(await listBookings(db, { q: "98250 11223" })).toHaveLength(2);
    expect(await listBookings(db, { q: "GJ06AD0001", status: "DECLINED" })).toHaveLength(1);
    expect(await listBookings(db, { businessId: otherId })).toEqual([]);
  });

  it("customers: everyone but admins, with served bookings and shop roles", async () => {
    await db.update(users).set({ isAdmin: true }).where(eq(users.phone, "+919000000602"));
    const people = await listCustomers(db, {});
    expect(people.map((p) => p.phone).sort()).toEqual(["+919000000601", "+919825011223"]);
    expect(people.find((p) => p.id === customerId)).toMatchObject({ bookings: 2, served: 1 });
    expect(people.find((p) => p.phone === "+919000000601")!.roles).toMatchObject([{ role: "OWNER", shop: "Speedy Rentals" }]);
    expect((await listCustomers(db, { q: "ravi" })).map((p) => p.id)).toEqual([customerId]);
  });
});

describe("admin plan edits", () => {
  it("saves price changes and new tiers; refuses a lower limit and switching off the largest plan", async () => {
    const [starter, pro] = await listPlansForAdmin(db);
    expect(await savePlan(db, starter.id, { name: "Starter", maxVehicles: 12, pricePaise: 600_00, isActive: true })).toEqual({ ok: true });
    expect(await savePlan(db, starter.id, { name: "Starter", maxVehicles: 8, pricePaise: 600_00, isActive: true })).toMatchObject({ ok: false });
    expect(await savePlan(db, pro.id, { name: "Pro", maxVehicles: 50, pricePaise: 2000_00, isActive: false })).toMatchObject({ ok: false });
    expect(await savePlan(db, null, { name: "Max", maxVehicles: 100, pricePaise: 3500_00, isActive: true })).toEqual({ ok: true });
    const after = await listPlansForAdmin(db);
    expect(after.map((p) => [p.name, p.maxVehicles, p.pricePaise])).toEqual([
      ["Starter", 12, 600_00],
      ["Pro", 50, 2000_00],
      ["Max", 100, 3500_00],
    ]);
  });
});
