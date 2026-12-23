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
import { normalizeWixOrder } from "@/lib/inventory/order-events";
import { processMarketplaceOrder } from "@/lib/inventory/order-processing";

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
  if (!creds.ok || !creds.apiKey) {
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
  if (!creds.ok || !creds.apiKey) {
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

  const recordListingError = async (
    item: DeckLedgerCardForWix,
    payload: { name: string; price: number; currency: string; quantity: number },
    existingId: string | undefined,
    productId: string,
    variantId: string | null,
    errorMessage: string
  ) => {
    if (existingId) {
      await supabase
        .from("marketplace_listings")
        .update({
          title: payload.name,
          listing_price: payload.price,
          currency: payload.currency,
          quantity: payload.quantity,
          status: "error",
          external_listing_id: productId,
          applied_policies: {
            wixProductId: productId,
            wixVariantId: variantId,
          },
          last_synced_at: nowIso,
          last_error: errorMessage,
        })
        .eq("id", existingId);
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
        status: "error",
        applied_policies: {
          wixProductId: productId,
          wixVariantId: variantId,
        },
        validation_errors: [],
        last_synced_at: nowIso,
        last_error: errorMessage,
      });
    }
  };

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
    const variantId = res.data.variantId;

    if (!variantId) {
      const errorMessage =
        "Wix did not return a product variant ID. Inventory cannot be synced until the product variant is available.";
      failedCount += 1;
      console.error("[wix/publish] variant missing:", item.sku, productId);
      await recordListingError(
        item,
        payload,
        existing?.id,
        productId,
        null,
        errorMessage
      );
      results.push({
        inventoryItemId: item.id,
        sku: item.sku,
        status: "error",
        error: errorMessage,
      });
      continue;
    }

    // Attach card image on newly created products and verify the result.
    let mediaWarning: string | null = null;
    if (!existing?.external_listing_id && payload.imageUrl) {
      const mediaRes = await addWixProductMedia({
        apiKey: creds.apiKey,
        siteId: creds.siteId,
        productId,
        imageUrl: payload.imageUrl,
        fetchImpl: params.fetchImpl,
      });
      if (!mediaRes.ok) {
        mediaWarning =
          mediaRes.error?.message ||
          `Wix image upload failed (HTTP ${mediaRes.status}).`;
        console.error(
          "[wix/publish] media upload failed:",
          item.sku,
          mediaRes.status,
          mediaRes.error?.message
        );
      }
    }

    // Sync tracked inventory quantity
    const inventoryRes = await updateWixInventory({
      apiKey: creds.apiKey,
      siteId: creds.siteId,
      productId,
      variantId,
      quantity: payload.quantity,
      fetchImpl: params.fetchImpl,
    });

    if (!inventoryRes.ok) {
      const errorMessage =
        inventoryRes.error?.message ||
        "Wix product was saved but its inventory quantity could not be updated.";
      failedCount += 1;
      console.error(
        "[wix/publish] inventory update failed:",
        item.sku,
        inventoryRes.status,
        inventoryRes.error?.message
      );
      await recordListingError(
        item,
        payload,
        existing?.id,
        productId,
        variantId,
        errorMessage
      );
      results.push({
        inventoryItemId: item.id,
        sku: item.sku,
        status: "error",
        productId,
        error: errorMessage,
      });
      continue;
    }

    const appliedPolicies = {
      wixProductId: productId,
      wixVariantId: variantId,
    };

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
          applied_policies: appliedPolicies,
          last_synced_at: nowIso,
          last_error: mediaWarning,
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
        applied_policies: appliedPolicies,
        validation_errors: [],
        last_synced_at: nowIso,
        last_error: mediaWarning,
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
  const creds = await getValidWixCredentials(
    supabase,
    params.businessId,
    params.connection.id,
    params.connection.settings,
    params.fetchImpl
  );
  if (!creds.ok || !creds.apiKey) {
    return {
      ok: false,
      ...empty,
      error: creds.error || "Wix credentials unavailable.",
    };
  }

  const settings = (params.connection.settings ?? {}) as Record<string, unknown>;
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
    const ordersRes = await searchWixOrders({
      apiKey: creds.apiKey,
      siteId: creds.siteId,
      cursor,
      sinceIso,
      fetchImpl: params.fetchImpl,
    });

    if (!ordersRes.ok || !ordersRes.data) {
      const errorMessage =
        ordersRes.error?.message || "Failed to fetch Wix orders.";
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
        provider: "wix",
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
    for (const wo of ordersRes.data) {
      const normalized = normalizeWixOrder(wo);
      if (!normalized.externalOrderId) {
        failed += 1;
        errors.push("Wix order is missing an order ID.");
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
          `Wix order ${normalized.externalOrderId}: ${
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
    provider: "wix",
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
