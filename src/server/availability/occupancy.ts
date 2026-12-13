/**
 * Holds, blocks and availability queries on top of the vehicle_occupancy table.
 * The exclusion constraint is the final word on overlaps; these functions never retry silently (§17).
 */
import { lockAt } from "@/server/domain/subscription/stages";
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Db } from "@/server/db";
import {
  blocks,
  bookingEvents,
  bookings,
  businessSettings,
  businesses,
  openingHours,
  vehicleOccupancy,
  vehicles,
  type BlockReason,
} from "@/server/db/schema";
import { HOLD_MINUTES, assertTransition } from "@/server/domain/booking/lifecycle";
import { checkBookingRequest, occupiedUntil, REJECTION_MESSAGE, type BookingRejection } from "@/server/domain/availability/rules";
import { rentForMinutes } from "@/server/domain/pricing/rent";
import type { DayHours } from "@/server/domain/shop/opening-hours";
import { isQuarterHour, type Clock } from "@/lib/time";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** SQL for the half-open range [start, end). */
export const rangeSql = (start: Date, end: Date) =>
  sql`tstzrange(${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz, '[)')`;

function isExclusionViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23P01" || err?.cause?.code === "23P01";
}

/**
 * Occupancy rows that really hold time at `now`: active, and not a hold whose 5 minutes are over.
 * (Stale holds stay `is_active` until something expires them; they must never block anyone.)
 */
export const liveOccupancy = (now: Date) =>
  and(
    eq(vehicleOccupancy.isActive, true),
    or(isNull(vehicleOccupancy.holdExpiresAt), gt(vehicleOccupancy.holdExpiresAt, now)),
  );

/** §17: expire this vehicle's stale holds (HOLD → EXPIRED) and free their time. */
async function expireStaleHolds(tx: Tx, vehicleId: string, now: Date): Promise<void> {
  const stale = await tx
    .update(vehicleOccupancy)
    .set({ isActive: false })
    .where(
      and(
        eq(vehicleOccupancy.vehicleId, vehicleId),
        eq(vehicleOccupancy.isActive, true),
        lte(vehicleOccupancy.holdExpiresAt, now),
      ),
    )
    .returning({ bookingId: vehicleOccupancy.bookingId });
  const ids = stale.map((s) => s.bookingId).filter((id): id is string => !!id);
  if (ids.length === 0) return;
  const expired = await tx
    .update(bookings)
    .set({ status: "EXPIRED", updatedAt: now })
    .where(and(inArray(bookings.id, ids), eq(bookings.status, "HOLD")))
    .returning({ id: bookings.id });
  assertTransition("HOLD", "EXPIRED");
  if (expired.length) {
    await tx.insert(bookingEvents).values(
      expired.map((b) => ({ bookingId: b.id, fromStatus: "HOLD" as const, toStatus: "EXPIRED" as const, reason: "Hold expired (5 minutes)" })),
    );
  }
}

async function loadBookingContext(db: Db | Tx, vehicleId: string) {
  const [row] = await db
    .select({ vehicle: vehicles, business: businesses, settings: businessSettings })
    .from(vehicles)
    .innerJoin(businesses, eq(businesses.id, vehicles.businessId))
    .innerJoin(businessSettings, eq(businessSettings.businessId, businesses.id))
    .where(eq(vehicles.id, vehicleId))
    .limit(1);
  if (!row) return null;
  const hours = (await db
    .select({ weekday: openingHours.weekday, openMinute: openingHours.openMinute, closeMinute: openingHours.closeMinute })
    .from(openingHours)
    .where(eq(openingHours.businessId, row.business.id))) as DayHours[];
  return { ...row, hours };
}

// ─── Holds ────────────────────────────────────────────────────────────────────

export type HoldResult =
  | { ok: true; bookingId: string; holdExpiresAt: Date }
  | { ok: false; reason: BookingRejection | "NOT_FOUND" | "SLOT_TAKEN"; error: string };

/**
 * Checkout step 1 (D-10): reserve the vehicle for 5 minutes while the customer pays.
 * All §8.5 rules are re-checked here on the server, prices are copied onto the booking,
 * and the database refuses the hold if anything live overlaps it.
 */
