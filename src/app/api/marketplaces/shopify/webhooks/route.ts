import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  getShopifyConfig,
  normalizeShopifyDomain,
  verifyShopifyWebhookHmac,
} from "@/lib/marketplaces/shopify";
import {
  processShopifyOrderPayload,
  recordShopifyWebhookDelivery,
  syncShopifyOrdersToDb,
} from "@/lib/marketplaces/shopify-workflows";
import { processInventorySyncQueue } from "@/lib/inventory/sync-worker";
import { recordOperationalError } from "@/lib/monitoring/logger";

function getServiceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

const ORDER_TOPICS = new Set([
  "orders/create",
  "orders/paid",
  "orders/updated",
  "orders/cancelled",
  "orders/canceled",
]);

/**
 * Official Shopify Webhook receiver (`orders/*`, `refunds/create`, `app/uninstalled`).
 * Verifies X-Shopify-Hmac-Sha256 before processing any payload, processes the
 * order event idempotently through the central inventory engine, then processes
 * the inventory sync queue to update other marketplaces immediately.
 */
export async function POST(request: Request) {
  const cfg = getShopifyConfig();
  if (!cfg.clientSecret) {
    return NextResponse.json(
      { error: "Shopify webhook secret not configured." },
      { status: 503 }
    );
  }

  const rawBody = await request.text();
  const hmacHeader = request.headers.get("x-shopify-hmac-sha256");
  const topic = (request.headers.get("x-shopify-topic") || "").toLowerCase();
  const shopDomain = normalizeShopifyDomain(
    request.headers.get("x-shopify-shop-domain")
  );

  if (!verifyShopifyWebhookHmac(rawBody, hmacHeader, cfg.clientSecret)) {
    return NextResponse.json({ error: "Invalid HMAC signature." }, { status: 401 });
  }

  if (!shopDomain) {
    return NextResponse.json({ ok: true, ignored: "Missing shop domain" });
  }

  const supabase = getServiceSupabase();
  if (!supabase) {
    return NextResponse.json({ ok: true, ignored: "Service key unavailable" });
  }

  let payload: unknown = null;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    payload = null;
  }

  const { data: connections } = await supabase
    .from("marketplace_connections")
    .select("id, business_id")
    .eq("provider", "shopify")
    .eq("shop_domain", shopDomain)
    .eq("status", "connected");

  if (!connections || connections.length === 0) {
    return NextResponse.json({ ok: true, matchedConnections: 0 });
  }

  const results: Array<Record<string, unknown>> = [];

  for (const conn of connections) {
    if (topic === "app/uninstalled") {
      await supabase
        .from("marketplace_connections")
        .update({
          status: "disconnected",
          auth_error: "Shopify app was uninstalled from the store.",
        })
        .eq("id", conn.id);
      await supabase
        .from("marketplace_credentials")
        .delete()
        .eq("connection_id", conn.id);
      await recordShopifyWebhookDelivery(supabase, {
        businessId: conn.business_id,
        connectionId: conn.id,
        topic,
      });
      results.push({ connectionId: conn.id, uninstalled: true });
      continue;
    }

    if (ORDER_TOPICS.has(topic)) {
      // Prefer the signed payload directly; fall back to order polling when the
      // payload is not a complete order object.
      const direct =
        payload && typeof payload === "object"
          ? await processShopifyOrderPayload(supabase, {
              businessId: conn.business_id,
              connectionId: conn.id,
              rawOrder: payload,
            })
          : null;
      const orderResult =
        direct && direct.ok
          ? direct
          : await syncShopifyOrdersToDb(supabase, conn.business_id, conn.id);
      if (!orderResult.ok) {
        await recordOperationalError(
          {
            category: "webhook",
            event: "shopify_webhook_order_processing_failed",
            message: orderResult.error || "Shopify webhook order processing failed.",
            businessId: conn.business_id,
            connectionId: conn.id,
            provider: "shopify",
            metadata: { topic, shopDomain },
          },
          supabase
        );
      } else {
        await recordShopifyWebhookDelivery(supabase, {
          businessId: conn.business_id,
          connectionId: conn.id,
          topic,
        });
      }
      const queue = await processInventorySyncQueue(supabase, {
        businessId: conn.business_id,
        limit: 25,
      });
      results.push({
        connectionId: conn.id,
        topic,
        orderResult,
        queue,
      });
      continue;
    }

    if (topic === "refunds/create" || topic === "orders/refunded") {
      // Refund webhooks do not include the full order. Poll recent orders to
      // apply the refund with its actual restock effect.
      const orderResult = await syncShopifyOrdersToDb(
        supabase,
        conn.business_id,
        conn.id
      );
      if (!orderResult.ok) {
        await recordOperationalError(
          {
            category: "webhook",
            event: "shopify_webhook_refund_processing_failed",
            message: orderResult.error || "Shopify webhook refund processing failed.",
            businessId: conn.business_id,
            connectionId: conn.id,
            provider: "shopify",
            metadata: { topic, shopDomain },
          },
          supabase
        );
      } else {
        await recordShopifyWebhookDelivery(supabase, {
          businessId: conn.business_id,
          connectionId: conn.id,
          topic,
        });
      }
      const queue = await processInventorySyncQueue(supabase, {
        businessId: conn.business_id,
        limit: 25,
      });
      results.push({
        connectionId: conn.id,
        topic,
        orderResult,
        queue,
      });
    }
  }

  return NextResponse.json({
    ok: true,
    topic,
    shopDomain,
    matchedConnections: connections.length,
    results,
  });
}
