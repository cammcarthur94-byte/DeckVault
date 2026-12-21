import type { SupabaseClient } from "@supabase/supabase-js";
import { getValidWixCredentials } from "@/lib/marketplaces/credentials";
import {
  buildWixProductPayload,
  type DeckLedgerCardForWix,
} from "@/lib/marketplaces/wix";
import {
  addWixProductMedia,
  createOrUpdateWixProduct,
  searchWixOrders,
  updateWixInventory,
  verifyWixCredentials,
} from "@/lib/marketplaces/wix-api";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

export async function refreshWixConnectionHealth(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    fetchImpl?: FetchLike;
  }
): Promise<{ ok: boolean; totalProducts?: number; error?: string }> {
  const creds = await getValidWixCredentials(
    supabase,
    params.businessId,
    params.connection.id,
    params.connection.settings
  );
  if (!creds.ok || !creds.apiKey || !creds.siteId) {
    return { ok: false, error: creds.error || "Wix credentials unavailable." };
  }

  const check = await verifyWixCredentials(
    creds.apiKey,
    creds.siteId,
    params.fetchImpl
  );
  if (!check.ok) {
    const errMsg = check.error?.message || "Wix API verification failed.";
    await supabase
      .from("marketplace_connections")
      .update({
        status: check.error?.isAuthRevoked ? "error" : params.connection.status,
        auth_error: check.error?.isAuthRevoked ? errMsg : null,
        last_error: errMsg,
      })
      .eq("id", params.connection.id)
      .eq("business_id", params.businessId);
    return { ok: false, error: errMsg };
  }

  await supabase
    .from("marketplace_connections")
    .update({
      status: "connected",
      last_synced_at: new Date().toISOString(),
      auth_error: null,
      last_error: null,
    })
    .eq("id", params.connection.id)
    .eq("business_id", params.businessId);

  return { ok: true, totalProducts: check.data?.totalProducts ?? 0 };
}

export async function publishInventoryItemsToWix(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    items: DeckLedgerCardForWix[];
    fetchImpl?: FetchLike;
  }
): Promise<{
  publishedCount: number;
  failedCount: number;
  results: Array<{
    inventoryItemId: string;
    sku: string;
    status: "active" | "error";
    productId?: string;
    error?: string;
  }>;
}> {
  const creds = await getValidWixCredentials(
    supabase,
    params.businessId,
    params.connection.id,
    params.connection.settings
  );
  if (!creds.ok || !creds.apiKey || !creds.siteId) {
    return {
      publishedCount: 0,
      failedCount: params.items.length,
      results: params.items.map((it) => ({
        inventoryItemId: it.id,
        sku: it.sku,
        status: "error",
        error: creds.error || "Wix API credentials unavailable.",
      })),
    };
  }

  const nowIso = new Date().toISOString();
  let publishedCount = 0;
  let failedCount = 0;
  const results: Array<{
    inventoryItemId: string;
    sku: string;
    status: "active" | "error";
    productId?: string;
    error?: string;
  }> = [];

  for (const item of params.items) {
    const payload = buildWixProductPayload(item, {
      currency: params.connection.currency || item.currency || "USD",
    });

    const { data: existing } = await supabase
      .from("marketplace_listings")
      .select("id, external_listing_id")
      .eq("business_id", params.businessId)
      .eq("connection_id", params.connection.id)
      .eq("sku", item.sku)
      .neq("status", "ended")
      .maybeSingle();

    const res = await createOrUpdateWixProduct({
      apiKey: creds.apiKey,
      siteId: creds.siteId,
      existingProductId: existing?.external_listing_id ?? null,
      name: payload.name,
      description: payload.description,
      sku: payload.sku,
      price: payload.price,
      currency: payload.currency,
      quantity: payload.quantity,
      fetchImpl: params.fetchImpl,
    });

    if (!res.ok || !res.data?.productId) {
      failedCount += 1;
      console.error("[wix/publish] product failed:", item.sku, res.status, res.error);
      results.push({
        inventoryItemId: item.id,
        sku: item.sku,
        status: "error",
        error: res.error?.message || "Wix product publish failed.",
      });
      continue;
    }

    const productId = res.data.productId;

    // Attach card image on newly created products
    if (!existing?.external_listing_id && payload.imageUrl) {
      await addWixProductMedia({
        apiKey: creds.apiKey,
        siteId: creds.siteId,
        productId,
        imageUrl: payload.imageUrl,
        fetchImpl: params.fetchImpl,
      });
    }

    // Sync tracked inventory quantity
    await updateWixInventory({
      apiKey: creds.apiKey,
      siteId: creds.siteId,
      productId,
      quantity: payload.quantity,
      fetchImpl: params.fetchImpl,
    });

    if (existing?.id) {
      await supabase
        .from("marketplace_listings")
        .update({
          title: payload.name,
          listing_price: payload.price,
          currency: payload.currency,
          quantity: payload.quantity,
          status: "active",
          external_listing_id: productId,
          last_synced_at: nowIso,
          last_error: null,
        })
        .eq("id", existing.id);
    } else {
      await supabase.from("marketplace_listings").insert({
        business_id: params.businessId,
        connection_id: params.connection.id,
        inventory_item_id: item.id,
        marketplace_id: `WIX_${params.connection.region || "US"}`,
        external_listing_id: productId,
        sku: item.sku,
        title: payload.name,
        listing_price: payload.price,
        currency: payload.currency,
        quantity: payload.quantity,
        status: "active",
        applied_policies: {},
        validation_errors: [],
        last_synced_at: nowIso,
      });
    }

    await supabase
      .from("inventory_items")
      .update({ listing_status: "listed" })
      .eq("id", item.id)
      .eq("business_id", params.businessId);

    publishedCount += 1;
    results.push({
      inventoryItemId: item.id,
      sku: item.sku,
      status: "active",
      productId,
    });
  }

  await supabase.from("marketplace_sync_logs").insert({
    business_id: params.businessId,
    connection_id: params.connection.id,
    provider: "wix",
    sync_type: "listings",
    status:
      failedCount === 0
        ? "completed"
        : publishedCount > 0
          ? "partial"
          : "failed",
    items_processed: publishedCount,
    items_failed: failedCount,
    error_message:
      failedCount > 0
        ? results.find((r) => r.status === "error")?.error ?? null
        : null,
    completed_at: nowIso,
  });

  return { publishedCount, failedCount, results };
}

