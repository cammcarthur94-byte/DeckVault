import { createHmac, timingSafeEqual } from "node:crypto";

export function getStripeSecretKey(): string | null {
  const value = process.env.STRIPE_SECRET_KEY?.trim();
  return value ? value : null;
}

export function getStripeWebhookSecret(): string | null {
  const value = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  return value ? value : null;
}

/** Checkout and the customer portal need only the secret key. */
export function isStripeCheckoutConfigured(): boolean {
  return getStripeSecretKey() !== null;
}

/** Webhook processing needs both the secret key and the signing secret. */
export function isStripeWebhookConfigured(): boolean {
  return getStripeSecretKey() !== null && getStripeWebhookSecret() !== null;
}

export interface StripeResponse<T> {
  data: T | null;
  error: string | null;
  status: number;
}

/**
 * Minimal Stripe REST call. Keeps the app free of the Stripe SDK.
 * `form` keys use Stripe bracket notation, for example
 * `line_items[0][price_data][unit_amount]`.
 */
export async function stripeRequest<T = Record<string, unknown>>(
  path: string,
  options: { method?: "GET" | "POST"; form?: Record<string, string> } = {}
): Promise<StripeResponse<T>> {
  const key = getStripeSecretKey();
  if (!key) {
    return { data: null, error: "Stripe is not configured.", status: 503 };
  }

  const method = options.method ?? "GET";
  const url = `https://api.stripe.com/v1${path.startsWith("/") ? path : `/${path}`}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    "Stripe-Version": "2025-01-27.acacia",
  };

  let body: string | undefined;
  if (method === "POST") {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(options.form ?? {})) {
      params.append(name, value);
    }
    body = params.toString();
  }

  try {
    const response = await fetch(url, { method, headers, body, cache: "no-store" });
    const payload = (await response.json().catch(() => null)) as
      | (T & { error?: { message?: string } })
      | null;
    if (!response.ok) {
      return {
        data: null,
        error: payload?.error?.message || `Stripe request failed (${response.status}).`,
        status: response.status,
      };
    }
    return { data: payload as T, error: null, status: response.status };
  } catch (error) {
    return {
      data: null,
      error: error instanceof Error ? error.message : "Stripe request failed.",
      status: 0,
    };
  }
}

/**
 * Verify a Stripe-Signature header against the raw request body.
 * Header format: t=<unix-seconds>,v1=<hex>,v1=<hex>
 */
export function verifyStripeSignature(params: {
  payload: string;
  header: string | null;
  secret: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): boolean {
  const { payload, header, secret } = params;
  if (!header || !secret) return false;

  const tolerance = params.toleranceSeconds ?? 300;
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);

  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [key, value] = part.split("=", 2).map((s) => s?.trim());
    if (!key || !value) continue;
    if (key === "t") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) timestamp = parsed;
    } else if (key === "v1") {
      signatures.push(value);
    }
  }

  if (timestamp === null || signatures.length === 0) return false;
  if (Math.abs(now - timestamp) > tolerance) return false;

  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`, "utf8")
    .digest("hex");
  const expectedBuffer = Buffer.from(expected, "utf8");

  for (const signature of signatures) {
    const candidate = Buffer.from(signature, "utf8");
    if (
      candidate.length === expectedBuffer.length &&
      timingSafeEqual(candidate, expectedBuffer)
    ) {
      return true;
    }
  }
  return false;
}
