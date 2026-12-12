import Link from "next/link";
import { Suspense } from "react";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { leastRented, rankVehicles } from "@/server/domain/export/report";
import { loadShopReport, type ExportRange } from "@/server/export/bookings";
import { addIstDays, formatIstDate, istDateHourToUtc, istDateOf, systemClock, type IstDate } from "@/lib/time";
import { formatPaise } from "@/lib/money";

type Props = { params: Promise<{ businessId: string }>; searchParams: Promise<{ period?: string }> };

export default function StatsPage(props: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <Stats {...props} />
    </Suspense>
  );
}

const PERIODS = [
  { key: "today", label: "Today" },
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "month", label: "This month" },
] as const;
type PeriodKey = (typeof PERIODS)[number]["key"];

function rangeFor(period: PeriodKey, today: IstDate): ExportRange {
  if (period === "today") return { from: today, to: today };
  if (period === "7d") return { from: addIstDays(today, -6), to: today };
  if (period === "month") return { from: `${today.slice(0, 8)}01`, to: today };
  return { from: addIstDays(today, -29), to: today };
}

const day = (d: IstDate) => formatIstDate(istDateHourToUtc(d, 12));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function Stats({ params, searchParams }: Props) {
  const { businessId } = await params;
  // Owners and admins: the page shows money (§6, like the PDF). Closed while the shop is locked.
  await requireShopAccess(businessId, "stats.view");
  const asked = (await searchParams).period;
  const period: PeriodKey = PERIODS.some((p) => p.key === asked) ? (asked as PeriodKey) : "30d";
  const range = rangeFor(period, istDateOf(systemClock()));
  const { report } = await loadShopReport(db, businessId, range);
  const ranked = rankVehicles(report.sections);
  const weak = leastRented(ranked, report.busyPercent);

  return (
    <div className="mx-auto max-w-md space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Stats</h2>
        <p className="text-sm text-neutral-600">{range.from === range.to ? day(range.from) : `${day(range.from)} – ${day(range.to)}`}</p>
      </div>

      <nav className="flex flex-wrap gap-2" aria-label="Period">
        {PERIODS.map((p) => (
          <Link
            key={p.key}
            href={`/business/${businessId}/stats?period=${p.key}`}
            aria-current={p.key === period ? "page" : undefined}
            className={`rounded-full border px-3 py-2 text-sm font-medium ${
              p.key === period ? "border-brand bg-brand/10 text-brand" : "border-neutral-300"
            }`}
          >
            {p.label}
          </Link>
        ))}
      </nav>

      <div className="rounded-2xl bg-brand p-4 text-white">
        <p className="text-sm opacity-85">Total rent · {plural(report.counted, "booking")}</p>
        <p className="text-3xl font-extrabold">{formatPaise(report.money.rentPaise)}</p>
        <p className="mt-1 text-sm opacity-85">
          {formatPaise(report.money.feePaise)} paid online · {formatPaise(report.money.balancePaise)} at the shop
          {report.money.latePaise > 0 && ` · ${formatPaise(report.money.latePaise)} late`}
        </p>
      </div>

      {ranked.length === 0 ? (
        <p className="rounded-xl border border-neutral-200 px-4 py-3 text-sm text-neutral-600">No vehicles yet.</p>
      ) : (
        <>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-600">Your vehicles, best first</h3>
          <ol className="space-y-2">
            {ranked.map((s, i) => (
              <li key={s.vehicle.id} className="flex items-center gap-3 rounded-xl border border-neutral-200 p-3">
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg font-extrabold ${
                    i === 0 && s.money.rentPaise > 0 ? "bg-amber-100 text-amber-800" : "bg-neutral-100 text-neutral-600"
                  }`}
                >
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-2 font-semibold">
                    <span className="truncate">{s.vehicle.label}</span>
                    <span>{formatPaise(s.money.rentPaise)}</span>
                  </div>
                  <div className="mb-1.5 mt-0.5 flex justify-between gap-2 text-xs text-neutral-600">
                    <span>
                      {s.vehicle.registrationNumber} · {plural(s.counted, "booking")}
                    </span>
                    <span>{s.busyPercent === null ? "closed" : `${s.busyPercent}% busy`}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-neutral-100" aria-hidden>
                    <div
                      className={`h-full rounded-full ${weak?.vehicle.id === s.vehicle.id ? "bg-amber-500" : "bg-brand"}`}
                      style={{ width: `${s.busyPercent ?? 0}%` }}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </>
      )}

      {weak && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
          <strong>
            {weak.vehicle.label} ({weak.vehicle.registrationNumber}) is rented least.
          </strong>{" "}
          Try a lower hourly price, or check its photos.
        </p>
      )}

      <p className="text-xs text-neutral-500">
        Money counts bookings you served (confirmed, picked up, completed), by pickup day. Busy = hours rented ÷ hours your shop was
        open. For every booking, download the <Link href={`/business/${businessId}/export`} className="underline">Booking PDF</Link>.
      </p>
    </div>
  );
}