export async function createHold(
  deps: { db: Db; clock: Clock },
  input: { customerId: string; vehicleId: string; start: Date; end: Date },
): Promise<HoldResult> {
  const { db, clock } = deps;
  const now = clock();
  const ctx = await loadBookingContext(db, input.vehicleId);
  if (!ctx) return { ok: false, reason: "NOT_FOUND", error: "Vehicle not found." };
  const { vehicle: v, business: b, settings: s } = ctx;

  const check = checkBookingRequest(now, input.start, input.end, v, {
    status: b.status,
    hours: ctx.hours,
    bookingWindowDays: s.bookingWindowDays,
    lockAt: lockAt(b), // §8.5: nothing may run past the time an unpaid shop locks
    closedUntil: s.closedUntil,
  });
  if (!check.ok) return { ok: false, reason: check.reason, error: REJECTION_MESSAGE[check.reason] };

  const rent = rentForMinutes(check.minutes, v);
  const holdExpiresAt = new Date(now.getTime() + HOLD_MINUTES * 60_000);
  try {
    const bookingId = await db.transaction(async (tx) => {
      await expireStaleHolds(tx, v.id, now);
      const [booking] = await tx
        .insert(bookings)
        .values({
          businessId: b.id,
          vehicleId: v.id,
          customerId: input.customerId,
          status: "HOLD",
          startAt: input.start,
          endAt: input.end,
          minutes: check.minutes,
          holdExpiresAt,
          hourlyPricePaise: v.hourlyPricePaise,
          dayPricePaise: v.dayPricePaise,
          rentPaise: rent,
          reservationFeePaise: v.reservationFeePaise,
          balancePaise: rent - v.reservationFeePaise,
          securityDepositPaise: v.securityDepositPaise,
          depositKind: v.depositKind,
          depositDocument: v.depositDocument,
          acceptMode: s.acceptMode,
          bufferMin: s.bufferMin,
          lateChargePercent: s.lateChargeEnabled ? s.lateChargePercent : null,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: bookings.id });
      await tx.insert(vehicleOccupancy).values({
        vehicleId: v.id,
        kind: "BOOKING",
        bookingId: booking.id,
        occupiedRange: rangeSql(input.start, occupiedUntil(input.end, s.bufferMin)) as unknown as string,
        holdExpiresAt,
      });
      await tx.insert(bookingEvents).values({
        bookingId: booking.id,
        toStatus: "HOLD",
        actorUserId: input.customerId,
        reason: "Checkout started",
        createdAt: now,
      });
      return booking.id;
    });
    return { ok: true, bookingId, holdExpiresAt };
  } catch (e) {
    if (isExclusionViolation(e)) {
      return { ok: false, reason: "SLOT_TAKEN", error: "Sorry, this slot is no longer available." };
    }
    throw e;
  }
}

// ─── Blocks ───────────────────────────────────────────────────────────────────

export type BlockInput = { vehicleId: string; start: Date; end: Date; reason: BlockReason; note: string };

const BLOCK_REASONS: BlockReason[] = ["WALK_IN", "PHONE", "WHATSAPP", "MAINTENANCE", "OTHER"];
const MAX_BLOCK_DAYS = 31;

/**
 * Takes a vehicle off RYDER for a time range (offline booking or maintenance).
 * Times are in 15-minute steps; blocks occupy exactly [start, end) with no buffer (§8).
 * Callers authorize first (block.manage on this shop).
 */
