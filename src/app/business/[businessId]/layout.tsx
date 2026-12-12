import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { requireShopAccess } from "@/server/auth/dal";
import { STATUS_LABEL, can, dashboardClosed, isShopEditable } from "@/server/domain/shop/rules";
import { coveredUntil, daysUntil, lockAt } from "@/server/domain/subscription/stages";
import { formatIstDate, formatIstDateTime, systemClock } from "@/lib/time";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { businessSettings } from "@/server/db/schema";
import { isClosedNow } from "@/server/domain/shop/closing";
import { ActionForm } from "@/components/action-form";
import { reopenShopAction } from "@/app/business/closing-actions";
import { ShopNav } from "./shop-nav";

export default function ShopLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ businessId: string }>;
}) {
  return (
    <>
      <SiteHeader area="Shop dashboard" />
      <main className="mx-auto w-full max-w-5xl flex-1 space-y-6 px-4 py-6 sm:px-6">
        <Suspense fallback={<div className="h-24" />}>
          <ShopHeader params={params} />
        </Suspense>
        {children}
      </main>
    </>
  );
}

async function ShopHeader({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  // The header shows on the subscription page too, so it must not send a locked shop away (allowClosed).
  const { business, role } = await requireShopAccess(businessId, "shop.view", { allowClosed: true });
  const now = systemClock();
  const subscribeHref = `/business/${businessId}/subscription`;
  const canSubscribe = can(role, "subscription.manage");
  const paidEnd = coveredUntil(business);
  const lock = lockAt(business);
  const status = business.status;
  const [settings] = await db.select({ closedUntil: businessSettings.closedUntil }).from(businessSettings).where(eq(businessSettings.businessId, businessId));
  const closedUntil = settings?.closedUntil ?? null;
  const closed = isClosedNow(closedUntil, now);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href="/business" className="text-xs text-neutral-500 hover:underline">
            ← All shops
          </Link>
          <h1 className="text-2xl font-semibold">{business.name}</h1>
        </div>
        <span className="rounded-full bg-neutral-100 px-3 py-1 text-sm">
          {STATUS_LABEL[status]}
          {role === "ADMIN" ? " · viewing as admin" : role === "STAFF" ? " · Staff" : ""}
        </span>
      </div>
      {closed && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <p>
            <strong>Closed for new bookings</strong> until {formatIstDateTime(closedUntil!)}. Customers can&apos;t book a pickup before
            then. Bookings already made stay booked. It opens again by itself.
          </p>
          {can(role, "shop.closeForAWhile") && (
            <ActionForm action={reopenShopAction.bind(null, businessId)} submitLabel="Open now" pendingLabel="Opening…" variant="secondary" className="flex items-center gap-2" />
          )}
        </div>
      )}
      {status === "PENDING_APPROVAL" && (
        <Banner>
          Your shop is waiting for RYDER approval. You can finish your profile and add vehicles now — customers will see
          them once approved.
        </Banner>
      )}
      {status === "TRIAL" && business.trialEndsAt && (
        <Banner>
          Free trial until {formatIstDate(business.trialEndsAt)} ({daysLeft(daysUntil(business.trialEndsAt, now))}).{" "}
          {canSubscribe && <SubscribeLink href={subscribeHref}>See plans</SubscribeLink>}
        </Banner>
      )}
      {status === "GRACE" && paidEnd && lock && (
        <Banner tone="warn">
          Your {business.paidUntil ? "paid month" : "free trial"} ended on {formatIstDate(paidEnd)}. Subscribe before{" "}
          {formatIstDate(lock)} ({daysLeft(daysUntil(lock, now))}) or your vehicles stop being listed and future bookings
          are cancelled.{" "}
          {canSubscribe && <SubscribeLink href={subscribeHref}>Subscribe now</SubscribeLink>}
        </Banner>
      )}
      {status === "LOCKED" && (
        <Banner tone="warn">
          This shop is locked because the subscription wasn&apos;t paid. Your vehicles aren&apos;t listed. All your data is
          kept — subscribe to restore everything.
          {!canSubscribe && " Ask the shop owner to subscribe."}
        </Banner>
      )}
      {status === "SUSPENDED" && (
        <Banner tone="warn">
          RYDER has suspended this shop{business.suspendedReason ? `: ${business.suspendedReason}` : ""}. Your vehicles aren&apos;t
          listed and upcoming bookings were cancelled and refunded. Rentals already out can still be marked returned in
          Bookings. All your data is kept. Contact RYDER support.
        </Banner>
      )}
      {status === "REJECTED" && <Banner tone="warn">This shop was not approved. Contact RYDER support for details.</Banner>}
      {!isShopEditable(status) && status !== "REJECTED" && status !== "LOCKED" && status !== "SUSPENDED" && (
        <Banner tone="warn">This shop is {STATUS_LABEL[status].toLowerCase()}. Changes are turned off.</Banner>
      )}
      <ShopNav
        businessId={businessId}
        ownerTools={can(role, "shop.editProfile")}
        closed={dashboardClosed(status, role)}
        canSubscribe={status !== "SUSPENDED"}
      />
    </div>
  );
}

const daysLeft = (n: number) => (n <= 0 ? "today" : n === 1 ? "1 day left" : `${n} days left`);

function SubscribeLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-medium underline">
      {children}
    </Link>
  );
}

function Banner({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" }) {
  const cls = tone === "warn" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900";
  return <p className={`rounded-lg border px-4 py-3 text-sm ${cls}`}>{children}</p>;
}
