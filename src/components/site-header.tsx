import Link from "next/link";
import { Suspense } from "react";
import { AccountBar } from "./account-bar";

export function SiteHeader({ area }: { area?: string }) {
  return (
    <header className="border-b border-neutral-200">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-3">
        <Link href="/" className="text-lg font-bold tracking-tight">
          RYDER{area && <span className="ml-2 text-sm font-normal text-neutral-500">{area}</span>}
        </Link>
        <Suspense fallback={<span className="text-sm text-neutral-400">…</span>}>
          <AccountBar />
        </Suspense>
      </div>
    </header>
  );
}
