import { Suspense } from "react";
import { requireShopAccess } from "@/server/auth/dal";
import { addIstDays, istDateOf, systemClock, type IstDate } from "@/lib/time";
import { ExportForm, type Preset } from "./export-form";

type Props = { params: Promise<{ businessId: string }> };

export default function ExportPage({ params }: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <Export params={params} />
    </Suspense>
  );
}

/** First day of the month `months` away from `day`'s month. */
function monthStart(day: IstDate, months: number): IstDate {
  const [y, m] = day.split("-").map(Number);
  const i = y * 12 + (m - 1) + months;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`;
}

async function Export({ params }: Props) {
  const { businessId } = await params;
  // Owner or admin; also while the shop is locked (D-22).
  await requireShopAccess(businessId, "export.pdf");
  const today = istDateOf(systemClock());
  const presets: Preset[] = [
    { label: "Today", from: today, to: today },
    { label: "This month", from: monthStart(today, 0), to: addIstDays(monthStart(today, 1), -1) },
    { label: "Last month", from: monthStart(today, -1), to: addIstDays(monthStart(today, 0), -1) },
    { label: "Last 7 days", from: addIstDays(today, -6), to: today },
    { label: "Last 3 months", from: monthStart(today, -2), to: today },
  ];

  return (
    <div className="mx-auto max-w-md space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Booking PDF</h2>
        <p className="text-sm text-neutral-600">Totals per vehicle, then every booking day by day, in one file. Up to 3 months at a time. Works even if your shop is locked.</p>
      </div>
      <ExportForm businessId={businessId} presets={presets} />
    </div>
  );
}
