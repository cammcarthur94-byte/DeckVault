import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  getShopifyConfig,
  normalizeShopifyDomain,
  verifyShopifyWebhookHmac,
} from "@/lib/marketplaces/shopify";
import { syncShopifyOrdersToDb } from "@/lib/marketplaces/shopify-workflows";

function getServiceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

/**
 * Official Shopify Webhook receiver (`orders/create`, `orders/cancelled`, `app/uninstalled`).
 * Verifies X-Shopify-Hmac-Sha256 before processing any payload.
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

  const { data: connections } = await supabase
    .from("marketplace_connections")
    .select("id, business_id")
    .eq("provider", "shopify")
    .eq("shop_domain", shopDomain)
    .eq("status", "connected");

  if (!connections || connections.length === 0) {
    return NextResponse.json({ ok: true, matchedConnections: 0 });
  }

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
    } else if (
      topic === "orders/create" ||
      topic === "orders/paid" ||
      topic === "orders/cancelled" ||
      topic === "orders/updated"
    ) {
      await syncShopifyOrdersToDb(supabase, conn.business_id, conn.id);
    }
  }

  return NextResponse.json({
    ok: true,
    topic,
    shopDomain,
    matchedConnections: connections.length,
  });
}
