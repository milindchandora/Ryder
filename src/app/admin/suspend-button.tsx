"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { FormState } from "@/components/action-form";
import { BUTTON } from "@/components/styles";

/**
 * Suspend (asks for the reason the owner will see, then confirms) or restore (confirms) a shop or vehicle (D-55).
 * The server checks the admin and the reason again.
 */
export function SuspendButton({
  what,
  suspended,
  suspend,
  restore,
  compact = false,
}: {
  /** e.g. "Demo Rentals" or "GJ06AB1234" */
  what: string;
  suspended: boolean;
  suspend: (reason: string) => Promise<FormState>;
  restore: () => Promise<FormState>;
  compact?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<FormState>(undefined);

  function run() {
    if (suspended) {
      if (!window.confirm(`Restore ${what}?`)) return;
      start(async () => {
        setState(await restore());
        router.refresh();
      });
      return;
    }
    const reason = window.prompt(`Why is ${what} being suspended? The owner will see this.`);
    if (reason === null) return;
    if (!window.confirm(`Suspend ${what}? Its upcoming bookings are cancelled and the customers refunded straight away.`)) return;
    start(async () => {
      setState(await suspend(reason));
      router.refresh();
    });
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={run}
        disabled={pending}
        className={compact ? `text-sm font-medium ${suspended ? "text-brand" : "text-red-700"} disabled:opacity-50` : suspended ? BUTTON.secondary : BUTTON.danger}
      >
        {pending ? "Saving…" : suspended ? "Restore" : "Suspend"}
      </button>
      {state?.error && <span className="text-xs text-red-700">{state.error}</span>}
      {state?.ok && state.message && !compact && <span className="text-xs text-green-700">{state.message}</span>}
    </span>
  );
}
