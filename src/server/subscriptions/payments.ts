/**
 * Owners pay for their plan a month at a time (D-48): a one-time Razorpay order with automatic capture.
 * Paying extends `paid_until` (stages.nextPeriod) and makes the shop ACTIVE — which also restores a shop in
 * GRACE or LOCKED (§11: "Subscribing later restores everything"). Processing is idempotent: the checkout
 * callback and the webhook may both deliver the same payment.
 */
import { and, asc, desc, eq } from "drizzle-orm";
import { businesses, plans, subscriptionPayments } from "@/server/db/schema";
import { nextPeriod } from "@/server/domain/subscription/stages";
import { planTooSmallError } from "@/server/domain/subscription/limits";
import type { BookingDeps } from "@/server/bookings/core";
import { countActiveVehicles } from "./limits";

type Fail = { ok: false; error: string };

/** Shops that may pay. Pending, rejected and suspended shops can't (approval/suspension is the admin's call). */
const CAN_PAY = ["TRIAL", "ACTIVE", "GRACE", "LOCKED"] as const;

export async function listActivePlans(db: BookingDeps["db"]) {
  return db.select().from(plans).where(eq(plans.isActive, true)).orderBy(asc(plans.maxVehicles));
}

export async function startSubscriptionPayment(
  deps: BookingDeps,
  businessId: string,
  planId: string,
): Promise<{ ok: true; orderId: string; amountPaise: number; keyId: string; planName: string } | Fail> {
  const [shop] = await deps.db.select({ status: businesses.status }).from(businesses).where(eq(businesses.id, businessId)).limit(1);
  if (!shop) return { ok: false, error: "Shop not found." };
  if (!(CAN_PAY as readonly string[]).includes(shop.status)) return { ok: false, error: "This shop can't subscribe right now." };
  const [plan] = await deps.db.select().from(plans).where(and(eq(plans.id, planId), eq(plans.isActive, true))).limit(1);
  if (!plan) return { ok: false, error: "Choose a plan." };
  const tooSmall = planTooSmallError(await countActiveVehicles(deps.db, businessId), plan.maxVehicles);
  if (tooSmall) return { ok: false, error: tooSmall };

  const { orderId } = await deps.gateway.createOrder({
    amountPaise: plan.pricePaise,
    receipt: `sub_${businessId.slice(0, 8)}_${deps.clock().getTime()}`,
    notes: { kind: "subscription", businessId, planId },
    capture: "automatic",
  });
  await deps.db.insert(subscriptionPayments).values({
    businessId,
    planId,
    amountPaise: plan.pricePaise,
    razorpayOrderId: orderId,
    createdAt: deps.clock(),
  });
  return { ok: true, orderId, amountPaise: plan.pricePaise, keyId: deps.gateway.keyId, planName: plan.name };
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
    const period = nextPeriod(shop, now);
    await tx
      .update(subscriptionPayments)
      .set({ status: "PAID", razorpayPaymentId: gp.id, paidAt: now, periodStart: period.start, periodEnd: period.end })
      .where(eq(subscriptionPayments.id, p.id));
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
      planName: plans.name,
      amountPaise: subscriptionPayments.amountPaise,
      paidAt: subscriptionPayments.paidAt,
      periodStart: subscriptionPayments.periodStart,
      periodEnd: subscriptionPayments.periodEnd,
    })
    .from(subscriptionPayments)
    .innerJoin(plans, eq(plans.id, subscriptionPayments.planId))
    .where(and(eq(subscriptionPayments.businessId, businessId), eq(subscriptionPayments.status, "PAID")))
    .orderBy(desc(subscriptionPayments.paidAt));
}