export async function createBlock(
  deps: { db: Db; clock: Clock },
  businessId: string,
  actorUserId: string,
  input: BlockInput,
): Promise<{ ok: true; blockId: string } | { ok: false; error: string }> {
  const { db, clock } = deps;
  const now = clock();
  if (!BLOCK_REASONS.includes(input.reason)) return { ok: false, error: "Choose a reason." };
  if (!isQuarterHour(input.start) || !isQuarterHour(input.end)) {
    return { ok: false, error: "Use times in 15-minute steps, e.g. 10:00 or 10:15." };
  }
  if (input.end.getTime() <= input.start.getTime()) return { ok: false, error: "End must be after start." };
  if (input.end.getTime() <= now.getTime()) return { ok: false, error: "This time has already passed." };
  if (input.end.getTime() - input.start.getTime() > MAX_BLOCK_DAYS * 86_400_000) {
    return { ok: false, error: `A block can be at most ${MAX_BLOCK_DAYS} days. For longer, set the vehicle to Inactive.` };
  }
  const note = input.note.trim().slice(0, 300) || null;

  const [v] = await db
    .select({ id: vehicles.id })
    .from(vehicles)
    .where(and(eq(vehicles.id, input.vehicleId), eq(vehicles.businessId, businessId)))
    .limit(1);
  if (!v) return { ok: false, error: "Vehicle not found." };

  try {
    const blockId = await db.transaction(async (tx) => {
      await expireStaleHolds(tx, v.id, now);
      const [block] = await tx
        .insert(blocks)
        .values({ businessId, vehicleId: v.id, startAt: input.start, endAt: input.end, reason: input.reason, note, createdByUserId: actorUserId, createdAt: now })
        .returning({ id: blocks.id });
      await tx.insert(vehicleOccupancy).values({
        vehicleId: v.id,
        kind: "BLOCK",
        blockId: block.id,
        occupiedRange: rangeSql(input.start, input.end) as unknown as string,
      });
      return block.id;
    });
    return { ok: true, blockId };
  } catch (e) {
    if (isExclusionViolation(e)) {
      return { ok: false, error: "This overlaps a booking or another block for this vehicle." };
    }
    throw e;
  }
}

export async function removeBlock(
  deps: { db: Db; clock: Clock },
  businessId: string,
  actorUserId: string,
  blockId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = deps.clock();
  return deps.db.transaction(async (tx) => {
    const removed = await tx
      .update(blocks)
      .set({ removedAt: now, removedByUserId: actorUserId })
      .where(and(eq(blocks.id, blockId), eq(blocks.businessId, businessId), isNull(blocks.removedAt)))
      .returning({ id: blocks.id });
    if (!removed.length) return { ok: false as const, error: "Block not found." };
    await tx.update(vehicleOccupancy).set({ isActive: false }).where(eq(vehicleOccupancy.blockId, blockId));
    return { ok: true as const };
  });
}

// ─── Reads ────────────────────────────────────────────────────────────────────

export type OccupancyItem = {
  vehicleId: string;
  kind: "BOOKING" | "BLOCK";
  /** Booked/blocked time, without the buffer. */
  startAt: Date;
  endAt: Date;
  /** Includes the booking's buffer. */
  occupiedUntil: Date;
  bookingId: string | null;
  bookingStatus: string | null;
  blockId: string | null;
  blockReason: BlockReason | null;
  note: string | null;
};

/** Everything that live-occupies the shop's vehicles between `from` and `to` (for the calendar). */
export async function listOccupancy(db: Db, businessId: string, from: Date, to: Date, now: Date): Promise<OccupancyItem[]> {
  const rows = await db
    .select({
      vehicleId: vehicleOccupancy.vehicleId,
      kind: vehicleOccupancy.kind,
      occupiedUntil: sql<Date>`upper(${vehicleOccupancy.occupiedRange})`.mapWith(blocks.startAt),
      bookingId: bookings.id,
      bookingStatus: bookings.status,
      bookingStart: bookings.startAt,
      bookingEnd: bookings.endAt,
      blockId: blocks.id,
      blockReason: blocks.reason,
      blockStart: blocks.startAt,
      blockEnd: blocks.endAt,
      note: blocks.note,
    })
    .from(vehicleOccupancy)
    .innerJoin(vehicles, eq(vehicles.id, vehicleOccupancy.vehicleId))
    .leftJoin(bookings, eq(bookings.id, vehicleOccupancy.bookingId))
    .leftJoin(blocks, eq(blocks.id, vehicleOccupancy.blockId))
    .where(
      and(
        eq(vehicles.businessId, businessId),
        liveOccupancy(now),
        sql`${vehicleOccupancy.occupiedRange} && ${rangeSql(from, to)}`,
      ),
    )
    .orderBy(asc(sql`lower(${vehicleOccupancy.occupiedRange})`));

  return rows.map((r) => ({
    vehicleId: r.vehicleId,
    kind: r.kind,
    startAt: (r.bookingStart ?? r.blockStart)!,
    endAt: (r.bookingEnd ?? r.blockEnd)!,
    occupiedUntil: r.occupiedUntil,
    bookingId: r.bookingId,
    bookingStatus: r.bookingStatus,
    blockId: r.blockId,
    blockReason: r.blockReason,
    note: r.note,
  }));
}
