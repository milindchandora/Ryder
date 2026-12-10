import { Suspense } from "react";
import Link from "next/link";
import { Card } from "@/components/fields";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { can } from "@/server/domain/shop/rules";
import { summarizeHours } from "@/server/domain/shop/opening-hours";
import { getShopDetails } from "@/server/shops/shops";
import { listVehicles } from "@/server/shops/vehicles";
import { listMembers } from "@/server/shops/staff";
import { formatPaise } from "@/lib/money";
import { directionsUrl } from "@/server/domain/shop/maps";
import { countPendingRequests } from "@/server/bookings/queries";
import { closeUntil, isClosedNow, nextOpeningAfter } from "@/server/domain/shop/closing";
import { pickupsWhileClosed } from "@/server/shops/closing";
import { isShopEditable } from "@/server/domain/shop/rules";
import { formatIstDateTime, systemClock } from "@/lib/time";
import { closeShopAction, reopenShopAction } from "@/app/business/closing-actions";
import { OpenSwitch } from "@/app/business/open-switch";
import { AcceptModeSelect } from "@/components/accept-mode-select";
import { setAcceptModeAction } from "@/app/business/actions";

type Props = { params: Promise<{ businessId: string }> };

export default function ShopOverviewPage({ params }: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <Overview params={params} />
    </Suspense>
  );
}

async function Overview({ params }: Props) {
  const { businessId } = await params;
  const { role, business } = await requireShopAccess(businessId);
  const [shop, vehicleRows, members, pending] = await Promise.all([
    getShopDetails(db, businessId),
    listVehicles(db, businessId),
    listMembers(db, businessId),
    countPendingRequests(db, businessId),
  ]);
  if (!shop) return <p>Shop setup is incomplete. Contact RYDER support.</p>;

  const now = systemClock();
  const closed = isClosedNow(shop.settings.closedUntil, now);
  const stillBooked = closed ? await pickupsWhileClosed(db, businessId, now, shop.settings.closedUntil!) : 0;
  // Closed: customers can pick up again from the next opening after the switch turns itself back on.
  const reopensAt = closed ? nextOpeningAfter(shop.settings.closedUntil!, shop.hours) : null;
  // Open: switching off would stop new bookings until this time.
  const wouldCloseUntil = closeUntil(now, shop.hours);
  const canClose = can(role, "shop.closeForAWhile") && isShopEditable(business.status);
  const active = vehicleRows.filter((r) => r.vehicle.status === "ACTIVE").length;
  const isOwner = can(role, "shop.editProfile");
  const canSetMode = can(role, "acceptMode.set") && isShopEditable(business.status);
  const base = `/business/${businessId}`;

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {pending > 0 && (
        <Link
          href={`${base}/bookings`}
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 md:col-span-2"
        >
          <span className="font-semibold">
            {pending} booking request{pending > 1 ? "s" : ""} waiting for your answer
          </span>{" "}
          — answer within {shop.settings.acceptTimeoutMin} minutes or the customer is refunded. Open →
        </Link>
      )}
      {canClose && (
        <div className="rounded-xl border border-neutral-200 p-5 md:col-span-2">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-semibold">
                {closed ? (
                  <span className="text-red-700">● Closed for new bookings</span>
                ) : (
                  <span className="text-green-700">● Open for bookings</span>
                )}
              </h2>
              <p className="text-sm text-neutral-600">
                {closed ? (
                  <>
                    Customers can&apos;t book a pickup before {formatIstDateTime(shop.settings.closedUntil!)}.
                    {reopensAt && <> Opens again by itself for pickups from {formatIstDateTime(reopensAt)}.</>}
                    {stillBooked > 0 &&
                      ` ${stillBooked} booking${stillBooked > 1 ? "s" : ""} already made for this time stay booked — please keep them.`}
                  </>
                ) : (
                  <>
                    Customers can book. The shop closes on its own at your closing time. Need to close early? Turn this off —
                    no new bookings until {formatIstDateTime(wouldCloseUntil)}. Bookings already made stay booked.
                  </>
                )}
              </p>
            </div>
            <OpenSwitch
              open={!closed}
              closeAction={closeShopAction.bind(null, businessId)}
              openAction={reopenShopAction.bind(null, businessId)}
            />
          </div>
        </div>
      )}
      <Card title="Vehicles" action={<Link href={`${base}/vehicles`} className="text-sm underline">Open</Link>}>
        <p className="text-3xl font-semibold tabular-nums">{active}</p>
        <p className="text-sm text-neutral-600">
          active of {vehicleRows.length} listed
          {vehicleRows.length === 0 && isOwner && (
            <>
              {" · "}
              <Link href={`${base}/vehicles/new`} className="underline">Add your first vehicle</Link>
            </>
          )}
        </p>
      </Card>

      <Card title="Shop" action={isOwner ? <Link href={`${base}/profile`} className="text-sm underline">Edit</Link> : undefined}>
        <dl className="space-y-1 text-sm">
          <Row label="Address">
            {shop.branch.address}, {shop.branch.area}, {shop.city.name}
            <a
              href={directionsUrl({ ...shop.branch, city: shop.city.name })}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-2 whitespace-nowrap underline"
            >
              Open in Google Maps
            </a>
            {!shop.branch.mapsUrl && isOwner && (
              <span className="block text-xs text-neutral-500">
                Tip: add your exact Google Maps link in Profile so customers find you easily.
              </span>
            )}
          </Row>
          <Row label="Hours">{summarizeHours(shop.hours)}</Row>
          <Row label="Staff">{members.filter((m) => m.role === "STAFF").length}</Row>
        </dl>
      </Card>

      <Card title="Booking settings">
        {canSetMode && (
          <div className="space-y-1 text-sm">
            <p className="font-medium">How bookings are confirmed</p>
            <AcceptModeSelect initial={shop.settings.acceptMode} save={setAcceptModeAction.bind(null, businessId)} />
            <p className="text-xs text-neutral-500">
              {shop.settings.acceptMode === "MANUAL"
                ? `You accept or decline each request within ${shop.settings.acceptTimeoutMin} minutes, or the customer is refunded.`
                : "Every paid booking is confirmed at once, without waiting for you."}{" "}
              Bookings already made keep the way they were made.
            </p>
          </div>
        )}
        <dl className="space-y-1 text-sm">
          {!canSetMode && (
            <Row label="Requests">
              {shop.settings.acceptMode === "MANUAL"
                ? `You accept or decline each request (within ${shop.settings.acceptTimeoutMin} min)`
                : "Confirmed automatically"}
            </Row>
          )}
          <Row label="Default reservation fee">{formatPaise(shop.settings.defaultReservationFeePaise)}</Row>
          <Row label="Late return charge">
            {shop.settings.lateChargeEnabled ? `${shop.settings.lateChargePercent}% of the hourly price per started 15 min` : "Off"}
          </Row>
        </dl>
      </Card>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="w-44 shrink-0 text-neutral-500">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
