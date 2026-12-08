"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import type { FormState } from "@/components/action-form";
import { BUTTON } from "@/components/styles";

const MAX_SIDE = 1600;

/** Shrinks a phone photo to at most 1600 px and re-encodes it as JPEG before upload. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    return blob ?? file;
  } catch {
    return file; // unknown format: let the server decide
  }
}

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
          const blob = await shrink(file);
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
