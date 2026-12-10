/**
 * What a customer sees about one vehicle and its shop on the vehicle details page (§14).
 * Only listed vehicles: ACTIVE, in a shop customers can book (§8.5). Availability is NOT decided here —
 * the page asks the search for the chosen times, so the answer is always fresh (D-29).
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/server/db";
import {
  branches,
  businessSettings,
  businesses,
  cities,
  openingHours,
  vehiclePhotos,
  vehicleTypes,
  vehicles,
} from "@/server/db/schema";
import { directionsUrl } from "@/server/domain/shop/maps";
import { describeLateCharge } from "@/server/domain/pricing/late";
import type { DayHours } from "@/server/domain/shop/opening-hours";

const LISTED_SHOP_STATES = ["TRIAL", "ACTIVE", "GRACE"] as const;

export async function getVehicleListing(db: Db, vehicleId: string) {
  const [row] = await db
    .select({
      vehicle: vehicles,
      typeName: vehicleTypes.name,
      shop: { id: businesses.id, name: businesses.name, description: businesses.description },
      branch: { address: branches.address, area: branches.area, mapsUrl: branches.mapsUrl },
      city: cities.name,
      settings: {
        lateChargeEnabled: businessSettings.lateChargeEnabled,
        lateChargePercent: businessSettings.lateChargePercent,
        acceptMode: businessSettings.acceptMode,
        acceptTimeoutMin: businessSettings.acceptTimeoutMin,
      },
    })
    .from(vehicles)
    .innerJoin(vehicleTypes, eq(vehicleTypes.id, vehicles.vehicleTypeId))
    .innerJoin(businesses, eq(businesses.id, vehicles.businessId))
    .innerJoin(businessSettings, eq(businessSettings.businessId, businesses.id))
    .innerJoin(branches, eq(branches.id, vehicles.branchId))
    .innerJoin(cities, eq(cities.id, branches.cityId))
    .where(
      and(
        eq(vehicles.id, vehicleId),
        eq(vehicles.status, "ACTIVE"),
        eq(vehicleTypes.isEnabled, true),
        inArray(businesses.status, [...LISTED_SHOP_STATES]),
      ),
    )
    .limit(1);
  if (!row) return null;

  const [photos, hourRows] = await Promise.all([
    db
      .select({ storageKey: vehiclePhotos.storageKey })
      .from(vehiclePhotos)
      .where(eq(vehiclePhotos.vehicleId, vehicleId))
      .orderBy(asc(vehiclePhotos.position)),
    db.select().from(openingHours).where(eq(openingHours.businessId, row.shop.id)),
  ]);
  const hours: DayHours[] = hourRows.map((h) => ({
    weekday: h.weekday as DayHours["weekday"],
    openMinute: h.openMinute,
    closeMinute: h.closeMinute,
  }));

  return {
    ...row,
    photos: photos.map((p) => p.storageKey),
    hours,
    directions: directionsUrl({ ...row.branch, city: row.city }),
    lateRule: row.settings.lateChargeEnabled
      ? describeLateCharge(row.vehicle.hourlyPricePaise, row.settings.lateChargePercent)
      : null,
  };
}
