/**
 * What a customer sees about one shop on its page (D-67): the shop, its opening hours and every listed vehicle.
 * Only shops customers can book (§8.5) and their ACTIVE vehicles. Availability is NOT decided here: the page
 * asks the search for the chosen times, so the answer is always fresh (D-29).
 */
import { and, asc, count, eq, inArray, min, sql } from "drizzle-orm";
import type { Db } from "@/server/db";
import { branches, businessSettings, businesses, cities, openingHours, vehiclePhotos, vehicleTypes, vehicles } from "@/server/db/schema";
import { directionsUrl } from "@/server/domain/shop/maps";
import type { DayHours } from "@/server/domain/shop/opening-hours";
import { modelKey, type CatalogVehicle } from "@/server/domain/availability/shop-models";
import { shopLocation } from "@/server/domain/shop/location";

const LISTED_SHOP_STATES = ["TRIAL", "ACTIVE", "GRACE"] as const;

export async function getShopListing(db: Db, businessId: string) {
  const [row] = await db
    .select({
      shop: { id: businesses.id, name: businesses.name, description: businesses.description, phone: businesses.contactPhone },
      branch: {
        address: branches.address,
        area: branches.area,
        mapsUrl: branches.mapsUrl,
        latitude: branches.latitude,
        longitude: branches.longitude,
      },
      city: { id: cities.id, name: cities.name },
      settings: {
        lateChargeEnabled: businessSettings.lateChargeEnabled,
        lateChargePercent: businessSettings.lateChargePercent,
        acceptMode: businessSettings.acceptMode,
        acceptTimeoutMin: businessSettings.acceptTimeoutMin,
        closedUntil: businessSettings.closedUntil,
      },
    })
    .from(businesses)
    .innerJoin(businessSettings, eq(businessSettings.businessId, businesses.id))
    .innerJoin(branches, eq(branches.businessId, businesses.id))
    .innerJoin(cities, eq(cities.id, branches.cityId))
    .where(and(eq(businesses.id, businessId), inArray(businesses.status, [...LISTED_SHOP_STATES])))
    .orderBy(asc(branches.createdAt))
    .limit(1);
  if (!row) return null;

  const [hourRows, catalog] = await Promise.all([
    db.select().from(openingHours).where(eq(openingHours.businessId, businessId)),
    db
      .select({
        vehicleId: vehicles.id,
        registrationNumber: vehicles.registrationNumber,
        typeName: vehicleTypes.name,
        brand: vehicles.brand,
        model: vehicles.model,
        hourlyPricePaise: vehicles.hourlyPricePaise,
        dayPricePaise: vehicles.dayPricePaise,
        reservationFeePaise: vehicles.reservationFeePaise,
        depositKind: vehicles.depositKind,
        securityDepositPaise: vehicles.securityDepositPaise,
        depositDocument: vehicles.depositDocument,
        minDurationHours: vehicles.minDurationHours,
      })
      .from(vehicles)
      .innerJoin(vehicleTypes, eq(vehicleTypes.id, vehicles.vehicleTypeId))
      .where(and(eq(vehicles.businessId, businessId), eq(vehicles.status, "ACTIVE"), eq(vehicleTypes.isEnabled, true))),
  ]);

  // First photo of each vehicle, so a model that is fully taken still shows one.
  const photoRows = catalog.length
    ? await db
        .select({ vehicleId: vehiclePhotos.vehicleId, storageKey: vehiclePhotos.storageKey })
        .from(vehiclePhotos)
        .where(sql`${vehiclePhotos.vehicleId} = ANY(${sql.param(catalog.map((v) => v.vehicleId))}::uuid[])`)
        .orderBy(asc(vehiclePhotos.position))
    : [];
  const firstPhoto = new Map<string, string>();
  for (const p of photoRows) if (!firstPhoto.has(p.vehicleId)) firstPhoto.set(p.vehicleId, p.storageKey);

  const hours: DayHours[] = hourRows.map((h) => ({
    weekday: h.weekday as DayHours["weekday"],
    openMinute: h.openMinute,
    closeMinute: h.closeMinute,
  }));

  return {
    ...row,
    hours,
    catalog: catalog satisfies CatalogVehicle[],
    firstPhoto,
    directions: directionsUrl({ ...row.branch, city: row.city.name }),
  };
}

/**
 * Every shop customers can book in a city, for the Shops list (D-69): name, area, opening hours, the
 * "Open for bookings" switch, how many vehicles it lists and its lowest hourly price. Two queries, whatever
 * the number of shops (D-58). Shops with no listed vehicle are left out: there is nothing to book there.
 */
