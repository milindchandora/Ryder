import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { io } from "next/cache";
import { SiteHeader } from "@/components/site-header";
import { ActionForm } from "@/components/action-form";
import { FEE_FOOTNOTE, PAYMENT_CHARGE_NOTE } from "@/components/fee-breakdown";
import { CARD } from "@/components/styles";
import { db } from "@/server/db";
import { searchAvailableVehicles } from "@/server/availability/search";
import { groupIdenticalVehicles } from "@/server/domain/availability/group";
import { shopModels, type ShopModel } from "@/server/domain/availability/shop-models";
import { openStatus } from "@/server/domain/shop/closing";
import { summarizeHours } from "@/server/domain/shop/opening-hours";
import { describeDeposit } from "@/server/domain/pricing/deposit";
import { describeLateCharge } from "@/server/domain/pricing/late";
import { convenienceFeePaise } from "@/server/domain/pricing/convenience";
import { getPlatformSettings } from "@/server/platform/settings";
import { getShopListing } from "@/server/listings/shop";
import { loadSearchContext, type SearchInput } from "@/server/listings/search-context";
import { photoUrl } from "@/server/integrations/storage";
import { formatDuration, formatIstDateTime, formatIstTime, istDateOf, systemClock } from "@/lib/time";
import { formatPaise } from "@/lib/money";
import { reserveAction } from "@/app/checkout/actions";

export const metadata = { title: "Shop · RYDER" };

type Props = { params: Promise<{ businessId: string }>; searchParams: Promise<SearchInput> };

const UUID = /^[0-9a-f-]{36}$/i;

/** D-67: a shop's own page, "Pick and go": every model with how many are free, open one, pick any or a number. */
export default function ShopPage(props: Props) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-5 sm:px-6 sm:py-8">
        <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
          <Shop {...props} />
        </Suspense>
      </main>
    </>
  );
}

