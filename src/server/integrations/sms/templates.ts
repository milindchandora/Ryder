/**
 * Every SMS RYDER sends (§13, §17: all templates in one file).
 * Each needs a DLT template ID before live SMS — TODO(OQ-6): fill `dltId` when templates are approved.
 * Variables are filled from data; never hardcode fees or prices.
 */
import { formatPaise } from "@/lib/money";
import { formatIstDateTime, formatIstTime } from "@/lib/time";

type Booking = { startAt: Date; endAt: Date; reservationFeePaise: number; balancePaise: number };
type Vehicle = { brand: string; model: string; registrationNumber?: string };

/** How long a refund takes to show in the customer's account (bank timing, not ours). Told in every refund SMS. */
const REFUND_TIME = "It usually reaches your account in 5-7 working days.";

const when = (b: Booking) => `${formatIstDateTime(b.startAt)}–${formatIstTime(b.endAt)}`;
/** "Honda Activa 6G (GJ06AB1234)": the number tells customer and shop exactly which vehicle (D-45). */
const ride = (v: Vehicle) => `${v.brand} ${v.model}${v.registrationNumber ? ` (${v.registrationNumber})` : ""}`;

export const SMS = {
  shopNewRequest: {
    dltId: "",
    text: (v: Vehicle, b: Booking, link: string, minutes: number) =>
      `RYDER: New booking request for ${ride(v)}, ${when(b)}. Accept or decline within ${minutes} min: ${link}`,
  },
  shopRequestReminder: {
    dltId: "",
    text: (v: Vehicle, link: string, minutesLeft: number) =>
      `RYDER: Reminder - booking request for ${ride(v)} expires in ${minutesLeft} min. Respond now: ${link}`,
  },
  shopMissedRequest: {
    dltId: "",
    text: (v: Vehicle, b: Booking) => `RYDER: You missed a booking request for ${ride(v)}, ${when(b)}. The customer was refunded.`,
  },
  shopNewConfirmed: {
    dltId: "",
    text: (v: Vehicle, b: Booking, link: string) => `RYDER: New confirmed booking - ${ride(v)}, ${when(b)}. Details: ${link}`,
  },
  shopVehicleNotBack: {
    dltId: "",
    text: (v: Vehicle, reg: string, b: Booking, link: string) =>
      `RYDER: ${v.brand} ${v.model} (${reg}) is not back yet and its next customer is due at ${formatIstTime(b.startAt)}. ${link}`,
  },
  customerRequestSent: {
    dltId: "",
    text: (v: Vehicle, b: Booking) =>
      `RYDER: Request sent for ${ride(v)}, ${when(b)}. The shop will confirm shortly. If they don't, your reservation fee is refunded.`,
  },
  customerConfirmed: {
    dltId: "",
    /** `extra`: D-65 lines for bookings back to back (return on time / wait discount); no separate SMS. */
    text: (v: Vehicle, b: Booking, shop: { name: string; directions: string }, lateRule: string | null, deposit: string, extra: string[] = []) =>
      `RYDER: Confirmed! ${ride(v)} at ${shop.name}, ${when(b)}. Paid ${formatPaise(b.reservationFeePaise)}, pay ${formatPaise(b.balancePaise)} at the shop. ` +
      `Deposit: ${deposit}. Bring your ID and licence. Directions: ${shop.directions}${lateRule ? `. ${lateRule}` : ""}` +
      extra.map((x) => ` ${x}`).join(""),
  },
  customerNotConfirmed: {
    dltId: "",
    text: (v: Vehicle, b: Booking) =>
      `RYDER: Your booking for ${ride(v)}, ${when(b)} was not confirmed. Your reservation fee of ${formatPaise(b.reservationFeePaise)} will be refunded. ${REFUND_TIME}`,
  },
  /** D-64: the shop gave the customer another vehicle (the booked one wasn't back). */
  customerVehicleChanged: {
    dltId: "",
    text: (from: Vehicle, to: Vehicle, b: Booking & { rentPaise: number }, shopName: string) =>
      `RYDER: ${shopName} has given you ${ride(to)} instead of ${ride(from)} for ${when(b)}. ` +
      `Total rent ${formatPaise(b.rentPaise)}; pay ${formatPaise(b.balancePaise)} at the shop.`,
  },
  /** D-65: the vehicle was handed over. */
  customerRideStarted: {
    dltId: "",
    text: (v: Vehicle, endAt: Date, shopName: string, latePerQuarterPaise: number | null) =>
      `RYDER: Ride started - ${ride(v)} from ${shopName}. Return by ${formatIstDateTime(endAt)}.` +
      (latePerQuarterPaise ? ` Late return: ${formatPaise(latePerQuarterPaise)} for every 15 min.` : ""),
  },
  /** D-65: the vehicle was returned. */
  customerRideCompleted: {
    dltId: "",
    text: (v: Vehicle, returnedAt: Date, lateChargePaise: number) =>
      `RYDER: Ride completed - ${ride(v)} returned at ${formatIstTime(returnedAt)}.` +
      (lateChargePaise > 0 ? ` Late charge paid: ${formatPaise(lateChargePaise)}.` : "") +
      " Thanks for riding with RYDER.",
  },
  /** D-65: sent once, 30 min before the return, only when another customer is booked right after. */
  customerReturnReminder: {
    dltId: "",
    text: (v: Vehicle, endAt: Date, shopName: string, latePerQuarterPaise: number | null) =>
      `RYDER: Another customer is booked on ${ride(v)} right after you. Please return it to ${shopName} by ${formatIstTime(endAt)}.` +
      (latePerQuarterPaise ? ` Late return: ${formatPaise(latePerQuarterPaise)} for every 15 min.` : ""),
  },
  customerPickupReminder: {
    dltId: "",
    text: (v: Vehicle, b: Booking, shop: { name: string; directions: string }) =>
      `RYDER: Pickup at ${formatIstTime(b.startAt)} - ${ride(v)} at ${shop.name}. Bring your ID and licence. Directions: ${shop.directions}`,
  },
  customerCancelledByPlatform: {
    dltId: "",
    text: (v: Vehicle, b: Booking) =>
      `RYDER: Your booking for ${ride(v)}, ${when(b)} was cancelled by RYDER and your reservation fee of ${formatPaise(b.reservationFeePaise)} is being refunded. ${REFUND_TIME}`,
  },
  shopGraceReminder: {
    dltId: "",
    text: (shop: string, lockDate: string, link: string) =>
      `RYDER: ${shop}'s free trial or paid month has ended. Subscribe before ${lockDate} to keep your vehicles listed: ${link}`,
  },
  shopBoosterEnding: {
    dltId: "",
    text: (shop: string, extra: number, lastDay: string, link: string) =>
      `RYDER: ${shop}'s extra vehicles end after ${lastDay}. Recharge a plan big enough for them, or ${extra} vehicle${extra === 1 ? "" : "s"} will be set to Inactive: ${link}`,
  },
  shopVehiclesSwitchedOff: {
    dltId: "",
    text: (shop: string, n: number, link: string) =>
      `RYDER: ${n} of ${shop}'s newest vehicle${n === 1 ? " was" : "s were"} set to Inactive to fit your plan. Bookings already made still go ahead. Add extra vehicles or a bigger plan: ${link}`,
  },
  shopLocked: {
    dltId: "",
    text: (shop: string, link: string) =>
      `RYDER: ${shop} is now locked because the subscription wasn't paid. Your data is kept. Subscribe any time to restore everything: ${link}`,
  },
  shopSuspended: {
    dltId: "",
    text: (shop: string, reason: string) =>
      `RYDER: ${shop} has been suspended by RYDER (${reason}). Your vehicles are not listed and upcoming bookings are cancelled and refunded. Contact RYDER support.`,
  },
  shopRestored: {
    dltId: "",
    text: (shop: string, link: string) => `RYDER: ${shop} is no longer suspended by RYDER. Open your dashboard: ${link}`,
  },
  shopVehicleSuspended: {
    dltId: "",
    text: (v: Vehicle, reason: string) =>
      `RYDER: ${ride(v)} has been suspended by RYDER (${reason}). It is not listed and its upcoming bookings are cancelled and refunded. Contact RYDER support.`,
  },
  shopVehicleRestored: {
    dltId: "",
    text: (v: Vehicle, link: string) => `RYDER: ${ride(v)} is no longer suspended. It is set to Inactive; switch it on when it's ready: ${link}`,
  },
} as const;
