import { describe, expect, it } from "vitest";
import { WHATSAPP_GRAPH_VERSION, whatsappMessagesUrl, whatsappSender } from "@/server/integrations/sms/whatsapp";

const cfg = { accessToken: "EAAtesttoken", phoneNumberId: "1234567890123", templateName: "ryder_login", languageCode: "en_US" };

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("WhatsApp login codes (D-77)", () => {
  it("sends the approved authentication template with the code in the text and the Copy code button", async () => {
    const f = fakeFetch(200, { messaging_product: "whatsapp", contacts: [{ input: "x", wa_id: "x" }], messages: [{ id: "wamid.1" }] });
    await whatsappSender(cfg, f.impl).sendOtp("+919876543210", "048213");
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe(`https://graph.facebook.com/${WHATSAPP_GRAPH_VERSION}/1234567890123/messages`);
    expect((f.calls[0].init.headers as Record<string, string>).authorization).toBe("Bearer EAAtesttoken");
    expect(JSON.parse(String(f.calls[0].init.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "919876543210",
      type: "template",
      template: {
        name: "ryder_login",
        language: { code: "en_US" },
        components: [
          { type: "body", parameters: [{ type: "text", text: "048213" }] },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "048213" }] },
        ],
      },
    });
  });

  it("a refused send throws Meta's reason without the token or the phone number", async () => {
    const f = fakeFetch(400, {
      error: { message: "(#131030) Recipient phone number 919876543210 not in allowed list", type: "OAuthException", code: 131030 },
    });
    const err = (await whatsappSender(cfg, f.impl).sendOtp("+919876543210", "048213").catch((e: Error) => e)) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain("not in allowed list");
    expect(err.message).toContain("131030");
    expect(err.message).not.toContain("9876543210");
    expect(err.message).not.toContain("EAAtesttoken");
  });

  it("an OK reply without a message id still counts as failed", async () => {
    await expect(whatsappSender(cfg, fakeFetch(200, {}).impl).sendOtp("+919876543210", "111111")).rejects.toThrow();
  });

  it("login codes only, on WhatsApp: booking messages are refused, the login page says WhatsApp", async () => {
    const sender = whatsappSender(cfg, fakeFetch(200, {}).impl);
    expect(sender.sendsMessages).toBe(false);
    expect(sender.channel).toBe("WHATSAPP");
    await expect(sender.send("+919876543210", "hello")).rejects.toThrow("login codes only");
  });

  it("the phone number id can't change the address", () => {
    expect(whatsappMessagesUrl("12/../x")).toContain("/12%2F..%2Fx/messages");
  });
});
