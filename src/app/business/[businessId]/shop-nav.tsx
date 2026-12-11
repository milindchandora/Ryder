"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type NavLink = { href: string; label: string; exact?: boolean };

export function ShopNav({ businessId, ownerTools, closed }: { businessId: string; ownerTools: boolean; closed: boolean }) {
  const pathname = usePathname();
  const base = `/business/${businessId}`;
  const subscription: NavLink = { href: `${base}/subscription`, label: "Subscription" };
  // D-20: a locked shop keeps only "Subscribe".
  const links: NavLink[] = closed ? (ownerTools ? [subscription] : []) : [
    { href: base, label: "Overview", exact: true },
    { href: `${base}/bookings`, label: "Bookings" },
    { href: `${base}/calendar`, label: "Calendar" },
    { href: `${base}/vehicles`, label: "Vehicles" },
    ...(ownerTools
      ? [
          { href: `${base}/profile`, label: "Profile & settings" },
          { href: `${base}/staff`, label: "Staff" },
          subscription,
        ]
      : []),
  ];
  if (links.length === 0) return null;
  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-neutral-200">
      {links.map((l) => {
        const active = l.exact ? pathname === l.href : pathname.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm ${
              active ? "border-neutral-900 font-medium" : "border-transparent text-neutral-600 hover:text-neutral-900"
            }`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
