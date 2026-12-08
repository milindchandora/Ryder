import "server-only";
import { and, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { Db } from "@/server/db";
import { otpChallenges, users, type User } from "@/server/db/schema";
import type { SmsSender } from "@/server/integrations/sms";
import type { Clock } from "@/lib/time";
import { OTP_POLICY, checkOtpRateLimit, generateOtpCode, hashOtp, otpMatches } from "./otp-policy";

function authSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("AUTH_SECRET must be set to a random string of at least 32 characters");
  }
  return secret;
}

export type RequestOtpResult =
  | { ok: true }
  | { ok: false; reason: "COOLDOWN" | "PHONE_LIMIT" | "IP_LIMIT"; retryAfterMs: number };

export async function requestOtp(
  deps: { db: Db; sms: SmsSender; clock: Clock },
  input: { phone: string; ip: string | null },
): Promise<RequestOtpResult> {
  const { db, sms, clock } = deps;
  const now = clock();

  const phoneSince = new Date(now.getTime() - OTP_POLICY.perPhoneWindowMs);
  const phoneSends = await db
    .select({ createdAt: otpChallenges.createdAt })
    .from(otpChallenges)
    .where(and(eq(otpChallenges.phone, input.phone), gt(otpChallenges.createdAt, phoneSince)));

  let ipSends: { createdAt: Date }[] = [];
  if (input.ip) {
    const ipSince = new Date(now.getTime() - OTP_POLICY.perIpWindowMs);
    ipSends = await db
      .select({ createdAt: otpChallenges.createdAt })
      .from(otpChallenges)
      .where(and(eq(otpChallenges.ip, input.ip), gt(otpChallenges.createdAt, ipSince)));
  }

  const limit = checkOtpRateLimit(
    now,
    phoneSends.map((r) => r.createdAt),
    ipSends.map((r) => r.createdAt),
  );
  if (!limit.ok) return limit;

  const code = generateOtpCode();
  await db.insert(otpChallenges).values({
    phone: input.phone,
    codeHash: hashOtp(input.phone, code, authSecret()),
    expiresAt: new Date(now.getTime() + OTP_POLICY.ttlMs),
    ip: input.ip,
    createdAt: now,
  });
  await sms.sendOtp(input.phone, code);
  return { ok: true };
}

export type VerifyOtpResult =
  | { ok: true; user: User }
  | { ok: false; reason: "NO_ACTIVE_CODE" | "TOO_MANY_ATTEMPTS" }
  | { ok: false; reason: "WRONG_CODE"; attemptsLeft: number };

/** Checks a code against the newest unused, unexpired OTP for the phone. Creates the user on first login. */
export async function verifyOtp(
  deps: { db: Db; clock: Clock },
  input: { phone: string; code: string },
): Promise<VerifyOtpResult> {
  const { db, clock } = deps;
  const now = clock();

  const [challenge] = await db
    .select()
    .from(otpChallenges)
    .where(and(eq(otpChallenges.phone, input.phone), isNull(otpChallenges.consumedAt)))
    .orderBy(desc(otpChallenges.createdAt))
    .limit(1);

  if (!challenge || challenge.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: "NO_ACTIVE_CODE" };
  }

  // Count this attempt atomically, so parallel guesses can't exceed the limit.
  const [counted] = await db
    .update(otpChallenges)
    .set({ attempts: sql`${otpChallenges.attempts} + 1` })
    .where(and(eq(otpChallenges.id, challenge.id), lt(otpChallenges.attempts, OTP_POLICY.maxAttempts)))
    .returning({ attempts: otpChallenges.attempts });
  if (!counted) return { ok: false, reason: "TOO_MANY_ATTEMPTS" };

  if (!otpMatches(input.phone, input.code, challenge.codeHash, authSecret())) {
    const attemptsLeft = OTP_POLICY.maxAttempts - counted.attempts;
    return attemptsLeft > 0
      ? { ok: false, reason: "WRONG_CODE", attemptsLeft }
      : { ok: false, reason: "TOO_MANY_ATTEMPTS" };
  }

  // Mark the code used. If two requests race with the right code, only one wins.
  const [consumed] = await db
    .update(otpChallenges)
    .set({ consumedAt: now })
    .where(and(eq(otpChallenges.id, challenge.id), isNull(otpChallenges.consumedAt)))
    .returning({ id: otpChallenges.id });
  if (!consumed) return { ok: false, reason: "NO_ACTIVE_CODE" };

  await db.insert(users).values({ phone: input.phone }).onConflictDoNothing({ target: users.phone });
  const [user] = await db.select().from(users).where(eq(users.phone, input.phone)).limit(1);
  return { ok: true, user };
}
