"use client";

import { useEffect, useRef, useState } from "react";
import { BUTTON } from "@/components/styles";
import { shrinkPhoto } from "@/components/shrink-photo";

/** What one request may carry; the photos are shrunk first, so this is only reached by very large ones. */
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;

type Picked = { blob: Blob; url: string };

/**
 * Photos for a new vehicle, sent with the Add form (D-75): at least `min`, at most `max`.
 * Shrunk in the browser, previewed, and put into the form's hidden `photos` input.
 */
export function PhotoPicker({ min, max }: { min: number; max: number }) {
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLInputElement>(null);

  // Keep the hidden form field in step with the photos shown.
  useEffect(() => {
    if (!field.current) return;
    const dt = new DataTransfer();
    picked.forEach((p, i) => dt.items.add(new File([p.blob], `photo-${i + 1}.jpg`, { type: p.blob.type || "image/jpeg" })));
    field.current.files = dt.files;
  }, [picked]);

  useEffect(() => () => picked.forEach((p) => URL.revokeObjectURL(p.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const total = picked.reduce((sum, p) => sum + p.blob.size, 0);
  const missing = Math.max(0, min - picked.length);

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Photos</legend>
      <p className="text-xs text-neutral-500">
        At least {min}, up to {max}. Take them from the front and the side, in daylight; customers choose by these.
      </p>
      <input ref={field} type="file" name="photos" multiple className="hidden" tabIndex={-1} aria-hidden />
      <input
        ref={chooser}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="hidden"
        onChange={async (e) => {
          const files = Array.from(e.target.files ?? []).slice(0, max - picked.length);
          e.target.value = "";
          if (!files.length) return;
          setBusy(true);
          const blobs = await Promise.all(files.map(shrinkPhoto));
          setBusy(false);
          setPicked((now) => [...now, ...blobs.map((blob) => ({ blob, url: URL.createObjectURL(blob) }))].slice(0, max));
        }}
      />
      {picked.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {picked.map((p, i) => (
            <li key={p.url} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={`Photo ${i + 1}`} className="aspect-[4/3] w-full rounded-lg object-cover" />
              <button
                type="button"
                aria-label={`Remove photo ${i + 1}`}
                onClick={() => {
                  URL.revokeObjectURL(p.url);
                  setPicked((now) => now.filter((x) => x !== p));
                }}
                className="absolute right-1 top-1 rounded-full bg-black/60 px-2 text-sm text-white"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {picked.length < max && (
          <button type="button" disabled={busy} onClick={() => chooser.current?.click()} className={BUTTON.secondary}>
            {busy ? "Preparing…" : picked.length ? "Add more photos" : "Choose photos"}
          </button>
        )}
        <span className={`text-sm ${missing ? "text-amber-700" : "text-neutral-600"}`}>
          {picked.length} of {max}
          {missing ? ` · add ${missing} more` : ""}
        </span>
      </div>
      {total > MAX_TOTAL_BYTES && (
        <p className="text-sm text-red-600">These photos are too large together. Remove one or two; you can add them after saving.</p>
      )}
    </fieldset>
  );
}
