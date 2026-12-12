"use client";

import { useEffect, useState } from "react";
import { BUTTON } from "@/components/styles";
import { exportPreviewAction } from "@/app/business/export-actions";

export type Preset = { label: string; from: string; to: string };

type Preview = { ok: true; bookings: number; vehicles: number } | { ok: false; error: string };

/** Date range for the booking PDF (§12): quick picks or any From/To, with a count of what the PDF will list. */
export function ExportForm({ businessId, presets }: { businessId: string; presets: Preset[] }) {
  const [from, setFrom] = useState(presets[0].from);
  const [to, setTo] = useState(presets[0].to);
  const [preview, setPreview] = useState<Preview | null>(null);

  useEffect(() => {
    let current = true;
    exportPreviewAction(businessId, from, to).then((p) => current && setPreview(p));
    return () => {
      current = false;
    };
  }, [businessId, from, to]);

  const href = `/business/${businessId}/export/pdf?from=${from}&to=${to}`;
  const field = "h-12 w-full rounded-xl border border-neutral-300 bg-background px-3 text-base";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {presets.map((p) => {
          const on = p.from === from && p.to === to;
          return (
            <button
              key={p.label}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setFrom(p.from);
                setTo(p.to);
              }}
              className={`rounded-full border px-3 py-2 text-sm font-medium ${on ? "border-brand bg-brand/10 text-brand" : "border-neutral-300"}`}
            >
              {p.label}
            </button>
          );
        })}
      </div>
      <div className="flex gap-3">
        <label className="flex-1 space-y-1">
          <span className="text-sm font-semibold text-neutral-600">From</span>
          <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className={field} />
        </label>
        <label className="flex-1 space-y-1">
          <span className="text-sm font-semibold text-neutral-600">To</span>
          <input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} className={field} />
        </label>
      </div>
      <p className="rounded-xl border border-neutral-200 px-4 py-3 text-sm text-neutral-600" aria-live="polite">
        {!preview ? (
          "Counting bookings…"
        ) : preview.ok ? (
          <>
            <strong className="text-foreground">
              {preview.bookings} booking{preview.bookings === 1 ? "" : "s"}
            </strong>{" "}
            in this range · {preview.vehicles} vehicle{preview.vehicles === 1 ? "" : "s"}
            <br />
            Page 1: totals and one row per vehicle. Then each day with all its bookings by time, then each vehicle.
          </>
        ) : (
          <span className="text-red-600">{preview.error}</span>
        )}
      </p>
      {preview && !preview.ok ? (
        <button type="button" disabled className={`${BUTTON.primary} h-14 w-full rounded-2xl text-base`}>
          Download PDF
        </button>
      ) : (
        <a href={href} className={`${BUTTON.primary} h-14 w-full rounded-2xl text-base`}>
          Download PDF
        </a>
      )}
    </div>
  );
}
