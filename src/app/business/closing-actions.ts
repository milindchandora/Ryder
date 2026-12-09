"use server";

import { refresh } from "next/cache";
import { db } from "@/server/db";
import { authorizeShop } from "@/server/auth/dal";
import type { FormState } from "@/components/action-form";
import { closeShopForAWhile, reopenShop } from "@/server/shops/closing";
import { formatIstTime, systemClock } from "@/lib/time";

// D-41. authorizeShop("shop.closeForAWhile"): owner, staff and admin of this shop; shop must be editable.

export async function closeShopAction(businessId: string, option: string): Promise<FormState> {
  const auth = await authorizeShop(businessId, "shop.closeForAWhile");
  if (!auth.ok) return { error: auth.error };
  const r = await closeShopForAWhile(db, businessId, auth.user.id, option, systemClock());
  if (!r.ok) return { error: r.error };
  refresh();
  return { ok: true, message: `Closed until ${formatIstTime(r.until)}.` };
}

export async function reopenShopAction(businessId: string): Promise<FormState> {
  const auth = await authorizeShop(businessId, "shop.closeForAWhile");
  if (!auth.ok) return { error: auth.error };
  await reopenShop(db, businessId, systemClock());
  refresh();
  return { ok: true, message: "Open again." };
}
