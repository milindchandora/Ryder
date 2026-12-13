import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Card, Field, RupeeInput } from "@/components/fields";
import { Countdown } from "@/components/countdown";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { loadBookingContext } from "@/server/bookings/core";
import { lateChargeNow, waitDiscountFor, PICKUP_EARLY_MINUTES } from "@/server/bookings/shop-actions";
import { vehicleStillOut } from "@/server/bookings/queries";
import { BOOKING_STATUS_LABEL } from "@/server/domain/booking/labels";
import { describeDeposit } from "@/server/domain/pricing/deposit";
import { formatDuration, formatIstDateTime, formatIstTime, systemClock } from "@/lib/time";
import { formatPaise, paiseToRupeeInput } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { acceptBookingAction, declineBookingAction, pickupAction, returnAction } from "@/app/business/booking-actions";

type Props = { params: Promise<{ businessId: string; bookingId: string }> };

export default function ShopBookingPage({ params }: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <BookingDetail params={params} />
    </Suspense>
  );
}

async function BookingDetail({ params }: Props) {
  const { businessId, bookingId } = await params;
  await requireShopAccess(businessId, "booking.handle");
  const ctx = await loadBookingContext(db, bookingId);
  if (!ctx || ctx.booking.businessId !== businessId) notFound();
  const b = ctx.booking;
  const now = systemClock();

  const discount = b.status === "CONFIRMED" ? await waitDiscountFor(db, b) : null;
  const stillOut = b.status === "CONFIRMED" ? await vehicleStillOut(db, b.vehicleId, b.startAt) : null;
  const lateNow = b.status === "ACTIVE" ? lateChargeNow(b, now) : 0;
  const balanceDue = b.balancePaise - (b.status === "CONFIRMED" ? (discount?.paise ?? 0) : b.waitDiscountPaise);

  return (
    <div className="space-y-4">
      <Link href={`/business/${businessId}/bookings`} className="text-sm underline">← All bookings</Link>

      <Card title={`${ctx.vehicle.brand} ${ctx.vehicle.model} · ${ctx.vehicle.registrationNumber}`}>
        <p className="text-sm font-medium">{BOOKING_STATUS_LABEL[b.status]}</p>
        <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <Row label="Customer">{ctx.customer.name ?? "—"} · <a className="underline" href={`tel:${ctx.customer.phone}`}>{formatPhone(ctx.customer.phone)}</a></Row>
          <Row label="Time">{formatIstDateTime(b.startAt)} → {formatIstDateTime(b.endAt)} ({formatDuration(b.minutes)})</Row>
          <Row label="Total rent">{formatPaise(b.rentPaise)}</Row>
          <Row label="Reservation fee (paid online)">{formatPaise(b.reservationFeePaise)}</Row>
          <Row label="Security deposit (collect at pickup)">{describeDeposit(b)}</Row>
          {b.waitDiscountPaise > 0 && <Row label="Wait discount">−{formatPaise(b.waitDiscountPaise)}</Row>}
          <Row label="Balance to collect">{formatPaise(balanceDue)}</Row>
          {b.lateChargeCalculatedPaise !== null && (
            <Row label="Late charge">
              {formatPaise(b.lateChargeCollectedPaise ?? 0)} collected (calculated {formatPaise(b.lateChargeCalculatedPaise)})
            </Row>
          )}
          <Row label="Late rule">{ctx.lateRule ?? "Off"}</Row>
        </dl>
      </Card>

      {b.status === "PENDING_ACCEPTANCE" && b.acceptDeadline && (
        <Card title="Accept this request?">
          <p className="mb-3 text-sm text-amber-700">
            Answer within <Countdown until={b.acceptDeadline.toISOString()} doneText="— time's up, the customer is being refunded" />.
            If you don&apos;t answer, the request expires and the customer is refunded.
          </p>
          <div className="flex flex-wrap gap-3">
            <ActionForm action={acceptBookingAction.bind(null, businessId, b.id)} submitLabel="Accept" pendingLabel="Accepting…" className="" />
            <ActionForm action={declineBookingAction.bind(null, businessId, b.id)} submitLabel="Decline" pendingLabel="Declining…" variant="danger" confirm="Decline this request? The customer will be refunded." className="" />
          </div>
        </Card>
      )}

      {b.status === "CONFIRMED" && (
        <Card title="Pickup">
          {stillOut && (
            <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
              This vehicle is still out with the previous customer (due back {formatIstTime(stillOut.endAt)}). Mark that return first.
            </p>
          )}
          {discount && (
            <p className="mb-3 rounded-lg bg-green-50 p-3 text-sm text-green-800">
              The customer waited for a late return, so they get {formatPaise(discount.paise)} off — paid for by the late charge you collected.
            </p>
          )}
          {now.getTime() < b.startAt.getTime() - PICKUP_EARLY_MINUTES * 60_000 ? (
            <p className="text-sm text-neutral-600">Pickup can be marked from {PICKUP_EARLY_MINUTES} minutes before {formatIstTime(b.startAt)}.</p>
          ) : (
            <ActionForm action={pickupAction.bind(null, businessId, b.id)} submitLabel={`Collected ${formatPaise(balanceDue)} — hand over vehicle`} pendingLabel="Saving…">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="documentsVerified" className="mt-0.5" />
                <span>Documents verified — I checked the customer&apos;s ID and driving licence.</span>
              </label>
            </ActionForm>
          )}
        </Card>
      )}

      {b.status === "ACTIVE" && (
        <Card title="Return">
          {lateNow > 0 ? (
            <p className="mb-3 text-sm">
              Returned late: the late charge is <strong>{formatPaise(lateNow)}</strong> (due back {formatIstTime(b.endAt)}).
              Record what you collected — it may be less, never more.
            </p>
          ) : (
            <p className="mb-3 text-sm text-neutral-600">On time — no late charge. Due back {formatIstTime(b.endAt)}.</p>
          )}
          <ActionForm action={returnAction.bind(null, businessId, b.id)} submitLabel="Mark returned" pendingLabel="Saving…">
            {lateNow > 0 && (
              <Field label="Late charge collected (₹)">
                <RupeeInput name="collected" defaultValue={paiseToRupeeInput(lateNow)} />
              </Field>
            )}
          </ActionForm>
        </Card>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-neutral-500">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
