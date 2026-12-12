"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/admin", label: "Overview", exact: true },
  { href: "/admin/approvals", label: "Approvals" },
  { href: "/admin/shops", label: "Shops" },
  { href: "/admin/vehicles", label: "Vehicles" },
  { href: "/admin/customers", label: "Customers" },
  { href: "/admin/bookings", label: "Bookings" },
  { href: "/admin/plans", label: "Plans" },
];

/** The admin sidebar; a scrolling row on a phone. */
export function AdminNav({ pending }: { pending: number }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Admin" className="-mx-4 flex gap-1 overflow-x-auto px-4 md:mx-0 md:w-52 md:shrink-0 md:flex-col md:px-0">
      {LINKS.map((l) => {
        const on = l.exact ? pathname === l.href : pathname.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={on ? "page" : undefined}
            className={`flex items-center whitespace-nowrap rounded-lg px-3 py-2 text-sm ${on ? "bg-brand/10 font-semibold text-brand" : "text-neutral-700 hover:bg-neutral-100"}`}
          >
            {l.label}
            {l.href === "/admin/approvals" && pending > 0 && (
              <span className="ml-2 rounded-full bg-amber-100 px-2 text-xs font-bold text-amber-800 md:ml-auto">{pending}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
