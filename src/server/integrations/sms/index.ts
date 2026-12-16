import "server-only";

import { OTP_POLICY } from "@/server/auth/otp-policy";
import { fast2smsSender } from "./fast2sms";
import { whatsappSender } from "./whatsapp";

/**
 * The only way RYDER sends SMS. SMS_PROVIDER picks the sender:
 * "console" (development: printed in the server log), "whatsapp" (login codes on WhatsApp, D-77)
 * or "fast2sms" (login codes by SMS, needs DLT templates, D-76).
 */
export interface SmsSender {
  /** Where the login code arrives; shown on the login page. Default SMS. */
  readonly channel?: "SMS" | "WHATSAPP";
  /** False when this sender can only send login codes: booking messages are then marked SKIPPED, not sent (D-76). */
  readonly sendsMessages?: boolean;
  sendOtp(phone: string, code: string): Promise<void>;
  /** Any other message (templates live in ./templates.ts). */
  send(phone: string, text: string): Promise<void>;
}

/** Development only: prints the OTP to the server console instead of sending an SMS. */
const consoleSender: SmsSender = {
  async sendOtp(phone, code) {
    console.info(`\n[DEV SMS] OTP for ${phone}: ${code}  (valid 5 minutes)\n`);
  },
  async send(phone, text) {
    console.info(`\n[DEV SMS] to ${phone}: ${text}\n`);
  },
};

export function getSmsSender(): SmsSender {
  const provider = process.env.SMS_PROVIDER ?? "console";
  if (provider === "console") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("SMS_PROVIDER=console is not allowed in production");
    }
    return consoleSender;
  }
  if (provider === "whatsapp") {
    const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    const templateName = process.env.WHATSAPP_OTP_TEMPLATE;
    if (!accessToken || !phoneNumberId || !templateName) {
      throw new Error("WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_OTP_TEMPLATE must be set");
    }
    const languageCode = process.env.WHATSAPP_OTP_LANGUAGE || "en_US";
    return whatsappSender({ accessToken, phoneNumberId, templateName, languageCode });
  }
  if (provider === "fast2sms") {
    const apiKey = process.env.FAST2SMS_API_KEY;
    const otpTemplateId = process.env.FAST2SMS_OTP_ID;
    if (!apiKey || !otpTemplateId) throw new Error("FAST2SMS_API_KEY and FAST2SMS_OTP_ID must be set");
    return fast2smsSender({ apiKey, otpTemplateId, otpExpiryMinutes: Math.round(OTP_POLICY.ttlMs / 60_000) });
  }
  throw new Error(`SMS provider "${provider}" is not set up yet`);
}