export async function listShops(db: Db, cityId: string) {
  const rows = await db
    .select({
      id: businesses.id,
      name: businesses.name,
      area: branches.area,
      latitude: branches.latitude,
      longitude: branches.longitude,
      closedUntil: businessSettings.closedUntil,
      vehicles: count(vehicles.id),
      fromHourlyPaise: min(vehicles.hourlyPricePaise),
    })
    .from(businesses)
    .innerJoin(businessSettings, eq(businessSettings.businessId, businesses.id))
    .innerJoin(branches, eq(branches.businessId, businesses.id))
    .innerJoin(vehicles, and(eq(vehicles.businessId, businesses.id), eq(vehicles.status, "ACTIVE")))
    .innerJoin(vehicleTypes, and(eq(vehicleTypes.id, vehicles.vehicleTypeId), eq(vehicleTypes.isEnabled, true)))
    .where(and(eq(branches.cityId, cityId), inArray(businesses.status, [...LISTED_SHOP_STATES])))
    .groupBy(businesses.id, businesses.name, branches.id, businessSettings.closedUntil)
    .orderBy(asc(businesses.name));
  if (rows.length === 0) return [];

  const hourRows = await db
    .select()
    .from(openingHours)
    .where(sql`${openingHours.businessId} = ANY(${sql.param(rows.map((r) => r.id))}::uuid[])`);
  const hours = Map.groupBy(hourRows, (h) => h.businessId);
  return rows.map(({ latitude, longitude, ...r }) => ({
    ...r,
    location: shopLocation(latitude, longitude),
    fromHourlyPaise: Number(r.fromHourlyPaise),
    hours: (hours.get(r.id) ?? []).map(
      (h): DayHours => ({ weekday: h.weekday as DayHours["weekday"], openMinute: h.openMinute, closeMinute: h.closeMinute }),
    ),
  }));
}

export type ShowcaseModel = {
  /** One vehicle of the model: tapping the card opens its page. */
  vehicleId: string;
  brand: string;
  model: string;
  typeName: string;
  hourlyPricePaise: number;
  photoKey: string | null;
};

/**
 * The home page's swipe rows (D-70): for each shop, its models (one card per model, as in search, D-43),
 * cheapest first, at most `perShop`. Two queries for all the shops together (D-58).
 */
export async function shopShowcase(db: Db, shopIds: string[], perShop: number): Promise<Map<string, ShowcaseModel[]>> {
  const out = new Map<string, ShowcaseModel[]>();
  if (shopIds.length === 0) return out;
  const rows = await db
    .select({
      businessId: vehicles.businessId,
      vehicleId: vehicles.id,
      registrationNumber: vehicles.registrationNumber,
      typeName: vehicleTypes.name,
      brand: vehicles.brand,
      model: vehicles.model,
      hourlyPricePaise: vehicles.hourlyPricePaise,
      dayPricePaise: vehicles.dayPricePaise,
      reservationFeePaise: vehicles.reservationFeePaise,
      depositKind: vehicles.depositKind,
      securityDepositPaise: vehicles.securityDepositPaise,
      depositDocument: vehicles.depositDocument,
    })
    .from(vehicles)
    .innerJoin(vehicleTypes, eq(vehicleTypes.id, vehicles.vehicleTypeId))
    .where(
      and(
        sql`${vehicles.businessId} = ANY(${sql.param(shopIds)}::uuid[])`,
        eq(vehicles.status, "ACTIVE"),
        eq(vehicleTypes.isEnabled, true),
      ),
    )
    .orderBy(asc(vehicles.hourlyPricePaise), asc(vehicles.brand), asc(vehicles.model));

  const picked: (typeof rows)[number][] = [];
  for (const [, shopRows] of Map.groupBy(rows, (r) => r.businessId)) {
    const seen = new Set<string>();
    for (const r of shopRows) {
      const key = modelKey(r);
      if (seen.has(key)) continue;
      seen.add(key);
      picked.push(r);
      if (seen.size >= perShop) break;
    }
  }
  const photoRows = picked.length
    ? await db
        .select({ vehicleId: vehiclePhotos.vehicleId, storageKey: vehiclePhotos.storageKey })
        .from(vehiclePhotos)
        .where(sql`${vehiclePhotos.vehicleId} = ANY(${sql.param(rows.map((r) => r.vehicleId))}::uuid[])`)
        .orderBy(asc(vehiclePhotos.position))
    : [];
  // A model's card takes the first photo found among its vehicles.
  const photoByVehicle = new Map<string, string>();
  for (const p of photoRows) if (!photoByVehicle.has(p.vehicleId)) photoByVehicle.set(p.vehicleId, p.storageKey);
  const photoByModel = new Map<string, string>();
  for (const r of rows) {
    const k = `${r.businessId}|${modelKey(r)}`;
    const photo = photoByVehicle.get(r.vehicleId);
    if (photo && !photoByModel.has(k)) photoByModel.set(k, photo);
  }

  for (const r of picked) {
    const list = out.get(r.businessId) ?? [];
    list.push({
      vehicleId: r.vehicleId,
      brand: r.brand,
      model: r.model,
      typeName: r.typeName,
      hourlyPricePaise: r.hourlyPricePaise,
      photoKey: photoByModel.get(`${r.businessId}|${modelKey(r)}`) ?? null,
    });
    out.set(r.businessId, list);
  }
  return out;
}
