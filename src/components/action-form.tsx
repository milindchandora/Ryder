"use client";

import { useActionState, useTransition, type ReactNode } from "react";
import { BUTTON } from "./styles";

export type FormState = { ok?: boolean; error?: string; message?: string } | undefined;

/**
 * A form that runs a server action and shows its error/success message.
 * Unlike <form action>, it does not clear the fields afterwards, so a typo never wipes the whole form.
 */
export function ActionForm({
  action,
  submitLabel,
  pendingLabel = "Saving…",
  children,
  className = "space-y-4",
  confirm,
  variant = "primary",
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  submitLabel: string;
  pendingLabel?: string;
  children?: ReactNode;
  className?: string;
  /** Ask before submitting, e.g. for removals. */
  confirm?: string;
  variant?: "primary" | "secondary" | "danger";
}) {
  const [state, run] = useActionState(action, undefined);
  const [pending, startTransition] = useTransition();

  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const fd = new FormData(e.currentTarget);
        startTransition(() => run(fd));
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={BUTTON[variant]}>
          {pending ? pendingLabel : submitLabel}
        </button>
        {!pending && state?.error && <p className="text-sm text-red-600">{state.error}</p>}
        {!pending && state?.ok && state.message && <p className="text-sm text-green-700">{state.message}</p>}
      </div>
    </form>
  );
}
