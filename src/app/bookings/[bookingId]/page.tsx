import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { FeeBreakdown } from "@/components/fee-breakdown";
import { Countdown } from "@/components/countdown";
import { AutoRefresh } from "@/components/auto-refresh";
import { CARD } from "@/components/styles";
import { StatusBadge } from "@/components/status-badge";
import { requireUser } from "@/server/auth/dal";
import { db } from "@/server/db";
import { loadBookingContext, paymentFor } from "@/server/bookings/core";
import { nextRightAfter, previousRightBefore } from "@/server/bookings/back-to-back";
import { latePerQuarterPaise } from "@/server/domain/pricing/late";
import { formatDuration, formatIstDateTime, formatIstTime, systemClock } from "@/lib/time";
import { formatPaise } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { bookingDeps } from "@/server/bookings";
import { checkBookingOrder } from "@/server/payments/reconcile";

export const metadata = { title: "Booking · RYDER" };

type Props = { params: Promise<{ bookingId: string }> };

export default function BookingPage({ params }: Props) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-lg flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
          <Booking params={params} />
        </Suspense>
      </main>
    </>
  );
}

const PAYMENT_NOTE: Record<string, string> = {
  AUTHORIZED: "Your payment is on hold until the shop confirms.",
  CAPTURED: "Reservation fee paid.",
  RELEASED: "Your payment was not taken; your bank returns it automatically (usually within 5–7 working days).",
  REFUNDED: "Your reservation fee has been refunded (usually 5–7 working days to reach your account).",
};

async function Booking({ params }: Props) {
  const { bookingId } = await params;
  const user = await requireUser(`/bookings/${bookingId}`);
  let ctx = await loadBookingContext(db, bookingId);
  if (!ctx || ctx.customer.id !== user.id) notFound();
  // Still "waiting for payment", or expired unpaid in the last half hour? The customer may have paid without the
  // result reaching us (Back pressed while Razorpay redirected): ask Razorpay, so the page tells the truth.
  const recent = ctx.booking.holdExpiresAt && ctx.booking.holdExpiresAt.getTime() > systemClock().getTime() - 30 * 60_000;
  if ((ctx.booking.status === "HOLD" || (ctx.booking.status === "EXPIRED" && recent)) && (await checkBookingOrder(bookingDeps(), bookingId))) {
    ctx = (await loadBookingContext(db, bookingId))!;
  }
  const b = ctx.booking;
  const payment = await paymentFor(db, b.id);
  const live = ["PENDING_ACCEPTANCE", "CONFIRMED", "ACTIVE"].includes(b.status);
  // D-65: someone booked right after this rental, or this one right after someone else's.
  const nextUp = b.status === "CONFIRMED" || b.status === "ACTIVE" ? await nextRightAfter(db, b) : null;
  const before = b.status === "CONFIRMED" ? await previousRightBefore(db, b) : null;
  const waitPerQuarter = before?.lateChargePercent ? latePerQuarterPaise(before.hourlyPricePaise, before.lateChargePercent) : 0;

  return (
    <div className="space-y-4">
      <Link href="/bookings" className="inline-block text-sm font-medium text-brand">← My bookings</Link>

      <div className={`${CARD} p-5`}>
        <StatusBadge status={b.status} />
        <h1 className="mt-2 text-2xl font-bold tracking-tight">{ctx.vehicle.brand} {ctx.vehicle.model}</h1>
        <p className="mt-1 font-mono text-sm text-neutral-700">Vehicle number: {ctx.vehicle.registrationNumber}</p>
        <p className="mt-1 text-sm text-neutral-600">{formatIstDateTime(b.startAt)} → {formatIstDateTime(b.endAt)} ({formatDuration(b.minutes)})</p>

        {b.status === "HOLD" && (
          <Link href={`/checkout/${b.id}`} className="mt-4 inline-block font-medium text-brand">Continue to payment →</Link>
        )}
        {b.status === "PENDING_ACCEPTANCE" && (
          <div className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <AutoRefresh seconds={10} />
            {b.acceptDeadline ? (
              <>
                The shop has <Countdown until={b.acceptDeadline.toISOString()} doneText="a moment" className="font-semibold" /> left to
                confirm.
              </>
            ) : (
              "Waiting for the shop to confirm."
            )}{" "}
            This page updates by itself, and we&apos;ll send you an SMS either way.
          </div>
        )}
        {b.status === "CONFIRMED" && (
          <p className="mt-4 rounded-lg bg-green-50 p-3 text-sm text-green-900">
            You&apos;re booked. Pick up the vehicle at {formatIstDateTime(b.startAt)}.
          </p>
        )}
        {nextUp && (
          <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Another customer has booked this vehicle right after you. Please return it by {formatIstTime(b.endAt)}.
          </p>
        )}
        {waitPerQuarter > 0 && (
          <p className="mt-3 text-sm text-neutral-700">
            If the vehicle comes back late from the customer before you, you get {formatPaise(waitPerQuarter)} off for every 15 minutes you wait.
          </p>
        )}
        {payment && PAYMENT_NOTE[payment.status] && <p className="mt-3 text-sm text-neutral-700">{PAYMENT_NOTE[payment.status]}</p>}
      </div>

      <div className={`${CARD} p-5`}>
        <FeeBreakdown
          rentPaise={b.rentPaise}
          reservationFeePaise={b.reservationFeePaise}
          deposit={b}
          waitDiscountPaise={b.waitDiscountPaise}
          feeLabel={payment?.status === "CAPTURED" ? "Reservation fee (paid)" : "Reservation fee"}
          convenienceFeePaise={b.convenienceFeePaise}
          onlineLabel={payment?.status === "CAPTURED" ? "Paid online" : "Online payment"}
        />
        {ctx.lateRule && <p className="mt-3 text-xs text-neutral-600">{ctx.lateRule}.</p>}
        {b.lateChargeCollectedPaise ? <p className="mt-1 text-xs text-neutral-600">Late charge paid at the shop: {formatPaise(b.lateChargeCollectedPaise)}</p> : null}
      </div>

      {live && (
        <div className={`${CARD} p-5 text-sm`}>
          <p className="font-semibold">{ctx.shop.name}</p>
          <p className="mt-1 text-neutral-700">{ctx.branch.address}, {ctx.branch.area}, {ctx.city}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href={ctx.directions}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-neutral-300 px-3 py-2 font-medium hover:bg-neutral-50"
            >
              Get directions ↗
            </a>
            {ctx.shopPhone && (
              <a href={`tel:${ctx.shopPhone}`} className="rounded-lg border border-neutral-300 px-3 py-2 font-medium hover:bg-neutral-50">
                Call {formatPhone(ctx.shopPhone)}
              </a>
            )}
          </div>
          <p className="mt-3 text-xs text-neutral-600">Bring your ID and driving licence. Pay the balance and deposit at the shop.</p>
        </div>
      )}
    </div>
  );
}
