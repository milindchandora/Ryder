"use server";

import { count, eq } from "drizzle-orm";
import { authorizeShop } from "@/server/auth/dal";
import { db } from "@/server/db";
import { vehicles } from "@/server/db/schema";
import { countExportBookings, parseExportRange } from "@/server/export/bookings";

/** The download screen's preview: how many bookings the PDF for this range will list. Owner or admin only. */
export async function exportPreviewAction(
  businessId: string,
  from: string,
  to: string,
): Promise<{ ok: true; bookings: number; vehicles: number } | { ok: false; error: string }> {
  const auth = await authorizeShop(businessId, "export.pdf");
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = parseExportRange(from, to);
  if (!parsed.ok) return parsed;
  const [fleet] = await db.select({ n: count() }).from(vehicles).where(eq(vehicles.businessId, businessId));
  return { ok: true, bookings: await countExportBookings(db, businessId, parsed.range), vehicles: fleet.n };
}
