import { Suspense, type ReactNode } from "react";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/server/auth/dal";
import { db } from "@/server/db";
import { countPendingShops } from "@/server/admin/queries";
import { AdminNav } from "./admin-nav";

export const metadata = { title: "Admin · RYDER" };

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteHeader area="Admin" />
      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6 md:flex-row">
        <Suspense fallback={<div className="md:w-52 md:shrink-0" />}>
          <Nav />
        </Suspense>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </>
  );
}

async function Nav() {
  // Admins only; the count of shops waiting is shown on "Approvals".
  await requireAdmin();
  return <AdminNav pending={await countPendingShops(db)} />;
}
