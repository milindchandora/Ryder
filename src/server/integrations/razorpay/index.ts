/**
 * Razorpay behind one small interface (§15). Thin wrapper: no business rules here.
 * D-39: every order uses MANUAL capture with a short expiry, so money we don't capture
 * (declined, timed out, paid too late) is auto-refunded by Razorpay — there is no "void" API.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export type GatewayPaymentStatus = "created" | "authorized" | "captured" | "refunded" | "failed";

export type GatewayPayment = {
  id: string;
  orderId: string | null;
  status: GatewayPaymentStatus;
  amountPaise: number;
  /** Razorpay's fee on this payment, GST included (known once captured); kept by Razorpay even on a refund. */
  feePaise?: number | null;
};

export interface PaymentGateway {
  readonly keyId: string;
  /** `capture` defaults to "manual" (booking fees, D-39); subscription payments use "automatic" (D-48). */
  createOrder(input: { amountPaise: number; receipt: string; notes: Record<string, string>; capture?: "manual" | "automatic" }): Promise<{ orderId: string }>;
  fetchPayment(paymentId: string): Promise<GatewayPayment>;
  /** Every payment attempt made on an order (failed ones included). */
  fetchOrderPayments(orderId: string): Promise<GatewayPayment[]>;
  /** Captures an authorized payment. Safe to call twice: an already-captured payment counts as success. */
  capture(paymentId: string, amountPaise: number): Promise<void>;
  refund(paymentId: string, amountPaise: number, idempotencyKey: string): Promise<{ refundId: string }>;
}

/** Minutes Razorpay keeps an uncaptured payment before auto-refunding it (hold 5 + accept 10 + margin). */
export const MANUAL_CAPTURE_EXPIRY_MIN = 30;

const hmacHex = (secret: string, message: string) => createHmac("sha256", secret).update(message).digest("hex");

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Standard Checkout success: hmac_sha256(our order_id + "|" + payment_id, key_secret). */
export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string, keySecret: string): boolean {
  return safeEqualHex(hmacHex(keySecret, `${orderId}|${paymentId}`), signature);
}

/** Webhook: hmac_sha256(raw body, webhook secret) in the X-Razorpay-Signature header. */
export function verifyWebhookSignature(rawBody: string, signature: string, webhookSecret: string): boolean {
  return safeEqualHex(hmacHex(webhookSecret, rawBody), signature);
}

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly description: string,
  ) {
    super(message);
  }
}

class RazorpayGateway implements PaymentGateway {
  constructor(
    readonly keyId: string,
    private readonly keySecret: string,
  ) {}

  private async call<T>(method: "GET" | "POST", path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString("base64")}`,
        "Content-Type": "application/json",
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: { description?: string } } & T;
    if (!res.ok) {
      const description = json.error?.description ?? `HTTP ${res.status}`;
      throw new GatewayError(`Razorpay ${method} ${path} failed: ${description}`, res.status, description);
    }
    return json;
  }

  async createOrder(input: { amountPaise: number; receipt: string; notes: Record<string, string>; capture?: "manual" | "automatic" }) {
    const order = await this.call<{ id: string }>("POST", "/orders", {
      amount: input.amountPaise,
      currency: "INR",
      receipt: input.receipt.slice(0, 40),
      notes: input.notes,
      payment: input.capture === "automatic" ? { capture: "automatic" } : {
        capture: "manual",
        capture_options: {
          automatic_expiry_period: 12,
          manual_expiry_period: MANUAL_CAPTURE_EXPIRY_MIN,
          refund_speed: "normal",
        },
      },
    });
    return { orderId: order.id };
  }

  async fetchPayment(paymentId: string): Promise<GatewayPayment> {
    const p = await this.call<{ id: string; order_id: string | null; status: GatewayPaymentStatus; amount: number; fee?: number | null }>(
      "GET",
      `/payments/${encodeURIComponent(paymentId)}`,
    );
    return { id: p.id, orderId: p.order_id, status: p.status, amountPaise: p.amount, feePaise: p.fee ?? null };
  }

  async fetchOrderPayments(orderId: string): Promise<GatewayPayment[]> {
    const r = await this.call<{ items: { id: string; order_id: string | null; status: GatewayPaymentStatus; amount: number }[] }>(
      "GET",
      `/orders/${encodeURIComponent(orderId)}/payments`,
    );
    return r.items.map((p) => ({ id: p.id, orderId: p.order_id, status: p.status, amountPaise: p.amount }));
  }

  async capture(paymentId: string, amountPaise: number) {
    try {
      await this.call("POST", `/payments/${encodeURIComponent(paymentId)}/capture`, { amount: amountPaise, currency: "INR" });
    } catch (e) {
      // Already captured (e.g. a retry) counts as success; anything else is a real failure.
      if (e instanceof GatewayError && (await this.fetchPayment(paymentId)).status === "captured") return;
      throw e;
    }
  }

  async refund(paymentId: string, amountPaise: number, idempotencyKey: string) {
    const r = await this.call<{ id: string }>(
      "POST",
      `/payments/${encodeURIComponent(paymentId)}/refund`,
      { amount: amountPaise, speed: "normal" },
      { "X-Refund-Idempotency": idempotencyKey.replace(/[^A-Za-z0-9_-]/g, "").padEnd(10, "0").slice(0, 40) },
    );
    return { refundId: r.id };
  }
}

let instance: PaymentGateway | undefined;

export function getPaymentGateway(): PaymentGateway {
  if (instance) return instance;
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw new Error("RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set in .env.local");
  instance = new RazorpayGateway(keyId, keySecret);
  return instance;
}

export function getKeySecret(): string {
  const s = process.env.RAZORPAY_KEY_SECRET;
  if (!s) throw new Error("RAZORPAY_KEY_SECRET must be set");
  return s;
}
