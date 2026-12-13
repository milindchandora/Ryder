/**
 * Owners recharge a month at a time (D-48): a one-time Razorpay order with automatic capture.
 * A MONTH extends `paid_until` (stages.nextPeriod) and makes the shop ACTIVE — which also restores a shop in
 * GRACE or LOCKED (§11: "Subscribing later restores everything"). Only one month may wait in line (D-50).
 * A BOOSTER (D-50) adds extra vehicles from when it's paid until the current month ends; plan and dates stay.
 * Processing is idempotent: the checkout callback and the webhook may both deliver the same payment.
 */
import { and, asc, desc, eq, gt, lte } from "drizzle-orm";
import { formatIstDate } from "@/lib/time";
import { businesses, plans, subscriptionPayments, type Business } from "@/server/db/schema";
import { daysUntil, nextPeriod } from "@/server/domain/subscription/stages";
import { monthWaitingError, quoteSubscription, type PlanTerms, type Quote } from "@/server/domain/subscription/quote";
import { boosterRatePaise, quoteBooster, type BoosterQuote } from "@/server/domain/subscription/booster";
import { planTooSmallError } from "@/server/domain/subscription/limits";
import type { BookingDeps } from "@/server/bookings/core";
import { countActiveVehicles } from "./limits";
import { markCancellationFeesPaid, owedCancellationFees, type OwedFees } from "./cancellation-fees";

type Fail = { ok: false; error: string };

/** Shops that may pay. Pending, rejected and suspended shops can't (approval/suspension is the admin's call). */
const CAN_PAY = ["TRIAL", "ACTIVE", "GRACE", "LOCKED"] as const;

export async function listActivePlans(db: BookingDeps["db"]) {
  return db.select().from(plans).where(eq(plans.isActive, true)).orderBy(asc(plans.maxVehicles));
}

type Db = BookingDeps["db"];

/** Start of a paid month that hasn't begun yet, if any (D-50: only one may wait in line). */
export async function monthWaiting(db: Db, businessId: string, now: Date): Promise<Date | null> {
  const [p] = await db
    .select({ start: subscriptionPayments.periodStart })
    .from(subscriptionPayments)
    .where(
      and(
        eq(subscriptionPayments.businessId, businessId),
        eq(subscriptionPayments.status, "PAID"),
        eq(subscriptionPayments.kind, "MONTH"),
        gt(subscriptionPayments.periodStart, now),
      ),
    )
    .orderBy(asc(subscriptionPayments.periodStart))
    .limit(1);
  return p?.start ?? null;
}

/** What recharging `target` would buy now: a 30-day month after the covered time. */
export function quoteForShop(shop: Pick<Business, "trialEndsAt" | "paidUntil">, target: PlanTerms, now: Date): Quote {
  return quoteSubscription({ now, state: shop, target });
}

/** D-50: what a booster costs for this shop now, or null when it can't buy one (no paid month running). */
export type BoosterOffer = {
  planId: string;
  planName: string;
  plan: PlanTerms;
  /** End of the paid month running now: boosters stop here. */
  monthEnd: Date;
  ratePaise: number;
  days: number;
};

export async function boosterOffer(
  db: Db,
  shop: Pick<Business, "id" | "status" | "trialEndsAt">,
  now: Date,
): Promise<BoosterOffer | null> {
  // The free trial already has the largest limit (D-51); grace and locked shops recharge first.
  if (shop.status !== "ACTIVE" || (shop.trialEndsAt && now < shop.trialEndsAt)) return null;
  const [month] = await db
    .select({ end: subscriptionPayments.periodEnd, planId: plans.id, name: plans.name, maxVehicles: plans.maxVehicles, pricePaise: plans.pricePaise })
    .from(subscriptionPayments)
    .innerJoin(plans, eq(plans.id, subscriptionPayments.planId))
    .where(
      and(
        eq(subscriptionPayments.businessId, shop.id),
        eq(subscriptionPayments.status, "PAID"),
        eq(subscriptionPayments.kind, "MONTH"),
        lte(subscriptionPayments.periodStart, now),
        gt(subscriptionPayments.periodEnd, now),
      ),
    )
    .orderBy(desc(plans.maxVehicles))
    .limit(1);
  if (!month?.end) return null;
  const plan = { maxVehicles: month.maxVehicles, pricePaise: month.pricePaise };
  return { planId: month.planId, planName: month.name, plan, monthEnd: month.end, ratePaise: boosterRatePaise(plan), days: Math.max(1, daysUntil(month.end, now)) };
}

