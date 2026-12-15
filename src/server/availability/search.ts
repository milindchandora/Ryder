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
  // Opening hours of the city's shops, read at the same time as the vehicles (D-58).
  const hoursQuery = db
    .select({ businessId: openingHours.businessId, weekday: openingHours.weekday, openMinute: openingHours.openMinute, closeMinute: openingHours.closeMinute })
    .from(openingHours)
    .innerJoin(branches, eq(branches.businessId, openingHours.businessId))
    .where(and(eq(branches.cityId, q.cityId), q.businessId ? eq(openingHours.businessId, q.businessId) : undefined));
  const candidatesQuery = db
    // Only the shop columns used below: reading whole rows for thousands of vehicles was most of the time (scale).
    .select({
      // Only what the rules and the results need: whole vehicle rows (descriptions…) were the slowest part (D-58).
      vehicle: {
        id: vehicles.id,
        registrationNumber: vehicles.registrationNumber,
        brand: vehicles.brand,
        model: vehicles.model,
        status: vehicles.status,
        minDurationHours: vehicles.minDurationHours,
        hourlyPricePaise: vehicles.hourlyPricePaise,
        dayPricePaise: vehicles.dayPricePaise,
        reservationFeePaise: vehicles.reservationFeePaise,
        securityDepositPaise: vehicles.securityDepositPaise,
        depositKind: vehicles.depositKind,
        depositDocument: vehicles.depositDocument,
      },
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
  const [candidates, hourRows] = await Promise.all([candidatesQuery, hoursQuery]);
  if (candidates.length === 0) return [];

  const hoursByShop = new Map<string, DayHours[]>();
  for (const h of hourRows) {
    const list = hoursByShop.get(h.businessId) ?? [];
    list.push({ weekday: h.weekday as DayHours["weekday"], openMinute: h.openMinute, closeMinute: h.closeMinute });
    hoursByShop.set(h.businessId, list);
  }

  // The rules depend on the shop and on the vehicle's status and minimum only: check each such pair once,
  // not each of thousands of vehicles (D-58).
  const verdicts = new Map<string, ReturnType<typeof checkBookingRequest>>();
  const allowed = candidates.flatMap((c) => {
    const key = `${c.business.id}|${c.vehicle.status}|${c.vehicle.minDurationHours}`;
    let r = verdicts.get(key);
    if (!r) {
      r = checkBookingRequest(now, q.start, q.end, c.vehicle, {
        status: c.business.status,
        hours: hoursByShop.get(c.business.id) ?? [],
        bookingWindowDays: c.settings.bookingWindowDays,
        lockAt: lockAt(c.business),
        closedUntil: c.settings.closedUntil,
      });
      verdicts.set(key, r);
    }
    return r.ok ? [{ ...c, minutes: r.minutes }] : [];
  });
  if (allowed.length === 0) return [];

  // The new booking would occupy [start, end + its shop's buffer). Group by buffer so each vehicle is
  // checked against exactly the range it would take. Photos are read at the same time (D-58).
  const byBuffer = Map.groupBy(allowed, (c) => c.settings.bufferMin);
  const [busyRows, photoRows] = await Promise.all([
    Promise.all(
      [...byBuffer].map(([bufferMin, group]) =>
        db
          .selectDistinct({ vehicleId: vehicleOccupancy.vehicleId })
          .from(vehicleOccupancy)
          .where(
            and(
              anyOf(vehicleOccupancy.vehicleId, group.map((c) => c.vehicle.id)),
              liveOccupancy(now),
              sql`${vehicleOccupancy.occupiedRange} && ${rangeSql(q.start, occupiedUntil(q.end, bufferMin))}`,
            ),
          ),
      ),
    ),
    db
      .select({ vehicleId: vehiclePhotos.vehicleId, storageKey: vehiclePhotos.storageKey })
      .from(vehiclePhotos)
      .where(anyOf(vehiclePhotos.vehicleId, allowed.map((c) => c.vehicle.id)))
      .orderBy(asc(vehiclePhotos.position)),
  ]);
  const busy = new Set(busyRows.flat().map((r) => r.vehicleId));
  const free = allowed.filter((c) => !busy.has(c.vehicle.id));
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
