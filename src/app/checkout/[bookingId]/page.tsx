import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { FeeBreakdown } from "@/components/fee-breakdown";
import { Countdown } from "@/components/countdown";
import { requireUser } from "@/server/auth/dal";
import { db } from "@/server/db";
import { loadBookingContext, paymentFor } from "@/server/bookings/core";
import { getPaymentGateway } from "@/server/integrations/razorpay";
import { formatIstDateTime, systemClock } from "@/lib/time";
import { PayButton } from "./pay-button";

export const metadata = { title: "Checkout · RYDER" };

type Props = { params: Promise<{ bookingId: string }> };

export default function CheckoutPage({ params }: Props) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-lg flex-1 px-6 py-8">
        <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
          <Checkout params={params} />
        </Suspense>
      </main>
    </>
  );
}

async function Checkout({ params }: Props) {
  const { bookingId } = await params;
  const user = await requireUser(`/checkout/${bookingId}`);
  const ctx = await loadBookingContext(db, bookingId);
  if (!ctx || ctx.customer.id !== user.id) notFound();
  const b = ctx.booking;
  if (b.status !== "HOLD") redirect(`/bookings/${b.id}`);
  const payment = await paymentFor(db, b.id);
  const expired = !b.holdExpiresAt || b.holdExpiresAt <= systemClock();

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">{ctx.vehicle.brand} {ctx.vehicle.model}</h1>
        <p className="font-mono text-sm text-neutral-700">Vehicle number: {ctx.vehicle.registrationNumber}</p>
        <p className="text-sm text-neutral-600">{ctx.shop.name}, {ctx.branch.area} · {formatIstDateTime(b.startAt)} → {formatIstDateTime(b.endAt)} ({b.hours} h)</p>
      </div>
      <div className="rounded-xl border border-neutral-200 p-4">
        <FeeBreakdown rentPaise={b.rentPaise} reservationFeePaise={b.reservationFeePaise} deposit={b} />
        {ctx.lateRule && <p className="mt-3 text-xs text-neutral-600">{ctx.lateRule}.</p>}
        <p className="mt-1 text-xs text-neutral-600">Bring your ID and driving licence; the shop checks them at pickup.</p>
      </div>
      {expired || !payment ? (
        <p className="text-sm text-red-600">Your 5 minutes to pay have run out. <a href="/search" className="underline">Search again</a>.</p>
      ) : (
        <>
          <p className="text-sm">
            We&apos;re holding this vehicle for you for <Countdown until={b.holdExpiresAt!.toISOString()} doneText="0:00 — time's up" className="font-semibold" />.
          </p>
          <PayButton
            bookingId={b.id}
            keyId={getPaymentGateway().keyId}
            orderId={payment.razorpayOrderId}
            amountPaise={payment.amountPaise}
            phone={ctx.customer.phone}
            name={ctx.customer.name}
            description={`Reservation fee: ${ctx.vehicle.brand} ${ctx.vehicle.model} at ${ctx.shop.name}`}
            holdExpiresAt={b.holdExpiresAt!.toISOString()}
          />
          <p className="text-xs text-neutral-500">
            {b.acceptMode === "MANUAL"
              ? "After you pay, the shop has 10 minutes to confirm. If they don't, the full fee comes back to you."
              : "Your booking is confirmed as soon as you pay."}
          </p>
        </>
      )}
    </div>
  );
}
