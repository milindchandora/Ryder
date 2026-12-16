"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import type { FormState } from "@/components/action-form";
import { BUTTON } from "@/components/styles";
import { shrinkPhoto } from "@/components/shrink-photo";

export function PhotoUpload({ action }: { action: (prev: FormState, fd: FormData) => Promise<FormState> }) {
  const [state, run] = useActionState(action, undefined);
  const [pending, startTransition] = useTransition();
  const [preparing, setPreparing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = pending || preparing;

  return (
    <div className="flex flex-wrap items-center gap-3">
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setPreparing(true);
          const blob = await shrinkPhoto(file);
          setPreparing(false);
          const fd = new FormData();
          fd.set("photo", blob, "photo.jpg");
          startTransition(() => run(fd));
        }}
      />
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className={BUTTON.secondary}>
        {busy ? "Uploading…" : "Add photo"}
      </button>
      {!busy && state?.error && <p className="text-sm text-red-600">{state.error}</p>}
    </div>
  );
}
