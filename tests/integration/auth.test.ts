import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { requestOtp, verifyOtp } from "@/server/auth/otp";
import { createSession, deleteSessionByToken, findUserBySessionToken } from "@/server/auth/session";
import { OTP_POLICY, SESSION_TTL_MS } from "@/server/auth/otp-policy";
import type { SmsSender } from "@/server/integrations/sms";
import { createTestDb, fakeClock, resetDb } from "./helpers";

const PHONE = "+919876543210";
const { db, pool } = createTestDb();

/** Captures OTPs instead of sending SMS. */
function captureSms() {
  const sent: { phone: string; code: string }[] = [];
  const sms: SmsSender = { async sendOtp(phone, code) { sent.push({ phone, code }); }, async send() {} };
  return { sms, sent, last: () => sent[sent.length - 1].code };
}

beforeAll(() => {
  process.env.AUTH_SECRET ??= "integration-test-secret-at-least-32-chars";
});
beforeEach(() => resetDb(db));
afterAll(() => pool.end());

describe("OTP login", () => {
  it("logs in with the right code and creates the user once", async () => {
    const t = fakeClock("2026-12-07T10:00:00Z");
    const s = captureSms();
    expect(await requestOtp({ db, sms: s.sms, clock: t.clock }, { phone: PHONE, ip: "1.1.1.1" })).toEqual({ ok: true });

    const first = await verifyOtp({ db, clock: t.clock }, { phone: PHONE, code: s.last() });
    expect(first.ok).toBe(true);

    t.advance(OTP_POLICY.resendCooldownMs);
    await requestOtp({ db, sms: s.sms, clock: t.clock }, { phone: PHONE, ip: "1.1.1.1" });
    const second = await verifyOtp({ db, clock: t.clock }, { phone: PHONE, code: s.last() });
    expect(second.ok && first.ok && second.user.id === first.user.id).toBe(true);
  });

  it("rejects an expired code", async () => {
    const t = fakeClock("2026-12-07T10:00:00Z");
    const s = captureSms();
    await requestOtp({ db, sms: s.sms, clock: t.clock }, { phone: PHONE, ip: null });
    t.advance(OTP_POLICY.ttlMs);
    expect(await verifyOtp({ db, clock: t.clock }, { phone: PHONE, code: s.last() })).toEqual({
      ok: false,
      reason: "NO_ACTIVE_CODE",
    });
  });

  it("a code can only be used once", async () => {
    const t = fakeClock("2026-12-07T10:00:00Z");
    const s = captureSms();
    await requestOtp({ db, sms: s.sms, clock: t.clock }, { phone: PHONE, ip: null });
    const code = s.last();
    expect((await verifyOtp({ db, clock: t.clock }, { phone: PHONE, code })).ok).toBe(true);
    expect((await verifyOtp({ db, clock: t.clock }, { phone: PHONE, code })).ok).toBe(false);
  });

  it("locks the code after 5 wrong attempts, even if the 6th is right", async () => {
    const t = fakeClock("2026-12-07T10:00:00Z");
    const s = captureSms();
    await requestOtp({ db, sms: s.sms, clock: t.clock }, { phone: PHONE, ip: null });
    const right = s.last();
    const wrong = right === "000000" ? "111111" : "000000";

    for (let i = OTP_POLICY.maxAttempts - 1; i >= 1; i--) {
      expect(await verifyOtp({ db, clock: t.clock }, { phone: PHONE, code: wrong })).toEqual({
        ok: false,
        reason: "WRONG_CODE",
        attemptsLeft: i,
      });
    }
    expect(await verifyOtp({ db, clock: t.clock }, { phone: PHONE, code: wrong })).toMatchObject({
      reason: "TOO_MANY_ATTEMPTS",
    });
    expect(await verifyOtp({ db, clock: t.clock }, { phone: PHONE, code: right })).toMatchObject({
      reason: "TOO_MANY_ATTEMPTS",
    });
  });

  it("parallel wrong guesses can't exceed the attempt limit", async () => {
    const t = fakeClock("2026-12-07T10:00:00Z");
    const s = captureSms();
    await requestOtp({ db, sms: s.sms, clock: t.clock }, { phone: PHONE, ip: null });
    const wrong = s.last() === "000000" ? "111111" : "000000";
    const results = await Promise.all(
      Array.from({ length: 20 }, () => verifyOtp({ db, clock: t.clock }, { phone: PHONE, code: wrong })),
    );
    expect(results.filter((r) => !r.ok && r.reason === "WRONG_CODE")).toHaveLength(OTP_POLICY.maxAttempts - 1);
  });

  it("only the newest code works after a resend", async () => {
    const t = fakeClock("2026-12-07T10:00:00Z");
    const s = captureSms();
    await requestOtp({ db, sms: s.sms, clock: t.clock }, { phone: PHONE, ip: null });
    const old = s.last();
    t.advance(OTP_POLICY.resendCooldownMs);
    await requestOtp({ db, sms: s.sms, clock: t.clock }, { phone: PHONE, ip: null });
    if (old !== s.last()) {
      expect((await verifyOtp({ db, clock: t.clock }, { phone: PHONE, code: old })).ok).toBe(false);
    }
    expect((await verifyOtp({ db, clock: t.clock }, { phone: PHONE, code: s.last() })).ok).toBe(true);
  });

  it("enforces the resend cooldown through the database", async () => {
    const t = fakeClock("2026-12-07T10:00:00Z");
    const s = captureSms();
    await requestOtp({ db, sms: s.sms, clock: t.clock }, { phone: PHONE, ip: null });
    t.advance(5_000);
    expect(await requestOtp({ db, sms: s.sms, clock: t.clock }, { phone: PHONE, ip: null })).toMatchObject({
      ok: false,
      reason: "COOLDOWN",
    });
    expect(s.sent).toHaveLength(1);
  });
});

describe("sessions", () => {
  it("find the user until expiry, and stop after logout", async () => {
    const t = fakeClock("2026-12-07T10:00:00Z");
    const s = captureSms();
    await requestOtp({ db, sms: s.sms, clock: t.clock }, { phone: PHONE, ip: null });
    const login = await verifyOtp({ db, clock: t.clock }, { phone: PHONE, code: s.last() });
    if (!login.ok) throw new Error("login failed");

    const { token } = await createSession(db, login.user.id, t.clock());
    expect((await findUserBySessionToken(db, token, t.clock()))?.phone).toBe(PHONE);
    expect(await findUserBySessionToken(db, "not-a-real-token", t.clock())).toBeNull();
    expect(await findUserBySessionToken(db, token, new Date(t.clock().getTime() + SESSION_TTL_MS))).toBeNull();

    await deleteSessionByToken(db, token);
    expect(await findUserBySessionToken(db, token, t.clock())).toBeNull();
  });
});
