"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  CUSTOMER_LOCATION_COOKIE,
  CUSTOMER_LOCATION_MAX_AGE_S,
  formatCustomerLocation,
} from "@/server/domain/shop/location";

/**
 * "Show shops near me" (D-71). The phone's position is kept only in a cookie on this phone, rounded to about
 * 100 m, so the server can sort shops by distance. RYDER never saves it. "Stop" removes the cookie.
 */
export function NearMeButton({ active }: { active: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  function setCookie(value: string, maxAge: number) {
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${CUSTOMER_LOCATION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`;
  }

  function find() {
    if (!("geolocation" in navigator)) return setNote("This browser can't share its location.");
    setBusy(true);
    setNote(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setCookie(formatCustomerLocation({ lat: p.coords.latitude, lng: p.coords.longitude }), CUSTOMER_LOCATION_MAX_AGE_S);
        setBusy(false);
        router.refresh();
      },
      () => {
        setBusy(false);
        setNote("Location was not shared. Allow location for RYDER in your browser to see the nearest shops first.");
      },
      { timeout: 15_000, maximumAge: 5 * 60_000 },
    );
  }

  function stop() {
    setCookie("", 0);
    router.refresh();
  }

  return (
    <div className="text-sm">
      {active ? (
        <p className="text-neutral-600">
          <span aria-hidden>📍</span> Nearest shops first ·{" "}
          <button type="button" onClick={find} className="font-semibold text-brand">Update</button>{" "}
          ·{" "}
          <button type="button" onClick={stop} className="font-semibold text-neutral-600 underline">Stop</button>
        </p>
      ) : (
        <button
          type="button"
          onClick={find}
          disabled={busy}
          className="rounded-full border border-brand px-3 py-1.5 font-semibold text-brand hover:bg-brand-soft disabled:opacity-50"
        >
          <span aria-hidden>📍</span> {busy ? "Finding you…" : "Show shops near me"}
        </button>
      )}
      {note && <p className="mt-1 text-xs text-neutral-600">{note}</p>}
    </div>
  );
}
