"use client";

import { useEffect } from "react";

/**
 * Payments leave our page for Razorpay and the bank (redirect mode). Pressing Back later can show the browser's
 * saved copy of the page from before paying (back/forward cache), e.g. a pay button stuck on "Waiting for
 * payment…". When the page is shown from that copy, load it again so the server says how things are now
 * (a paid booking goes straight to its booking page).
 */
export function useFreshOnBack() {
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
}
