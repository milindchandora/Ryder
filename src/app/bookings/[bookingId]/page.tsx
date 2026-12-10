import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { FeeBreakdown } from "@/components/fee-breakdown";
import { requireUser } from "@/server/auth/dal";
import { db } from "@/server/db";
import { loadBookingContext, paymentFor } from "@/server/bookings/core";
import { BOOKING_STATUS_LABEL } from "@/server/domain/booking/labels";
import { formatIstDateTime } from "@/lib/time";
import { formatPaise } from "@/lib/money";
import { formatPhone } from "@/lib/phone";

export const metadata = { title: "Booking · RYDER" };

type Props = { params: Promise<{ bookingId: string }> };

export default function BookingPage({ params }: Props) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-lg flex-1 px-6 py-8">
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
  const ctx = await loadBookingContext(db, bookingId);
  if (!ctx || ctx.customer.id !== user.id) notFound();
  const b = ctx.booking;
  const payment = await paymentFor(db, b.id);
  const live = ["PENDING_ACCEPTANCE", "CONFIRMED", "ACTIVE"].includes(b.status);

  return (
    <div className="space-y-5">
      <Link href="/bookings" className="text-sm underline">← My bookings</Link>
      <div>
        <p className={`text-sm font-semibold ${b.status === "CONFIRMED" ? "text-green-700" : b.status === "PENDING_ACCEPTANCE" ? "text-amber-700" : ""}`}>
          {BOOKING_STATUS_LABEL[b.status]}
        </p>
        <h1 className="text-2xl font-semibold">{ctx.vehicle.brand} {ctx.vehicle.model}</h1>
        <p className="font-mono text-sm text-neutral-700">Vehicle number: {ctx.vehicle.registrationNumber}</p>
        <p className="text-sm text-neutral-600">{formatIstDateTime(b.startAt)} → {formatIstDateTime(b.endAt)} ({b.hours} h)</p>
      </div>
      {b.status === "HOLD" && (
        <Link href={`/checkout/${b.id}`} className="underline">Continue to payment</Link>
      )}
      {b.status === "PENDING_ACCEPTANCE" && (
        <p className="text-sm text-neutral-700">The shop has up to 10 minutes to confirm. We&apos;ll send you an SMS either way. This page updates when you reload it.</p>
      )}
      {payment && PAYMENT_NOTE[payment.status] && <p className="text-sm text-neutral-700">{PAYMENT_NOTE[payment.status]}</p>}

      <div className="rounded-xl border border-neutral-200 p-4">
        <FeeBreakdown
          rentPaise={b.rentPaise}
          reservationFeePaise={b.reservationFeePaise}
          deposit={b}
          waitDiscountPaise={b.waitDiscountPaise}
          feeLabel={payment?.status === "CAPTURED" ? "Reservation fee (paid)" : "Reservation fee"}
        />
        {ctx.lateRule && <p className="mt-3 text-xs text-neutral-600">{ctx.lateRule}.</p>}
        {b.lateChargeCollectedPaise ? <p className="mt-1 text-xs text-neutral-600">Late charge paid at the shop: {formatPaise(b.lateChargeCollectedPaise)}</p> : null}
      </div>

      {live && (
        <div className="rounded-xl border border-neutral-200 p-4 text-sm">
          <p className="font-semibold">{ctx.shop.name}</p>
          <p className="text-neutral-700">{ctx.branch.address}, {ctx.branch.area}, {ctx.city}</p>
          {ctx.shopPhone && <p><a href={`tel:${ctx.shopPhone}`} className="underline">{formatPhone(ctx.shopPhone)}</a></p>}
          <a href={ctx.directions} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block underline">Get directions</a>
          <p className="mt-2 text-xs text-neutral-600">Bring your ID and driving licence. Pay the balance and deposit at the shop.</p>
        </div>
      )}
    </div>
  );
}
