/**
 * Seeds reference data and the first admin. Safe to run repeatedly (upserts).
 * Usage: npm run db:seed
 *
 * In development it also creates a demo shop with an owner and a staff member,
 * so every role can be tested with the console OTP.
 */
import { eq } from "drizzle-orm";
import { db } from "../src/server/db";
import {
  branches,
  businessMembers,
  businessSettings,
  businesses,
  cities,
  openingHours,
  plans,
  users,
  vehicleTypes,
  vehicles,
} from "../src/server/db/schema";
import { trialEndsAt } from "../src/server/domain/subscription/stages";
import { blocks } from "../src/server/db/schema";
import { createBlock } from "../src/server/availability/occupancy";
import { addIstDays, istDateHourToUtc, istDateOf, systemClock } from "../src/lib/time";
import { normalizeIndianMobile } from "../src/lib/phone";

function env(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`${name} must be set in .env.local`);
  return value;
}

function phoneFromEnv(name: string, fallback?: string): string {
  const raw = env(name, fallback);
  const phone = normalizeIndianMobile(raw);
  if (!phone) throw new Error(`${name} is not a valid Indian mobile number: ${raw}`);
  return phone;
}

async function upsertUser(phone: string, values: { name: string; isAdmin?: boolean }) {
  const [user] = await db
    .insert(users)
    .values({ phone, ...values })
    .onConflictDoUpdate({ target: users.phone, set: values })
    .returning();
  return user;
}

async function main() {
  // Launch city — data, not code. More cities are added the same way.
  const cityName = env("LAUNCH_CITY_NAME");
  const [city] = await db
    .insert(cities)
    .values({
      slug: cityName.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      name: cityName,
      state: env("LAUNCH_CITY_STATE"),
      isActive: true,
    })
    .onConflictDoUpdate({ target: cities.slug, set: { name: cityName, isActive: true } })
    .returning();

  // Vehicle types: bikes and scooters are live in the MVP; cars exist but are switched off.
  for (const t of [
    { slug: "bike", name: "Bike", isEnabled: true },
    { slug: "scooter", name: "Scooter", isEnabled: true },
    { slug: "car", name: "Car", isEnabled: false },
  ]) {
    await db.insert(vehicleTypes).values(t).onConflictDoNothing({ target: vehicleTypes.slug });
  }

  // Subscription plans (D-18). Admin can edit these later; prices are in paise.
  for (const p of [
    { name: "Starter", maxVehicles: 10, pricePaise: 500_00 },
    { name: "Growth", maxVehicles: 25, pricePaise: 1_000_00 },
    { name: "Pro", maxVehicles: 50, pricePaise: 2_000_00 },
  ]) {
    await db.insert(plans).values(p).onConflictDoNothing({ target: plans.name });
  }

  const admin = await upsertUser(phoneFromEnv("ADMIN_PHONE"), { name: "RYDER Admin", isAdmin: true });
  console.log(`Admin: ${admin.phone}`);

  if (process.env.NODE_ENV !== "production") {
    const owner = await upsertUser(phoneFromEnv("DEV_OWNER_PHONE", "9000000001"), { name: "Demo Owner" });
    const staff = await upsertUser(phoneFromEnv("DEV_STAFF_PHONE", "9000000002"), { name: "Demo Staff" });

    let [shop] = await db.select().from(businesses).where(eq(businesses.name, "Demo Rentals")).limit(1);
    if (!shop) {
      [shop] = await db
        .insert(businesses)
        .values({ name: "Demo Rentals", cityId: city.id, status: "TRIAL" })
        .returning();
    }
    // Phase 2 setup for the demo shop (only fills what's missing).
    const approvedAt = shop.approvedAt ?? new Date();
    await db
      .update(businesses)
      .set({ contactPhone: owner.phone, approvedAt, trialEndsAt: shop.trialEndsAt ?? trialEndsAt(approvedAt) })
      .where(eq(businesses.id, shop.id));
    await db.insert(businessSettings).values({ businessId: shop.id }).onConflictDoNothing();
    let [branch] = await db.select().from(branches).where(eq(branches.businessId, shop.id)).limit(1);
    if (!branch) {
      [branch] = await db
        .insert(branches)
        .values({ businessId: shop.id, cityId: city.id, address: "Demo address, near the station", area: "Alkapuri" })
        .returning();
    }
    for (const weekday of [0, 1, 2, 3, 4, 5, 6]) {
      await db
        .insert(openingHours)
        .values({ businessId: shop.id, weekday, openMinute: 8 * 60, closeMinute: 21 * 60 })
        .onConflictDoNothing();
    }
    const types = await db.select().from(vehicleTypes);
    const typeId = (slug: string) => types.find((t) => t.slug === slug)!.id;
    for (const v of [
      { vehicleTypeId: typeId("scooter"), brand: "Honda", model: "Activa 6G", registrationNumber: "GJ06DM0001", hourlyPricePaise: 60_00, dayPricePaise: 500_00, reservationFeePaise: 100_00, minDurationHours: 2, securityDepositPaise: 1000_00 },
      { vehicleTypeId: typeId("bike"), brand: "Royal Enfield", model: "Classic 350", registrationNumber: "GJ06DM0002", hourlyPricePaise: 120_00, dayPricePaise: 1200_00, reservationFeePaise: 150_00, minDurationHours: 2, securityDepositPaise: 3000_00 },
    ]) {
      await db.insert(vehicles).values({ ...v, businessId: shop.id, branchId: branch.id }).onConflictDoNothing();
    }
    for (const m of [
      { userId: owner.id, role: "OWNER" as const },
      { userId: staff.id, role: "STAFF" as const },
    ]) {
      await db
        .insert(businessMembers)
        .values({ businessId: shop.id, ...m })
        .onConflictDoUpdate({ target: [businessMembers.businessId, businessMembers.userId], set: { role: m.role } });
    }
    // A sample walk-in block tomorrow 10:00–12:00 so the calendar shows something.
    const [anyBlock] = await db.select({ id: blocks.id }).from(blocks).where(eq(blocks.businessId, shop.id)).limit(1);
    const [activa] = await db.select().from(vehicles).where(eq(vehicles.registrationNumber, "GJ06DM0001"));
    if (!anyBlock && activa) {
      const tomorrow = addIstDays(istDateOf(new Date()), 1);
      await createBlock({ db, clock: systemClock }, shop.id, owner.id, {
        vehicleId: activa.id,
        start: istDateHourToUtc(tomorrow, 10),
        end: istDateHourToUtc(tomorrow, 12),
        reason: "WALK_IN",
        note: "Demo walk-in customer",
      });
    }
    console.log(`Demo shop "${shop.name}": owner ${owner.phone}, staff ${staff.phone}`);
  }

  console.log(`Seeded city ${city.name}, vehicle types and plans.`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
