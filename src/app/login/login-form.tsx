"use client";

import { useActionState, useState } from "react";
import { useSearchParams } from "next/navigation";
import { requestOtpAction, verifyOtpAction } from "./actions";

const input =
  "w-full rounded-lg border border-neutral-300 bg-background px-3 py-2.5 text-base text-neutral-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/15";
const button =
  "w-full rounded-lg bg-brand px-4 py-2.5 font-semibold text-white hover:bg-brand-dark disabled:opacity-50";

export function LoginForm() {
  const next = useSearchParams().get("next") ?? "";
  const [phoneState, sendCode, sending] = useActionState(requestOtpAction, undefined);
  const [codeState, checkCode, checking] = useActionState(verifyOtpAction, undefined);
  const [editingPhone, setEditingPhone] = useState(false);
  // Digits only and starts empty, so browser autofill can never leave letters in the box.
  const [code, setCode] = useState("");

  const onCodeStep = phoneState?.sent && !editingPhone;

  if (!onCodeStep) {
    return (
      <form action={(fd) => { setEditingPhone(false); setCode(""); sendCode(fd); }} className="space-y-4">
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Mobile number</span>
          <div className="flex items-center gap-2">
            <span className="text-neutral-500">+91</span>
            <input
              name="phone"
              inputMode="numeric"
              autoComplete="tel-national"
              placeholder="98765 43210"
              defaultValue={phoneState?.phone?.slice(3) ?? ""}
              required
              className={input}
            />
          </div>
        </label>
        {phoneState?.error && <p className="text-sm text-red-600">{phoneState.error}</p>}
        <button type="submit" disabled={sending} className={button}>
          {sending ? "Sending…" : "Send OTP"}
        </button>
      </form>
    );
  }

  return (
    <div className="space-y-4">
      <form action={checkCode} className="space-y-4">
        <input type="hidden" name="phone" value={phoneState.phone} />
        <input type="hidden" name="next" value={next} />
        <p className="text-sm text-neutral-600">
          {phoneState.via === "WHATSAPP" ? (
            <>
              We sent a 6-digit code on <strong>WhatsApp</strong> to <strong>+91 {phoneState.phone?.slice(3)}</strong>.
              It is valid for 5 minutes.
            </>
          ) : (
            <>
              We sent a 6-digit code to <strong>+91 {phoneState.phone?.slice(3)}</strong>. It is valid for 5 minutes.
            </>
          )}
        </p>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Enter the 6-digit code</span>
          <div className="flex items-center gap-2">
            <span className="font-medium text-neutral-500">OTP</span>
            <input
              name="code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              pattern="[0-9]{6}"
              autoComplete="one-time-code"
              maxLength={6}
              required
              autoFocus
              aria-label="6-digit OTP"
              className={`${input} tracking-[0.5em]`}
            />
          </div>
        </label>
        {codeState?.error && <p className="text-sm text-red-600">{codeState.error}</p>}
        <button type="submit" disabled={checking} className={button}>
          {checking ? "Checking…" : "Log in"}
        </button>
      </form>
      <div className="flex justify-between text-sm">
        <button type="button" onClick={() => setEditingPhone(true)} className="text-neutral-600 underline">
          Change number
        </button>
        <form action={sendCode}>
          <input type="hidden" name="phone" value={phoneState.phone} />
          <button type="submit" disabled={sending} className="text-neutral-600 underline">
            Resend code
          </button>
        </form>
      </div>
    </div>
  );
}
