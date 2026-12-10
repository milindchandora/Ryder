"use client";

import { useState, useTransition } from "react";
import { inputClass } from "@/components/fields";
import type { FormState } from "@/components/action-form";

/** How a shop's bookings are confirmed (D-15, D-47), for the owner and admin. Saves as soon as it is changed; no button. */
export function AcceptModeSelect({
  initial,
  save,
}: {
  initial: "MANUAL" | "AUTO";
  save: (prev: FormState, fd: FormData) => Promise<FormState>;
}) {
  const [value, setValue] = useState(initial);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        value={value}
        disabled={pending}
        aria-label="How bookings are confirmed"
        className={`${inputClass} !py-1.5 text-sm sm:!w-72`}
        onChange={(e) => {
          const next = e.target.value as "MANUAL" | "AUTO";
          const before = value;
          setValue(next);
          setStatus(null);
          start(async () => {
            const fd = new FormData();
            fd.set("mode", next);
            const r = await save(undefined, fd);
            if (r?.error) {
              setValue(before);
              setStatus(r.error);
            } else setStatus("Saved ✓");
          });
        }}
      >
        <option value="MANUAL">Shop confirms each booking</option>
        <option value="AUTO">Confirmed instantly after payment</option>
      </select>
      <span className={`text-xs ${status?.startsWith("Saved") ? "text-green-700" : "text-red-600"}`}>{pending ? "Saving…" : status}</span>
    </div>
  );
}
