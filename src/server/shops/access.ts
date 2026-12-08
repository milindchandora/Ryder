/**
 * Who is acting on a shop, and may they? Framework-free so it can be tested against the database.
 * The DAL (auth/dal.ts) wraps this for pages and server actions.
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "@/server/db";
import { businessMembers, businesses, type Business } from "@/server/db/schema";
import { can, isShopEditable, type ShopAction, type ShopRole } from "@/server/domain/shop/rules";

export type Actor = { id: string; isAdmin: boolean };

export type ShopAccess = { business: Business; role: ShopRole };

/** The actor's role in the shop, or null if they have none. Admins have the ADMIN role everywhere. */
export async function findShopAccess(db: Db, actor: Actor, businessId: string): Promise<ShopAccess | null> {
  if (!/^[0-9a-f-]{36}$/i.test(businessId)) return null;
  const [business] = await db.select().from(businesses).where(eq(businesses.id, businessId)).limit(1);
  if (!business) return null;
  if (actor.isAdmin) return { business, role: "ADMIN" };
  const [m] = await db
    .select({ role: businessMembers.role })
    .from(businessMembers)
    .where(and(eq(businessMembers.businessId, businessId), eq(businessMembers.userId, actor.id)))
    .limit(1);
  return m ? { business, role: m.role } : null;
}

export type AccessResult =
  | { ok: true; access: ShopAccess }
  | { ok: false; reason: "NO_ACCESS" | "FORBIDDEN" | "NOT_EDITABLE" };

/**
 * Full check for a change: actor belongs to the shop, their role allows the action,
 * and (for changes) the shop's state allows editing.
 */
export async function authorizeShopAction(
  db: Db,
  actor: Actor,
  businessId: string,
  action: ShopAction,
): Promise<AccessResult> {
  const access = await findShopAccess(db, actor, businessId);
  if (!access) return { ok: false, reason: "NO_ACCESS" };
  if (!can(access.role, action)) return { ok: false, reason: "FORBIDDEN" };
  if (action !== "shop.view" && !isShopEditable(access.business.status)) return { ok: false, reason: "NOT_EDITABLE" };
  return { ok: true, access };
}

export const ACCESS_ERROR: Record<"NO_ACCESS" | "FORBIDDEN" | "NOT_EDITABLE", string> = {
  NO_ACCESS: "You don't have access to this shop.",
  FORBIDDEN: "Only the shop owner can do this.",
  NOT_EDITABLE: "This shop can't be changed in its current state.",
};
