"use server";

import { refresh } from "next/cache";
import { authorizeShop } from "@/server/auth/dal";
import type { FormState } from "@/components/action-form";
import { bookingDeps } from "@/server/bookings";
import { acceptBooking, declineBooking, markPickup, markReturn } from "@/server/bookings/shop-actions";
import { swapVehicle } from "@/server/bookings/swap";
import { parseRupeesToPaise } from "@/lib/money";

// Every action: authorizeShop("booking.handle") — login, role, own shop, shop state — then the booking service.

async function run(businessId: string, fn: (userId: string) => Promise<{ ok: true } | { ok: false; error: string }>, message: string): Promise<FormState> {
  const auth = await authorizeShop(businessId, "booking.handle");
  if (!auth.ok) return { error: auth.error };
  const result = await fn(auth.user.id);
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message };
}

export async function acceptBookingAction(businessId: string, bookingId: string): Promise<FormState> {
  return run(businessId, (u) => acceptBooking(bookingDeps(), businessId, bookingId, u), "Accepted. The customer has been told.");
}

export async function declineBookingAction(businessId: string, bookingId: string): Promise<FormState> {
  return run(businessId, (u) => declineBooking(bookingDeps(), businessId, bookingId, u), "Declined. The customer will be refunded.");
}

export async function pickupAction(businessId: string, bookingId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const documentsVerified = fd.get("documentsVerified") === "on";
  return run(businessId, (u) => markPickup(bookingDeps(), businessId, bookingId, u, { documentsVerified }), "Marked as picked up.");
}

export async function returnAction(businessId: string, bookingId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const raw = fd.get("collected");
  let collectedPaise: number | undefined;
  if (typeof raw === "string" && raw.trim() !== "") {
    const p = parseRupeesToPaise(raw);
    if (p === null) return { error: "Enter the late charge collected in rupees, e.g. 30." };
    collectedPaise = p;
  }
  return run(businessId, (u) => markReturn(bookingDeps(), businessId, bookingId, u, { collectedPaise }), "Marked as returned.");
}

/** D-64: give the waiting customer another free vehicle of the shop. */
export async function swapVehicleAction(businessId: string, bookingId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const vehicleId = fd.get("vehicle");
  if (typeof vehicleId !== "string" || !vehicleId) return { error: "Pick the vehicle to give instead." };
  const customerAgreed = fd.get("customerAgreed") === "on";
  const staffAgreed = fd.get("staffAgreed") === "on";
  return run(businessId, (u) => swapVehicle(bookingDeps(), businessId, bookingId, u, { vehicleId, customerAgreed, staffAgreed }), "Vehicle changed. The customer has been sent the new details.");
}
