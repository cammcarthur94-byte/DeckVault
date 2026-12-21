import type { SupabaseClient } from "@supabase/supabase-js";
import { getValidSquareAccessToken } from "@/lib/marketplaces/credentials";
import {
  buildSquareCatalogCardPayload,
  type DeckLedgerCardForSquare,
} from "@/lib/marketplaces/square";
import {
  fetchSquareLocations,
  fetchSquareMerchant,
  searchSquareOrders,
  setSquareInventoryCount,
  upsertSquareCatalogItem,
  type SquareLocation,
} from "@/lib/marketplaces/square-api";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

export async function refreshSquareConnectionMetadata(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    fetchImpl?: FetchLike;
  }
): Promise<{
  ok: boolean;
  merchantName?: string;
  locations?: SquareLocation[];
  error?: string;
}> {
  const tokenRes = await getValidSquareAccessToken(
    supabase,
    params.businessId,
    params.connection.id,
    params.fetchImpl
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return { ok: false, error: tokenRes.error || "Square token unavailable." };
  }

  const existingSettings = (params.connection.settings ?? {}) as Record<
    string,
    unknown
  >;
  const merchantId =
    typeof existingSettings.merchantId === "string" &&
    existingSettings.merchantId
      ? existingSettings.merchantId
      : "me";

  const [merchantRes, locRes] = await Promise.all([
    fetchSquareMerchant(tokenRes.accessToken, merchantId, params.fetchImpl),
    fetchSquareLocations(tokenRes.accessToken, params.fetchImpl),
  ]);

  if (!locRes.ok) {
    return {
      ok: false,
      error: locRes.error?.message || "Failed to fetch Square locations.",
    };
  }

  const locations = locRes.data ?? [];
  const activeLocs = locations.filter((l) => l.status === "ACTIVE");
  const currentDefault =
    typeof existingSettings.defaultLocationId === "string"
      ? existingSettings.defaultLocationId
      : null;
  const resolvedDefault =
    currentDefault && locations.some((l) => l.id === currentDefault)
      ? currentDefault
      : activeLocs[0]?.id ?? locations[0]?.id ?? null;

  const merchantName =
    merchantRes.ok && merchantRes.data?.business_name
      ? merchantRes.data.business_name
      : params.connection.account_identifier || "Square Merchant";
  const currency =
    merchantRes.ok && merchantRes.data?.currency
      ? merchantRes.data.currency
      : activeLocs[0]?.currency || params.connection.currency || "USD";

  await supabase
    .from("marketplace_connections")
    .update({
      status: "connected",
      account_identifier: merchantName,
      currency,
      settings: {
        ...existingSettings,
        merchantName,
        squareLocations: locations,
        defaultLocationId: resolvedDefault,
      },
      last_synced_at: new Date().toISOString(),
      auth_error: null,
      last_error: null,
    })
    .eq("id", params.connection.id)
    .eq("business_id", params.businessId);

  return { ok: true, merchantName, locations };
}

