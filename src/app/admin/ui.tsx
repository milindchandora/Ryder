/** Small building blocks shared by the admin pages (layout A: sidebar console, chosen 2026-12-12). */
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import type { BusinessStatus } from "@/server/db/schema";
import { STATUS_LABEL } from "@/server/domain/shop/rules";
import { formatIstDate } from "@/lib/time";

/** Every admin page reads the session, so it renders inside Suspense (Cache Components). */
export function AdminPage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>{children}</Suspense>;
}

export function PageTitle({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {note && <span className="text-sm text-neutral-600">{note}</span>}
      {children && <div className="ml-auto">{children}</div>}
    </div>
  );
}

/** A plain GET form: works without JavaScript, and the search stays in the address bar. */
export function SearchBox({ action, q, placeholder, hidden }: { action: string; q?: string; placeholder: string; hidden?: Record<string, string> }) {
  return (
    <form action={action} className="flex gap-2" role="search">
      {Object.entries(hidden ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <input
        name="q"
        defaultValue={q}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-10 w-full min-w-0 rounded-lg border border-neutral-300 bg-background px-3 text-sm sm:w-72"
      />
      <button className="h-10 rounded-lg border border-neutral-300 px-3 text-sm font-medium">Search</button>
    </form>
  );
}

export function Chips({ items }: { items: { label: string; href: string; on: boolean }[] }) {
  return (
    <div className="mb-4 flex flex-wrap gap-2">
      {items.map((c) => (
        <Link
          key={c.href}
          href={c.href}
          aria-current={c.on ? "page" : undefined}
          className={`rounded-full border px-3 py-1.5 text-sm ${c.on ? "border-brand bg-brand/10 font-medium text-brand" : "border-neutral-300"}`}
        >
          {c.label}
        </Link>
      ))}
    </div>
  );
}

/** A table that scrolls sideways on a phone instead of squashing. */
export function Table({ head, children, empty }: { head: string[]; children: ReactNode; empty?: string }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-neutral-200">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead className="bg-neutral-100 text-neutral-600">
          <tr>
            {head.map((h, i) => (
              <th key={i} className="whitespace-nowrap px-3 py-2 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-200">{children}</tbody>
      </table>
      {empty && <p className="px-3 py-4 text-sm text-neutral-600">{empty}</p>}
    </div>
  );
}

export const TD = "px-3 py-2.5 align-middle";

const SHOP_TONE: Record<BusinessStatus, string> = {
  PENDING_APPROVAL: "bg-amber-50 text-amber-900",
  TRIAL: "bg-brand/10 text-brand",
  ACTIVE: "bg-brand/10 text-brand",
  GRACE: "bg-amber-50 text-amber-900",
  LOCKED: "bg-red-50 text-red-800",
  SUSPENDED: "bg-red-50 text-red-800",
  REJECTED: "bg-neutral-100 text-neutral-700",
};

export function ShopStatePill({ status, detail }: { status: BusinessStatus; detail?: string }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${SHOP_TONE[status]}`}>
      {STATUS_LABEL[status]}
      {detail && ` · ${detail}`}
    </span>
  );
}

export function Tile({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="rounded-xl border border-neutral-200 px-4 py-3">
      <div className="text-sm text-neutral-600">{label}</div>
      <div className="mt-0.5 text-2xl font-extrabold tabular-nums">{value}</div>
      {note && <div className="mt-0.5 text-xs text-neutral-500">{note}</div>}
    </div>
  );
}

/** "Showing the first 200" when a list hit its limit. */
export function LimitNote({ shown, limit }: { shown: number; limit: number }) {
  return shown >= limit ? <p className="mt-2 text-xs text-neutral-500">Showing the first {limit}. Search to narrow the list.</p> : null;
}

/** "Trial to 07 Jan", "Paid to 10 Jan", "Locked" …: the date that matters for the shop's state. */
export function stateDetail(s: { status: BusinessStatus; trialEndsAt: Date | null; paidUntil: Date | null }, now: Date): string | undefined {
  const until = s.paidUntil && (!s.trialEndsAt || s.paidUntil > s.trialEndsAt) ? s.paidUntil : s.trialEndsAt;
  if (s.status === "TRIAL" && s.trialEndsAt) return `to ${formatIstDate(s.trialEndsAt)}`;
  if (s.status === "ACTIVE" && until) return `paid to ${formatIstDate(until)}`;
  if (s.status === "GRACE" && until && until < now) return `since ${formatIstDate(until)}`;
  return undefined;
}
