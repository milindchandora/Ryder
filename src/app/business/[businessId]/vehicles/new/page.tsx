import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card } from "@/components/fields";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { isShopEditable } from "@/server/domain/shop/rules";
import { getShopDetails } from "@/server/shops/shops";
import { listEnabledVehicleTypes } from "@/server/shops/vehicles";
import { createVehicleAction } from "@/app/business/actions";
import { VehicleFields } from "../vehicle-fields";

type Props = { params: Promise<{ businessId: string }> };

export default function NewVehiclePage({ params }: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <NewVehicle params={params} />
    </Suspense>
  );
}

async function NewVehicle({ params }: Props) {
  const { businessId } = await params;
  const { business } = await requireShopAccess(businessId, "vehicle.edit");
  if (!isShopEditable(business.status)) return <p className="text-neutral-600">Changes are turned off for this shop.</p>;
  const [shop, types] = await Promise.all([getShopDetails(db, businessId), listEnabledVehicleTypes(db)]);
  if (!shop) return <p>Shop setup is incomplete. Contact RYDER support.</p>;

  return (
    <Card title="Add a vehicle">
      <ActionForm action={createVehicleAction.bind(null, businessId)} submitLabel="Save vehicle">
        <VehicleFields types={types} defaultFeePaise={shop.settings.defaultReservationFeePaise} />
      </ActionForm>
      <p className="text-xs text-neutral-500">You can add photos after saving.</p>
    </Card>
  );
}
