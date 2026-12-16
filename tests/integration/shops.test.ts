import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { branches, businesses, businessSettings, cities, users, vehicleTypes, vehicles } from "@/server/db/schema";
import { authorizeShopAction } from "@/server/shops/access";
import { approveShop, registerShop, rejectShop, setLateCharge, updateProfile, type SignupInput } from "@/server/shops/shops";
import { addVehiclePhoto, createVehicle, createVehicles, createVehiclesWithPhotos, getVehicle, removeVehiclePhoto, sameModelVehicles, updateVehicle, type VehicleInput } from "@/server/shops/vehicles";
import type { PhotoStorage } from "@/server/integrations/storage";
import { addStaff, removeStaff } from "@/server/shops/staff";
import { MIN_RENT_BELOW_FEE } from "@/server/domain/pricing/rent";
import { createTestDb, resetDb } from "./helpers";

const { db, pool } = createTestDb();
const NOW = new Date("2026-12-08T10:00:00Z");

let cityId: string;
let scooterId: string;
let carId: string;

beforeEach(async () => {
  await resetDb(db);
  [{ id: cityId }] = await db
    .insert(cities)
    .values({ slug: "vadodara", name: "Vadodara", state: "Gujarat", isActive: true })
    .returning();
  [{ id: scooterId }] = await db.insert(vehicleTypes).values({ slug: "scooter", name: "Scooter", isEnabled: true }).returning();
  [{ id: carId }] = await db.insert(vehicleTypes).values({ slug: "car", name: "Car", isEnabled: false }).returning();
});
afterAll(() => pool.end());

async function user(phone: string, isAdmin = false) {
  const [u] = await db.insert(users).values({ phone, isAdmin }).returning();
  return u;
}

const allWeek = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d as 0, closed: false, open: "08:00", close: "21:00" }));

function signup(overrides: Partial<SignupInput> = {}): SignupInput {
  return {
    name: "Speedy Rentals",
    contactPhone: "9876500001",
    address: "12 RC Dutt Road",
    area: "Alkapuri",
    description: "",
    cityId,
    hours: allWeek,
    ...overrides,
  };
}

function vehicle(overrides: Partial<VehicleInput> = {}): VehicleInput {
  return {
    vehicleTypeId: scooterId,
    brand: "Honda",
    model: "Activa 6G",
    registrationNumber: "GJ 06 AB 1234",
    modelYear: "2023",
    description: "",
    hourlyPrice: "60",
    dayPrice: "500",
    reservationFee: "100",
    minDurationHours: "2",
    securityDeposit: "1000",
    ...overrides,
  };
}

async function approvedShop() {
  const owner = await user("+919000000101");
  const r = await registerShop(db, owner.id, signup());
  if (!r.ok) throw new Error(r.error);
  await approveShop(db, r.businessId, NOW);
  return { owner, businessId: r.businessId };
}

describe("shop sign-up and approval (Phase 2 gate)", () => {
  it("registers a pending shop with default settings, then approval starts a 30-day trial", async () => {
    const owner = await user("+919000000101");
    const r = await registerShop(db, owner.id, signup());
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const [b] = await db.select().from(businesses).where(eq(businesses.id, r.businessId));
    expect(b.status).toBe("PENDING_APPROVAL");
    const [s] = await db.select().from(businessSettings).where(eq(businessSettings.businessId, r.businessId));
    expect(s).toMatchObject({ acceptMode: "MANUAL", defaultReservationFeePaise: 10000, lateChargeEnabled: true, lateChargePercent: 25, bufferMin: 30, acceptTimeoutMin: 10 });

    expect(await approveShop(db, r.businessId, NOW)).toEqual({ ok: true });
    const [after] = await db.select().from(businesses).where(eq(businesses.id, r.businessId));
    expect(after.status).toBe("TRIAL");
    expect(after.trialEndsAt?.toISOString()).toBe("2027-01-06T18:30:00.000Z"); // day 30 after approval, 00:00 IST

    // can't approve twice or reject an approved shop
    expect((await approveShop(db, r.businessId, NOW)).ok).toBe(false);
    expect((await rejectShop(db, r.businessId)).ok).toBe(false);
  });

  it("rejects bad sign-ups and a second shop for the same number", async () => {
    const owner = await user("+919000000101");
    expect((await registerShop(db, owner.id, signup({ contactPhone: "123" }))).ok).toBe(false);
    expect((await registerShop(db, owner.id, signup({ hours: allWeek.map((d) => ({ ...d, closed: true })) }))).ok).toBe(false);
    expect((await registerShop(db, owner.id, signup({ hours: [{ weekday: 1, closed: false, open: "21:00", close: "08:00" }] }))).ok).toBe(false);
    expect((await registerShop(db, owner.id, signup())).ok).toBe(true);
    expect(await registerShop(db, owner.id, signup())).toEqual({ ok: false, error: "This number is already linked to a shop." });
  });
});

