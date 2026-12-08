import "server-only";
import { and, eq, gt } from "drizzle-orm";
import type { Db } from "@/server/db";
import { sessions, users, type User } from "@/server/db/schema";
import { SESSION_TTL_MS, hashSessionToken, newSessionToken } from "./otp-policy";

export const SESSION_COOKIE = "ryder_session";

export async function createSession(db: Db, userId: string, now: Date) {
  const { token, tokenHash } = newSessionToken();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  await db.insert(sessions).values({ userId, tokenHash, expiresAt, createdAt: now });
  return { token, expiresAt };
}

export async function findUserBySessionToken(db: Db, token: string, now: Date): Promise<User | null> {
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, hashSessionToken(token)), gt(sessions.expiresAt, now)))
    .limit(1);
  return row?.user ?? null;
}

export async function deleteSessionByToken(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashSessionToken(token)));
}
