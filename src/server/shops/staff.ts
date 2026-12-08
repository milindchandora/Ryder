/**
 * Staff management (§6: owner and admin only). Staff log in with their own phone + OTP.
 */
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/server/db";
import { businessMembers, users } from "@/server/db/schema";
import { normalizeIndianMobile } from "@/lib/phone";
import type { Result } from "./shops";

const fail = (error: string) => ({ ok: false as const, error });

export async function addStaff(db: Db, businessId: string, phoneInput: string, nameInput: string): Promise<Result> {
  const phone = normalizeIndianMobile(phoneInput);
  if (!phone) return fail("Enter a valid 10-digit mobile number.");
  const name = nameInput.trim().slice(0, 80) || null;

  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ phone, name })
      .onConflictDoUpdate({ target: users.phone, set: { phone } }) // no-op update so RETURNING gives the row
      .returning();
    if (name && !user.name) await tx.update(users).set({ name }).where(eq(users.id, user.id));
    if (user.isAdmin) return fail("This number belongs to a RYDER admin.");

    const [existing] = await tx
      .select()
      .from(businessMembers)
      .where(and(eq(businessMembers.businessId, businessId), eq(businessMembers.userId, user.id)))
      .limit(1);
    if (existing) return fail("This person is already part of your shop.");

    await tx.insert(businessMembers).values({ businessId, userId: user.id, role: "STAFF" });
    return { ok: true as const };
  });
}

/** Removes a staff member. Owners can't be removed here. */
export async function removeStaff(db: Db, businessId: string, userId: string): Promise<Result> {
  const removed = await db
    .delete(businessMembers)
    .where(
      and(
        eq(businessMembers.businessId, businessId),
        eq(businessMembers.userId, userId),
        eq(businessMembers.role, "STAFF"),
      ),
    )
    .returning({ userId: businessMembers.userId });
  return removed.length ? { ok: true } : fail("Staff member not found.");
}

export async function listMembers(db: Db, businessId: string) {
  return db
    .select({ userId: users.id, phone: users.phone, name: users.name, role: businessMembers.role })
    .from(businessMembers)
    .innerJoin(users, eq(users.id, businessMembers.userId))
    .where(eq(businessMembers.businessId, businessId))
    .orderBy(asc(businessMembers.role), asc(businessMembers.createdAt));
}
