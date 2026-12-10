import Link from "next/link";
import { getCurrentUser, getMemberships } from "@/server/auth/dal";
import { logoutAction } from "@/app/login/actions";
import { formatPhone } from "@/lib/phone";

/** Shows login state and links to the areas this user may open. Must render inside <Suspense>. */
export async function AccountBar() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <Link href="/login" className="rounded-lg bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white">
        Log in
      </Link>
    );
  }
  const memberships = await getMemberships(user.id);
  // Admins don't rent (§6), so they get no "My bookings". Shop owners and staff are RYDER's first users:
  // their shop comes first; the vehicles they rented elsewhere (D-44) come after, as a quieter link.
  return (
    <div className="flex items-center gap-4 text-sm">
      {user.isAdmin && <Link href="/admin" className="font-semibold underline">Admin</Link>}
      {memberships.length > 0 && <Link href="/business" className="font-semibold underline">My shop</Link>}
      {!user.isAdmin && <Link href="/bookings" className={memberships.length > 0 ? "text-neutral-600 underline" : "underline"}>My bookings</Link>}
      {!user.isAdmin && memberships.length === 0 && <Link href="/business" className="underline">Register your shop</Link>}
      <span className="text-neutral-500">{formatPhone(user.phone)}</span>
      <form action={logoutAction}>
        <button type="submit" className="underline">Log out</button>
      </form>
    </div>
  );
}
