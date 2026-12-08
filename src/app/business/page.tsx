import { Suspense } from "react";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { SiteHeader } from "@/components/site-header";
import { ActionForm } from "@/components/action-form";
import { Card, Field, OpeningHoursFields, TextInput, inputClass } from "@/components/fields";
import { getMemberships, requireUser } from "@/server/auth/dal";
import { db } from "@/server/db";
import { cities } from "@/server/db/schema";
import { STATUS_LABEL } from "@/server/domain/shop/rules";
import { registerShopAction } from "./actions";

export const metadata = { title: "Shop dashboard · RYDER" };

export default function BusinessPage() {
  return (
    <>
      <SiteHeader area="Shop dashboard" />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
        <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
          <BusinessHome />
        </Suspense>
      </main>
    </>
  );
}

const ROLE_LABEL = { OWNER: "Owner", STAFF: "Staff" } as const;

async function BusinessHome() {
  const user = await requireUser("/business");
  const memberships = await getMemberships(user.id);

  if (memberships.length === 0) {
    if (user.isAdmin) {
      return (
        <p className="text-neutral-600">
          You&apos;re a RYDER admin. Manage shops from the{" "}
          <Link href="/admin" className="underline">
            admin panel
          </Link>
          .
        </p>
      );
    }
    return <SignupForm phone={user.phone} />;
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Your shops</h1>
      <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200">
        {memberships.map((m) => (
          <li key={m.businessId}>
            <Link href={`/business/${m.businessId}`} className="flex items-center justify-between px-4 py-3 hover:bg-neutral-50">
              <span className="font-medium">{m.businessName}</span>
              <span className="text-sm text-neutral-600">
                {ROLE_LABEL[m.role]} · {STATUS_LABEL[m.businessStatus as keyof typeof STATUS_LABEL]}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

async function SignupForm({ phone }: { phone: string }) {
  const cityRows = await db.select().from(cities).where(eq(cities.isActive, true)).orderBy(asc(cities.name));
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">Register your shop</h1>
        <p className="text-neutral-600">
          This number isn&apos;t linked to a rental shop yet. Fill in your details — RYDER will review and approve your
          shop, and your 30-day free trial starts on approval.
        </p>
      </div>
      <Card title="Shop details">
        <ActionForm action={registerShopAction} submitLabel="Register shop" pendingLabel="Registering…">
          <Field label="Shop name">
            <TextInput name="name" required maxLength={80} />
          </Field>
          <Field label="City">
            <select name="cityId" className={inputClass} required>
              {cityRows.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}, {c.state}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Area" hint="Neighbourhood customers will see, e.g. Alkapuri">
              <TextInput name="area" required maxLength={80} />
            </Field>
            <Field label="Shop phone" hint="Shown to customers after they book">
              <TextInput name="contactPhone" inputMode="numeric" required defaultValue={phone.slice(3)} />
            </Field>
          </div>
          <Field label="Full address">
            <textarea name="address" required maxLength={300} rows={2} className={inputClass} />
          </Field>
          <Field label="Google Maps link" hint="Optional. In Google Maps, open your shop → Share → Copy link, and paste it here. Customers tap it for directions.">
            <TextInput name="mapsUrl" inputMode="url" placeholder="https://maps.app.goo.gl/..." />
          </Field>
          <Field label="About the shop (optional)">
            <textarea name="description" maxLength={1000} rows={2} className={inputClass} />
          </Field>
          <OpeningHoursFields />
        </ActionForm>
      </Card>
    </div>
  );
}
