import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { io } from "next/cache";
import { SiteHeader } from "@/components/site-header";
import { ActionForm } from "@/components/action-form";
import { FeeBreakdown } from "@/components/fee-breakdown";
import { inputClass } from "@/components/fields";
import { CARD } from "@/components/styles";
import { db } from "@/server/db";
import { searchAvailableVehicles } from "@/server/availability/search";
import { groupIdenticalVehicles } from "@/server/domain/availability/group";
import { WEEKDAYS, formatMinutes } from "@/server/domain/shop/opening-hours";
import { describeDeposit } from "@/server/domain/pricing/deposit";
import { getVehicleListing } from "@/server/listings/vehicle";
import { loadSearchContext, type SearchInput } from "@/server/listings/search-context";
import { photoUrl } from "@/server/integrations/storage";
import { formatIstDateTime, systemClock } from "@/lib/time";
import { formatPaise } from "@/lib/money";
import { reserveAction } from "@/app/checkout/actions";
import { getPlatformSettings } from "@/server/platform/settings";
import { convenienceFeePaise } from "@/server/domain/pricing/convenience";

export const metadata = { title: "Vehicle · RYDER" };

type Props = { params: Promise<{ vehicleId: string }>; searchParams: Promise<SearchInput> };

const UUID = /^[0-9a-f-]{36}$/i;

export default function VehiclePage(props: Props) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-5 sm:px-6 sm:py-8">
        <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
          <Vehicle {...props} />
        </Suspense>
      </main>
    </>
  );
}

const closing = (m: number) => (m === 24 * 60 ? "00:00 (midnight)" : formatMinutes(m));

