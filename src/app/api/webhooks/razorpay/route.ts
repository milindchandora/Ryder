import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db";
import { webhookEvents } from "@/server/db/schema";
import { verifyWebhookSignature } from "@/server/integrations/razorpay";
import { processPayment } from "@/server/bookings/checkout";
import { bookingDeps } from "@/server/bookings";
import { processSubscriptionPayment } from "@/server/subscriptions/payments";
import { reportError } from "@/lib/report-error";

const Payload = z.object({
  event: z.string(),
  payload: z.object({ payment: z.object({ entity: z.object({ id: z.string() }) }).optional() }),
});

const HANDLED = new Set(["payment.authorized", "payment.captured", "payment.failed"]);

/**
 * Razorpay webhook (§17: signature checked, idempotent). It is a safety net: the checkout callback normally
 * processes the payment first; `processPayment` is idempotent so either order is fine.
 */
export async function POST(req: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return new Response("Webhook not configured", { status: 503 });

  const raw = await req.text();
  const signature = req.headers.get("x-razorpay-signature") ?? "";
  if (!verifyWebhookSignature(raw, signature, secret)) return new Response("Bad signature", { status: 400 });

  const parsed = Payload.safeParse(JSON.parse(raw));
  if (!parsed.success) return new Response("Bad payload", { status: 400 });
  const { event, payload } = parsed.data;
  if (!HANDLED.has(event) || !payload.payment) return Response.json({ ok: true, ignored: true });

  const eventId = req.headers.get("x-razorpay-event-id") ?? `${event}:${payload.payment.entity.id}`;
  const [fresh] = await db.insert(webhookEvents).values({ eventId, event }).onConflictDoNothing().returning();
  if (!fresh) return Response.json({ ok: true, duplicate: true });

  try {
    const deps = bookingDeps();
    // A booking's reservation fee, or else an owner's subscription payment (D-48).
    let result: string = await processPayment(deps, payload.payment.entity.id);
    if (result === "IGNORED") result = await processSubscriptionPayment(deps, payload.payment.entity.id);
    return Response.json({ ok: true, result });
  } catch (e) {
    // Let Razorpay retry: forget the event so the retry is processed.
    await db.delete(webhookEvents).where(eq(webhookEvents.eventId, eventId));
    reportError("Razorpay webhook failed", e, { event });
    return new Response("Error", { status: 500 });
  }
}
