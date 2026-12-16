import { describe, expect, it } from "vitest";
import { FAST2SMS_OTP_URL, fast2smsSender, tenDigitMobile } from "@/server/integrations/sms/fast2sms";

const cfg = { apiKey: "test-key-123", otpTemplateId: "4321", otpExpiryMinutes: 5 };

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("Fast2SMS login codes (D-76)", () => {
  it("sends the code through the OTP API with the template id, 10-digit number and our 5-minute expiry", async () => {
    const f = fakeFetch(200, { return: true, status_code: 200, request_id: "r1", message: "OTP sent successfully" });
    await fast2smsSender(cfg, f.impl).sendOtp("+919876543210", "048213");
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe(FAST2SMS_OTP_URL);
    expect(f.calls[0].init.method).toBe("POST");
    expect((f.calls[0].init.headers as Record<string, string>).authorization).toBe("test-key-123");
    expect(JSON.parse(String(f.calls[0].init.body))).toEqual({
      mobile: "9876543210",
      otp_id: "4321",
      otp: "048213",
      otp_length: 6,
      otp_expiry: 5,
    });
  });

  it("a refused send throws Fast2SMS's reason, without the key or the phone number", async () => {
    const f = fakeFetch(400, { return: false, status_code: 400, message: "Invalid OTP ID" });
    const err = await fast2smsSender(cfg, f.impl).sendOtp("+919876543210", "048213").catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("Invalid OTP ID");
    expect((err as Error).message).not.toContain("test-key-123");
    expect((err as Error).message).not.toContain("9876543210");
  });

  it("an OK reply that says return:false still counts as failed", async () => {
    const f = fakeFetch(200, { return: false, message: "Insufficient balance" });
    await expect(fast2smsSender(cfg, f.impl).sendOtp("+919876543210", "111111")).rejects.toThrow("Insufficient balance");
  });

  it("sends login codes only: booking messages are refused (they need DLT)", async () => {
    const sender = fast2smsSender(cfg, fakeFetch(200, { return: true }).impl);
    expect(sender.sendsMessages).toBe(false);
    await expect(sender.send("+919876543210", "hello")).rejects.toThrow("login codes only");
  });

  it("takes only Indian mobile numbers", () => {
    expect(tenDigitMobile("+919876543210")).toBe("9876543210");
    expect(() => tenDigitMobile("+911234567890")).toThrow();
  });
});