export function quoteOffer(offer: BoosterOffer, vehicles: number, now: Date): BoosterQuote {
  return quoteBooster({ now, plan: offer.plan, monthEnd: offer.monthEnd, vehicles });
}

export async function startSubscriptionPayment(
  deps: BookingDeps,
  businessId: string,
  planId: string,
): Promise<
  | { ok: true; orderId: string; amountPaise: number; keyId: string; planName: string; planPaise: number; cancellationFees: OwedFees }
  | Fail
> {
  const [shop] = await deps.db.select().from(businesses).where(eq(businesses.id, businessId)).limit(1);
  if (!shop) return { ok: false, error: "Shop not found." };
  if (!(CAN_PAY as readonly string[]).includes(shop.status)) return { ok: false, error: "This shop can't subscribe right now." };
  const [plan] = await deps.db.select().from(plans).where(and(eq(plans.id, planId), eq(plans.isActive, true))).limit(1);
  if (!plan) return { ok: false, error: "Choose a plan." };
  const tooSmall = planTooSmallError(await countActiveVehicles(deps.db, businessId), plan.maxVehicles);
  if (tooSmall) return { ok: false, error: tooSmall };

  const now = deps.clock();
  const waiting = await monthWaiting(deps.db, businessId, now);
  const blocked = monthWaitingError(waiting, waiting ? formatIstDate(waiting) : "");
  if (blocked) return { ok: false, error: blocked };
  const quote = quoteForShop(shop, plan, now);
  // D-62: cancellation fees the shop owes ride along with the month, on a line of their own.
  const fees = await owedCancellationFees(deps.db, businessId, now);
  const amountPaise = quote.amountPaise + fees.totalPaise;
  const { orderId } = await deps.gateway.createOrder({
    amountPaise,
    receipt: `sub_${businessId.slice(0, 8)}_${deps.clock().getTime()}`,
    notes: { kind: "subscription", payment: quote.kind, businessId, planId },
    capture: "automatic",
  });
  await deps.db.insert(subscriptionPayments).values({
    businessId,
    planId,
    kind: quote.kind,
    amountPaise,
    cancellationFeesPaise: fees.totalPaise,
    razorpayOrderId: orderId,
    createdAt: now,
  });
  return {
    ok: true,
    orderId,
    amountPaise,
    keyId: deps.gateway.keyId,
    planName: plan.name,
    planPaise: quote.amountPaise,
    cancellationFees: fees,
  };
}

/** D-50: an order for `vehicles` extra vehicles until the current month ends. */
export async function startBoosterPayment(
  deps: BookingDeps,
  businessId: string,
  vehicles: number,
): Promise<{ ok: true; orderId: string; amountPaise: number; keyId: string; planName: string } | Fail> {
  const [shop] = await deps.db.select().from(businesses).where(eq(businesses.id, businessId)).limit(1);
  if (!shop) return { ok: false, error: "Shop not found." };
  const now = deps.clock();
  const offer = await boosterOffer(deps.db, shop, now);
  if (!offer) return { ok: false, error: "Extra vehicles can be added while a paid month is running." };
  // One booster at a time is at most the plan's own size: a typo can't charge for hundreds of vehicles.
  if (!Number.isInteger(vehicles) || vehicles < 1 || vehicles > offer.plan.maxVehicles) {
    return { ok: false, error: `Choose between 1 and ${offer.plan.maxVehicles} extra vehicles.` };
  }
  const quote = quoteOffer(offer, vehicles, now);
  const { orderId } = await deps.gateway.createOrder({
    amountPaise: quote.amountPaise,
    receipt: `boost_${businessId.slice(0, 8)}_${now.getTime()}`,
    notes: { kind: "subscription", payment: "BOOSTER", businessId, vehicles: String(vehicles) },
    capture: "automatic",
  });
  await deps.db.insert(subscriptionPayments).values({
    businessId,
    planId: offer.planId,
    kind: "BOOSTER",
    extraVehicles: vehicles,
    amountPaise: quote.amountPaise,
    razorpayOrderId: orderId,
    // The month it runs to is fixed when ordered; the start is set again when the money arrives.
    periodStart: now,
    periodEnd: quote.end,
    createdAt: now,
  });
  return { ok: true, orderId, amountPaise: quote.amountPaise, keyId: deps.gateway.keyId, planName: `+${vehicles} vehicles` };
}

