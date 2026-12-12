/** The vehicles and bookings tables, shown on their own admin pages and inside a shop's page. */
import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import type { listBookings, listVehicles } from "@/server/admin/queries";
import { formatPaise } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { formatIstDate, formatIstDateTime, formatIstTime } from "@/lib/time";
import { TD, Table } from "./ui";

const VEHICLE_STATUS: Record<string, string> = { ACTIVE: "Active", INACTIVE: "Inactive", MAINTENANCE: "Maintenance" };

export function VehiclesTable({ rows, showShop = true }: { rows: Awaited<ReturnType<typeof listVehicles>>; showShop?: boolean }) {
  return (
    <Table
      head={["Number", "Vehicle", ...(showShop ? ["Shop"] : []), "Hourly", "24 h", "Fee", "Min", "Deposit", "Status", ""]}
      empty={rows.length ? undefined : "No vehicles match."}
    >
      {rows.map((v) => (
        <tr key={v.id}>
          <td className={`${TD} font-mono font-semibold`}>{v.registrationNumber}</td>
          <td className={TD}>
            {v.brand} {v.model}
          </td>
          {showShop && (
            <td className={TD}>
              <Link href={`/admin/shops/${v.businessId}`} className="hover:underline">
                {v.shopName}
              </Link>
            </td>
          )}
          <td className={`${TD} tabular-nums`}>{formatPaise(v.hourlyPricePaise)}</td>
          <td className={`${TD} tabular-nums`}>{formatPaise(v.dayPricePaise)}</td>
          <td className={`${TD} tabular-nums`}>{formatPaise(v.reservationFeePaise)}</td>
          <td className={`${TD} tabular-nums`}>{v.minDurationHours} h</td>
          <td className={`${TD} tabular-nums`}>{v.depositKind === "DOCUMENT" ? "Document" : formatPaise(v.securityDepositPaise)}</td>
          <td className={TD}>
            <span className={v.status === "ACTIVE" ? "" : "text-amber-700"}>{VEHICLE_STATUS[v.status] ?? v.status}</span>
          </td>
          <td className={TD}>
            {/* Admin edits through the shop's own vehicle form: same checks (rent ≥ fee, D-06/D-31). */}
            <Link href={`/business/${v.businessId}/vehicles/${v.id}`} className="font-medium text-brand">
              Edit →
            </Link>
          </td>
        </tr>
      ))}
    </Table>
  );
}

export function BookingsTable({ rows, showShop = true }: { rows: Awaited<ReturnType<typeof listBookings>>; showShop?: boolean }) {
  return (
    <Table
      head={["Booking", "Pickup", "Vehicle", ...(showShop ? ["Shop"] : []), "Customer", "Status", "Rent", "Fee", ""]}
      empty={rows.length ? undefined : "No bookings match."}
    >
      {rows.map((b) => (
        <tr key={b.id}>
          <td className={`${TD} font-mono text-xs`}>#{b.id.slice(0, 8).toUpperCase()}</td>
          <td className={`${TD} whitespace-nowrap`}>
            {formatIstDateTime(b.startAt)}–{formatIstDate(b.startAt) === formatIstDate(b.endAt) ? formatIstTime(b.endAt) : formatIstDateTime(b.endAt)}
          </td>
          <td className={TD}>
            {b.vehicle}
            <div className="font-mono text-xs text-neutral-500">{b.registrationNumber}</div>
          </td>
          {showShop && (
            <td className={TD}>
              <Link href={`/admin/shops/${b.businessId}`} className="hover:underline">
                {b.shopName}
              </Link>
            </td>
          )}
          <td className={TD}>
            {b.customerName ?? "—"}
            <div className="text-xs text-neutral-500">{formatPhone(b.customerPhone)}</div>
          </td>
          <td className={TD}>
            <StatusBadge status={b.status} />
          </td>
          <td className={`${TD} tabular-nums`}>{formatPaise(b.rentPaise)}</td>
          <td className={`${TD} tabular-nums`}>{formatPaise(b.reservationFeePaise)}</td>
          <td className={TD}>
            <Link href={`/business/${b.businessId}/bookings/${b.id}`} className="font-medium text-brand">
              Open →
            </Link>
          </td>
        </tr>
      ))}
    </Table>
  );
}
