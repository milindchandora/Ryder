import { requireAdmin } from "@/server/auth/dal";
import { db } from "@/server/db";
import { ADMIN_LIST_LIMIT, listVehicles } from "@/server/admin/queries";
import { VehiclesTable } from "../tables";
import { AdminPage, LimitNote, PageTitle, SearchBox } from "../ui";

type Props = { searchParams: Promise<{ q?: string }> };

export default function VehiclesPage(props: Props) {
  return (
    <AdminPage>
      <Vehicles {...props} />
    </AdminPage>
  );
}

async function Vehicles({ searchParams }: Props) {
  await requireAdmin();
  const { q } = await searchParams;
  const rows = await listVehicles(db, { q: q?.trim() || undefined });
  return (
    <div>
      <PageTitle title="Vehicles" note={q ? `${rows.length} found` : `${rows.length} vehicles`}>
        <SearchBox action="/admin/vehicles" q={q} placeholder="Number, model or shop" />
      </PageTitle>
      <p className="mb-3 text-sm text-neutral-600">Correct a price or fee with Edit: it opens the shop&apos;s vehicle form, with the same checks owners get.</p>
      <VehiclesTable rows={rows} />
      <LimitNote shown={rows.length} limit={ADMIN_LIST_LIMIT} />
    </div>
  );
}
