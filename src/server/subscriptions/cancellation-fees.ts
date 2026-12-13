/**
 * D-62: cancellation fees. When RYDER cancels a booking whose fee was already taken (lock or suspension) and
 * refunds it, Razorpay keeps its own fee on that payment. RYDER pays it at once, notes it here for the shop,
 * and adds what the shop owes to its next monthly plan payment, on a line of its own.
 */
import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";
import { bookings, cancellationFees, users, vehicles } from "@/server/db/schema";
import type { DbOrTx } from "@/server/bookings/core";

export type OwedFees = { count: number; totalPaise: number };

/** What the shop owes now (fees not yet paid with a monthly payment), counting only fees made up to `upTo`. */
export async function owedCancellationFees(db: DbOrTx, businessId: string, upTo?: Date): Promise<OwedFees> {
  const [r] = await db
    .select({ count: sql<number>`count(*)::int`, total: sql<number>`coalesce(sum(${cancellationFees.amountPaise}), 0)::int` })
    .from(cancellationFees)
    .where(
      and(
        eq(cancellationFees.businessId, businessId),
        isNull(cancellationFees.subscriptionPaymentId),
        upTo ? lte(cancellationFees.createdAt, upTo) : undefined,
      ),
    );
  return { count: r.count, totalPaise: r.total };
}

/** Marks the fees a monthly payment included as paid by it (those made up to when its order was made). */
export async function markCancellationFeesPaid(tx: DbOrTx, businessId: string, subscriptionPaymentId: string, upTo: Date, now: Date) {
  await tx
    .update(cancellationFees)
    .set({ subscriptionPaymentId, paidAt: now })
    .where(and(eq(cancellationFees.businessId, businessId), isNull(cancellationFees.subscriptionPaymentId), lte(cancellationFees.createdAt, upTo)));
}

/** The shop's cancellation fees, newest first, with the booking they came from (for the Subscription page). */
export async function listCancellationFees(db: DbOrTx, businessId: string, limit = 100) {
  return db
    .select({
      id: cancellationFees.id,
      amountPaise: cancellationFees.amountPaise,
      createdAt: cancellationFees.createdAt,
      paidAt: cancellationFees.paidAt,
      bookingId: bookings.id,
      startAt: bookings.startAt,
      vehicle: sql<string>`${vehicles.brand} || ' ' || ${vehicles.model}`,
      registrationNumber: vehicles.registrationNumber,
      customerName: users.name,
    })
    .from(cancellationFees)
    .innerJoin(bookings, eq(bookings.id, cancellationFees.bookingId))
    .innerJoin(vehicles, eq(vehicles.id, bookings.vehicleId))
    .innerJoin(users, eq(users.id, bookings.customerId))
    .where(eq(cancellationFees.businessId, businessId))
    .orderBy(desc(cancellationFees.createdAt))
    .limit(limit);
}
