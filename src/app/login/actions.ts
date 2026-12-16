"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { requestOtp, verifyOtp } from "@/server/auth/otp";
import { SESSION_COOKIE, createSession, deleteSessionByToken } from "@/server/auth/session";
import { isValidOtpFormat } from "@/server/auth/otp-policy";
import { getMemberships } from "@/server/auth/dal";
import { getSmsSender } from "@/server/integrations/sms";
import { normalizeIndianMobile } from "@/lib/phone";
import { systemClock } from "@/lib/time";
import { reportError } from "@/lib/report-error";

export type PhoneStepState = { phone?: string; error?: string; sent?: boolean; via?: "SMS" | "WHATSAPP" } | undefined;
export type CodeStepState = { error?: string } | undefined;

async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

/** Only allow redirects to our own pages, never to another site. */
function safeNext(value: FormDataEntryValue | null): string | null {
  const s = typeof value === "string" ? value : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s : null;
}

export async function requestOtpAction(_prev: PhoneStepState, formData: FormData): Promise<PhoneStepState> {
  const phone = normalizeIndianMobile(String(formData.get("phone") ?? ""));
  if (!phone) return { error: "Enter a valid 10-digit Indian mobile number." };

  let result: Awaited<ReturnType<typeof requestOtp>>;
  let via: "SMS" | "WHATSAPP" = "SMS";
  try {
    const sms = getSmsSender();
    via = sms.channel ?? "SMS";
    result = await requestOtp({ db, sms, clock: systemClock }, { phone, ip: await clientIp() });
  } catch (e) {
    reportError("OTP SMS could not be sent", e);
    return { phone, error: "Couldn't send the code. Please try again in a minute." };
  }
  if (!result.ok) {
    const seconds = Math.ceil(result.retryAfterMs / 1000);
    const wait = seconds >= 60 ? `${Math.ceil(seconds / 60)} min` : `${seconds} s`;
    return { phone, error: `Too many requests. Please try again in ${wait}.` };
  }
  return { phone, sent: true, via };
}

export async function verifyOtpAction(_prev: CodeStepState, formData: FormData): Promise<CodeStepState> {
  const phone = normalizeIndianMobile(String(formData.get("phone") ?? ""));
  const code = String(formData.get("code") ?? "").trim();
  if (!phone) return { error: "Phone number missing. Please start again." };
  if (!isValidOtpFormat(code)) return { error: "Enter the 6-digit code." };

  const result = await verifyOtp({ db, clock: systemClock }, { phone, code });
  if (!result.ok) {
    switch (result.reason) {
      case "WRONG_CODE":
        return { error: `Wrong code. ${result.attemptsLeft} attempt${result.attemptsLeft === 1 ? "" : "s"} left.` };
      case "TOO_MANY_ATTEMPTS":
        return { error: "Too many wrong attempts. Please request a new code." };
      default:
        return { error: "This code has expired. Please request a new code." };
    }
  }

  const { token, expiresAt } = await createSession(db, result.user.id, systemClock());
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });

  const next = safeNext(formData.get("next"));
  if (next) redirect(next);
  if (result.user.isAdmin) redirect("/admin");
  if ((await getMemberships(result.user.id)).length > 0) redirect("/business");
  redirect("/");
}

export async function logoutAction(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await deleteSessionByToken(db, token);
  store.delete(SESSION_COOKIE);
  redirect("/");
}
