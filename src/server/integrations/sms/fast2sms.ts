/**
 * Fast2SMS (D-76): login codes only, through its OTP API and an OTP template made in the Fast2SMS dashboard.
 * Booking messages need DLT registration, so this sender doesn't send them (`sendsMessages: false`); the sweeper
 * marks them SKIPPED instead, and they stay visible on screen. Plain web request, no SDK; errors never include the
 * API key or the phone number.
 */
import type { SmsSender } from "./index";

export const FAST2SMS_OTP_URL = "https://www.fast2sms.com/dev/otp/send";

export type Fast2SmsConfig = { apiKey: string; otpTemplateId: string; otpExpiryMinutes: number };

/** `+919876543210` → `9876543210` (Fast2SMS takes the 10-digit number). */
export function tenDigitMobile(phone: string): string {
  const digits = phone.replace(/\D/g, "").slice(-10);
  if (!/^[6-9]\d{9}$/.test(digits)) throw new Error("Not an Indian mobile number");
  return digits;
}

export function fast2smsSender(cfg: Fast2SmsConfig, fetchImpl: typeof fetch = fetch): SmsSender {
  return {
    sendsMessages: false,
    async sendOtp(phone, code) {
      const res = await fetchImpl(FAST2SMS_OTP_URL, {
        method: "POST",
        headers: { authorization: cfg.apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          mobile: tenDigitMobile(phone),
          otp_id: cfg.otpTemplateId,
          otp: code,
          otp_length: code.length,
          otp_expiry: cfg.otpExpiryMinutes,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json().catch(() => null)) as { return?: boolean | string; message?: unknown } | null;
      if (!res.ok || !body || (body.return !== true && body.return !== "true")) {
        // Fast2SMS's own message ("Invalid OTP ID", "Insufficient balance"…) helps fix the setup; it holds no secret.
        const reason = typeof body?.message === "string" ? `: ${body.message.slice(0, 120)}` : "";
        throw new Error(`Fast2SMS OTP failed (HTTP ${res.status})${reason}`);
      }
    },
    async send() {
      throw new Error("Fast2SMS is set up for login codes only (booking SMS need DLT registration).");
    },
  };
}
