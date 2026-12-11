import { authorizeShop } from "@/server/auth/dal";
import { db } from "@/server/db";
import { systemClock } from "@/lib/time";
import { loadShopReport, parseExportRange } from "@/server/export/bookings";
import { renderBookingPdf } from "@/server/export/pdf";

/**
 * GET /business/:id/export/pdf?from=YYYY-MM-DD&to=YYYY-MM-DD — the booking PDF (§12, D-23).
 * Owner or admin of this shop only; works while the shop is locked (D-22). Never cached: it holds customer data.
 */
export async function GET(req: Request, ctx: RouteContext<"/business/[businessId]/export/pdf">) {
  const { businessId } = await ctx.params;
  const auth = await authorizeShop(businessId, "export.pdf");
  if (!auth.ok) return new Response(auth.error, { status: 403 });
  const url = new URL(req.url);
  const parsed = parseExportRange(url.searchParams.get("from"), url.searchParams.get("to"));
  if (!parsed.ok) return new Response(parsed.error, { status: 400 });

  const data = await loadShopReport(db, businessId, parsed.range);
  const pdf = await renderBookingPdf(data, systemClock());
  const name = `ryder-bookings-${parsed.range.from}${parsed.range.to === parsed.range.from ? "" : `-to-${parsed.range.to}`}.pdf`;
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
