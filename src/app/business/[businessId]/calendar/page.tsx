import { Suspense } from "react";
import Link from "next/link";
import { and, eq, isNull } from "drizzle-orm";
import { ActionForm } from "@/components/action-form";
import { Field, TextInput, inputClass } from "@/components/fields";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { blocks, type BlockReason } from "@/server/db/schema";
import { can, isShopEditable } from "@/server/domain/shop/rules";
import { WEEKDAYS, formatMinutes } from "@/server/domain/shop/opening-hours";
import { listOccupancy, type OccupancyItem } from "@/server/availability/occupancy";
import { getShopDetails } from "@/server/shops/shops";
import { listVehicles } from "@/server/shops/vehicles";
import {
  addIstDays,
  formatIstDate,
  formatIstTime,
  istDateHourToUtc,
  istDateOf,
  isIstDate,
  istWeekday,
  systemClock,
} from "@/lib/time";
import { createBlockAction, removeBlockAction } from "@/app/business/actions";

type Search = { date?: string; vehicle?: string; hour?: string; block?: string };
type Props = { params: Promise<{ businessId: string }>; searchParams: Promise<Search> };

export default function CalendarPage(props: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <Calendar {...props} />
    </Suspense>
  );
}

const REASON_LABEL: Record<BlockReason, string> = {
  WALK_IN: "Walk-in",
  PHONE: "Phone booking",
  WHATSAPP: "WhatsApp booking",
  MAINTENANCE: "Maintenance",
  OTHER: "Other",
};

const STATUS_LABEL: Record<string, string> = {
  HOLD: "Customer paying (hold)",
  PENDING_ACCEPTANCE: "Waiting for you to accept",
  CONFIRMED: "Confirmed booking",
  ACTIVE: "Out with customer",
};

