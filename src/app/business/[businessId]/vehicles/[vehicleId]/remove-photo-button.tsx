"use client";

import { useActionState, useTransition } from "react";
import type { FormState } from "@/components/action-form";
import { PHOTO_ICON_BUTTON, TrashIcon } from "@/components/trash-icon";

/** The bin icon on a saved photo: asks first, then removes it; a refusal shows under the photo. */
export function RemovePhotoButton({ action }: { action: (prev: FormState, fd: FormData) => Promise<FormState> }) {
  const [state, run] = useActionState(action, undefined);
  const [pending, startTransition] = useTransition();
  return (
    <>
      <button
        type="button"
        aria-label="Remove photo"
        title="Remove photo"
        disabled={pending}
        onClick={() => {
          if (window.confirm("Remove this photo?")) startTransition(() => run(new FormData()));
        }}
        className={PHOTO_ICON_BUTTON}
      >
        {pending ? <span className="text-xs">…</span> : <TrashIcon />}
      </button>
      {!pending && state?.error && <figcaption className="text-sm text-red-600">{state.error}</figcaption>}
    </>
  );
}