export async function syncWixOrdersToDb(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    fetchImpl?: FetchLike;
  }
): Promise<{
  ok: boolean;
  imported: number;
  updated: number;
  error?: string;
}> {
  const creds = await getValidWixCredentials(
    supabase,
    params.businessId,
    params.connection.id,
    params.connection.settings
  );
  if (!creds.ok || !creds.apiKey || !creds.siteId) {
    return {
      ok: false,
      imported: 0,
      updated: 0,
      error: creds.error || "Wix credentials unavailable.",
    };
  }

  const ordersRes = await searchWixOrders({
    apiKey: creds.apiKey,
    siteId: creds.siteId,
    fetchImpl: params.fetchImpl,
  });

  if (!ordersRes.ok || !ordersRes.data) {
    return {
      ok: false,
      imported: 0,
      updated: 0,
      error: ordersRes.error?.message || "Failed to fetch Wix orders.",
    };
  }

  let imported = 0;
  let updated = 0;
  const nowIso = new Date().toISOString();

  for (const wo of ordersRes.data) {
    const rawStatus = (wo.status || "").toUpperCase();
    const rawFulfill = (wo.fulfillmentStatus || "").toUpperCase();
    const isCanceled = rawStatus === "CANCELED";
    const isFulfilled = rawFulfill === "FULFILLED";

    const orderStatus = isCanceled
      ? "canceled"
      : isFulfilled
        ? "shipped"
        : "awaiting_fulfillment";
    const fulfillmentStatus = isCanceled
      ? "canceled"
      : isFulfilled
        ? "shipped"
        : "unfulfilled";
    const totalVal = Number(wo.priceSummary?.total?.amount ?? 0) || 0;
    const currency = wo.currency || params.connection.currency || "USD";

    const { data: existing } = await supabase
      .from("orders")
      .select("id")
      .eq("business_id", params.businessId)
      .eq("marketplace", "wix")
      .eq("external_order_id", wo.id)
      .maybeSingle();

    if (!existing) {
      await supabase.from("orders").insert({
        business_id: params.businessId,
        connection_id: params.connection.id,
        marketplace: "wix",
        seller_account: params.connection.account_identifier,
        external_order_id: wo.id,
        order_date: wo.createdDate || nowIso,
        customer_reference: wo.buyerInfo?.email ?? null,
        total_value: totalVal,
        currency,
        order_status: orderStatus,
        fulfillment_status: fulfillmentStatus,
        raw_payload: wo,
        stock_deducted: false,
        stock_restored: false,
      });
      imported += 1;
    } else {
      await supabase
        .from("orders")
        .update({
          order_status: orderStatus,
          fulfillment_status: fulfillmentStatus,
          raw_payload: wo,
        })
        .eq("id", existing.id);
      updated += 1;
    }
  }

  await supabase
    .from("marketplace_connections")
    .update({ last_synced_at: nowIso, last_error: null })
    .eq("id", params.connection.id)
    .eq("business_id", params.businessId);

  await supabase.from("marketplace_sync_logs").insert({
    business_id: params.businessId,
    connection_id: params.connection.id,
    provider: "wix",
    sync_type: "orders",
    status: "completed",
    items_processed: imported + updated,
    items_failed: 0,
    completed_at: nowIso,
  });

  return { ok: true, imported, updated };
}
