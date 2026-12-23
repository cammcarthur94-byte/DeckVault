import type { SupabaseClient } from "@supabase/supabase-js";
import { getValidWhatnotAccessToken } from "@/lib/marketplaces/credentials";
import {
  buildWhatnotProductPayload,
  type DeckLedgerCardForWhatnot,
} from "@/lib/marketplaces/whatnot";
import {
  createOrUpdateWhatnotProduct,
  fetchWhatnotCurrentUser,
  fetchWhatnotOrders,
  listWhatnotProductVariants,
  merchandiseWhatnotProduct,
  patchWhatnotProductVariant,
  setWhatnotInventoryLevel,
  verifyWhatnotToken,
} from "@/lib/marketplaces/whatnot-api";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

export async function refreshWhatnotConnectionHealth(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    fetchImpl?: FetchLike;
  }
): Promise<{ ok: boolean; error?: string }> {
  const tokenRes = await getValidWhatnotAccessToken(
    supabase,
    params.businessId,
    params.connection.id
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return { ok: false, error: tokenRes.error || "Whatnot token unavailable." };
  }

  const check = await verifyWhatnotToken(tokenRes.accessToken, params.fetchImpl);
  if (!check.ok) {
    const errMsg = check.error?.message || "Whatnot token verification failed.";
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

  return { ok: true };
}

export async function publishInventoryItemsToWhatnot(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    items: DeckLedgerCardForWhatnot[];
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
  const tokenRes = await getValidWhatnotAccessToken(
    supabase,
    params.businessId,
    params.connection.id
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return {
      publishedCount: 0,
      failedCount: params.items.length,
      results: params.items.map((it) => ({
        inventoryItemId: it.id,
        sku: it.sku,
        status: "error",
        error: tokenRes.error || "Whatnot Personal Access Token unavailable.",
      })),
    };
  }

  // Resolve the seller's required Whatnot currency (e.g. CAD, USD, GBP) via /users/me
  const userRes = await fetchWhatnotCurrentUser(
    tokenRes.accessToken,
    params.fetchImpl
  );
  const sellerCurrency =
    userRes.ok && userRes.data?.seller_currency
      ? userRes.data.seller_currency.toUpperCase()
      : (params.connection.currency || "USD").toUpperCase();
  const sellerRegion =
    userRes.ok && userRes.data?.country_code
      ? userRes.data.country_code.toUpperCase()
      : params.connection.region || "US";

  if (
    userRes.ok &&
    userRes.data &&
    (userRes.data.seller_currency !== params.connection.currency ||
      (userRes.data.country_code &&
        userRes.data.country_code !== params.connection.region))
  ) {
    await supabase
      .from("marketplace_connections")
      .update({
        currency: sellerCurrency,
        region: sellerRegion,
        ...(userRes.data.username && !params.connection.account_identifier
          ? { account_identifier: `@${userRes.data.username}` }
          : {}),
      })
      .eq("id", params.connection.id)
      .eq("business_id", params.businessId);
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
    const payload = buildWhatnotProductPayload({
      ...item,
      currency: sellerCurrency,
    });

    const { data: existing } = await supabase
      .from("marketplace_listings")
      .select("id, external_listing_id, external_offer_id")
      .eq("business_id", params.businessId)
      .eq("connection_id", params.connection.id)
      .eq("sku", item.sku)
      .neq("status", "ended")
      .maybeSingle();

    // 1. Create or update the product shell
    const res = await createOrUpdateWhatnotProduct({
      accessToken: tokenRes.accessToken,
      existingProductId: existing?.external_listing_id ?? null,
      title: payload.title,
      description: payload.description,
      sku: payload.sku,
      categoryId: payload.categoryId,
      imageUrls: payload.imageUrls,
      fetchImpl: params.fetchImpl,
    });

    if (!res.ok || !res.data?.productId) {
      failedCount += 1;
      console.error(
        "[whatnot/publish] product failed:",
        item.sku,
        res.status,
        res.error
      );
      results.push({
        inventoryItemId: item.id,
        sku: item.sku,
        status: "error",
        error: res.error?.message || "Whatnot product publish failed.",
      });
      continue;
    }

    const productId = res.data.productId;

    // 2. Resolve default variant ID (from create response, existing record, or GET /variants)
    let variantId =
      res.data.firstVariantId || existing?.external_offer_id || null;
    if (!variantId) {
      const varListRes = await listWhatnotProductVariants({
        accessToken: tokenRes.accessToken,
        productId,
        fetchImpl: params.fetchImpl,
      });
      if (varListRes.ok && varListRes.data?.[0]?.id) {
        variantId = varListRes.data[0].id;
      }
    }

    // 3. Patch variant SKU + price and set inventory quantity
    if (variantId) {
      const patchRes = await patchWhatnotProductVariant({
        accessToken: tokenRes.accessToken,
        productId,
        variantId,
        sku: payload.sku,
        priceAmount: payload.priceAmount,
        currency: payload.currency,
        fetchImpl: params.fetchImpl,
      });
      if (!patchRes.ok) {
        console.error(
          "[whatnot/publish] variant patch warning:",
          item.sku,
          patchRes.status,
          patchRes.error
        );
      }

      const invSetRes = await setWhatnotInventoryLevel({
        accessToken: tokenRes.accessToken,
        variantId,
        quantity: payload.quantity,
        fetchImpl: params.fetchImpl,
      });
      if (!invSetRes.ok) {
        console.error(
          "[whatnot/publish] inventory set warning:",
          item.sku,
          invSetRes.status,
          invSetRes.error
        );
      }
    }

    // 4. Merchandise as Buy-It-Now in profile shop
    const merchRes = await merchandiseWhatnotProduct({
      accessToken: tokenRes.accessToken,
      productId,
      transactionType: "buy_it_now",
      reserveForLive: false,
      fetchImpl: params.fetchImpl,
    });
    if (!merchRes.ok) {
      console.error(
        "[whatnot/publish] merchandising warning:",
        item.sku,
        merchRes.status,
        merchRes.error
      );
    }

    if (existing?.id) {
      await supabase
        .from("marketplace_listings")
        .update({
          title: payload.title,
          listing_price: payload.price,
          currency: payload.currency,
          quantity: payload.quantity,
          status: "active",
          external_listing_id: productId,
          ...(variantId ? { external_offer_id: variantId } : {}),
          last_synced_at: nowIso,
          last_error: null,
        })
        .eq("id", existing.id);
    } else {
      await supabase.from("marketplace_listings").insert({
        business_id: params.businessId,
        connection_id: params.connection.id,
        inventory_item_id: item.id,
        marketplace_id: `WHATNOT_${params.connection.region || "US"}`,
        external_listing_id: productId,
        external_offer_id: variantId,
        sku: item.sku,
        title: payload.title,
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
    provider: "whatnot",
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

export async function syncWhatnotOrdersToDb(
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
  const tokenRes = await getValidWhatnotAccessToken(
    supabase,
    params.businessId,
    params.connection.id
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return {
      ok: false,
      imported: 0,
      updated: 0,
      error: tokenRes.error || "Whatnot token unavailable.",
    };
  }

  const ordersRes = await fetchWhatnotOrders({
    accessToken: tokenRes.accessToken,
    fetchImpl: params.fetchImpl,
  });

  if (!ordersRes.ok || !ordersRes.data) {
    return {
      ok: false,
      imported: 0,
      updated: 0,
      error: ordersRes.error?.message || "Failed to fetch Whatnot orders.",
    };
  }

  let imported = 0;
  let updated = 0;
  const nowIso = new Date().toISOString();

  for (const wo of ordersRes.data) {
    const rawStatus = (wo.status || "").toLowerCase();
    const isCanceled = rawStatus.includes("cancel");
    const isDelivered =
      rawStatus.includes("deliver") || rawStatus.includes("complete");
    const isShipped = rawStatus.includes("ship");

    const orderStatus = isCanceled
      ? "canceled"
      : isDelivered
        ? "completed"
        : isShipped
          ? "shipped"
          : "awaiting_fulfillment";
    const fulfillmentStatus = isCanceled
      ? "canceled"
      : isDelivered
        ? "delivered"
        : isShipped
          ? "shipped"
          : "unfulfilled";

    const totalVal =
      typeof wo.total === "number"
        ? wo.total
        : typeof wo.total === "object" && wo.total?.amount !== undefined
          ? Number(wo.total.amount)
          : 0;
    const currency =
      (typeof wo.total === "object" && wo.total?.currency) ||
      wo.currency ||
      params.connection.currency ||
      "USD";

    const { data: existing } = await supabase
      .from("orders")
      .select("id")
      .eq("business_id", params.businessId)
      .eq("marketplace", "whatnot")
      .eq("external_order_id", wo.id)
      .maybeSingle();

    if (!existing) {
      await supabase.from("orders").insert({
        business_id: params.businessId,
        connection_id: params.connection.id,
        marketplace: "whatnot",
        seller_account: params.connection.account_identifier,
        external_order_id: wo.id,
        order_date: wo.created_at || nowIso,
        customer_reference: wo.buyer?.username ?? null,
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
        .eq("id", existing.id)
        .eq("business_id", params.businessId);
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
    provider: "whatnot",
    sync_type: "orders",
    status: "completed",
    items_processed: imported + updated,
    items_failed: 0,
    completed_at: nowIso,
  });

  return { ok: true, imported, updated };
}
