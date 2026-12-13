import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { FeeBreakdown } from "@/components/fee-breakdown";
import { formatPaise } from "@/lib/money";
import { Countdown } from "@/components/countdown";
import { requireUser } from "@/server/auth/dal";
import { db } from "@/server/db";
import { loadBookingContext, paymentFor } from "@/server/bookings/core";
import { getPaymentGateway } from "@/server/integrations/razorpay";
import { formatDuration, formatIstDateTime, systemClock } from "@/lib/time";
import { eq } from "drizzle-orm";
import { businessSettings } from "@/server/db/schema";
import { CARD } from "@/components/styles";
import { PayButton } from "./pay-button";
import { bookingDeps } from "@/server/bookings";
import { checkBookingOrder } from "@/server/payments/reconcile";

export const metadata = { title: "Checkout · RYDER" };

type Props = { params: Promise<{ bookingId: string }>; searchParams: Promise<{ payment?: string }> };

export default function CheckoutPage({ params, searchParams }: Props) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-lg flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
          <Checkout params={params} searchParams={searchParams} />
        </Suspense>
      </main>
    </>
  );
}

async function Checkout({ params, searchParams }: Props) {
  const { bookingId } = await params;
  const failed = (await searchParams).payment === "failed";
  const user = await requireUser(`/checkout/${bookingId}`);
  const ctx = await loadBookingContext(db, bookingId);
  if (!ctx || ctx.customer.id !== user.id) notFound();
  const b = ctx.booking;
  if (b.status !== "HOLD") redirect(`/bookings/${b.id}`);
  // Back pressed while Razorpay was redirecting: the payment may be done without us hearing of it. Ask Razorpay.
  if (await checkBookingOrder(bookingDeps(), b.id, 20_000)) redirect(`/bookings/${b.id}`);
  const payment = await paymentFor(db, b.id);
  const expired = !b.holdExpiresAt || b.holdExpiresAt <= systemClock();
  const [settings] = await db
    .select({ acceptTimeoutMin: businessSettings.acceptTimeoutMin })
    .from(businessSettings)
    .where(eq(businessSettings.businessId, b.businessId));

  return (
    <div className="space-y-4">
      <div className={`${CARD} p-5`}>
        <p className="text-sm font-medium text-brand">Checkout</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{ctx.vehicle.brand} {ctx.vehicle.model}</h1>
        <p className="mt-1 font-mono text-sm text-neutral-700">Vehicle number: {ctx.vehicle.registrationNumber}</p>
        <p className="mt-1 text-sm text-neutral-600">{ctx.shop.name}, {ctx.branch.area}</p>
        <p className="text-sm text-neutral-600">{formatIstDateTime(b.startAt)} → {formatIstDateTime(b.endAt)} ({formatDuration(b.minutes)})</p>
      </div>
      <div className={`${CARD} p-5`}>
        <FeeBreakdown rentPaise={b.rentPaise} reservationFeePaise={b.reservationFeePaise} deposit={b} convenienceFeePaise={b.convenienceFeePaise} />
        {ctx.lateRule && <p className="mt-3 text-xs text-neutral-600">{ctx.lateRule}.</p>}
        <p className="mt-1 text-xs text-neutral-600">Bring your ID and driving licence; the shop checks them at pickup.</p>
      </div>
      {expired || !payment ? (
        <div className="rounded-2xl bg-red-50 p-4 text-sm text-red-800">
          Your time to pay has run out, so the vehicle was released.{" "}
          <a href="/search" className="font-semibold underline">Search again</a>
        </div>
      ) : (
        <div className={`${CARD} space-y-3 p-5`}>
          <p className="flex items-center justify-between gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <span>We&apos;re holding this vehicle for you</span>
            <Countdown until={b.holdExpiresAt!.toISOString()} doneText="0:00" className="text-lg font-bold" />
          </p>
          {failed && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
              The payment didn&apos;t go through. No money was taken for it — you can try again.
            </p>
          )}
          <PayButton
            bookingId={b.id}
            keyId={getPaymentGateway().keyId}
            orderId={payment.razorpayOrderId}
            amountPaise={payment.amountPaise}
            convenienceFeePaise={b.convenienceFeePaise}
            phone={ctx.customer.phone}
            name={ctx.customer.name}
            description={
              b.convenienceFeePaise > 0
                ? `Reservation fee ${formatPaise(b.reservationFeePaise)} + online payment charge ${formatPaise(b.convenienceFeePaise)}: ${ctx.vehicle.brand} ${ctx.vehicle.model} at ${ctx.shop.name}`
                : `Reservation fee: ${ctx.vehicle.brand} ${ctx.vehicle.model} at ${ctx.shop.name}`
            }
            holdExpiresAt={b.holdExpiresAt!.toISOString()}
          />
          <p className="text-xs text-neutral-500">
            {b.acceptMode === "MANUAL"
              ? `After you pay, the shop has ${settings?.acceptTimeoutMin ?? "a few"} minutes to confirm. If they don't, the full fee comes back to you.`
              : "Your booking is confirmed as soon as you pay."}
          </p>
        </div>
      )}
    </div>
  );
}
