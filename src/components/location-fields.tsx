"use client";

import { useState } from "react";
import { inputClass } from "./fields";

/**
 * D-71: the shop's position on the profile form. The owner stands at the shop and taps the button (the phone's
 * own location, after the browser asks), or types the numbers. Saved with the rest of the profile.
 */
export function ShopLocationFields({ latitude, longitude }: { latitude: number | null; longitude: number | null }) {
  const [lat, setLat] = useState(latitude?.toString() ?? "");
  const [lng, setLng] = useState(longitude?.toString() ?? "");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function useHere() {
    if (!("geolocation" in navigator)) return setNote("This browser can't share its location. Type the numbers instead.");
    setBusy(true);
    setNote(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLat(p.coords.latitude.toFixed(5));
        setLng(p.coords.longitude.toFixed(5));
        setBusy(false);
        setNote(`Got it (accurate to about ${Math.round(p.coords.accuracy)} m). Press “Save profile” to keep it.`);
      },
      () => {
        setBusy(false);
        setNote("Location was not shared. Allow location for RYDER in the browser, or type the numbers.");
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Shop location</legend>
      <p className="text-xs text-neutral-500">
        Customers nearby see your shop first. Stand at the shop and tap the button, or copy the numbers from Google Maps.
      </p>
      <button
        type="button"
        onClick={useHere}
        disabled={busy}
        className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50"
      >
        {busy ? "Finding you…" : "Use my current location"}
      </button>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-neutral-600">
          Latitude
          <input name="latitude" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="22.30720" className={`${inputClass} mt-1`} />
        </label>
        <label className="text-xs text-neutral-600">
          Longitude
          <input name="longitude" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="73.18120" className={`${inputClass} mt-1`} />
        </label>
      </div>
      {note && <p className="text-xs text-neutral-600">{note}</p>}
    </fieldset>
  );
}
