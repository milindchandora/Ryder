/**
 * D-64: give a waiting customer another vehicle. When the booked vehicle isn't back (the previous customer is late)
 * or can't go out, staff may move a CONFIRMED booking, before pickup, to another of the shop's vehicles that is free
 * for the rest of the booking. Rent is recalculated with the new vehicle's prices for the same booked time: same
 * prices, nothing changes; a dearer vehicle only with the customer's agreement (the difference is paid at the shop);
 * a cheaper one lowers the balance. The reservation fee already paid stays as it is.
 * Callers check permission (`booking.handle`) first; every function also checks the booking belongs to the shop.
 */
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { bookingEvents, bookings, businesses, vehicleOccupancy, vehicles } from "@/server/db/schema";
import { SMS } from "@/server/integrations/sms/templates";
import { occupiedUntil } from "@/server/domain/availability/rules";
import { rentForMinutes } from "@/server/domain/pricing/rent";
import { liveOccupancy, rangeSql } from "@/server/availability/occupancy";
import { loadBookingContext, queueSms, type BookingDeps, type DbOrTx, type Outcome } from "./core";

/** The new vehicle is needed from the booked start, or from now if the customer is already waiting past it. */
const neededFrom = (startAt: Date, now: Date) => (now > startAt ? now : startAt);

export type SwapOption = {
  vehicleId: string;
  brand: string;
  model: string;
  registrationNumber: string;
  rentPaise: number;
  /** New rent − current rent: what the customer pays more (or less) at the shop. */
  differencePaise: number;
};

/** The shop's other vehicles that are free for the rest of this booking, with the rent each would cost. */
export async function swapOptions(db: DbOrTx, businessId: string, bookingId: string, now: Date): Promise<SwapOption[]> {
  const [b] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.businessId, businessId)))
    .limit(1);
  if (!b || b.status !== "CONFIRMED" || b.endAt <= now) return [];
  const range = rangeSql(neededFrom(b.startAt, now), occupiedUntil(b.endAt, b.bufferMin));
  const rows = await db
    .select({
      vehicleId: vehicles.id,
      brand: vehicles.brand,
      model: vehicles.model,
      registrationNumber: vehicles.registrationNumber,
      hourlyPricePaise: vehicles.hourlyPricePaise,
      dayPricePaise: vehicles.dayPricePaise,
    })
    .from(vehicles)
    .where(
      and(
        eq(vehicles.businessId, businessId),
        eq(vehicles.status, "ACTIVE"),
        ne(vehicles.id, b.vehicleId),
        sql`NOT EXISTS (SELECT 1 FROM ${vehicleOccupancy} WHERE ${vehicleOccupancy.vehicleId} = ${vehicles.id}
              AND ${vehicleOccupancy.occupiedRange} && ${range} AND ${liveOccupancy(now)})`,
        // Still out with someone else (late): free on paper, but not at the shop.
        sql`NOT EXISTS (SELECT 1 FROM ${bookings} WHERE ${bookings.vehicleId} = ${vehicles.id} AND ${bookings.status} = 'ACTIVE')`,
      ),
    )
    .orderBy(asc(vehicles.brand), asc(vehicles.model), asc(vehicles.registrationNumber));
  return rows
    .map((v) => {
      const rentPaise = rentForMinutes(b.minutes, v);
      return { vehicleId: v.vehicleId, brand: v.brand, model: v.model, registrationNumber: v.registrationNumber, rentPaise, differencePaise: rentPaise - b.rentPaise };
    })
    // The rent may never fall below the reservation fee already paid (D-06).
    .filter((o) => o.rentPaise >= b.reservationFeePaise)
    .sort((x, y) => Math.abs(x.differencePaise) - Math.abs(y.differencePaise));
}

function isExclusionViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23P01" || err?.cause?.code === "23P01";
}

const TAKEN = "That vehicle was just booked for this time. Pick another.";

