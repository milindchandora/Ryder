"use client";

import { useActionState, useTransition } from "react";
import type { FormState } from "@/components/action-form";

/** D-41: one switch — on = taking new bookings, off = closed for new bookings. */
export function OpenSwitch({
  open,
  closeAction,
  openAction,
}: {
  open: boolean;
  closeAction: (prev: FormState) => Promise<FormState>;
  openAction: (prev: FormState) => Promise<FormState>;
}) {
  const [closeState, runClose] = useActionState(closeAction, undefined);
  const [openState, runOpen] = useActionState(openAction, undefined);
  const [pending, startTransition] = useTransition();
  const error = (open ? closeState : openState)?.error;

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={open}
        aria-label="Open for bookings"
        disabled={pending}
        onClick={() => startTransition(() => (open ? runClose() : runOpen()))}
        className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
          open ? "bg-green-600" : "bg-neutral-300"
        }`}
      >
        <span
          className={`inline-block h-6 w-6 rounded-full bg-background shadow transition-transform ${open ? "translate-x-7" : "translate-x-1"}`}
        />
      </button>
      <span className="text-xs text-neutral-500">{pending ? "Saving…" : open ? "Tap to close" : "Tap to open"}</span>
      {!pending && error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
