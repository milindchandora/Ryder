/**
 * D-64: give a waiting customer another vehicle. When the booked vehicle isn't back (the previous customer is late)
 * or can't go out, staff may move a CONFIRMED booking, before pickup, to another of the shop's vehicles that is free
 * for the rest of the booking. Rent is recalculated with the new vehicle's prices for the same booked time: same
 * prices, nothing changes; a dearer one is paid for at the shop, a cheaper one lowers the balance. Every change
 * needs both the staff member (or owner) and the customer to agree. The reservation fee already paid stays as it is.
 * Callers check permission (`booking.handle`) first; every function also checks the booking belongs to the shop.
 */
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { blocks, bookingEvents, bookings, businesses, vehicleOccupancy, vehicles } from "@/server/db/schema";
import { formatIstDateTime, formatIstTime } from "@/lib/time";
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

/** A vehicle of the shop that can't be given, and why (shown to staff so "nothing free" is never a mystery). */
export type SwapNotOffered = { vehicleId: string; brand: string; model: string; registrationNumber: string; reason: string };

export type SwapChoices = {
  /** Why the booking can't take another vehicle (not confirmed, or its time is over), or null. */
  closed: string | null;
  options: SwapOption[];
  notOffered: SwapNotOffered[];
};

const STATUS_REASON: Record<string, string> = {
  MAINTENANCE: "under maintenance",
  INACTIVE: "switched off",
  SUSPENDED: "suspended by RYDER",
};

/**
 * The shop's other vehicles: the ones free for the rest of this booking (with the rent each would cost, closest
 * rent first) and the ones that aren't, each with its reason. A shop has at most a few dozen vehicles (plan limit),
 * so they are read whole and sorted out here.
 */
export async function swapChoices(db: DbOrTx, businessId: string, bookingId: string, now: Date): Promise<SwapChoices> {
  const [b] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.businessId, businessId)))
    .limit(1);
  if (!b) return { closed: "Booking not found.", options: [], notOffered: [] };
  if (b.status !== "CONFIRMED") return { closed: "Only a confirmed booking that isn't picked up yet can get another vehicle.", options: [], notOffered: [] };
  if (b.endAt <= now) return { closed: "This booking's time is over, so it can't get another vehicle.", options: [], notOffered: [] };

  const range = rangeSql(neededFrom(b.startAt, now), occupiedUntil(b.endAt, b.bufferMin));
  const shopVehicles = await db
    .select()
    .from(vehicles)
    .where(and(eq(vehicles.businessId, businessId), ne(vehicles.id, b.vehicleId)))
    .orderBy(asc(vehicles.brand), asc(vehicles.model), asc(vehicles.registrationNumber));
  if (shopVehicles.length === 0) return { closed: null, options: [], notOffered: [] };
  const ids = shopVehicles.map((v) => v.id);

  const [conflicts, out] = await Promise.all([
    // What occupies each vehicle during the time needed: another booking (with its own times) or a block.
    db
      .select({
        vehicleId: vehicleOccupancy.vehicleId,
        bookingStart: bookings.startAt,
        bookingEnd: bookings.endAt,
        blockStart: blocks.startAt,
        blockEnd: blocks.endAt,
      })
      .from(vehicleOccupancy)
      .leftJoin(bookings, eq(bookings.id, vehicleOccupancy.bookingId))
      .leftJoin(blocks, eq(blocks.id, vehicleOccupancy.blockId))
      .where(and(inArray(vehicleOccupancy.vehicleId, ids), liveOccupancy(now), sql`${vehicleOccupancy.occupiedRange} && ${range}`)),
    // Still out with someone else (late): free on paper, but not at the shop.
    db.select({ vehicleId: bookings.vehicleId, endAt: bookings.endAt }).from(bookings).where(and(inArray(bookings.vehicleId, ids), eq(bookings.status, "ACTIVE"))),
  ]);
  const conflictOf = new Map(conflicts.map((c) => [c.vehicleId, c]));
  const outOf = new Map(out.map((o) => [o.vehicleId, o]));
  const when = (a: Date, z: Date) => `${formatIstDateTime(a)}–${formatIstTime(z)}`;

  const options: SwapOption[] = [];
  const notOffered: SwapNotOffered[] = [];
  for (const v of shopVehicles) {
    const no = (reason: string) => notOffered.push({ vehicleId: v.id, brand: v.brand, model: v.model, registrationNumber: v.registrationNumber, reason });
    const rentPaise = rentForMinutes(b.minutes, v);
    const c = conflictOf.get(v.id);
    const o = outOf.get(v.id);
    if (v.status !== "ACTIVE") no(STATUS_REASON[v.status] ?? "not available");
    else if (o) no(`still out with another customer (due back ${formatIstTime(o.endAt)})`);
    else if (c?.bookingStart && c.bookingEnd) no(`booked ${when(c.bookingStart, c.bookingEnd)}, plus the 30-minute gap`);
    else if (c?.blockStart && c.blockEnd) no(`blocked ${when(c.blockStart, c.blockEnd)}`);
    else if (c) no("busy at this time");
    // The rent may never fall below the reservation fee already paid (D-06).
    else if (rentPaise < b.reservationFeePaise) no("its rent for this booking would be less than the reservation fee already paid");
    else
      options.push({ vehicleId: v.id, brand: v.brand, model: v.model, registrationNumber: v.registrationNumber, rentPaise, differencePaise: rentPaise - b.rentPaise });
  }
  options.sort((x, y) => Math.abs(x.differencePaise) - Math.abs(y.differencePaise));
  return { closed: null, options, notOffered };
}

/** The shop's other vehicles that are free for the rest of this booking, with the rent each would cost. */
export async function swapOptions(db: DbOrTx, businessId: string, bookingId: string, now: Date): Promise<SwapOption[]> {
  return (await swapChoices(db, businessId, bookingId, now)).options;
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
  /** Every change needs both to agree (owner rule): the staff member or owner doing it, and the customer. */
  input: { vehicleId: string; customerAgreed: boolean; staffAgreed: boolean },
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
      if (!input.staffAgreed || !input.customerAgreed) {
        return { ok: false, error: "Tick that you and the customer both agree to this vehicle and its rent." };
      }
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
          `rent ${b.rentPaise / 100} → ${rent / 100} rupees; staff and customer agreed`,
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
