/**
 * Booking states and the transitions allowed between them (RYDER_INSTRUCTIONS.md §9).
 * Every status change must go through a function that calls `assertTransition` and writes a booking_event.
 * CANCELLED and NO_SHOW arrive with the cancellation policy (D-17).
 */
export const BOOKING_STATUSES = [
  "HOLD",
  "PENDING_ACCEPTANCE",
  "CONFIRMED",
  "ACTIVE",
  "COMPLETED",
  "EXPIRED",
  "DECLINED",
  "CANCELLED_BY_PLATFORM",
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

const ALLOWED: Record<BookingStatus, readonly BookingStatus[]> = {
  HOLD: ["PENDING_ACCEPTANCE", "CONFIRMED", "EXPIRED"], // paid (MANUAL / AUTO) or 5 minutes passed
  PENDING_ACCEPTANCE: ["CONFIRMED", "DECLINED", "EXPIRED", "CANCELLED_BY_PLATFORM"],
  CONFIRMED: ["ACTIVE", "CANCELLED_BY_PLATFORM"],
  ACTIVE: ["COMPLETED"],
  COMPLETED: [],
  EXPIRED: [],
  DECLINED: [],
  CANCELLED_BY_PLATFORM: [],
};

export function canTransition(from: BookingStatus, to: BookingStatus): boolean {
  return ALLOWED[from].includes(to);
}

export function assertTransition(from: BookingStatus, to: BookingStatus): void {
  if (!canTransition(from, to)) throw new Error(`Booking can't go from ${from} to ${to}`);
}

/** §8.4: statuses that hold the vehicle's time slot. */
export const SLOT_OCCUPYING: readonly BookingStatus[] = ["HOLD", "PENDING_ACCEPTANCE", "CONFIRMED", "ACTIVE"];

export function occupiesSlot(status: BookingStatus): boolean {
  return SLOT_OCCUPYING.includes(status);
}

/** D-10: a hold lasts 5 minutes. */
export const HOLD_MINUTES = 5;
