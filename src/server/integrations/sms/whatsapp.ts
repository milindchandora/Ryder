/**
 * WhatsApp login codes through Meta's WhatsApp Cloud API (D-77). Sends an approved "Authentication" template
 * ("<code> is your verification code." with a Copy code button); RYDER makes the code, Meta only delivers it.
 * Booking messages aren't sent this way (`sendsMessages: false`): the sweeper marks them SKIPPED (D-76).
 * Plain web request, no SDK; errors never include the access token or the phone number.
 */
import type { SmsSender } from "./index";
import { tenDigitMobile } from "./fast2sms";

/** Meta's Graph API version (v27.0 is the latest, released 2026-11-04; each version is supported about 2 years). */
export const WHATSAPP_GRAPH_VERSION = "v27.0";

export type WhatsAppConfig = {
  accessToken: string;
  phoneNumberId: string;
  templateName: string;
  languageCode: string;
};

export function whatsappMessagesUrl(phoneNumberId: string): string {
  return `https://graph.facebook.com/${WHATSAPP_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`;
}

/** Long digit runs (phone numbers) are hidden in error text. */
function maskDigits(text: string): string {
  return text.replace(/\d{7,}/g, "…");
}

export function whatsappSender(cfg: WhatsAppConfig, fetchImpl: typeof fetch = fetch): SmsSender {
  return {
    channel: "WHATSAPP",
    sendsMessages: false,
    async sendOtp(phone, code) {
      const res = await fetchImpl(whatsappMessagesUrl(cfg.phoneNumberId), {
        method: "POST",
        headers: { authorization: `Bearer ${cfg.accessToken}`, "content-type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: `91${tenDigitMobile(phone)}`,
          type: "template",
          template: {
            name: cfg.templateName,
            language: { code: cfg.languageCode },
            components: [
              { type: "body", parameters: [{ type: "text", text: code }] },
              // The Copy code button carries the same code (Meta requires it twice).
              { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
            ],
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json().catch(() => null)) as
        | { messages?: { id?: string }[]; error?: { message?: unknown; code?: unknown } }
        | null;
      if (!res.ok || !body?.messages?.[0]?.id) {
        // Meta's reason ("Template name does not exist", "Recipient not in allowed list"…) helps fix the setup.
        const e = body?.error;
        const reason = typeof e?.message === "string" ? `: ${maskDigits(e.message).slice(0, 160)}` : "";
        const code = typeof e?.code === "number" ? ` (code ${e.code})` : "";
        throw new Error(`WhatsApp code not sent (HTTP ${res.status})${code}${reason}`);
      }
    },
    async send() {
      throw new Error("WhatsApp is set up for login codes only (booking messages are off, D-76).");
    },
  };
}
