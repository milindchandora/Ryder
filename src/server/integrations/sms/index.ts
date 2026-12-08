import "server-only";

/**
 * The only way RYDER sends SMS. All templates will live here with their DLT template IDs.
 * Phase 1: only the OTP message, sent through a development console provider.
 * The MSG91 provider is added once DLT registration is done (Phase 0).
 */
export interface SmsSender {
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
  throw new Error(`SMS provider "${provider}" is not set up yet`);
}
