import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { ShopLocationFields } from "@/components/location-fields";
import { Card, Field, OpeningHoursFields, RupeeInput, TextInput, inputClass } from "@/components/fields";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { isShopEditable } from "@/server/domain/shop/rules";
import { getShopDetails } from "@/server/shops/shops";
import { formatPaise, paiseToRupeeInput as rupees } from "@/lib/money";
import { setDefaultFeeAction, setLateChargeAction, setOpeningHoursAction, updateProfileAction } from "@/app/business/actions";

type Props = { params: Promise<{ businessId: string }> };

export default function ProfilePage({ params }: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <Profile params={params} />
    </Suspense>
  );
}

async function Profile({ params }: Props) {
  const { businessId } = await params;
  const { business } = await requireShopAccess(businessId, "shop.editProfile");
  const shop = await getShopDetails(db, businessId);
  if (!shop) return <p>Shop setup is incomplete. Contact RYDER support.</p>;
  if (!isShopEditable(business.status)) return <p className="text-neutral-600">Changes are turned off for this shop.</p>;
  const s = shop.settings;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Shop profile">
        <ActionForm action={updateProfileAction.bind(null, businessId)} submitLabel="Save profile">
          <Field label="Shop name">
            <TextInput name="name" required maxLength={80} defaultValue={business.name} />
          </Field>
          <Field label="Area" hint="Neighbourhood customers will see">
            <TextInput name="area" required maxLength={80} defaultValue={shop.branch.area} />
          </Field>
          <Field label="Full address">
            <textarea name="address" required maxLength={300} rows={2} className={inputClass} defaultValue={shop.branch.address} />
          </Field>
          <Field label="Google Maps link" hint="Optional. In Google Maps, open your shop → Share → Copy link, and paste it here. Customers tap it for directions.">
            <TextInput name="mapsUrl" inputMode="url" placeholder="https://maps.app.goo.gl/..." defaultValue={shop.branch.mapsUrl ?? ""} />
          </Field>
          <ShopLocationFields latitude={shop.branch.latitude} longitude={shop.branch.longitude} />
          <Field label="Shop phone">
            <TextInput name="contactPhone" inputMode="numeric" required defaultValue={business.contactPhone?.slice(3) ?? ""} />
          </Field>
          <Field label="About the shop (optional)">
            <textarea name="description" maxLength={1000} rows={3} className={inputClass} defaultValue={business.description ?? ""} />
          </Field>
        </ActionForm>
      </Card>

      <Card title="Opening hours">
        <p className="text-sm text-neutral-600">Customers can only pick up and return inside these hours.</p>
        <ActionForm action={setOpeningHoursAction.bind(null, businessId)} submitLabel="Save hours">
          <OpeningHoursFields hours={shop.hours} />
        </ActionForm>
      </Card>

      <Card title="Default reservation fee">
        <p className="text-sm text-neutral-600">
          Customers pay this online to reserve; it goes to you and is deducted from their rent. New vehicles start with
          this amount — you can set a different fee on each vehicle. Currently {formatPaise(s.defaultReservationFeePaise)}.
        </p>
        <ActionForm action={setDefaultFeeAction.bind(null, businessId)} submitLabel="Save fee">
          <Field label="Fee for new vehicles">
            <RupeeInput name="fee" required defaultValue={rupees(s.defaultReservationFeePaise)} className="!w-32" />
          </Field>
        </ActionForm>
      </Card>

      <Card title="Late return charge">
        <p className="text-sm text-neutral-600">
          For every 15 minutes a customer returns late (each started 15 minutes counts), they pay{" "}
          <strong>{s.lateChargePercent}% of the vehicle&apos;s hourly price</strong>. Example: hourly price ₹60 → ₹15 per
          15 minutes, so 20 minutes late = ₹30. RYDER calculates it when your staff mark the return; you collect it at
          the shop. Customers see this rule before they book.
        </p>
        <ActionForm action={setLateChargeAction.bind(null, businessId)} submitLabel="Save">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="enabled" defaultChecked={s.lateChargeEnabled} /> Charge for late returns
          </label>
        </ActionForm>
      </Card>
    </div>
  );
}