describe("shop location (D-71)", () => {
  const at = async (businessId: string) => {
    const [b] = await db.select({ lat: branches.latitude, lng: branches.longitude }).from(branches).where(eq(branches.businessId, businessId));
    return b;
  };

  it("saves the typed position, takes one from a full Maps link, and refuses half a position", async () => {
    const owner = await user("+919000000101");
    const r = await registerShop(db, owner.id, signup({ latitude: "22.3071588", longitude: "73.1812187" }));
    if (!r.ok) throw new Error(r.error);
    expect(await at(r.businessId)).toEqual({ lat: 22.30716, lng: 73.18122 });

    const profile = { ...signup(), latitude: "", longitude: "" };
    expect(await updateProfile(db, r.businessId, { ...profile, latitude: "22.3" })).toMatchObject({ ok: false });
    expect(await at(r.businessId)).toEqual({ lat: 22.30716, lng: 73.18122 }); // unchanged

    const mapsUrl = "https://www.google.com/maps/place/Speedy/@22.3115,73.1665,17z";
    expect(await updateProfile(db, r.businessId, { ...profile, mapsUrl })).toEqual({ ok: true });
    expect(await at(r.businessId)).toEqual({ lat: 22.3115, lng: 73.1665 });

    // Cleared, with no position in the link: no location (the shop is listed after the ones that have one).
    expect(await updateProfile(db, r.businessId, profile)).toEqual({ ok: true });
    expect(await at(r.businessId)).toEqual({ lat: null, lng: null });

    // Database backstop: out of range is refused.
    await expect(db.update(branches).set({ latitude: 95, longitude: 73 }).where(eq(branches.businessId, r.businessId))).rejects.toThrow();
  });
});

