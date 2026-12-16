import { describeDeposit } from "@/server/domain/pricing/deposit";
import { Suspense } from "react";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { Card, inputClass } from "@/components/fields";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { can, isShopEditable } from "@/server/domain/shop/rules";
import { minimumRentPaise } from "@/server/domain/pricing/rent";
import { getShopDetails } from "@/server/shops/shops";
import { PHOTO_LIMITS, getVehicle, listEnabledVehicleTypes, sameModelVehicles } from "@/server/shops/vehicles";
import { BUTTON } from "@/components/styles";
import { photoUrl } from "@/server/integrations/storage";
import { formatPaise } from "@/lib/money";
import { addPhotoAction, removePhotoAction, setVehicleStatusAction, updateVehicleAction } from "@/app/business/actions";
import { VEHICLE_STATUS_LABEL, VEHICLE_STATUS_TEXT, VehicleFields } from "../vehicle-fields";
import { PhotoUpload } from "./photo-upload";

type Props = {
  params: Promise<{ businessId: string; vehicleId: string }>;
  searchParams: Promise<{ created?: string }>;
};

export default function VehiclePage(props: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <VehicleDetail {...props} />
    </Suspense>
  );
}

async function VehicleDetail({ params, searchParams }: Props) {
  const { businessId, vehicleId } = await params;
  const { role, business } = await requireShopAccess(businessId);
  const [found, shop, types, { created }, sameModel] = await Promise.all([
    getVehicle(db, businessId, vehicleId),
    getShopDetails(db, businessId),
    listEnabledVehicleTypes(db),
    searchParams,
    sameModelVehicles(db, businessId, vehicleId),
  ]);
  if (!found || !shop) {
    return (
      <p>
        Vehicle not found. <Link href={`/business/${businessId}/vehicles`} className="underline">Back to vehicles</Link>
      </p>
    );
  }
  const { vehicle: v, photos } = found;
  const canEdit = can(role, "vehicle.edit") && isShopEditable(business.status);
  const title = `${v.brand} ${v.model} · ${v.registrationNumber}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/business/${businessId}/vehicles`} className="text-sm text-neutral-600 hover:underline">
          ← Vehicles
        </Link>
        {canEdit && (
          <Link href={`/business/${businessId}/vehicles/new?copy=${v.id}`} className={BUTTON.secondary}>
            + Add another like this
          </Link>
        )}
      </div>
      {created && <p className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">Vehicle saved with its photos.</p>}

      <Card title="Photos">
        <p className={`text-sm ${photos.length < PHOTO_LIMITS.minPerVehicle ? "text-amber-700" : "text-neutral-600"}`}>
          {photos.length} of {PHOTO_LIMITS.maxPerVehicle} photos
          {photos.length < PHOTO_LIMITS.minPerVehicle
            ? ` · every vehicle needs at least ${PHOTO_LIMITS.minPerVehicle}: add ${PHOTO_LIMITS.minPerVehicle - photos.length} more`
            : ` · at least ${PHOTO_LIMITS.minPerVehicle}; to change one, add the new photo first, then remove the old one`}
        </p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((p) => (
            <figure key={p.id} className="space-y-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- local dev storage; switch to next/image with R2 */}
              <img src={photoUrl(p.storageKey)} alt={title} className="aspect-[4/3] w-full rounded-lg object-cover" />
              {canEdit && photos.length > PHOTO_LIMITS.minPerVehicle && (
                <ActionForm
                  action={removePhotoAction.bind(null, businessId, p.id)}
                  submitLabel="Remove"
                  pendingLabel="Removing…"
                  variant="danger"
                  confirm="Remove this photo?"
                />
              )}
            </figure>
          ))}
        </div>
        {canEdit && photos.length < PHOTO_LIMITS.maxPerVehicle && (
          <PhotoUpload action={addPhotoAction.bind(null, businessId, vehicleId)} />
        )}
      </Card>

      {canEdit ? (
        <>
          <Card title="Status">
            {v.status === "SUSPENDED" ? (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
                Suspended by RYDER{v.suspendedReason ? `: ${v.suspendedReason}` : ""}. It isn&apos;t listed. Contact RYDER support.
              </p>
            ) : (
              <ActionForm action={setVehicleStatusAction.bind(null, businessId, vehicleId)} submitLabel="Update status" className="flex flex-wrap items-center gap-3">
                <select name="status" defaultValue={v.status} className={`${inputClass} !w-48`}>
                  {Object.entries(VEHICLE_STATUS_LABEL).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </ActionForm>
            )}
            <p className="text-xs text-neutral-500">Only active vehicles can be booked. Use Maintenance when it&apos;s in the garage.</p>
          </Card>
          <Card title="Details and prices">
            <ActionForm action={updateVehicleAction.bind(null, businessId, vehicleId)} submitLabel="Save changes">
              <VehicleFields types={types} vehicle={v} defaultFeePaise={shop.settings.defaultReservationFeePaise} />
              {sameModel.length > 0 && (
                <label className="flex items-start gap-2 rounded-lg bg-sky-50 p-3 text-sm text-sky-900">
                  <input type="checkbox" name="applyToSameModel" className="mt-0.5" />
                  <span>
                    Also use these prices, reservation fee, minimum hours and deposit for the other {sameModel.length} {v.brand} {v.model}
                    {" "}({sameModel.map((s) => s.registrationNumber).join(", ")}).
                  </span>
                </label>
              )}
            </ActionForm>
            <p className="text-xs text-neutral-500">
              Minimum rent now: {formatPaise(minimumRentPaise(v))} for {v.minDurationHours} h. Price changes never affect
              bookings already made.
            </p>
          </Card>
        </>
      ) : (
        <Card title={title}>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>Status: {VEHICLE_STATUS_TEXT[v.status]}</div>
            <div>Hourly: {formatPaise(v.hourlyPricePaise)}</div>
            <div>24 hours: {formatPaise(v.dayPricePaise)}</div>
            <div>Minimum: {v.minDurationHours} h</div>
            <div>Reservation fee: {formatPaise(v.reservationFeePaise)}</div>
            <div>Security deposit: {describeDeposit(v)}</div>
          </dl>
        </Card>
      )}
    </div>
  );
}
