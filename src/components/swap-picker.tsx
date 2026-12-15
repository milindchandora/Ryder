"use client";

import { useState } from "react";
import { ActionForm, type FormState } from "./action-form";
import { BUTTON } from "./styles";

export type SwapChoice = {
  vehicleId: string;
  title: string;
  registrationNumber: string;
  /** e.g. "Rent ₹360 · customer pays ₹180 more at the shop" */
  summary: string;
  rentText: string;
  balanceText: string;
  differenceText: string;
};

/**
 * D-64 + D-73: give a waiting customer another vehicle in two steps. First pick the vehicle; then a confirm
 * screen that the staff member (or owner) and the customer both tick before anything changes.
 */
export function SwapPicker({
  action,
  current,
  choices,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  current: { title: string; rentText: string };
  choices: SwapChoice[];
}) {
  const [picked, setPicked] = useState(choices[0]?.vehicleId ?? "");
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const choice = choices.find((c) => c.vehicleId === picked);

  // After the change the page reloads and the vehicle just given is no longer a choice: keep the outcome on screen.
  if (done) return <p className="mt-3 text-sm font-medium text-green-700">{done}</p>;

  async function give(prev: FormState, fd: FormData): Promise<FormState> {
    const r = await action(prev, fd);
    if (r?.ok) setDone(r.message ?? "Done.");
    return r;
  }

  if (!confirming || !choice) {
    return (
      <div className="mt-3 space-y-3">
        <fieldset className="space-y-2">
          {choices.map((o) => (
            <label key={o.vehicleId} className="flex items-start gap-2 rounded-lg border border-neutral-200 p-2 text-sm has-[:checked]:border-brand">
              <input type="radio" name="pick" value={o.vehicleId} checked={picked === o.vehicleId} onChange={() => setPicked(o.vehicleId)} className="mt-1" />
              <span>
                <span className="font-medium">{o.title}</span> · <span className="font-mono">{o.registrationNumber}</span>
                <br />
                <span className="text-neutral-600">{o.summary}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <button type="button" className={BUTTON.primary} disabled={!choice} onClick={() => setConfirming(true)}>
          Next: confirm with the customer
        </button>
      </div>
    );
  }

  return (
    <ActionForm action={give} submitLabel="Yes, we both agree — give this vehicle" pendingLabel="Changing…" className="mt-3 space-y-3">
      <input type="hidden" name="vehicle" value={choice.vehicleId} />
      <div className="rounded-lg border border-brand bg-brand-soft p-3 text-sm">
        <p className="font-semibold">Give this vehicle instead?</p>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-neutral-600">Booked</dt>
          <dd>{current.title} · rent {current.rentText}</dd>
          <dt className="text-neutral-600">New</dt>
          <dd className="font-medium">
            {choice.title} · <span className="font-mono">{choice.registrationNumber}</span>
          </dd>
          <dt className="text-neutral-600">New rent</dt>
          <dd>{choice.rentText} ({choice.differenceText})</dd>
          <dt className="text-neutral-600">At the shop</dt>
          <dd>{choice.balanceText}</dd>
        </dl>
        <p className="mt-2 text-xs text-neutral-600">
          Same booked times. The reservation fee already paid stays the same. The late return rule now uses this vehicle&apos;s hourly price.
          The customer gets an SMS with the new details.
        </p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="staffAgreed" required className="mt-0.5" />
        <span>I agree to give this vehicle to the customer.</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="customerAgreed" required className="mt-0.5" />
        <span>The customer agreed to this vehicle and the new rent.</span>
      </label>
      <button type="button" onClick={() => setConfirming(false)} className="text-sm font-medium text-brand">
        ← Pick another vehicle
      </button>
    </ActionForm>
  );
}
