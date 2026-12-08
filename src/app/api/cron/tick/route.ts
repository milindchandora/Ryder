import { timingSafeEqual } from "node:crypto";
import { runSweep } from "@/server/bookings/run-sweep";

/** D-38: called every minute by the host's cron with `Authorization: Bearer $CRON_SECRET`. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const report = await runSweep();
  return Response.json({ ok: true, report });
}