export type SubscriptionProcessed = "IGNORED" | "FAILED" | "PENDING" | "ALREADY_DONE" | "PAID";

/** Applies a Razorpay payment to its subscription order (from the checkout callback or the webhook). */
export async function processSubscriptionPayment(deps: BookingDeps, razorpayPaymentId: string): Promise<SubscriptionProcessed> {
  let gp = await deps.gateway.fetchPayment(razorpayPaymentId);
  if (!gp.orderId) return "IGNORED";
  const [known] = await deps.db.select().from(subscriptionPayments).where(eq(subscriptionPayments.razorpayOrderId, gp.orderId)).limit(1);
  if (!known) return "IGNORED";
  if (known.status === "PAID") return "ALREADY_DONE";

  if (gp.status === "failed") {
    await deps.db
      .update(subscriptionPayments)
      .set({ status: "FAILED" })
      .where(and(eq(subscriptionPayments.id, known.id), eq(subscriptionPayments.status, "CREATED")));
    return "FAILED";
  }
  if (gp.amountPaise !== known.amountPaise) return "IGNORED";
  // Automatic capture normally finishes within seconds; if it's still only authorized, take it now.
  if (gp.status === "authorized") {
    await deps.gateway.capture(gp.id, gp.amountPaise);
    gp = { ...gp, status: "captured" };
  }
  if (gp.status !== "captured") return "PENDING";

  const now = deps.clock();
  return deps.db.transaction(async (tx) => {
    const [p] = await tx.select().from(subscriptionPayments).where(eq(subscriptionPayments.id, known.id)).for("update");
    if (p.status === "PAID") return "ALREADY_DONE" as const;
    const [shop] = await tx.select().from(businesses).where(eq(businesses.id, p.businessId)).for("update");
    const markPaid = (start: Date, end: Date) =>
      tx
        .update(subscriptionPayments)
        .set({ status: "PAID", razorpayPaymentId: gp.id, paidAt: now, periodStart: start, periodEnd: end })
        .where(eq(subscriptionPayments.id, p.id));

    if (p.kind === "BOOSTER") {
      // Extra vehicles from now until the month it was bought for ends; plan, dates and status stay.
      const end = p.periodEnd!;
      await markPaid(now < end ? now : end, end);
      return "PAID" as const;
    }
    if (p.kind === "UPGRADE") {
      // Only orders made before D-50 replaced upgrades (D-49) can still arrive here.
      const end = shop.paidUntil && shop.paidUntil > now ? shop.paidUntil : now;
      await markPaid(now, end);
      await tx.update(businesses).set({ planId: p.planId }).where(eq(businesses.id, shop.id));
      return "PAID" as const;
    }

    const period = nextPeriod(shop, now);
    await markPaid(period.start, period.end);
    // D-62: the cancellation fees this order included (those noted before it was made) are now paid.
    if (p.cancellationFeesPaise > 0) await markCancellationFeesPaid(tx, shop.id, p.id, p.createdAt, now);
    // A payment counts even if it arrives late; only an admin decision (suspend/reject) keeps the status.
    const restore = (CAN_PAY as readonly string[]).includes(shop.status);
    await tx
      .update(businesses)
      .set({ planId: p.planId, paidUntil: period.end, ...(restore ? { status: "ACTIVE" as const } : {}) })
      .where(eq(businesses.id, shop.id));
    return "PAID" as const;
  });
}

/** The shop's paid payments, newest first (for the subscription page). */
export async function listSubscriptionPayments(db: BookingDeps["db"], businessId: string) {
  return db
    .select({
      id: subscriptionPayments.id,
      kind: subscriptionPayments.kind,
      extraVehicles: subscriptionPayments.extraVehicles,
      planName: plans.name,
      amountPaise: subscriptionPayments.amountPaise,
      paidAt: subscriptionPayments.paidAt,
      periodStart: subscriptionPayments.periodStart,
      periodEnd: subscriptionPayments.periodEnd,
      cancellationFeesPaise: subscriptionPayments.cancellationFeesPaise,
    })
    .from(subscriptionPayments)
    .innerJoin(plans, eq(plans.id, subscriptionPayments.planId))
    .where(and(eq(subscriptionPayments.businessId, businessId), eq(subscriptionPayments.status, "PAID")))
    .orderBy(desc(subscriptionPayments.paidAt));
}
