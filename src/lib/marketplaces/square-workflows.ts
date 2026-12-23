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
import { normalizeSquareOrder } from "@/lib/inventory/order-events";
import { processMarketplaceOrder } from "@/lib/inventory/order-processing";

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

  if (!resolvedLocationId) {
    const error =
      "Square inventory location is missing. Select a location or reconnect the Square account before publishing.";
    return {
      publishedCount: 0,
      failedCount: params.items.length,
      results: params.items.map((it) => ({
        inventoryItemId: it.id,
        sku: it.sku,
        status: "error",
        error,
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
      // Republishing an archived catalog item must unarchive it first.
      isArchived: existing?.external_listing_id ? false : null,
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

    const appliedPolicies = {
      squareLocationId: resolvedLocationId,
      squareItemVersion: itemVersion ?? null,
      squareVariationVersion: variationVersion ?? null,
    };

    const inventoryRes = await setSquareInventoryCount({
      accessToken: tokenRes.accessToken,
      catalogObjectId: variationId,
      locationId: resolvedLocationId,
      quantity: payload.availableQuantity,
      fetchImpl: params.fetchImpl,
    });

    if (!inventoryRes.ok) {
      const errorMessage =
        inventoryRes.error?.message ||
        "Square catalog item was saved but its inventory count could not be set.";
      failedCount += 1;
      if (existing?.id) {
        await supabase
          .from("marketplace_listings")
          .update({
            title: payload.name,
            listing_price: Number(payload.priceFormatted),
            currency: payload.currency,
            quantity: payload.availableQuantity,
            status: "error",
            external_listing_id: itemId,
            external_offer_id: variationId,
            applied_policies: appliedPolicies,
            last_synced_at: nowIso,
            last_error: errorMessage,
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
          status: "error",
          applied_policies: appliedPolicies,
          validation_errors: [],
          last_synced_at: nowIso,
          last_error: errorMessage,
        });
      }
      results.push({
        inventoryItemId: item.id,
        sku: item.sku,
        status: "error",
        catalogItemId: itemId,
        variationId,
        error: errorMessage,
      });
      continue;
    }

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
    sinceIso?: string | null;
    maxPages?: number;
  }
): Promise<{
  ok: boolean;
  imported: number;
  updated: number;
  failed: number;
  stockDeducted: number;
  stockRestored: number;
  error?: string;
}> {
  const empty = {
    imported: 0,
    updated: 0,
    failed: 0,
    stockDeducted: 0,
    stockRestored: 0,
  };
  const tokenRes = await getValidSquareAccessToken(
    supabase,
    params.businessId,
    params.connection.id,
    params.fetchImpl
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return {
      ok: false,
      ...empty,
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
  // Import orders from every known location, not only the default location.
  const locationIds = locations
    .map((location) => location.id)
    .filter((id): id is string => Boolean(id));
  if (locationIds.length === 0 && defaultLoc) {
    locationIds.push(defaultLoc);
  }

  if (locationIds.length === 0) {
    return {
      ok: false,
      ...empty,
      error: "No Square locations found. Click Refresh Locations first.",
    };
  }

  const storedSince =
    (typeof params.connection.last_successful_sync_at === "string" &&
      params.connection.last_successful_sync_at) ||
    (typeof params.connection.last_synced_at === "string" &&
      params.connection.last_synced_at) ||
    (typeof settings.ordersSyncSince === "string" && settings.ordersSyncSince) ||
    null;
  const rawSince = params.sinceIso || storedSince;
  const sinceMs = rawSince ? new Date(rawSince).getTime() : NaN;
  // Overlap by 5 minutes so late updates and refunds are not missed.
  const sinceIso = Number.isFinite(sinceMs)
    ? new Date(sinceMs - 5 * 60 * 1000).toISOString()
    : null;
  const maxPages = Math.max(1, Math.min(50, params.maxPages ?? 20));

  let imported = 0;
  let updated = 0;
  let failed = 0;
  let stockDeducted = 0;
  let stockRestored = 0;
  let pages = 0;
  let cursor: string | null = null;
  const errors: string[] = [];

  while (pages < maxPages) {
    const ordersRes = await searchSquareOrders({
      accessToken: tokenRes.accessToken,
      locationIds,
      cursor,
      sinceIso,
      fetchImpl: params.fetchImpl,
    });

    if (!ordersRes.ok || !ordersRes.data) {
      const errorMessage =
        ordersRes.error?.message || "Failed to fetch Square orders.";
      const nowIso = new Date().toISOString();
      if (ordersRes.error?.isAuthRevoked) {
        await supabase
          .from("marketplace_connections")
          .update({
            status: "error",
            auth_error: errorMessage,
            last_error: errorMessage,
          })
          .eq("id", params.connection.id)
          .eq("business_id", params.businessId);
      }
      await supabase.from("marketplace_sync_logs").insert({
        business_id: params.businessId,
        connection_id: params.connection.id,
        provider: "square",
        sync_type: "orders",
        status: "failed",
        items_processed: imported + updated,
        items_failed: Math.max(1, failed),
        error_message: errorMessage,
        details: {
          imported,
          updated,
          failed,
          stockDeducted,
          stockRestored,
          pages,
          sinceIso,
          cursor,
          locationIds,
          errors: errors.slice(0, 5),
        },
        completed_at: nowIso,
      });
      return {
        ok: false,
        imported,
        updated,
        failed,
        stockDeducted,
        stockRestored,
        error: errorMessage,
      };
    }

    pages += 1;
    for (const so of ordersRes.data) {
      const normalized = normalizeSquareOrder(so);
      if (!normalized.externalOrderId) {
        failed += 1;
        errors.push("Square order is missing an order ID.");
        continue;
      }
      const result = await processMarketplaceOrder(supabase, {
        businessId: params.businessId,
        connectionId: params.connection.id,
        order: normalized,
      });
      if (result.created) imported += 1;
      if (result.updated) updated += 1;
      stockDeducted += result.stockDeducted;
      stockRestored += result.stockRestored;
      if (!result.ok) {
        failed += 1;
        errors.push(
          `Square order ${normalized.externalOrderId}: ${
            result.error || "Import failed."
          }`
        );
      }
    }

    if (!ordersRes.pageInfo?.hasNext || !ordersRes.pageInfo.nextCursor) {
      break;
    }
    cursor = ordersRes.pageInfo.nextCursor;
  }

  const nowIso = new Date().toISOString();
  const firstError = errors[0] ?? null;
  await supabase
    .from("marketplace_connections")
    .update({
      last_synced_at: nowIso,
      last_error: firstError,
      settings: { ...settings, ordersSyncSince: nowIso },
    })
    .eq("id", params.connection.id)
    .eq("business_id", params.businessId);

  await supabase.from("marketplace_sync_logs").insert({
    business_id: params.businessId,
    connection_id: params.connection.id,
    provider: "square",
    sync_type: "orders",
    status:
      failed === 0
        ? "completed"
        : imported + updated > 0
          ? "partial"
          : "failed",
    items_processed: imported + updated,
    items_failed: failed,
    error_message: firstError,
    details: {
      imported,
      updated,
      failed,
      stockDeducted,
      stockRestored,
      pages,
      sinceIso,
      hasMore: Boolean(cursor),
      locationIds,
      errors: errors.slice(0, 5),
    },
    completed_at: nowIso,
  });

  return {
    ok: true,
    imported,
    updated,
    failed,
    stockDeducted,
    stockRestored,
  };
}
