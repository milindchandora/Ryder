/**
 * What a customer sees about one shop on its page (D-67): the shop, its opening hours and every listed vehicle.
 * Only shops customers can book (§8.5) and their ACTIVE vehicles. Availability is NOT decided here: the page
 * asks the search for the chosen times, so the answer is always fresh (D-29).
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/server/db";
import { branches, businessSettings, businesses, cities, openingHours, vehiclePhotos, vehicleTypes, vehicles } from "@/server/db/schema";
import { directionsUrl } from "@/server/domain/shop/maps";
import type { DayHours } from "@/server/domain/shop/opening-hours";
import type { CatalogVehicle } from "@/server/domain/availability/shop-models";

const LISTED_SHOP_STATES = ["TRIAL", "ACTIVE", "GRACE"] as const;

export async function getShopListing(db: Db, businessId: string) {
  const [row] = await db
    .select({
      shop: { id: businesses.id, name: businesses.name, description: businesses.description, phone: businesses.contactPhone },
      branch: { address: branches.address, area: branches.area, mapsUrl: branches.mapsUrl },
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
