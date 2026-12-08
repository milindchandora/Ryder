"use server";

import { refresh } from "next/cache";
import { db } from "@/server/db";
import { getCurrentUser } from "@/server/auth/dal";
import type { FormState } from "@/components/action-form";
import { approveShop, rejectShop, setAcceptMode, type Result } from "@/server/shops/shops";
import type { AcceptMode } from "@/server/db/schema";
import { systemClock } from "@/lib/time";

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
