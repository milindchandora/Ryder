"use server";

import { refresh } from "next/cache";
import { db } from "@/server/db";
import { authorizeShop } from "@/server/auth/dal";
import type { FormState } from "@/components/action-form";
import { closeShop, reopenShop } from "@/server/shops/closing";
import { formatIstDateTime, systemClock } from "@/lib/time";

// D-41. authorizeShop("shop.closeForAWhile"): owner, staff and admin of this shop; shop must be editable.

export async function closeShopAction(businessId: string): Promise<FormState> {
  const auth = await authorizeShop(businessId, "shop.closeForAWhile");
  if (!auth.ok) return { error: auth.error };
  const r = await closeShop(db, businessId, auth.user.id, systemClock());
  refresh();
  return { ok: true, message: `Closed for new bookings until ${formatIstDateTime(r.until)}.` };
}

export async function reopenShopAction(businessId: string): Promise<FormState> {
  const auth = await authorizeShop(businessId, "shop.closeForAWhile");
  if (!auth.ok) return { error: auth.error };
  await reopenShop(db, businessId, systemClock());
  refresh();
  return { ok: true, message: "Open for bookings again." };
}
