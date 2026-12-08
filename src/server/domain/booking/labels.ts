import type { BookingStatus } from "./lifecycle";

/** Plain-language booking status, used on shop and customer screens. */
export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  HOLD: "Waiting for payment",
  PENDING_ACCEPTANCE: "Waiting for the shop to accept",
  CONFIRMED: "Confirmed",
  ACTIVE: "Picked up",
  COMPLETED: "Returned",
  DECLINED: "Declined by the shop — fee refunded",
  EXPIRED: "Not confirmed — fee refunded",
  CANCELLED_BY_PLATFORM: "Cancelled by RYDER — fee refunded",
};
