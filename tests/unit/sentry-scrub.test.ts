import { describe, expect, it } from "vitest";
import type { ErrorEvent } from "@sentry/nextjs";
import { beforeSend, scrub } from "@/lib/sentry-options";

describe("Sentry privacy filter (§17: never send OTPs, phone numbers, payment details or secrets)", () => {
  it("masks phone numbers, OTPs, Razorpay ids and keys, and tokens", () => {
    expect(scrub("OTP for +919000000003: 798167")).toBe("OTP for [phone]: [code]");
    expect(scrub("call 9876543210 or +91 9876543210")).toBe("call [phone] or [phone]");
    expect(scrub("capture failed for pay_Qx7AbCdEf123 on order_Rt9XyZab99")).toBe("capture failed for pay_[id] on order_[id]");
    expect(scrub("key rzp_test_AbC123xyz")).toBe("key rzp_test_[key]");
    expect(scrub('Authorization: Bearer abc.def-ghi and secret="s3cr3t"')).toBe('Authorization: Bearer [hidden] and secret="[hidden]"');
  });

  it("keeps ordinary text, amounts and dates readable", () => {
    expect(scrub("Booking 0c4351c0 failed: rent ₹150 at 12:30 on 2026-12-14")).toBe("Booking 0c4351c0 failed: rent ₹150 at 12:30 on 2026-12-14");
  });

  it("drops request data, cookies, headers, query strings and the user from events", () => {
    const event = {
      message: "login failed for 9000000003",
      exception: { values: [{ type: "Error", value: "OTP 123456 wrong" }] },
      breadcrumbs: [{ message: "sent to +919000000021", data: { phone: "+919000000021" } }],
      request: { url: "https://ryder.app/login?next=/x&phone=9000000003", data: "otp=123456", cookies: { ryder_session: "t" }, headers: { cookie: "t" }, query_string: "phone=9000000003" },
      user: { id: "u1", ip_address: "1.2.3.4" },
    } as unknown as ErrorEvent;
    const out = beforeSend(event);
    expect(out.message).toBe("login failed for [phone]");
    expect(out.exception!.values![0].value).toBe("OTP [code] wrong");
    expect(out.breadcrumbs![0]).toEqual({ message: "sent to [phone]", data: { phone: "[phone]" } });
    expect(out.request).toEqual({ url: "https://ryder.app/login" });
    expect(out.user).toBeUndefined();
  });

  it("masks the code lines and values around stack frames, and extra details", () => {
    const event = {
      exception: { values: [{ value: "x", stacktrace: { frames: [{ context_line: 'send("+919000000003")', pre_context: ["otp = 123456"], post_context: ["ok"], vars: { phone: "9000000003" } }] } }] },
      extra: { to: "+919000000021" },
    } as unknown as ErrorEvent;
    const f = beforeSend(event).exception!.values![0].stacktrace!.frames![0];
    expect([f.context_line, f.pre_context, f.vars]).toEqual(['send("[phone]")', ["otp = [code]"], { phone: "[phone]" }]);
    expect(event.extra).toEqual({ to: "[phone]" });
  });
});
