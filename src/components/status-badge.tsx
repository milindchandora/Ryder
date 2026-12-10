import { BOOKING_STATUS_LABEL } from "@/server/domain/booking/labels";
import type { BookingStatus } from "@/server/domain/booking/lifecycle";

const TONE: Partial<Record<BookingStatus, string>> = {
  CONFIRMED: "bg-green-50 text-green-800",
  ACTIVE: "bg-sky-50 text-sky-900",
  COMPLETED: "bg-neutral-100 text-neutral-700",
  PENDING_ACCEPTANCE: "bg-amber-50 text-amber-900",
  HOLD: "bg-amber-50 text-amber-900",
};

/** A booking's state as a small coloured pill. Ended-without-renting states are red. */
export function StatusBadge({ status }: { status: BookingStatus }) {
  const tone = TONE[status] ?? "bg-red-50 text-red-800";
  return <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>{BOOKING_STATUS_LABEL[status]}</span>;
}
