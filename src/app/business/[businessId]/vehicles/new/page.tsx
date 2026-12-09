import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card } from "@/components/fields";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { isShopEditable } from "@/server/domain/shop/rules";
import { getShopDetails } from "@/server/shops/shops";
import { getVehicle, listEnabledVehicleTypes } from "@/server/shops/vehicles";
import { createVehicleAction } from "@/app/business/actions";
import { VehicleFields } from "../vehicle-fields";

type Props = { params: Promise<{ businessId: string }>; searchParams: Promise<{ copy?: string }> };

export default function NewVehiclePage(props: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <NewVehicle {...props} />
    </Suspense>
  );
}

async function NewVehicle({ params, searchParams }: Props) {
  const { businessId } = await params;
  const { copy } = await searchParams;
  const { business } = await requireShopAccess(businessId, "vehicle.edit");
  if (!isShopEditable(business.status)) return <p className="text-neutral-600">Changes are turned off for this shop.</p>;
  const [shop, types, source] = await Promise.all([
    getShopDetails(db, businessId),
    listEnabledVehicleTypes(db),
    copy ? getVehicle(db, businessId, copy) : null,
  ]);
  if (!shop) return <p>Shop setup is incomplete. Contact RYDER support.</p>;
  const from = source?.vehicle;

  return (
    <Card title={from ? `Add another ${from.brand} ${from.model}` : "Add a vehicle"}>
      {from && (
        <p className="text-sm text-neutral-600">
          Details, prices, deposit{source.photos.length ? " and photos" : ""} are copied from {from.registrationNumber}. Just enter the new
          registration number — or several, one per line.
        </p>
      )}
      <ActionForm action={createVehicleAction.bind(null, businessId, from?.id ?? null)} submitLabel="Save">
        <VehicleFields types={types} copyFrom={from} defaultFeePaise={shop.settings.defaultReservationFeePaise} />
      </ActionForm>
      {!source?.photos.length && <p className="text-xs text-neutral-500">You can add photos after saving.</p>}
    </Card>
  );
}
