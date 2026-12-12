import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { requireAdmin } from "@/server/auth/dal";
import { db } from "@/server/db";
import { listShops } from "@/server/admin/queries";
import { formatPhone } from "@/lib/phone";
import { formatIstDateTime, systemClock } from "@/lib/time";
import { approveShopAction, rejectShopAction } from "../actions";
import { AdminPage, PageTitle } from "../ui";

export default function ApprovalsPage() {
  return (
    <AdminPage>
      <Approvals />
    </AdminPage>
  );
}

async function Approvals() {
  await requireAdmin();
  const pending = await listShops(db, { now: systemClock(), status: "PENDING_APPROVAL" });
  return (
    <div>
      <PageTitle title="Approvals" note={`${pending.length} waiting`} />
      {pending.length === 0 ? (
        <p className="text-sm text-neutral-600">No shops waiting.</p>
      ) : (
        <ul className="divide-y divide-neutral-200 rounded-xl border border-neutral-200">
          {pending.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="text-sm">
                <Link href={`/admin/shops/${s.id}`} className="font-medium underline-offset-2 hover:underline">
                  {s.name}
                </Link>
                <div className="text-neutral-600">
                  {s.address}, {s.area}, {s.city}
                </div>
                <div className="text-neutral-600">
                  Owner {s.owner?.name ?? ""} {s.owner ? formatPhone(s.owner.phone) : "—"} · {s.activeVehicles} vehicles ready · registered{" "}
                  {formatIstDateTime(s.createdAt)}
                </div>
              </div>
              <div className="flex gap-2">
                <ActionForm action={approveShopAction.bind(null, s.id)} submitLabel="Approve" pendingLabel="Approving…" />
                <ActionForm
                  action={rejectShopAction.bind(null, s.id)}
                  submitLabel="Reject"
                  pendingLabel="Rejecting…"
                  variant="danger"
                  confirm={`Reject ${s.name}?`}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
