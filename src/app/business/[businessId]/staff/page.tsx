import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Card, Field, TextInput } from "@/components/fields";
import { requireShopAccess } from "@/server/auth/dal";
import { db } from "@/server/db";
import { isShopEditable } from "@/server/domain/shop/rules";
import { listMembers } from "@/server/shops/staff";
import { formatPhone } from "@/lib/phone";
import { addStaffAction, removeStaffAction } from "@/app/business/actions";

type Props = { params: Promise<{ businessId: string }> };

export default function StaffPage({ params }: Props) {
  return (
    <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
      <Staff params={params} />
    </Suspense>
  );
}

async function Staff({ params }: Props) {
  const { businessId } = await params;
  const { business } = await requireShopAccess(businessId, "staff.manage");
  const members = await listMembers(db, businessId);
  const editable = isShopEditable(business.status);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="People in this shop">
        <ul className="divide-y divide-neutral-200">
          {members.map((m) => (
            <li key={m.userId} className="flex items-center justify-between gap-3 py-2">
              <div>
                <div className="font-medium">{m.name ?? "—"}</div>
                <div className="text-sm text-neutral-600">
                  {formatPhone(m.phone)} · {m.role === "OWNER" ? "Owner" : "Staff"}
                </div>
              </div>
              {editable && m.role === "STAFF" && (
                <ActionForm
                  action={removeStaffAction.bind(null, businessId, m.userId)}
                  submitLabel="Remove"
                  pendingLabel="Removing…"
                  variant="danger"
                  confirm={`Remove ${m.name ?? formatPhone(m.phone)} from your shop?`}
                />
              )}
            </li>
          ))}
        </ul>
      </Card>
      {editable && (
        <Card title="Add staff">
          <p className="text-sm text-neutral-600">
            Staff log in with their own mobile number and OTP. They can see vehicles and, once bookings launch, handle
            requests, pickups and returns. They can&apos;t change prices, fees or settings.
          </p>
          <ActionForm action={addStaffAction.bind(null, businessId)} submitLabel="Add staff member">
            <Field label="Mobile number">
              <TextInput name="phone" inputMode="numeric" required placeholder="98765 43210" />
            </Field>
            <Field label="Name">
              <TextInput name="name" maxLength={80} />
            </Field>
          </ActionForm>
        </Card>
      )}
    </div>
  );
}