describe("vehicles and the rent ≥ fee rule (D-06)", () => {
  it("lists a vehicle with normalized registration and paise prices", async () => {
    const { businessId } = await approvedShop();
    const r = await createVehicle(db, businessId, vehicle(), NOW);
    expect(r.ok).toBe(true);
    const [v] = await db.select().from(vehicles);
    expect(v).toMatchObject({ registrationNumber: "GJ06AB1234", hourlyPricePaise: 6000, dayPricePaise: 50000, reservationFeePaise: 10000, securityDepositPaise: 100000, status: "ACTIVE" });
  });

  it("deposit: money or a document the customer leaves at the shop (D-42)", async () => {
    const { businessId } = await approvedShop();
    const r = await createVehicle(db, businessId, vehicle({ depositKind: "DOCUMENT", depositDocument: " Original  college ID ", securityDeposit: "5000" }), NOW);
    if (!r.ok) throw new Error(r.error);
    const [v] = await db.select().from(vehicles).where(eq(vehicles.id, r.vehicleId));
    // A document deposit never also stores money.
    expect(v).toMatchObject({ depositKind: "DOCUMENT", depositDocument: "Original college ID", securityDepositPaise: 0 });

    expect(await createVehicle(db, businessId, vehicle({ registrationNumber: "GJ06AB9999", depositKind: "DOCUMENT", depositDocument: "" }), NOW)).toMatchObject({ ok: false });

    // Switching back to money clears the document.
    expect(await updateVehicle(db, businessId, r.vehicleId, vehicle({ depositKind: "MONEY", securityDeposit: "750", depositDocument: "ignored" }), NOW)).toEqual({ ok: true });
    const [m] = await db.select().from(vehicles).where(eq(vehicles.id, r.vehicleId));
    expect(m).toMatchObject({ depositKind: "MONEY", depositDocument: null, securityDepositPaise: 75000 });

    // Database backstop: a document deposit with money too is refused.
    await expect(
      db.update(vehicles).set({ depositKind: "DOCUMENT", depositDocument: "Aadhaar", securityDepositPaise: 100 }).where(eq(vehicles.id, r.vehicleId)),
    ).rejects.toThrow();
  });

  it("blocks saving when minimum rent is below the fee — in code and in the database", async () => {
    const { businessId } = await approvedShop();
    expect(await createVehicle(db, businessId, vehicle({ reservationFee: "150" }), NOW)).toEqual({ ok: false, error: MIN_RENT_BELOW_FEE });
    expect(await createVehicle(db, businessId, vehicle({ dayPrice: "90", minDurationHours: "3" }), NOW)).toEqual({ ok: false, error: MIN_RENT_BELOW_FEE });

    const ok = await createVehicle(db, businessId, vehicle(), NOW);
    if (!ok.ok) throw new Error(ok.error);
    expect(await updateVehicle(db, businessId, ok.vehicleId, vehicle({ minDurationHours: "1" }), NOW)).toEqual({ ok: false, error: MIN_RENT_BELOW_FEE });

    // Database backstop: a direct write that breaks the rule is refused.
    await expect(
      db.update(vehicles).set({ reservationFeePaise: 500_00 }).where(eq(vehicles.id, ok.vehicleId)),
    ).rejects.toThrow();
    const [{ fee }] = await db.execute<{ fee: number }>(sql`select reservation_fee_paise as fee from vehicles`).then((r) => r.rows);
    expect(fee).toBe(10000);
  });

  it("refuses duplicate registrations and disabled vehicle types", async () => {
    const { businessId } = await approvedShop();
    expect((await createVehicle(db, businessId, vehicle(), NOW)).ok).toBe(true);
    expect((await createVehicle(db, businessId, vehicle({ registrationNumber: "gj06ab1234" }), NOW)).ok).toBe(false);
    expect((await createVehicle(db, businessId, vehicle({ registrationNumber: "GJ06AB9999", vehicleTypeId: carId }), NOW)).ok).toBe(false);
  });

  it("late return charge is on by default and the owner can switch it off (§10.4)", async () => {
    const { businessId } = await approvedShop();
    const [before] = await db.select().from(businessSettings).where(eq(businessSettings.businessId, businessId));
    expect(before).toMatchObject({ lateChargeEnabled: true, lateChargePercent: 25 });
    expect((await setLateCharge(db, businessId, false)).ok).toBe(true);
    const [after] = await db.select().from(businessSettings).where(eq(businessSettings.businessId, businessId));
    expect(after.lateChargeEnabled).toBe(false);
  });
});

describe("permissions on the server (§6)", () => {
  it("staff can view but not edit; strangers get nothing; admin can do everything", async () => {
    const { owner, businessId } = await approvedShop();
    expect((await addStaff(db, businessId, "9000000102", "Ravi")).ok).toBe(true);
    const [staff] = await db.select().from(users).where(eq(users.phone, "+919000000102"));
    const stranger = await user("+919000000103");
    const admin = await user("+919000000104", true);

    expect((await authorizeShopAction(db, staff, businessId, "shop.view")).ok).toBe(true);
    for (const a of ["vehicle.edit", "fee.edit", "staff.manage", "shop.editProfile"] as const) {
      expect(await authorizeShopAction(db, staff, businessId, a)).toEqual({ ok: false, reason: "FORBIDDEN" });
    }
    expect((await authorizeShopAction(db, owner, businessId, "acceptMode.set")).ok).toBe(true); // D-47
    expect(await authorizeShopAction(db, staff, businessId, "acceptMode.set")).toEqual({ ok: false, reason: "FORBIDDEN" });
    expect(await authorizeShopAction(db, stranger, businessId, "shop.view")).toEqual({ ok: false, reason: "NO_ACCESS" });
    expect((await authorizeShopAction(db, admin, businessId, "acceptMode.set")).ok).toBe(true);

    // removing staff takes their access away; owners can't be removed this way
    expect((await removeStaff(db, businessId, staff.id)).ok).toBe(true);
    expect(await authorizeShopAction(db, staff, businessId, "shop.view")).toEqual({ ok: false, reason: "NO_ACCESS" });
    expect((await removeStaff(db, businessId, owner.id)).ok).toBe(false);
  });

  it("an owner can't touch another shop, and a locked shop is read-only", async () => {
    const { owner, businessId } = await approvedShop();
    const other = await user("+919000000201");
    const r2 = await registerShop(db, other.id, signup({ name: "Other" }));
    if (!r2.ok) throw new Error(r2.error);

    expect(await authorizeShopAction(db, owner, r2.businessId, "vehicle.edit")).toEqual({ ok: false, reason: "NO_ACCESS" });

    await db.update(businesses).set({ status: "LOCKED" }).where(eq(businesses.id, businessId));
    expect(await authorizeShopAction(db, owner, businessId, "vehicle.edit")).toEqual({ ok: false, reason: "NOT_EDITABLE" });
    expect((await authorizeShopAction(db, owner, businessId, "shop.view")).ok).toBe(true);
  });
});

