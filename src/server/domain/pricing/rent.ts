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
 * rent = full_days × price_24h + min(extra_hours × hourly, price_24h)
 * `hours` must be a whole number ≥ 1 (D-11).
 */
export function rentForHours(hours: number, p: VehiclePrices): Paise {
  if (!Number.isInteger(hours) || hours < 1) throw new Error(`Rental length must be whole hours ≥ 1, got ${hours}`);
  const fullDays = Math.floor(hours / 24);
  const extraHours = hours % 24;
  return fullDays * p.dayPricePaise + Math.min(extraHours * p.hourlyPricePaise, p.dayPricePaise);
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
