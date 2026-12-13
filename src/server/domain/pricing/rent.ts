/**
 * Rental price rules (RYDER_INSTRUCTIONS.md §10.2, §10.3, D-06).
 * Pure functions, all amounts in integer paise.
 */
import type { Paise } from "@/lib/money";

export type VehiclePrices = {
  hourlyPricePaise: Paise;
  dayPricePaise: Paise; // the "24-hour price"
};

export type VehiclePricing = VehiclePrices & {
  reservationFeePaise: Paise;
  minDurationHours: number;
};

/**
 * rent = full_days × price_24h + min(extra_time × hourly, price_24h), where extra time is counted in
 * half hours and a half hour costs half the hourly price, rounded up to a whole paisa (D-61).
 * `minutes` must be a whole number of half hours, at least one.
 */
export function rentForMinutes(minutes: number, p: VehiclePrices): Paise {
  if (!Number.isInteger(minutes) || minutes < 30 || minutes % 30 !== 0) {
    throw new Error(`Rental length must be whole half hours, got ${minutes} min`);
  }
  const fullDays = Math.floor(minutes / (24 * 60));
  const extraHalfHours = (minutes % (24 * 60)) / 30;
  return fullDays * p.dayPricePaise + Math.min(Math.ceil((extraHalfHours * p.hourlyPricePaise) / 2), p.dayPricePaise);
}

/** Rent for whole hours (§10.2); the minimum duration is set in hours. */
export function rentForHours(hours: number, p: VehiclePrices): Paise {
  if (!Number.isInteger(hours) || hours < 1) throw new Error(`Rental length must be whole hours ≥ 1, got ${hours}`);
  return rentForMinutes(hours * 60, p);
}

/** The smallest rent a customer can ever pay for this vehicle: the rent for its minimum duration. */
export function minimumRentPaise(p: VehiclePricing): Paise {
  return rentForHours(p.minDurationHours, p);
}

/** Error message shown when D-06 would be broken. */
export const MIN_RENT_BELOW_FEE = "Minimum rent must be at least the reservation fee.";

/**
 * D-06: rent can never be lower than the reservation fee.
 * Because rent only grows with hours, checking the minimum duration covers every booking.
 * This also catches a 24-hour price below the fee (the 24-hour cap would otherwise push rent under it).
 */
export function rentCoversFee(p: VehiclePricing): boolean {
  return minimumRentPaise(p) >= p.reservationFeePaise;
}
