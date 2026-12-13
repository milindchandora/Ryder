"use server";

import { refresh } from "next/cache";
import { db } from "@/server/db";
import { getCurrentUser } from "@/server/auth/dal";
import type { FormState } from "@/components/action-form";
import { approveShop, rejectShop, setAcceptMode, type Result } from "@/server/shops/shops";
import type { AcceptMode } from "@/server/db/schema";
import { systemClock } from "@/lib/time";
import { z } from "zod";
import { savePlan } from "@/server/admin/plans";
import { restoreShop, restoreVehicle, suspendShop, suspendVehicle } from "@/server/admin/suspend";
import { bookingDeps } from "@/server/bookings";
import { setPaymentFeeBps } from "@/server/platform/settings";

/** Every admin action: logged in AND admin, checked on the server. */
async function asAdmin(fn: () => Promise<Result>, message: string): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user?.isAdmin) return { error: "Admins only." };
  const result = await fn();
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message };
}

export async function approveShopAction(businessId: string): Promise<FormState> {
  return asAdmin(() => approveShop(db, businessId, systemClock()), "Approved — 30-day trial started.");
}

export async function rejectShopAction(businessId: string): Promise<FormState> {
  return asAdmin(() => rejectShop(db, businessId), "Rejected.");
}

export async function setAcceptModeAction(businessId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  return asAdmin(() => setAcceptMode(db, businessId, String(fd.get("mode")) as AcceptMode), "Saved.");
}

const planForm = z.object({
  name: z.string().max(80),
  maxVehicles: z.coerce.number().int(),
  priceRupees: z.coerce.number().int(),
  isActive: z.enum(["on"]).optional(),
});

/** Add a plan (planId null) or edit one: name, vehicle limit, monthly price in whole rupees, on/off. */
export async function savePlanAction(planId: string | null, _prev: FormState, fd: FormData): Promise<FormState> {
  const parsed = planForm.safeParse({
    name: fd.get("name"),
    maxVehicles: fd.get("maxVehicles"),
    priceRupees: fd.get("priceRupees"),
    isActive: fd.get("isActive") ?? undefined,
  });
  if (!parsed.success) return { error: "Enter a name, a whole number of vehicles and a price in whole rupees." };
  const { name, maxVehicles, priceRupees, isActive } = parsed.data;
  return asAdmin(
    () => savePlan(db, planId, { name, maxVehicles, pricePaise: priceRupees * 100, isActive: isActive === "on" }),
    planId ? "Plan saved." : "Plan added.",
  );
}

/** D-63: Razorpay's fee rate (%, GST included) that the customer's convenience fee covers. 0 = no fee. */
export async function savePaymentFeeAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const pct = z.coerce.number().min(0).max(10).safeParse(fd.get("percent"));
  if (!pct.success || !/^\d{1,2}(\.\d{1,2})?$/.test(String(fd.get("percent")).trim())) {
    return { error: "Enter a percentage between 0 and 10, with at most 2 decimals (e.g. 2.36)." };
  }
  const bps = Math.round(pct.data * 100);
  return asAdmin(async () => {
    await setPaymentFeeBps(db, bps, systemClock());
    return { ok: true };
  }, "Saved. New checkouts use it.");
}

// D-55: suspend or restore a shop or a vehicle. Suspending cancels and refunds its upcoming bookings at once.
const done = (r: Result<{ cancelled: number }>): Result => (r.ok ? { ok: true } : r);

export async function suspendShopAction(businessId: string, reason: string): Promise<FormState> {
  let cancelled = 0;
  const state = await asAdmin(async () => {
    const r = await suspendShop(bookingDeps(), businessId, reason);
    if (r.ok) cancelled = r.cancelled;
    return done(r);
  }, "");
  return state?.ok ? { ok: true, message: `Shop suspended. ${cancelledText(cancelled)}` } : state;
}

export async function restoreShopAction(businessId: string): Promise<FormState> {
  return asAdmin(() => restoreShop(bookingDeps(), businessId), "Shop restored. The owner has been told.");
}

export async function suspendVehicleAction(vehicleId: string, reason: string): Promise<FormState> {
  let cancelled = 0;
  const state = await asAdmin(async () => {
    const r = await suspendVehicle(bookingDeps(), vehicleId, reason);
    if (r.ok) cancelled = r.cancelled;
    return done(r);
  }, "");
  return state?.ok ? { ok: true, message: `Vehicle suspended. ${cancelledText(cancelled)}` } : state;
}

export async function restoreVehicleAction(vehicleId: string): Promise<FormState> {
  return asAdmin(() => restoreVehicle(bookingDeps(), vehicleId), "Vehicle restored as Inactive. The owner can switch it on.");
}

const cancelledText = (n: number) =>
  n === 0 ? "No upcoming bookings to cancel." : `${n} upcoming ${n === 1 ? "booking was" : "bookings were"} cancelled and refunded.`;