async function Shop({ params, searchParams }: Props) {
  const [{ businessId }, sp] = await Promise.all([params, searchParams]);
  if (!UUID.test(businessId)) notFound();
  await io(); // availability depends on the current time: never prerendered or cached (D-29)
  const now = systemClock();
  const [listing, ctx] = await Promise.all([getShopListing(db, businessId), loadSearchContext(db, now, sp)]);
  if (!listing || !ctx) notFound();
  const { start, end } = ctx;

  const offers =
    end > start
      ? groupIdenticalVehicles(await searchAvailableVehicles(db, now, { cityId: listing.city.id, start, end, businessId }))
      : [];
  const models = shopModels(listing.catalog, offers);
  const bps = (await getPlatformSettings(db)).paymentFeeBps;
  const status = openStatus(now, listing.hours, listing.settings.closedUntil);
  const here = `/shops/${businessId}?${ctx.timesQuery}`;
  const firstFree = models.find((m) => m.offer)?.key;

  return (
    <div className="space-y-4">
      <Link href={`/search?${ctx.timesQuery}`} className="inline-block text-sm font-medium text-brand">
        ← All shops
      </Link>

      <section className={`${CARD} space-y-3 p-4 sm:p-5`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{listing.shop.name}</h1>
            <p className="mt-0.5 text-sm text-neutral-600">
              {listing.branch.area}, {listing.city.name}
            </p>
          </div>
          <OpenBadge status={status} now={now} />
        </div>

        <div className="grid grid-cols-3 gap-2 text-center text-sm font-medium">
          <a href={listing.directions} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-neutral-300 py-2 hover:bg-neutral-50">
            Directions ↗
          </a>
          {listing.shop.phone ? (
            <a href={`tel:${listing.shop.phone}`} className="rounded-lg border border-neutral-300 py-2 hover:bg-neutral-50">
              Call shop
            </a>
          ) : (
            <span className="rounded-lg border border-neutral-200 py-2 text-neutral-400">No phone</span>
          )}
          <a href="#good-to-know" className="rounded-lg border border-neutral-300 py-2 hover:bg-neutral-50">
            Rules
          </a>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-xl border border-brand-line bg-brand-soft px-3 py-2.5 text-sm">
          <span>
            <span className="font-semibold">
              {formatIstDateTime(start)} → {sameDay(start, end) ? formatIstTime(end) : formatIstDateTime(end)}
            </span>
            {end > start && <span className="text-neutral-600"> · {formatDuration(Math.round((end.getTime() - start.getTime()) / 60_000))}</span>}
          </span>
          <Link href={`/search?${ctx.timesQuery}&shop=${businessId}`} className="shrink-0 font-semibold text-brand">
            Change
          </Link>
        </div>
      </section>

      {end <= start ? (
        <p className="text-sm text-red-600">The return must be after the pickup.</p>
      ) : models.length === 0 ? (
        <p className={`${CARD} p-5 text-sm text-neutral-600`}>This shop has no vehicles listed yet.</p>
      ) : (
        <>
          {!models.some((m) => m.offer) && (
            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              Nothing here is free for these times. Pickup and return must both be while the shop is open, the pickup must be today
              or tomorrow, and each vehicle has a minimum number of hours. Try other times.
            </p>
          )}
          <ul className="space-y-3">
            {models.map((m) => (
              <li key={m.key}>
                <ModelCard
                  m={m}
                  open={m.key === firstFree}
                  photoKey={(m.offer?.photoKey ?? listing.firstPhoto.get(m.sample.vehicleId)) || null}
                  chargePaise={convenienceFeePaise(m.sample.reservationFeePaise, bps)}
                  lateRule={
                    listing.settings.lateChargeEnabled ? describeLateCharge(m.sample.hourlyPricePaise, listing.settings.lateChargePercent) : null
                  }
                  start={start}
                  end={end}
                  here={here}
                  timesQuery={ctx.timesQuery.toString()}
                />
              </li>
            ))}
          </ul>
        </>
      )}

      <section id="good-to-know" className={`${CARD} scroll-mt-20 space-y-2 p-4 text-sm sm:p-5`}>
        <h2 className="text-xs font-bold uppercase tracking-wide text-neutral-500">Good to know</h2>
        <p>Open {summarizeHours(listing.hours)}. Pickup and return must both be while the shop is open.</p>
        <p>
          {listing.settings.acceptMode === "AUTO"
            ? "This shop confirms bookings instantly."
            : `The shop confirms within ${listing.settings.acceptTimeoutMin} minutes; if it doesn't, your payment comes back to you.`}
        </p>
        <p>Bring your ID and driving licence; the shop checks them at pickup.</p>
        <p>The rest of the rent and any deposit are paid at the shop.</p>
        {bps > 0 && <p>{PAYMENT_CHARGE_NOTE}</p>}
        {listing.settings.lateChargeEnabled && <p>Returning late costs extra; each vehicle shows its own late charge.</p>}
        <p className="text-neutral-600">
          {listing.branch.address}, {listing.branch.area}
        </p>
        {listing.shop.description && <p className="text-neutral-600">{listing.shop.description}</p>}
      </section>
      <p className="text-xs text-neutral-500">{FEE_FOOTNOTE}</p>
    </div>
  );
}

function sameDay(a: Date, b: Date) {
  return istDateOf(a) === istDateOf(b);
}

function OpenBadge({ status, now }: { status: ReturnType<typeof openStatus>; now: Date }) {
  const base = "shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold";
  if (status.open) return <span className={`${base} bg-green-100 text-green-800`}>Open now · till {formatIstTime(status.closesAt)}</span>;
  const when = status.opensAt ? (sameDay(status.opensAt, now) ? formatIstTime(status.opensAt) : formatIstDateTime(status.opensAt)) : null;
  return <span className={`${base} bg-neutral-100 text-neutral-700`}>Closed{when ? ` · opens ${when}` : ""}</span>;
}

type Offer = ReturnType<typeof groupIdenticalVehicles<Awaited<ReturnType<typeof searchAvailableVehicles>>[number]>>[number];

function ModelCard({
  m,
  open,
  photoKey,
  chargePaise,
  lateRule,
  start,
  end,
  here,
  timesQuery,
}: {
  m: ShopModel<Offer>;
  open: boolean;
  photoKey: string | null;
  chargePaise: number;
  lateRule: string | null;
  start: Date;
  end: Date;
  here: string;
  timesQuery: string;
}) {
  const v = m.sample;
  const title = `${v.brand} ${v.model}`;
  const freeCount = m.offer?.vehicleIds.length ?? 0;
  const photo = (size: string) =>
    photoKey ? (
      // Photos are uploaded already shrunk (D-34); a plain <img> keeps them simple to serve.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={photoUrl(photoKey)} alt={title} className={`${size} shrink-0 rounded-xl object-cover`} loading="lazy" />
    ) : (
      <div className={`${size} grid shrink-0 place-items-center rounded-xl bg-brand-soft text-xs text-neutral-500`}>{v.typeName}</div>
    );
  const badge = (
    <span
      className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${freeCount ? "bg-brand-soft text-brand" : "bg-neutral-100 text-neutral-500"}`}
    >
      {freeCount ? `${freeCount} of ${m.total} free` : "None free"}
    </span>
  );

  if (!m.offer) {
    return (
      <div className={`${CARD} flex items-center gap-3 p-3 opacity-70`}>
        {photo("h-14 w-16")}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold">{title}</p>
            {badge}
          </div>
          <p className="text-xs text-neutral-600">
            {formatPaise(v.hourlyPricePaise)}/h · not free for these times{m.total > 1 ? ` (${m.taken.join(", ")})` : ""}
          </p>
        </div>
      </div>
    );
  }

  const o = m.offer;
  const payNow = o.reservationFeePaise + chargePaise;
  return (
    <details open={open} className={`${CARD} group p-3`}>
      <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
        {photo("h-14 w-16 group-open:h-20 group-open:w-24")}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold group-open:text-lg">{title}</p>
            {badge}
          </div>
          <p className="text-xs text-neutral-600">
            {formatPaise(o.hourlyPricePaise)}/h · {formatDuration(o.minutes)} {formatPaise(o.rentPaise)} · pay now {formatPaise(o.reservationFeePaise)}*
          </p>
        </div>
        <span aria-hidden className="text-xl text-brand transition group-open:rotate-180">⌄</span>
      </summary>

      <div className="mt-3 space-y-3 border-t border-neutral-200 pt-3 text-sm">
        <p className="text-neutral-700">
          {formatPaise(o.hourlyPricePaise)}/h · {formatPaise(o.dayPricePaise)}/24 h · deposit {describeDeposit(o)} · minimum {o.minDurationHours} h
        </p>
        <p>
          {formatDuration(o.minutes)} rent <span className="font-bold">{formatPaise(o.rentPaise)}</span> · reservation fee{" "}
          <span className="font-bold">{formatPaise(o.reservationFeePaise)}*</span> · balance at the shop{" "}
          <span className="font-bold">{formatPaise(o.rentPaise - o.reservationFeePaise)}</span>
        </p>
        {lateRule && <p className="text-neutral-600">{lateRule}.</p>}

        <ActionForm
          action={reserveAction.bind(null, o.vehicleIds, start.toISOString(), end.toISOString(), here)}
          submitLabel={chargePaise > 0 ? `Reserve — pay ${formatPaise(payNow)}` : `Reserve — pay ${formatPaise(o.reservationFeePaise)}*`}
          pendingLabel="Reserving…"
          className="space-y-3 [&_button[type=submit]]:w-full [&_button[type=submit]]:py-3 [&_button[type=submit]]:text-base"
        >
          {(o.choices.length > 1 || m.taken.length > 0) && (
            <fieldset>
              <legend className="text-xs font-semibold text-neutral-600">Which one?</legend>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {o.choices.length > 1 && <Chip value="any" label="Any free one" checked />}
                {o.choices.length > 1 &&
                  [...o.choices]
                    .sort((a, b) => a.registrationNumber.localeCompare(b.registrationNumber))
                    .map((c) => <Chip key={c.vehicleId} value={c.vehicleId} label={c.registrationNumber} />)}
                {o.choices.length === 1 && (
                  <span className="rounded-full border border-brand bg-brand-soft px-3 py-1.5 text-sm font-medium text-brand">
                    {o.choices[0].registrationNumber}
                  </span>
                )}
                {m.taken.map((r) => (
                  <span
                    key={r}
                    title="Taken for these times"
                    className="rounded-full border border-dashed border-neutral-300 px-3 py-1.5 text-sm text-neutral-400 line-through"
                  >
                    {r}
                  </span>
                ))}
              </div>
            </fieldset>
          )}
        </ActionForm>
        {chargePaise > 0 && (
          <p className="text-xs text-neutral-500">
            {formatPaise(o.reservationFeePaise)}* reservation fee + {formatPaise(chargePaise)} online payment charge, which only covers the
            payment company&apos;s fee (see Good to know).
          </p>
        )}
        <Link href={`/vehicles/${o.vehicleIds[0]}?${timesQuery}`} className="inline-block text-sm font-medium text-brand">
          Photos and details →
        </Link>
      </div>
    </details>
  );
}

/** A registration-number choice (D-45) as a pill: a real radio button, so it works without JavaScript. */
function Chip({ value, label, checked }: { value: string; label: string; checked?: boolean }) {
  return (
    <label className="cursor-pointer">
      <input type="radio" name="vehicle" value={value} defaultChecked={checked} className="peer sr-only" />
      <span className="inline-block rounded-full border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 peer-checked:border-brand peer-checked:bg-brand-soft peer-checked:text-brand peer-focus-visible:ring-2 peer-focus-visible:ring-brand">
        {label}
      </span>
    </label>
  );
}
