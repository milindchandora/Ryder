/**
 * OTP rules and crypto. Pure functions (no database), so they can be unit-tested.
 * Rule source: RYDER_INSTRUCTIONS.md §17 "Security".
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export const OTP_POLICY = {
  codeLength: 6,
  ttlMs: 5 * 60 * 1000, // code valid for 5 minutes
  maxAttempts: 5, // wrong guesses allowed per code
  resendCooldownMs: 30 * 1000, // minimum gap between two codes to the same phone
  perPhoneWindowMs: 15 * 60 * 1000,
  maxPerPhoneInWindow: 3,
  perIpWindowMs: 60 * 60 * 1000,
  maxPerIpInWindow: 10,
} as const;

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function generateOtpCode(): string {
  return String(randomInt(0, 10 ** OTP_POLICY.codeLength)).padStart(OTP_POLICY.codeLength, "0");
}

/** HMAC of the code, bound to the phone, so a stolen database row can't be reused for another number. */
export function hashOtp(phone: string, code: string, secret: string): string {
  if (!secret) throw new Error("AUTH_SECRET is required");
  return createHmac("sha256", secret).update(`${phone}:${code}`).digest("hex");
}

export function otpMatches(phone: string, code: string, storedHash: string, secret: string): boolean {
  const a = Buffer.from(hashOtp(phone, code, secret), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isValidOtpFormat(code: string): boolean {
  return new RegExp(`^\\d{${OTP_POLICY.codeLength}}$`).test(code);
}

export type RateLimitResult = { ok: true } | { ok: false; reason: "COOLDOWN" | "PHONE_LIMIT" | "IP_LIMIT"; retryAfterMs: number };

/**
 * Decide whether another OTP may be sent.
 * @param phoneSends  creation times of recent OTPs to this phone (any order)
 * @param ipSends     creation times of recent OTPs from this IP (any order)
 */
export function checkOtpRateLimit(now: Date, phoneSends: Date[], ipSends: Date[]): RateLimitResult {
  const t = now.getTime();
  const latest = Math.max(-Infinity, ...phoneSends.map((d) => d.getTime()));
  if (t - latest < OTP_POLICY.resendCooldownMs) {
    return { ok: false, reason: "COOLDOWN", retryAfterMs: OTP_POLICY.resendCooldownMs - (t - latest) };
  }
  const inPhoneWindow = phoneSends.map((d) => d.getTime()).filter((x) => t - x < OTP_POLICY.perPhoneWindowMs);
  if (inPhoneWindow.length >= OTP_POLICY.maxPerPhoneInWindow) {
    return { ok: false, reason: "PHONE_LIMIT", retryAfterMs: Math.min(...inPhoneWindow) + OTP_POLICY.perPhoneWindowMs - t };
  }
  const inIpWindow = ipSends.map((d) => d.getTime()).filter((x) => t - x < OTP_POLICY.perIpWindowMs);
  if (inIpWindow.length >= OTP_POLICY.maxPerIpInWindow) {
    return { ok: false, reason: "IP_LIMIT", retryAfterMs: Math.min(...inIpWindow) + OTP_POLICY.perIpWindowMs - t };
  }
  return { ok: true };
}

/** A random session token for the cookie, and the hash stored in the database. */
export function newSessionToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashSessionToken(token) };
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