async function Calendar({ params, searchParams }: Props) {
  const { businessId } = await params;
  const sp = await searchParams;
  const { role, business } = await requireShopAccess(businessId);
  const now = systemClock();
  const today = istDateOf(now);
  const date = sp.date && isIstDate(sp.date) ? sp.date : today;
  const dayStart = istDateHourToUtc(date, 0);
  const dayEnd = istDateHourToUtc(date, 24);

  const [shop, vehicleRows, items] = await Promise.all([
    getShopDetails(db, businessId),
    listVehicles(db, businessId),
    listOccupancy(db, businessId, dayStart, dayEnd, now),
  ]);
  if (!shop) return <p>Shop setup is incomplete.</p>;
  const canBlock = can(role, "block.manage") && isShopEditable(business.status);

  // Hours shown: the shop's opening hours that day, widened to fit anything booked or blocked.
  const weekday = istWeekday(dayStart);
  const open = shop.hours.find((h) => h.weekday === weekday);
  let firstHour = open ? Math.floor(open.openMinute / 60) : 8;
  let lastHour = open ? Math.ceil(open.closeMinute / 60) : 21;
  for (const it of items) {
    firstHour = Math.min(firstHour, it.startAt < dayStart ? 0 : hourOf(it.startAt, dayStart));
    lastHour = Math.max(lastHour, it.occupiedUntil > dayEnd ? 24 : Math.ceil(minutesFrom(dayStart, it.occupiedUntil) / 60));
  }
  const hours = Array.from({ length: lastHour - firstHour }, (_, i) => firstHour + i);
  const span = (lastHour - firstHour) * 60;
  const pct = (minute: number) => `${((Math.min(Math.max(minute, firstHour * 60), lastHour * 60) - firstHour * 60) / span) * 100}%`;

  const base = `/business/${businessId}/calendar`;
  const selectedVehicle = vehicleRows.find((r) => r.vehicle.id === sp.vehicle)?.vehicle;
  const selectedHour = Number(sp.hour);
  const showQuickBlock = canBlock && selectedVehicle && Number.isInteger(selectedHour) && selectedHour >= 0 && selectedHour < 24;
  const selectedBlock = sp.block
    ? (await db.select().from(blocks).where(and(eq(blocks.id, sp.block), eq(blocks.businessId, businessId), isNull(blocks.removedAt))).limit(1))[0]
    : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={`${base}?date=${addIstDays(date, -1)}`} className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm" aria-label="Previous day">←</Link>
          <h2 className="min-w-44 text-center font-semibold">
            {WEEKDAYS.find((w) => w.day === weekday)?.label}, {formatIstDate(dayStart)}
          </h2>
          <Link href={`${base}?date=${addIstDays(date, 1)}`} className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm" aria-label="Next day">→</Link>
        </div>
        <div className="flex gap-2 text-sm">
          <Link href={`${base}?date=${today}`} className={date === today ? "font-semibold" : "underline"}>Today</Link>
          <Link href={`${base}?date=${addIstDays(today, 1)}`} className={date === addIstDays(today, 1) ? "font-semibold" : "underline"}>Tomorrow</Link>
        </div>
      </div>

      <p className="text-sm text-neutral-600">
        {open ? `Open ${formatMinutes(open.openMinute)}–${formatMinutes(open.closeMinute)}` : "Closed this day"}
        {canBlock && " · Tap a free hour to block it for a walk-in, phone or WhatsApp customer, or maintenance."}
      </p>

      {showQuickBlock && (
        <QuickBlock
          businessId={businessId}
          date={date}
          hour={selectedHour}
          vehicle={selectedVehicle}
          vehicles={vehicleRows.map((r) => r.vehicle)}
          cancelHref={`${base}?date=${date}`}
        />
      )}
      {selectedBlock && (
        <div className="space-y-2 rounded-xl border border-neutral-300 bg-neutral-50 p-4 text-sm">
          <div className="font-semibold">{REASON_LABEL[selectedBlock.reason]}</div>
          <div>
            {formatIstDate(selectedBlock.startAt)} {formatIstTime(selectedBlock.startAt)} → {formatIstDate(selectedBlock.endAt)}{" "}
            {formatIstTime(selectedBlock.endAt)}
          </div>
          {selectedBlock.note && <div className="text-neutral-700">{selectedBlock.note}</div>}
          <div className="flex items-center gap-3">
            {canBlock && (
              <ActionForm
                action={removeBlockAction.bind(null, businessId, selectedBlock.id, date)}
                submitLabel="Remove block"
                pendingLabel="Removing…"
                variant="danger"
                confirm="Remove this block? The time becomes bookable again."
              />
            )}
            <Link href={`${base}?date=${date}`} className="underline">Close</Link>
          </div>
        </div>
      )}

      {vehicleRows.length === 0 ? (
        <p className="text-neutral-600">Add vehicles to see their calendar.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200">
          <div style={{ minWidth: `${12 + hours.length * 3.5}rem` }}>
            <div className="flex border-b border-neutral-200 bg-neutral-50 text-xs text-neutral-500">
              <div className="w-48 shrink-0 px-3 py-2">Vehicle</div>
              <div className="flex flex-1">
                {hours.map((h) => (
                  <div key={h} className="flex-1 border-l border-neutral-200 px-1 py-2">{String(h).padStart(2, "0")}:00</div>
                ))}
              </div>
            </div>
            {[...Map.groupBy(vehicleRows, (r) => `${r.vehicle.brand} ${r.vehicle.model}`.trim().toLowerCase()).values()].map((group) => (
              <div key={group[0].vehicle.id}>
                {/* One heading per model, then its vehicles by number: all Activas together, then the next model. */}
                <div className="border-b border-neutral-200 bg-neutral-50 px-3 py-1.5 text-sm font-semibold">
                  {group[0].vehicle.brand} {group[0].vehicle.model}
                  <span className="ml-2 font-normal text-neutral-500">· {group.length} {group.length === 1 ? "vehicle" : "vehicles"}</span>
                </div>
                {group.map(({ vehicle: v }) => (
                  <div key={v.id} className="flex border-b border-neutral-100">
                    <div className="w-48 shrink-0 px-3 py-2 text-sm">
                      <div className="font-mono text-xs text-neutral-700">
                        {v.registrationNumber}
                        {v.status !== "ACTIVE" && <span className="ml-1 font-sans text-amber-700">· {v.status.toLowerCase()}</span>}
                      </div>
                    </div>
                    <div className="relative flex flex-1">
                      {hours.map((h) => {
                        const cellStart = istDateHourToUtc(date, h);
                        const past = istDateHourToUtc(date, h + 1) <= now;
                        const closed = !open || h * 60 < open.openMinute || h * 60 >= open.closeMinute;
                        const cls = `flex-1 border-l border-neutral-100 ${closed ? "bg-neutral-50" : ""} ${past ? "bg-neutral-100/70" : ""}`;
                        return canBlock && !past ? (
                          <Link
                            key={h}
                            href={`${base}?date=${date}&vehicle=${v.id}&hour=${h}`}
                            className={`${cls} hover:bg-sky-50`}
                            aria-label={`Block ${v.brand} ${v.model} at ${formatIstTime(cellStart)}`}
                            scroll={false}
                          />
                        ) : (
                          <div key={h} className={cls} />
                        );
                      })}
                      {items
                        .filter((it) => it.vehicleId === v.id)
                        .map((it) => (
                          <Segment key={it.bookingId ?? it.blockId} item={it} dayStart={dayStart} pct={pct} href={it.blockId ? `${base}?date=${date}&block=${it.blockId}` : it.bookingStatus !== "HOLD" ? `/business/${businessId}/bookings/${it.bookingId}` : undefined} />
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-4 text-xs text-neutral-600">
        <Legend className="bg-sky-600">Booking</Legend>
        <Legend className="bg-amber-500">Waiting / customer paying</Legend>
        <Legend className="bg-neutral-500">Blocked by shop</Legend>
        {items.some((it) => it.occupiedUntil > it.endAt) && <Legend className="bg-sky-200">Buffer after a booking</Legend>}
      </div>
    </div>
  );
}

function minutesFrom(dayStart: Date, at: Date) {
  return Math.round((at.getTime() - dayStart.getTime()) / 60_000);
}
function hourOf(at: Date, dayStart: Date) {
  return Math.floor(minutesFrom(dayStart, at) / 60);
}

function Segment({
  item,
  dayStart,
  pct,
  href,
}: {
  item: OccupancyItem;
  dayStart: Date;
  pct: (minute: number) => string;
  href?: string;
}) {
  const start = minutesFrom(dayStart, item.startAt);
  const end = minutesFrom(dayStart, item.endAt);
  const until = minutesFrom(dayStart, item.occupiedUntil);
  const isBlock = item.kind === "BLOCK";
  const waiting = item.bookingStatus === "HOLD" || item.bookingStatus === "PENDING_ACCEPTANCE";
  const color = isBlock ? "bg-neutral-500" : waiting ? "bg-amber-500" : "bg-sky-600";
  const label = isBlock ? REASON_LABEL[item.blockReason!] : STATUS_LABEL[item.bookingStatus ?? ""] ?? "Booking";
  const title = `${label}: ${formatIstTime(item.startAt)}–${formatIstTime(item.endAt)}${item.note ? ` · ${item.note}` : ""}`;
  const left = pct(start);
  const width = `calc(${pct(end)} - ${left})`;
  const body = (
    <span className="block truncate px-1.5 text-xs leading-7 text-white">{label}</span>
  );
  return (
    <>
      {until > end && (
        <div className="absolute inset-y-1.5 bg-sky-200" style={{ left: pct(end), width: `calc(${pct(until)} - ${pct(end)})` }} title="Buffer" />
      )}
      {href ? (
        <Link href={href} scroll={false} title={title} className={`absolute inset-y-1 rounded ${color}`} style={{ left, width }}>
          {body}
        </Link>
      ) : (
        <div title={title} className={`absolute inset-y-1 rounded ${color}`} style={{ left, width }}>
          {body}
        </div>
      )}
    </>
  );
}

function Legend({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`inline-block h-3 w-3 rounded-sm ${className}`} />
      {children}
    </span>
  );
}

function QuickBlock({
  businessId,
  date,
  hour,
  vehicle,
  vehicles,
  cancelHref,
}: {
  businessId: string;
  date: string;
  hour: number;
  vehicle: { id: string };
  vehicles: { id: string; brand: string; model: string; registrationNumber: string }[];
  cancelHref: string;
}) {
  const endHour = hour + 1;
  const endDate = endHour === 24 ? addIstDays(date, 1) : date;
  const hh = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;
  return (
    <div className="rounded-xl border border-sky-300 bg-sky-50 p-4">
      <ActionForm action={createBlockAction.bind(null, businessId)} submitLabel="Save block" className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Block time</h3>
          <Link href={cancelHref} scroll={false} className="text-sm underline">Cancel</Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Vehicle">
            <select name="vehicleId" defaultValue={vehicle.id} className={inputClass}>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.brand} {v.model} · {v.registrationNumber}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reason">
            <select name="reason" defaultValue="WALK_IN" className={inputClass}>
              {Object.entries(REASON_LABEL).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="From date">
              <TextInput type="date" name="startDate" defaultValue={date} required />
            </Field>
            <Field label="Time">
              <TextInput name="startTime" defaultValue={hh(hour)} required />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Until date">
              <TextInput type="date" name="endDate" defaultValue={endDate} required />
            </Field>
            <Field label="Time">
              <TextInput name="endTime" defaultValue={hh(endHour)} required />
            </Field>
          </div>
        </div>
        <Field label="Note (optional)" hint="e.g. customer name and phone">
          <TextInput name="note" maxLength={300} />
        </Field>
      </ActionForm>
    </div>
  );
}
