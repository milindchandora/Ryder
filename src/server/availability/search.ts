/**
 * Vehicle search (§8.5): which vehicles can be booked for [start, end)?
 * Rules are checked by the pure `checkBookingRequest`; conflicts by one query on the occupancy table.
 * Results are never cached — availability must always be fresh (D-29).
 */
import { lockAt } from "@/server/domain/subscription/stages";
import { and, asc, eq, inArray, sql, type AnyColumn } from "drizzle-orm";
import type { Db } from "@/server/db";
import {
  branches,
  businessSettings,
  businesses,
  openingHours,
  vehicleOccupancy,
  vehiclePhotos,
  vehicleTypes,
  vehicles,
} from "@/server/db/schema";
import { checkBookingRequest, occupiedUntil } from "@/server/domain/availability/rules";
import { rentForMinutes } from "@/server/domain/pricing/rent";
import { latePerQuarterPaise } from "@/server/domain/pricing/late";
import type { DayHours } from "@/server/domain/shop/opening-hours";
import { liveOccupancy, rangeSql } from "./occupancy";

/** `businessId` narrows the search to one shop (the shop page, D-67). */
export type SearchQuery = { cityId: string; start: Date; end: Date; vehicleTypeId?: string; businessId?: string };

export type SearchResult = {
  vehicleId: string;
  registrationNumber: string;
  brand: string;
  model: string;
  typeName: string;
  businessId: string;
  shopName: string;
  area: string;
  minutes: number;
  rentPaise: number;
  reservationFeePaise: number;
  securityDepositPaise: number;
  depositKind: "MONEY" | "DOCUMENT";
  depositDocument: string | null;
  /** Late charge per started 15 minutes, or null if the shop has it off. */
  latePerQuarterPaise: number | null;
  hourlyPricePaise: number;
  dayPricePaise: number;
  minDurationHours: number;
  /** Storage key of the vehicle's first photo, if it has any. */
  photoKey: string | null;
};

/** `column = ANY($1)` with the ids as one array parameter: thousands of separate parameters were slow to build. */
function anyOf(column: AnyColumn, ids: string[]) {
  return sql`${column} = ANY(${sql.param(ids)}::uuid[])`;
}

export async function searchAvailableVehicles(db: Db, now: Date, q: SearchQuery): Promise<SearchResult[]> {
  const candidates = await db
    // Only the shop columns used below: reading whole rows for thousands of vehicles was most of the time (scale).
    .select({
      vehicle: vehicles,
      business: { id: businesses.id, name: businesses.name, status: businesses.status, trialEndsAt: businesses.trialEndsAt, paidUntil: businesses.paidUntil },
      settings: {
        bufferMin: businessSettings.bufferMin,
        bookingWindowDays: businessSettings.bookingWindowDays,
        closedUntil: businessSettings.closedUntil,
        lateChargeEnabled: businessSettings.lateChargeEnabled,
        lateChargePercent: businessSettings.lateChargePercent,
      },
      area: branches.area,
      typeName: vehicleTypes.name,
    })
    .from(vehicles)
    .innerJoin(businesses, eq(businesses.id, vehicles.businessId))
    .innerJoin(businessSettings, eq(businessSettings.businessId, businesses.id))
    .innerJoin(branches, eq(branches.id, vehicles.branchId))
    .innerJoin(vehicleTypes, eq(vehicleTypes.id, vehicles.vehicleTypeId))
    .where(
      and(
        eq(branches.cityId, q.cityId),
        eq(vehicles.status, "ACTIVE"),
        eq(vehicleTypes.isEnabled, true),
        inArray(businesses.status, ["TRIAL", "ACTIVE", "GRACE"]),
        q.vehicleTypeId ? eq(vehicles.vehicleTypeId, q.vehicleTypeId) : undefined,
        q.businessId ? eq(vehicles.businessId, q.businessId) : undefined,
      ),
    )
    .orderBy(asc(vehicles.hourlyPricePaise));
  if (candidates.length === 0) return [];

  const shopIds = [...new Set(candidates.map((c) => c.business.id))];
  const hourRows = await db.select().from(openingHours).where(inArray(openingHours.businessId, shopIds));
  const hoursByShop = new Map<string, DayHours[]>();
  for (const h of hourRows) {
    const list = hoursByShop.get(h.businessId) ?? [];
    list.push({ weekday: h.weekday as DayHours["weekday"], openMinute: h.openMinute, closeMinute: h.closeMinute });
    hoursByShop.set(h.businessId, list);
  }

  const allowed = candidates.flatMap((c) => {
    const r = checkBookingRequest(now, q.start, q.end, c.vehicle, {
      status: c.business.status,
      hours: hoursByShop.get(c.business.id) ?? [],
      bookingWindowDays: c.settings.bookingWindowDays,
      lockAt: lockAt(c.business),
      closedUntil: c.settings.closedUntil,
    });
    return r.ok ? [{ ...c, minutes: r.minutes }] : [];
  });
  if (allowed.length === 0) return [];

  // The new booking would occupy [start, end + its shop's buffer). Group by buffer so each vehicle is
  // checked against exactly the range it would take.
  const busy = new Set<string>();
  const byBuffer = Map.groupBy(allowed, (c) => c.settings.bufferMin);
  for (const [bufferMin, group] of byBuffer) {
    const rows = await db
      .selectDistinct({ vehicleId: vehicleOccupancy.vehicleId })
      .from(vehicleOccupancy)
      .where(
        and(
          anyOf(vehicleOccupancy.vehicleId, group.map((c) => c.vehicle.id)),
          liveOccupancy(now),
          sql`${vehicleOccupancy.occupiedRange} && ${rangeSql(q.start, occupiedUntil(q.end, bufferMin))}`,
        ),
      );
    for (const r of rows) busy.add(r.vehicleId);
  }

  const free = allowed.filter((c) => !busy.has(c.vehicle.id));
  const photoRows = free.length
    ? await db
        .select({ vehicleId: vehiclePhotos.vehicleId, storageKey: vehiclePhotos.storageKey })
        .from(vehiclePhotos)
        .where(anyOf(vehiclePhotos.vehicleId, free.map((c) => c.vehicle.id)))
        .orderBy(asc(vehiclePhotos.position))
    : [];
  const firstPhoto = new Map<string, string>();
  for (const p of photoRows) if (!firstPhoto.has(p.vehicleId)) firstPhoto.set(p.vehicleId, p.storageKey);

  return free.map((c) => ({
      vehicleId: c.vehicle.id,
      registrationNumber: c.vehicle.registrationNumber,
      brand: c.vehicle.brand,
      model: c.vehicle.model,
      typeName: c.typeName,
      businessId: c.business.id,
      shopName: c.business.name,
      area: c.area,
      minutes: c.minutes,
      rentPaise: rentForMinutes(c.minutes, c.vehicle),
      reservationFeePaise: c.vehicle.reservationFeePaise,
      securityDepositPaise: c.vehicle.securityDepositPaise,
      depositKind: c.vehicle.depositKind,
      depositDocument: c.vehicle.depositDocument,
      latePerQuarterPaise: c.settings.lateChargeEnabled ? latePerQuarterPaise(c.vehicle.hourlyPricePaise, c.settings.lateChargePercent) : null,
      hourlyPricePaise: c.vehicle.hourlyPricePaise,
      dayPricePaise: c.vehicle.dayPricePaise,
      minDurationHours: c.vehicle.minDurationHours,
      photoKey: firstPhoto.get(c.vehicle.id) ?? null,
    }));
}
