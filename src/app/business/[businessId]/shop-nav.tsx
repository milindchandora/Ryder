"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function ShopNav({ businessId, ownerTools }: { businessId: string; ownerTools: boolean }) {
  const pathname = usePathname();
  const base = `/business/${businessId}`;
  const links = [
    { href: base, label: "Overview", exact: true },
    { href: `${base}/bookings`, label: "Bookings" },
    { href: `${base}/calendar`, label: "Calendar" },
    { href: `${base}/vehicles`, label: "Vehicles" },
    ...(ownerTools
      ? [
          { href: `${base}/profile`, label: "Profile & settings" },
          { href: `${base}/staff`, label: "Staff" },
        ]
      : []),
  ];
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