export async function publishInventoryItemsToSquare(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    items: DeckLedgerCardForSquare[];
    locationId?: string | null;
    fetchImpl?: FetchLike;
  }
): Promise<{
  publishedCount: number;
  failedCount: number;
  results: Array<{
    inventoryItemId: string;
    sku: string;
    status: "active" | "error";
    catalogItemId?: string;
    variationId?: string;
    error?: string;
  }>;
}> {
  const tokenRes = await getValidSquareAccessToken(
    supabase,
    params.businessId,
    params.connection.id,
    params.fetchImpl
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return {
      publishedCount: 0,
      failedCount: params.items.length,
      results: params.items.map((it) => ({
        inventoryItemId: it.id,
        sku: it.sku,
        status: "error",
        error: tokenRes.error || "Square OAuth token unavailable.",
      })),
    };
  }

  const settings = (params.connection.settings ?? {}) as Record<string, unknown>;
  const resolvedLocationId =
    params.locationId ||
    (typeof settings.defaultLocationId === "string"
      ? settings.defaultLocationId
      : null);

  const nowIso = new Date().toISOString();
  let publishedCount = 0;
  let failedCount = 0;
  const results: Array<{
    inventoryItemId: string;
    sku: string;
    status: "active" | "error";
    catalogItemId?: string;
    variationId?: string;
    error?: string;
  }> = [];

  for (const item of params.items) {
    const payload = buildSquareCatalogCardPayload(item, {
      currency: params.connection.currency || item.currency || "USD",
    });

    const { data: existing } = await supabase
      .from("marketplace_listings")
      .select("id, external_listing_id, external_offer_id, applied_policies")
      .eq("business_id", params.businessId)
      .eq("connection_id", params.connection.id)
      .eq("sku", item.sku)
      .neq("status", "ended")
      .maybeSingle();

    const prevMeta = (existing?.applied_policies ?? {}) as Record<
      string,
      unknown
    >;

    const upsertRes = await upsertSquareCatalogItem({
      accessToken: tokenRes.accessToken,
      name: payload.name,
      description: payload.description,
      sku: payload.sku,
      priceAmountCents: payload.priceAmountCents,
      currency: payload.currency,
      existingItemId: existing?.external_listing_id ?? null,
      existingVariationId: existing?.external_offer_id ?? null,
      existingItemVersion:
        typeof prevMeta.squareItemVersion === "number"
          ? prevMeta.squareItemVersion
          : null,
      existingVariationVersion:
        typeof prevMeta.squareVariationVersion === "number"
          ? prevMeta.squareVariationVersion
          : null,
      fetchImpl: params.fetchImpl,
    });

    if (!upsertRes.ok || !upsertRes.data) {
      failedCount += 1;
      results.push({
        inventoryItemId: item.id,
        sku: item.sku,
        status: "error",
        error: upsertRes.error?.message || "Square catalog upsert failed.",
      });
      continue;
    }

    const { itemId, variationId, itemVersion, variationVersion } =
      upsertRes.data;

    if (resolvedLocationId) {
      await setSquareInventoryCount({
        accessToken: tokenRes.accessToken,
        catalogObjectId: variationId,
        locationId: resolvedLocationId,
        quantity: payload.availableQuantity,
        fetchImpl: params.fetchImpl,
      });
    }

    const appliedPolicies = {
      squareLocationId: resolvedLocationId,
      squareItemVersion: itemVersion ?? null,
      squareVariationVersion: variationVersion ?? null,
    };

    if (existing?.id) {
      await supabase
        .from("marketplace_listings")
        .update({
          title: payload.name,
          listing_price: Number(payload.priceFormatted),
          currency: payload.currency,
          quantity: payload.availableQuantity,
          status: "active",
          external_listing_id: itemId,
          external_offer_id: variationId,
          applied_policies: appliedPolicies,
          last_synced_at: nowIso,
          last_error: null,
        })
        .eq("id", existing.id);
    } else {
      await supabase.from("marketplace_listings").insert({
        business_id: params.businessId,
        connection_id: params.connection.id,
        inventory_item_id: item.id,
        marketplace_id: `SQUARE_${params.connection.region || "US"}`,
        external_listing_id: itemId,
        external_offer_id: variationId,
        sku: item.sku,
        title: payload.name,
        listing_price: Number(payload.priceFormatted),
        currency: payload.currency,
        quantity: payload.availableQuantity,
        status: "active",
        applied_policies: appliedPolicies,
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
      catalogItemId: itemId,
      variationId,
    });
  }

  await supabase.from("marketplace_sync_logs").insert({
    business_id: params.businessId,
    connection_id: params.connection.id,
    provider: "square",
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

export async function syncSquareOrdersToDb(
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
  const tokenRes = await getValidSquareAccessToken(
    supabase,
    params.businessId,
    params.connection.id,
    params.fetchImpl
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return {
      ok: false,
      imported: 0,
      updated: 0,
      error: tokenRes.error || "Square OAuth token unavailable.",
    };
  }

  const settings = (params.connection.settings ?? {}) as Record<string, unknown>;
  const locations = Array.isArray(settings.squareLocations)
    ? (settings.squareLocations as SquareLocation[])
    : [];
  const defaultLoc =
    typeof settings.defaultLocationId === "string"
      ? settings.defaultLocationId
      : null;
  const locationIds = defaultLoc
    ? [defaultLoc]
    : locations.map((l) => l.id).filter(Boolean);

  if (locationIds.length === 0) {
    return {
      ok: false,
      imported: 0,
      updated: 0,
      error: "No Square locations found. Click Refresh Locations first.",
    };
  }

  const ordersRes = await searchSquareOrders({
    accessToken: tokenRes.accessToken,
    locationIds,
    fetchImpl: params.fetchImpl,
  });

  if (!ordersRes.ok || !ordersRes.data) {
    return {
      ok: false,
      imported: 0,
      updated: 0,
      error: ordersRes.error?.message || "Failed to fetch Square orders.",
    };
  }

  let imported = 0;
  let updated = 0;
  const nowIso = new Date().toISOString();

  for (const so of ordersRes.data) {
    const isCanceled = so.state === "CANCELED";
    const isCompleted = so.state === "COMPLETED";
    const orderStatus = isCanceled
      ? "canceled"
      : isCompleted
        ? "completed"
        : "awaiting_fulfillment";
    const fulfillmentStatus = isCanceled
      ? "canceled"
      : isCompleted
        ? "delivered"
        : "unfulfilled";
    const totalVal = (Number(so.total_money?.amount ?? 0) || 0) / 100;
    const currency =
      so.total_money?.currency || params.connection.currency || "USD";

    const { data: existingOrder } = await supabase
      .from("orders")
      .select("id")
      .eq("business_id", params.businessId)
      .eq("marketplace", "square")
      .eq("external_order_id", so.id)
      .maybeSingle();

    if (!existingOrder) {
      await supabase.from("orders").insert({
        business_id: params.businessId,
        connection_id: params.connection.id,
        marketplace: "square",
        seller_account: params.connection.account_identifier,
        external_order_id: so.id,
        order_date: so.created_at || nowIso,
        total_value: totalVal,
        currency,
        order_status: orderStatus,
        fulfillment_status: fulfillmentStatus,
        raw_payload: so,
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
          raw_payload: so,
        })
        .eq("id", existingOrder.id);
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
    provider: "square",
    sync_type: "orders",
    status: "completed",
    items_processed: imported + updated,
    items_failed: 0,
    completed_at: nowIso,
  });

  return { ok: true, imported, updated };
}
