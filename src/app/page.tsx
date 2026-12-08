import Link from "next/link";
import { SiteHeader } from "@/components/site-header";

export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-16">
        <h1 className="text-3xl font-semibold tracking-tight">Rent a bike or scooter near you — every shop in one place</h1>
        <p className="mt-3 max-w-prose text-neutral-600">
          Compare vehicles and prices from rental shops near you, and book any of them by paying just its
          reservation fee online. Pay the rest at the shop.
        </p>
        <Link href="/search" className="mt-6 inline-block rounded-lg bg-neutral-900 px-5 py-2.5 font-medium text-white">
          Find a vehicle
        </Link>
        <div className="mt-10 max-w-prose rounded-xl border border-neutral-200 p-5">
          <h2 className="font-semibold">Own a bike or scooter rental shop?</h2>
          <p className="mt-1 text-sm text-neutral-600">
            List your vehicles on RYDER and get bookings online. Free for the first 30 days.
          </p>
          <Link
            href="/business"
            className="mt-3 inline-block rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white"
          >
            Register your shop
          </Link>
        </div>
      </main>
    </>
  );
}