async function Vehicle({ params, searchParams }: Props) {
  const [{ vehicleId }, sp] = await Promise.all([params, searchParams]);
  if (!UUID.test(vehicleId)) notFound();
  await io(); // availability depends on the current time: never prerendered or cached (D-29)
  const now = systemClock();
  const [listing, ctx] = await Promise.all([getVehicleListing(db, vehicleId), loadSearchContext(db, now, sp)]);
  if (!listing || !ctx) notFound();
  const v = listing.vehicle;
  const { start, end } = ctx;

  // Is it free for the chosen times? Ask the search, so the answer uses every availability rule.
  // A same-model card offers all its free twins; if this one was just taken, a free twin still counts.
  const groups = end > start ? groupIdenticalVehicles(await searchAvailableVehicles(db, now, { cityId: ctx.city.id, start, end })) : [];
  const offer =
    groups.find((g) => g.vehicleIds.includes(v.id)) ??
    groups.find(
      (g) =>
        g.businessId === listing.shop.id &&
        g.brand.trim().toLowerCase() === v.brand.trim().toLowerCase() &&
        g.model.trim().toLowerCase() === v.model.trim().toLowerCase() &&
        g.reservationFeePaise === v.reservationFeePaise &&
        g.depositKind === v.depositKind &&
        g.securityDepositPaise === v.securityDepositPaise &&
        (g.depositDocument ?? "") === (v.depositDocument ?? "") &&
        g.hourlyPricePaise === v.hourlyPricePaise &&
        g.dayPricePaise === v.dayPricePaise,
    );
  // D-63: shown before booking, so the online total is no surprise at checkout. Same rule checkout uses.
  const charge = offer ? convenienceFeePaise(offer.reservationFeePaise, (await getPlatformSettings(db)).paymentFeeBps) : 0;
  const photos = listing.photos.length ? listing.photos : offer?.photoKey ? [offer.photoKey] : [];
  const here = `/vehicles/${vehicleId}?${ctx.timesQuery}`;
  const title = `${v.brand} ${v.model}`;

  return (
    <div className="space-y-5">
      <Link href={`/search?${ctx.timesQuery}`} className="inline-block text-sm font-medium text-brand">
        ← All vehicles for these times
      </Link>

      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_22rem] md:items-start">
        <div className="space-y-6">
          {/* Photos: swipe on phones */}
          <div className={`${CARD} overflow-hidden`}>
            {photos.length === 0 ? (
              <div className="grid aspect-[4/3] place-items-center bg-neutral-100 text-sm text-neutral-500">No photo yet</div>
            ) : (
              <div className="flex snap-x snap-mandatory overflow-x-auto">
                {photos.map((key, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={key}
                    src={photoUrl(key, "full")}
                    alt={`${title}, photo ${i + 1} of ${photos.length}`}
                    className="aspect-[4/3] w-full shrink-0 snap-center object-cover"
                    loading={i === 0 ? "eager" : "lazy"}
                  />
                ))}
              </div>
            )}
            {photos.length > 1 && <p className="px-4 py-2 text-xs text-neutral-500">{photos.length} photos · swipe to see more</p>}
          </div>

          <div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
            <p className="mt-1 text-neutral-600">
              {listing.typeName}
              {v.modelYear ? ` · ${v.modelYear}` : ""} · {listing.shop.name}, {listing.branch.area}
            </p>
            {v.description && <p className="mt-3 max-w-prose whitespace-pre-line text-neutral-700">{v.description}</p>}
          </div>

          <section className={`${CARD} p-5`}>
            <h2 className="font-semibold">Prices</h2>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <Fact label="Per hour" value={formatPaise(v.hourlyPricePaise)} />
              <Fact label="Per 24 hours" value={formatPaise(v.dayPricePaise)} />
              <Fact label="Minimum" value={`${v.minDurationHours} h`} />
              <Fact label="Deposit (at shop)" value={describeDeposit(v)} />
            </dl>
            <p className="mt-3 text-xs text-neutral-500">
              Longer rentals cost {formatPaise(v.dayPricePaise)} for each full 24 hours, plus the hourly price for the rest (never
              more than {formatPaise(v.dayPricePaise)} for those hours).
            </p>
            {listing.lateRule && <p className="mt-2 text-sm text-neutral-700">{listing.lateRule}.</p>}
          </section>

          <section className={`${CARD} p-5`}>
            <h2 className="font-semibold">Pickup at {listing.shop.name}</h2>
            <p className="mt-1 text-sm text-neutral-700">
              {listing.branch.address}, {listing.branch.area}, {listing.city}
            </p>
            <a
              href={listing.directions}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-50"
            >
              Get directions ↗
            </a>
            <Link href={`/shops/${listing.shop.id}?${ctx.timesQuery}`} className="ml-2 inline-flex items-center rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-50">
              All vehicles at this shop →
            </Link>
            {listing.shop.description && <p className="mt-3 text-sm text-neutral-600">{listing.shop.description}</p>}
            <h3 className="mt-4 text-sm font-semibold">Opening hours</h3>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
              {WEEKDAYS.map(({ day, label }) => {
                const h = listing.hours.find((x) => x.weekday === day);
                return (
                  <div key={day} className="contents">
                    <dt className="text-neutral-600">{label}</dt>
                    <dd className="tabular-nums">{h ? `${formatMinutes(h.openMinute)} – ${closing(h.closeMinute)}` : "Closed"}</dd>
                  </div>
                );
              })}
            </dl>
            <p className="mt-4 text-sm text-neutral-600">Bring your ID and driving licence; the shop checks them at pickup.</p>
          </section>
        </div>

        {/* Booking panel: below the details on phones, beside them (and sticky) on wide screens. */}
        <aside className={`${CARD} space-y-4 p-5 md:sticky md:top-20`}>
          <div>
            <p className="text-sm text-neutral-600">Your times</p>
            <p className="font-semibold">
              {formatIstDateTime(start)} → {formatIstDateTime(end)}
            </p>
            <Link href={`/search?${ctx.timesQuery}`} className="text-sm font-medium text-brand">Change times</Link>
          </div>
          {offer ? (
            <>
              <FeeBreakdown rentPaise={offer.rentPaise} reservationFeePaise={offer.reservationFeePaise} deposit={offer} convenienceFeePaise={charge} />
              <ActionForm
                action={reserveAction.bind(null, offer.vehicleIds, start.toISOString(), end.toISOString(), here)}
                submitLabel={charge > 0 ? `Reserve — pay ${formatPaise(offer.reservationFeePaise + charge)}` : `Reserve — pay ${formatPaise(offer.reservationFeePaise)}*`}
                pendingLabel="Reserving…"
                className="space-y-3 [&_button[type=submit]]:w-full [&_button[type=submit]]:py-3 [&_button[type=submit]]:text-base"
              >
                {offer.choices.length > 1 && (
                  <label className="block text-sm font-medium">
                    Which one? <span className="font-normal text-neutral-500">({offer.choices.length} free)</span>
                    <select name="vehicle" defaultValue="any" className={`${inputClass} mt-1`}>
                      <option value="any">Any free one</option>
                      {offer.choices.map((c) => (
                        <option key={c.vehicleId} value={c.vehicleId}>
                          {c.registrationNumber}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </ActionForm>
              <p className="text-xs text-neutral-500">
                You pay only the reservation fee now; the rest at the shop.{" "}
                {listing.settings.acceptMode === "AUTO"
                  ? "This shop confirms bookings instantly."
                  : `The shop confirms within ${listing.settings.acceptTimeoutMin} minutes; if it doesn't, the fee comes back to you.`}
              </p>
            </>
          ) : (
            <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              {end <= start
                ? "The return must be after the pickup."
                : `Not free for these times (minimum ${v.minDurationHours} h, inside the shop's opening hours). Try other times.`}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-neutral-500">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}