describe("several vehicles of the same model", () => {
  it("adds many at once from pasted registration numbers — all or nothing", async () => {
    const { businessId } = await approvedShop();
    const r = await createVehicles(db, businessId, vehicle(), "GJ06AB0001\nGJ06AB0002, GJ06AB0003", NOW);
    expect(r).toMatchObject({ ok: true });
    if (!r.ok) return;
    expect(r.vehicleIds).toHaveLength(3);
    const rows = await db.select().from(vehicles).where(eq(vehicles.businessId, businessId));
    expect(rows.map((v) => v.registrationNumber).sort()).toEqual(["GJ06AB0001", "GJ06AB0002", "GJ06AB0003"]);
    expect(new Set(rows.map((v) => v.hourlyPricePaise))).toEqual(new Set([6000]));

    // One number already listed → nothing is added.
    const again = await createVehicles(db, businessId, vehicle(), "GJ06AB0004\nGJ06AB0002", NOW);
    expect(again).toMatchObject({ ok: false, error: expect.stringContaining("GJ06AB0002") });
    expect(await db.select().from(vehicles).where(eq(vehicles.businessId, businessId))).toHaveLength(3);
  });

  it("finds same-model vehicles (case ignored) and can update all their prices in one save", async () => {
    const { businessId } = await approvedShop();
    const r = await createVehicles(db, businessId, vehicle(), "GJ06AB0001\nGJ06AB0002", NOW);
    if (!r.ok) throw new Error(r.error);
    const other = await createVehicle(db, businessId, vehicle({ registrationNumber: "GJ06AB0003", model: "ACTIVA 6g" }), NOW);
    const different = await createVehicle(db, businessId, vehicle({ registrationNumber: "GJ06AB0009", model: "Jupiter" }), NOW);
    if (!other.ok || !different.ok) throw new Error("setup");
    const [first] = r.vehicleIds;
    expect((await sameModelVehicles(db, businessId, first)).map((v) => v.registrationNumber)).toEqual(["GJ06AB0002", "GJ06AB0003"]);

    // Without the tick box only this vehicle changes.
    await updateVehicle(db, businessId, first, vehicle({ registrationNumber: "GJ06AB0001", hourlyPrice: "70" }), NOW);
    expect((await db.select().from(vehicles).where(eq(vehicles.registrationNumber, "GJ06AB0002")))[0].hourlyPricePaise).toBe(6000);

    // With it, every same-model vehicle gets the prices, fee, minimum and deposit — not the other model.
    const res = await updateVehicle(
      db, businessId, first,
      vehicle({ registrationNumber: "GJ06AB0001", hourlyPrice: "80", dayPrice: "600", depositKind: "DOCUMENT", depositDocument: "Original Aadhaar" }),
      NOW, { applyToSameModel: true },
    );
    expect(res).toEqual({ ok: true });
    const all = await db.select().from(vehicles).where(eq(vehicles.businessId, businessId));
    for (const v of all.filter((v) => v.model.toLowerCase() === "activa 6g")) {
      expect(v).toMatchObject({ hourlyPricePaise: 8000, dayPricePaise: 60000, depositKind: "DOCUMENT", depositDocument: "Original Aadhaar", securityDepositPaise: 0 });
    }
    expect(all.find((v) => v.model === "Jupiter")).toMatchObject({ hourlyPricePaise: 6000, depositKind: "MONEY" });
    // Registration numbers are never copied.
    expect(new Set(all.map((v) => v.registrationNumber)).size).toBe(4);
  });

  describe("photos: at least 2, at most 6 (D-75)", () => {
    const jpg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n]);
    function memoryStorage(failAfter = Infinity) {
      const files = new Map<string, Uint8Array>();
      let puts = 0;
      const storage: PhotoStorage = {
        async put(k, b) {
          if (++puts > failAfter) throw new Error("upload failed");
          files.set(k, b);
        },
        async get(k) { return files.get(k) ?? null; },
        async delete(k) { files.delete(k); },
      };
      return { files, storage };
    }
    const countVehicles = async (businessId: string) =>
      (await db.select().from(vehicles).where(eq(vehicles.businessId, businessId))).length;

    it("a new vehicle needs 2 to 6 good photos, or nothing is added", async () => {
      const { businessId } = await approvedShop();
      const { files, storage } = memoryStorage();
      const add = (photos: Uint8Array[]) => createVehiclesWithPhotos(db, storage, businessId, vehicle(), "GJ06AB0001", { uploads: photos }, NOW);
      expect(await add([])).toEqual({ ok: false, error: "Add at least 2 photos of the vehicle." });
      expect(await add([jpg(1)])).toEqual({ ok: false, error: "Add at least 2 photos of the vehicle." });
      expect(await add([1, 2, 3, 4, 5, 6, 7].map(jpg))).toEqual({ ok: false, error: "A vehicle can have up to 6 photos." });
      expect(await add([jpg(1), new Uint8Array([1, 2, 3])])).toEqual({ ok: false, error: "Upload a JPG, PNG or WebP photo." });
      expect(await countVehicles(businessId)).toBe(0);
      expect(files.size).toBe(0);

      const ok = await add([jpg(1), jpg(2)]);
      if (!ok.ok) throw new Error(ok.error);
      const v = await getVehicle(db, businessId, ok.vehicleIds[0]);
      expect(v?.photos.map((p) => p.position)).toEqual([0, 1]);
      expect(files.size).toBe(2);
    });

    it("vehicles added together each get their own copy of the photos", async () => {
      const { businessId } = await approvedShop();
      const { files, storage } = memoryStorage();
      const r = await createVehiclesWithPhotos(db, storage, businessId, vehicle(), "GJ06AB0001\nGJ06AB0002\nGJ06AB0003", { uploads: [jpg(1), jpg(2), jpg(3)] }, NOW);
      if (!r.ok) throw new Error(r.error);
      for (const id of r.vehicleIds) {
        const v = await getVehicle(db, businessId, id);
        expect(v?.photos).toHaveLength(3);
        expect(v?.photos.every((p) => p.storageKey.startsWith(`vehicles/${id}/`))).toBe(true);
      }
      expect(files.size).toBe(9);
    });

    it("\"Add another like this\" copies the photos the owner keeps, plus new ones; 2 to 6 together", async () => {
      const { businessId } = await approvedShop();
      const { files, storage } = memoryStorage();
      const src = await createVehiclesWithPhotos(db, storage, businessId, vehicle(), "GJ06AB0001", { uploads: [jpg(1), jpg(2), jpg(3)] }, NOW);
      if (!src.ok) throw new Error(src.error);
      const srcId = src.vehicleIds[0];
      const srcPhotos = (await getVehicle(db, businessId, srcId))!.photos;
      const copy = (photoIds: string[], uploads: Uint8Array[], regs: string) =>
        createVehiclesWithPhotos(db, storage, businessId, vehicle(), regs, { uploads, copy: { fromVehicleId: srcId, photoIds } }, NOW);

      // Keeping only one and adding none is too few; nothing is added.
      expect(await copy([srcPhotos[0].id], [], "GJ06AB0002")).toEqual({ ok: false, error: "Add at least 2 photos of the vehicle." });
      expect(await copy(srcPhotos.map((p) => p.id), [4, 5, 6, 7].map(jpg), "GJ06AB0002")).toEqual({ ok: false, error: "A vehicle can have up to 6 photos." });

      // Keep all three: each new vehicle gets its own copies.
      const all = await copy(srcPhotos.map((p) => p.id), [], "GJ06AB0002\nGJ06AB0003");
      if (!all.ok) throw new Error(all.error);
      for (const id of all.vehicleIds) {
        const v = await getVehicle(db, businessId, id);
        expect(v?.photos).toHaveLength(3);
        expect(v?.photos.every((p) => p.storageKey.startsWith(`vehicles/${id}/`))).toBe(true);
      }
      expect(files.size).toBe(9);

      // Keep the first one only and add a new photo: the kept one comes first, then the new one.
      const mixed = await copy([srcPhotos[0].id], [jpg(9)], "GJ06AB0004");
      if (!mixed.ok) throw new Error(mixed.error);
      const v = (await getVehicle(db, businessId, mixed.vehicleIds[0]))!;
      expect(v.photos).toHaveLength(2);
      expect((await storage.get(v.photos[0].storageKey))?.[4]).toBe(1);
      expect((await storage.get(v.photos[1].storageKey))?.[4]).toBe(9);

      // Photos of a vehicle that isn't the one being copied are ignored.
      const other = await createVehiclesWithPhotos(db, storage, businessId, vehicle(), "GJ06AB0005", { uploads: [jpg(1), jpg(2)] }, NOW);
      if (!other.ok) throw new Error(other.error);
      const otherPhoto = (await getVehicle(db, businessId, other.vehicleIds[0]))!.photos[0].id;
      expect(await copy([srcPhotos[0].id, otherPhoto], [], "GJ06AB0006")).toEqual({ ok: false, error: "Add at least 2 photos of the vehicle." });
    });

    it("a failed upload adds nothing and leaves no files behind", async () => {
      const { businessId } = await approvedShop();
      const { files, storage } = memoryStorage(3);
      const r = await createVehiclesWithPhotos(db, storage, businessId, vehicle(), "GJ06AB0001\nGJ06AB0002", { uploads: [jpg(1), jpg(2)] }, NOW);
      expect(r.ok).toBe(false);
      expect(await countVehicles(businessId)).toBe(0);
      expect(files.size).toBe(0);
    });

    it("never more than 6, even when uploads arrive together; never fewer than 2 by removing", async () => {
      const { businessId } = await approvedShop();
      const { files, storage } = memoryStorage();
      const r = await createVehiclesWithPhotos(db, storage, businessId, vehicle(), "GJ06AB0001", { uploads: [jpg(1), jpg(2)] }, NOW);
      if (!r.ok) throw new Error(r.error);
      const id = r.vehicleIds[0];

      const results = await Promise.all([3, 4, 5, 6, 7, 8].map((n) => addVehiclePhoto(db, storage, businessId, id, jpg(n))));
      expect(results.filter((x) => x.ok)).toHaveLength(4);
      expect(results.filter((x) => !x.ok)).toEqual(Array(2).fill({ ok: false, error: "A vehicle can have up to 6 photos." }));
      expect((await getVehicle(db, businessId, id))?.photos).toHaveLength(6);
      expect(files.size).toBe(6); // refused uploads were deleted again

      let photos = (await getVehicle(db, businessId, id))!.photos;
      for (const p of photos.slice(0, 4)) expect(await removeVehiclePhoto(db, storage, businessId, p.id)).toEqual({ ok: true });
      photos = (await getVehicle(db, businessId, id))!.photos;
      expect(photos).toHaveLength(2);
      const refused = await removeVehiclePhoto(db, storage, businessId, photos[0].id);
      expect(refused).toEqual({ ok: false, error: "A vehicle needs at least 2 photos. Add the new photo first, then remove this one." });
      expect(files.size).toBe(2);
    });
  });
});

