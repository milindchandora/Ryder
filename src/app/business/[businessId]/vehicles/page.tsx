import { Suspense } from "react";
import Link from "next/link";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { can, isShopEditable } from "@/server/domain/shop/rules";
import { listVehicles } from "@/server/shops/vehicles";
import { formatPaise } from "@/lib/money";
import { BUTTON } from "@/components/styles";
import { VEHICLE_STATUS_TEXT } from "./vehicle-fields";

type Props = { params: Promise<{ businessId: string }>; searchParams: Promise<{ added?: string }> };

export default function VehiclesPage(props: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <Vehicles {...props} />
    </Suspense>
  );
}

async function Vehicles({ params, searchParams }: Props) {
  const { businessId } = await params;
  const added = Number((await searchParams).added) || 0;
  const { role, business } = await requireShopAccess(businessId);
  const rows = await listVehicles(db, businessId);
  const canEdit = can(role, "vehicle.edit") && isShopEditable(business.status);
  const base = `/business/${businessId}/vehicles`;

  return (
    <div className="space-y-4">
      {added > 1 && (
        <p className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          {added} vehicles added. Customers see vehicles of the same model as one listing with how many are free.
        </p>
      )}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Vehicles ({rows.length})</h2>
        {canEdit && (
          <Link href={`${base}/new`} className={BUTTON.primary}>
            Add vehicle
          </Link>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-neutral-600">No vehicles yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200">
          <table className="w-full text-left text-sm">
            <thead className="bg-neutral-50 text-neutral-600">
              <tr>
                <th className="px-4 py-2 font-medium">Vehicle</th>
                <th className="px-4 py-2 font-medium">Registration</th>
                <th className="px-4 py-2 text-right font-medium">Hourly</th>
                <th className="px-4 py-2 text-right font-medium">24 hours</th>
                <th className="px-4 py-2 text-right font-medium">Reservation fee</th>
                <th className="px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {rows.map(({ vehicle: v, typeName }) => (
                <tr key={v.id} className="hover:bg-neutral-50">
                  <td className="px-4 py-2">
                    <Link href={`${base}/${v.id}`} className="font-medium underline-offset-2 hover:underline">
                      {v.brand} {v.model}
                    </Link>
                    <span className="block text-xs text-neutral-500">{typeName} · min {v.minDurationHours} h</span>
                  </td>
                  <td className="px-4 py-2 font-mono">{v.registrationNumber}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatPaise(v.hourlyPricePaise)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatPaise(v.dayPricePaise)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatPaise(v.reservationFeePaise)}</td>
                  <td className={`px-4 py-2 ${v.status === "SUSPENDED" ? "font-medium text-red-700" : ""}`}>{VEHICLE_STATUS_TEXT[v.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
