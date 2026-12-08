import { describe, expect, it } from "vitest";
import {
  OTP_POLICY,
  checkOtpRateLimit,
  generateOtpCode,
  hashOtp,
  hashSessionToken,
  isValidOtpFormat,
  newSessionToken,
  otpMatches,
} from "@/server/auth/otp-policy";

const SECRET = "test-secret";
const PHONE = "+919876543210";
const now = new Date("2026-12-07T10:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const MIN = 60 * 1000;

describe("OTP codes", () => {
  it("are always 6 digits", () => {
    for (let i = 0; i < 200; i++) expect(isValidOtpFormat(generateOtpCode())).toBe(true);
  });

  it("match only the same phone and code", () => {
    const hash = hashOtp(PHONE, "123456", SECRET);
    expect(otpMatches(PHONE, "123456", hash, SECRET)).toBe(true);
    expect(otpMatches(PHONE, "123457", hash, SECRET)).toBe(false);
    expect(otpMatches("+919876543211", "123456", hash, SECRET)).toBe(false);
    expect(otpMatches(PHONE, "123456", hash, "other-secret")).toBe(false);
  });

  it("never stores the raw code", () => {
    expect(hashOtp(PHONE, "123456", SECRET)).not.toContain("123456");
  });
});

describe("OTP rate limits", () => {
  it("allows the first code", () => {
    expect(checkOtpRateLimit(now, [], [])).toEqual({ ok: true });
  });

  it("enforces the 30-second resend cooldown", () => {
    const r = checkOtpRateLimit(now, [ago(10_000)], []);
    expect(r).toMatchObject({ ok: false, reason: "COOLDOWN", retryAfterMs: 20_000 });
    expect(checkOtpRateLimit(now, [ago(31_000)], [])).toEqual({ ok: true });
  });

  it("allows at most 3 codes per phone in 15 minutes", () => {
    const sends = [ago(1 * MIN), ago(5 * MIN), ago(10 * MIN)];
    expect(checkOtpRateLimit(now, sends, [])).toMatchObject({ ok: false, reason: "PHONE_LIMIT" });
    const older = [ago(1 * MIN), ago(5 * MIN), ago(16 * MIN)];
    expect(checkOtpRateLimit(now, older, [])).toEqual({ ok: true });
  });

  it("allows at most 10 codes per IP per hour", () => {
    const ipSends = Array.from({ length: OTP_POLICY.maxPerIpInWindow }, (_, i) => ago((i + 1) * MIN));
    expect(checkOtpRateLimit(now, [], ipSends)).toMatchObject({ ok: false, reason: "IP_LIMIT" });
  });
});

describe("session tokens", () => {
  it("are random and stored only as a hash", () => {
    const a = newSessionToken();
    const b = newSessionToken();
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).toBe(hashSessionToken(a.token));
    expect(a.tokenHash).not.toContain(a.token);
  });
});
