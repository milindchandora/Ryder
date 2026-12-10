import Link from "next/link";
import { getCurrentUser, getMemberships } from "@/server/auth/dal";
import { logoutAction } from "@/app/login/actions";
import { formatPhone } from "@/lib/phone";

/** Shows login state and links to the areas this user may open. Must render inside <Suspense>. */
export async function AccountBar() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <Link href="/login" className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-dark">
        Log in
      </Link>
    );
  }
  const memberships = await getMemberships(user.id);
  // Admins don't rent (§6), so they get no "My bookings". Shop owners and staff are RYDER's first users:
  // their shop comes first; the vehicles they rented elsewhere (D-44) come after, as a quieter link.
  return (
    <div className="flex items-center gap-3 text-sm sm:gap-4">
      {user.isAdmin && <Link href="/admin" className="font-semibold text-brand">Admin</Link>}
      {memberships.length > 0 && <Link href="/business" className="font-semibold text-brand">My shop</Link>}
      {!user.isAdmin && (
        <Link href="/bookings" className={memberships.length > 0 ? "text-neutral-600 hover:text-neutral-900" : "font-semibold text-brand"}>
          My bookings
        </Link>
      )}
      {/* On phones the header keeps only what a renter needs; shop sign-up is on the home page too. */}
      {!user.isAdmin && memberships.length === 0 && (
        <Link href="/business" className="hidden text-neutral-600 hover:text-neutral-900 sm:inline">Register your shop</Link>
      )}
      <span className="hidden text-neutral-500 md:inline">{formatPhone(user.phone)}</span>
      <form action={logoutAction}>
        <button type="submit" className="text-neutral-600 hover:text-neutral-900">Log out</button>
      </form>
    </div>
  );
}
