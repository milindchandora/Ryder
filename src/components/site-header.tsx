import Link from "next/link";
import { Suspense } from "react";
import { AccountBar } from "./account-bar";
import { ThemeToggle } from "./theme-toggle";

export function SiteHeader({ area }: { area?: string }) {
  return (
    <header className="sticky top-0 z-20 border-b border-neutral-200 bg-background/95 backdrop-blur">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3 sm:gap-5">
          <Link href="/" className="flex items-baseline gap-2 text-lg font-extrabold tracking-tight text-brand">
            RYDER{area && <span className="text-sm font-normal text-neutral-500">{area}</span>}
          </Link>
          {/* Every customer can browse all shops (D-69), logged in or not. */}
          <Link href="/shops" className="rounded-lg border border-neutral-300 px-2.5 py-1 text-sm font-semibold hover:bg-neutral-50">
            Shops
          </Link>
        </div>
        <div className="flex items-center gap-1 sm:gap-3">
          <Suspense fallback={<span className="text-sm text-neutral-400">…</span>}>
            <AccountBar />
          </Suspense>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
