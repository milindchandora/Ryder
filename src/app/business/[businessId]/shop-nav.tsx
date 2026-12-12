"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type NavLink = { href: string; label: string; exact?: boolean };

export function ShopNav({
  businessId,
  ownerTools,
  closed,
  canSubscribe = true,
}: {
  businessId: string;
  ownerTools: boolean;
  closed: boolean;
  /** False while suspended: a payment wouldn't lift a suspension. */
  canSubscribe?: boolean;
}) {
  const pathname = usePathname();
  const base = `/business/${businessId}`;
  const subscription: NavLink = { href: `${base}/subscription`, label: "Subscription" };
  const pdf: NavLink = { href: `${base}/export`, label: "Booking PDF" };
  const bookings: NavLink = { href: `${base}/bookings`, label: "Bookings" };
  // D-20, D-22, D-55: a locked or suspended shop keeps Bookings (to finish rentals already out), the booking PDF,
  // and Subscribe when locked.
  const links: NavLink[] = closed ? [bookings, ...(ownerTools ? [...(canSubscribe ? [subscription] : []), pdf] : [])] : [
    { href: base, label: "Overview", exact: true },
    bookings,
    { href: `${base}/calendar`, label: "Calendar" },
    { href: `${base}/vehicles`, label: "Vehicles" },
    ...(ownerTools
      ? [
          { href: `${base}/profile`, label: "Profile & settings" },
          { href: `${base}/staff`, label: "Staff" },
          { href: `${base}/stats`, label: "Stats" },
          subscription,
          pdf,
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