export async function swapVehicle(
  deps: BookingDeps,
  businessId: string,
  bookingId: string,
  actorUserId: string,
  input: { vehicleId: string; customerAgreed: boolean },
): Promise<Outcome> {
  const now = deps.clock();
  try {
    return await deps.db.transaction(async (tx): Promise<Outcome> => {
      const [b] = await tx
        .select()
        .from(bookings)
        .where(and(eq(bookings.id, bookingId), eq(bookings.businessId, businessId)))
        .for("update");
      if (!b) return { ok: false, error: "Booking not found." };
      if (b.status !== "CONFIRMED") return { ok: false, error: "Only a confirmed booking that isn't picked up yet can get another vehicle." };
      if (b.endAt <= now) return { ok: false, error: "This booking's time is over." };
      if (input.vehicleId === b.vehicleId) return { ok: false, error: "Pick a different vehicle." };
      const [shop] = await tx.select({ status: businesses.status }).from(businesses).where(eq(businesses.id, businessId));
      if (!shop || !["TRIAL", "ACTIVE", "GRACE"].includes(shop.status)) return { ok: false, error: "The shop can't take bookings forward right now." };

      const [v] = await tx
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, input.vehicleId), eq(vehicles.businessId, businessId)))
        .limit(1);
      if (!v) return { ok: false, error: "Vehicle not found." };
      if (v.status !== "ACTIVE") return { ok: false, error: "That vehicle is switched off. Pick another." };
      const [out] = await tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(and(eq(bookings.vehicleId, v.id), eq(bookings.status, "ACTIVE")))
        .limit(1);
      if (out) return { ok: false, error: "That vehicle is still out with another customer. Pick another." };

      const rent = rentForMinutes(b.minutes, v);
      if (rent < b.reservationFeePaise) {
        return { ok: false, error: "That vehicle's rent for this booking would be less than the reservation fee already paid. Pick another." };
      }
      if (rent > b.rentPaise && !input.customerAgreed) {
        return { ok: false, error: "That vehicle costs more. Ask the customer, then tick that they agreed to the new rent." };
      }

      const moved = await tx
        .update(vehicleOccupancy)
        .set({ vehicleId: v.id, occupiedRange: rangeSql(neededFrom(b.startAt, now), occupiedUntil(b.endAt, b.bufferMin)) as unknown as string })
        .where(and(eq(vehicleOccupancy.bookingId, b.id), eq(vehicleOccupancy.isActive, true)))
        .returning({ id: vehicleOccupancy.id });
      if (moved.length !== 1) return { ok: false, error: "This booking can't be changed now." };

      const old = (await loadBookingContext(tx, b.id))!.vehicle;
      await tx
        .update(bookings)
        .set({
          vehicleId: v.id,
          hourlyPricePaise: v.hourlyPricePaise,
          dayPricePaise: v.dayPricePaise,
          rentPaise: rent,
          balancePaise: rent - b.reservationFeePaise,
          securityDepositPaise: v.securityDepositPaise,
          depositKind: v.depositKind,
          depositDocument: v.depositDocument,
          updatedAt: now,
        })
        .where(eq(bookings.id, b.id));
      await tx.insert(bookingEvents).values({
        bookingId: b.id,
        fromStatus: "CONFIRMED",
        toStatus: "CONFIRMED",
        actorUserId,
        reason:
          `Vehicle changed: ${old.brand} ${old.model} (${old.registrationNumber}) → ${v.brand} ${v.model} (${v.registrationNumber}); ` +
          `rent ${b.rentPaise / 100} → ${rent / 100} rupees${rent > b.rentPaise ? ", customer agreed" : ""}`,
        createdAt: now,
      });
      const ctx = (await loadBookingContext(tx, b.id))!;
      await queueSms(tx, ctx.customer.phone, "customerVehicleChanged", SMS.customerVehicleChanged.text(old, ctx.vehicle, ctx.booking, ctx.shop.name), b.id);
      return { ok: true };
    });
  } catch (e) {
    if (isExclusionViolation(e)) return { ok: false, error: TAKEN };
    throw e;
  }
}
