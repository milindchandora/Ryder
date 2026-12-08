import "server-only";
import { db } from "@/server/db";
import { systemClock } from "@/lib/time";
import { getPaymentGateway } from "@/server/integrations/razorpay";
import type { BookingDeps } from "./core";

/** The real dependencies for booking code (tests pass their own: test DB, fake clock, fake gateway). */
export function bookingDeps(): BookingDeps {
  return { db, clock: systemClock, gateway: getPaymentGateway(), appUrl: appUrl() };
}

export function appUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}
