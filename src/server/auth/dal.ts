import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { businessMembers, businesses, type MemberRole } from "@/server/db/schema";
import { systemClock } from "@/lib/time";
import { SESSION_COOKIE, findUserBySessionToken } from "./session";
import { ACCESS_ERROR, authorizeShopAction, findShopAccess, type ShopAccess } from "@/server/shops/access";
import { can, dashboardClosed, openWhenClosed, type ShopAction } from "@/server/domain/shop/rules";

/**
 * Data Access Layer: the ONE place that decides who the current user is and what they may access.
 * Every page and server action that touches private data must go through these functions.
 * Pages that call them must render inside a <Suspense> boundary (Cache Components).
 */

export type CurrentUser = { id: string; phone: string; name: string | null; isAdmin: boolean };

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  await io(); // the session check reads the current time; tell Cache Components it's request-time work
  const user = await findUserBySessionToken(db, token, systemClock());
  if (!user) return null;
  return { id: user.id, phone: user.phone, name: user.name, isAdmin: user.isAdmin };
});

export async function requireUser(returnTo = "/"): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(returnTo)}`);
  return user;
}

export async function requireAdmin(): Promise<CurrentUser> {
  const user = await requireUser("/admin");
  if (!user.isAdmin) redirect("/");
  return user;
}

export type Membership = {
  businessId: string;
  businessName: string;
  businessStatus: string;
  role: MemberRole;
};

export const getMemberships = cache(async (userId: string): Promise<Membership[]> => {
  return db
    .select({
      businessId: businesses.id,
      businessName: businesses.name,
      businessStatus: businesses.status,
      role: businessMembers.role,
    })
    .from(businessMembers)
    .innerJoin(businesses, eq(businessMembers.businessId, businesses.id))
    .where(eq(businessMembers.userId, userId));
});

/**
 * For pages: the current user's access to a shop for `action`, or a redirect.
 * Not logged in → login page. No access / not allowed → /business.
 */
export async function requireShopAccess(
  businessId: string,
  action: ShopAction = "shop.view",
  opts: { allowClosed?: boolean } = {},
): Promise<ShopAccess & { user: CurrentUser }> {
  const user = await requireUser(`/business/${businessId}`);
  const access = await findShopAccess(db, user, businessId);
  if (!access || !can(access.role, action)) redirect("/business");
  // D-20, D-55: a locked shop's owner lands on Subscription; everyone else in a closed shop on Bookings, to finish
  // rentals already out.
  if (!opts.allowClosed && !openWhenClosed(action) && dashboardClosed(access.business.status, access.role)) {
    const subscribe = access.business.status === "LOCKED" && can(access.role, "subscription.manage");
    redirect(subscribe ? `/business/${businessId}/subscription` : `/business/${businessId}/bookings`);
  }
  return { ...access, user };
}

/**
 * For server actions: the ONE check before any shop change (login, role, shop membership, shop state).
 * Returns an error message instead of redirecting so forms can show it.
 */
export async function authorizeShop(
  businessId: string,
  action: ShopAction,
): Promise<{ ok: true; access: ShopAccess; user: CurrentUser } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Please log in again." };
  const result = await authorizeShopAction(db, user, businessId, action);
  if (!result.ok) return { ok: false, error: ACCESS_ERROR[result.reason] };
  return { ok: true, access: result.access, user };
}

/**
 * The current user's membership in a business, if their role is one of `roles`.
 * Admins are allowed everywhere (RYDER_INSTRUCTIONS.md §6).
 */
export async function requireBusinessRole(
  businessId: string,
  roles: MemberRole[],
): Promise<{ user: CurrentUser; role: MemberRole | "ADMIN" }> {
  const user = await requireUser("/business");
  if (user.isAdmin) return { user, role: "ADMIN" };
  const [m] = await db
    .select({ role: businessMembers.role })
    .from(businessMembers)
    .where(and(eq(businessMembers.businessId, businessId), eq(businessMembers.userId, user.id)))
    .limit(1);
  if (!m || !roles.includes(m.role)) redirect("/business");
  return { user, role: m.role };
}
