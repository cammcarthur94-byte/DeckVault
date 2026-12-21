import type { SupabaseClient } from "@supabase/supabase-js";
import { getValidEbayAccessToken } from "@/lib/marketplaces/credentials";
import {
  computeProfilePrice,
  generateEbayListingDescription,
  generateEbayListingTitle,
  getEbayCategoryId,
  getEbayGameAspectName,
  getEbayMarketplaceInfo,
  mapConditionToEbayInventoryCondition,
} from "@/lib/marketplaces/ebay";
import {
  createOrUpdateEbayOffer,
  fetchEbayOrders,
  fetchEbayPoliciesForMarketplace,
  publishEbayOffer,
  upsertEbayInventoryItem,
  type FetchLike,
} from "@/lib/marketplaces/ebay-api";
import type {
  EbayBusinessPolicyRecord,
  EbayListingValidationItem,
  EbaySellingProfileRecord,
  MarketplaceConnectionRecord,
} from "@/lib/marketplaces/types";

export async function syncEbayPoliciesToDb(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connectionId: string;
    marketplaceIds: string[];
    fetchImpl?: FetchLike;
  }
): Promise<{
  ok: boolean;
  syncedCount: number;
  errors: string[];
  notOptedIn?: boolean;
}> {
  const { data: logRow } = await supabase
    .from("marketplace_sync_logs")
    .insert({
      business_id: params.businessId,
      connection_id: params.connectionId,
      provider: "ebay",
      sync_type: "policies",
      status: "running",
      details: { marketplaceIds: params.marketplaceIds },
    })
    .select("id")
    .single();

  const tokenRes = await getValidEbayAccessToken(
    supabase,
    params.businessId,
    params.connectionId,
    params.fetchImpl
  );

  if (!tokenRes.ok || !tokenRes.accessToken) {
    if (logRow?.id) {
      await supabase
        .from("marketplace_sync_logs")
        .update({
          status: "failed",
          error_message: tokenRes.error || "Invalid eBay OAuth token.",
          completed_at: new Date().toISOString(),
        })
        .eq("id", logRow.id);
    }
    return {
      ok: false,
      syncedCount: 0,
      errors: [tokenRes.error || "Invalid eBay OAuth token."],
    };
  }

  let syncedCount = 0;
  const allErrors: string[] = [];
  let anyNotOptedIn = false;
  const nowIso = new Date().toISOString();

  const uniqueMarketplaces = Array.from(
    new Set(
      params.marketplaceIds.map((m) => getEbayMarketplaceInfo(m).marketplaceId)
    )
  );

  for (const mpId of uniqueMarketplaces) {
    const res = await fetchEbayPoliciesForMarketplace(
      tokenRes.accessToken,
      mpId,
      params.fetchImpl
    );
    if (res.notOptedIn) anyNotOptedIn = true;
    allErrors.push(...res.errors);

    for (const p of res.policies) {
      const { error: upErr } = await supabase
        .from("ebay_business_policies")
        .upsert(
          {
            business_id: params.businessId,
            connection_id: params.connectionId,
            marketplace_id: p.marketplaceId,
            policy_type: p.policyType,
            policy_id: p.policyId,
            name: p.name,
            description: p.description,
            category_types: p.categoryTypes,
            policy_details: p.policyDetails,
            raw_payload: p.rawPayload,
            synced_at: nowIso,
          },
          { onConflict: "connection_id,marketplace_id,policy_type,policy_id" }
        );

      if (!upErr) {
        syncedCount += 1;
      } else {
        allErrors.push(`DB cache error (${p.name}): ${upErr.message}`);
      }
    }
  }

  const finalStatus =
    allErrors.length === 0
      ? "completed"
      : syncedCount > 0
        ? "partial"
        : "failed";

  await supabase
    .from("marketplace_connections")
    .update({
      last_synced_at: nowIso,
      last_error: allErrors.length > 0 ? allErrors[0] : null,
    })
    .eq("id", params.connectionId)
    .eq("business_id", params.businessId);

  if (logRow?.id) {
    await supabase
      .from("marketplace_sync_logs")
      .update({
        status: finalStatus,
        items_processed: syncedCount,
        items_failed: allErrors.length,
        error_message: allErrors.length > 0 ? allErrors.join("; ") : null,
        details: {
          marketplaceIds: uniqueMarketplaces,
          notOptedIn: anyNotOptedIn,
        },
        completed_at: nowIso,
      })
      .eq("id", logRow.id);
  }

  return {
    ok: allErrors.length === 0,
    syncedCount,
    errors: allErrors,
    notOptedIn: anyNotOptedIn,
  };
}

export interface InventoryItemForPublish {
  id: string;
  sku: string;
  card_name: string;
  game_slug: string;
  set_name: string | null;
  card_number: string | null;
  rarity: string | null;
  finish: string | null;
  condition: string;
  language: string;
  quantity: number;
  reserved_quantity: number;
  listing_price: number | null;
  estimated_market_value: number | null;
  currency: string;
  image_url?: string | null;
}

export function validateEbayListingBatch(params: {
  connection: MarketplaceConnectionRecord | null;
  hasValidCredentials: boolean;
  profile: EbaySellingProfileRecord | null;
  marketplaceId: string;
  cachedPolicies: EbayBusinessPolicyRecord[];
  items: InventoryItemForPublish[];
  overrideMerchantLocationKey?: string | null;
}): EbayListingValidationItem[] {
  const mpInfo = getEbayMarketplaceInfo(params.marketplaceId);
  const fulfillmentId =
    params.profile?.fulfillment_policy_id ||
    params.connection?.policies?.shippingPolicyId ||
    null;
  const returnId =
    params.profile?.return_policy_id ||
    params.connection?.policies?.returnPolicyId ||
    null;
  const paymentId =
    params.profile?.payment_policy_id ||
    params.connection?.policies?.paymentPolicyId ||
    null;
  const merchantLocationKey =
    params.overrideMerchantLocationKey ||
    params.profile?.merchant_location_key ||
    params.connection?.policies?.merchantLocationKey ||
    null;

  const mpPolicies = params.cachedPolicies.filter(
    (p) => p.marketplace_id === mpInfo.marketplaceId
  );
  const hasFulfillmentInCache =
    Boolean(fulfillmentId) &&
    mpPolicies.some(
      (p) => p.policy_type === "fulfillment" && p.policy_id === fulfillmentId
    );
  const hasReturnInCache =
    Boolean(returnId) &&
    mpPolicies.some(
      (p) => p.policy_type === "return" && p.policy_id === returnId
    );
  const hasPaymentInCache =
    Boolean(paymentId) &&
    mpPolicies.some(
      (p) => p.policy_type === "payment" && p.policy_id === paymentId
    );

  return params.items.map((item) => {
    const missing: string[] = [];
    const warnings: string[] = [];

    if (!params.connection || params.connection.status !== "connected") {
      missing.push("Connected eBay seller account required");
    }
    if (!params.hasValidCredentials) {
      missing.push("Valid eBay OAuth token required (reconnect eBay)");
    }
    if (!item.sku?.trim()) {
      missing.push("Inventory SKU is required");
    }
    if (!item.card_name?.trim()) {
      missing.push("Card name is required");
    }

    const available = Math.max(0, item.quantity - item.reserved_quantity);
    if (available <= 0) {
      missing.push("Available inventory quantity must be greater than 0");
    }

    const computedPrice = params.profile
      ? computeProfilePrice({
          strategy: params.profile.pricing_strategy,
          adjustment: Number(params.profile.pricing_adjustment || 0),
          floorPrice:
            params.profile.floor_price !== null
              ? Number(params.profile.floor_price)
              : null,
          listingPrice:
            item.listing_price !== null ? Number(item.listing_price) : null,
          marketValue:
            item.estimated_market_value !== null
              ? Number(item.estimated_market_value)
              : null,
        })
      : Number(item.listing_price ?? item.estimated_market_value ?? 0);

    if (!computedPrice || computedPrice <= 0) {
      missing.push("Listing price must be greater than $0.00");
    }

    const categoryId =
      params.profile?.listing_category_id || getEbayCategoryId(item.game_slug);
    if (!categoryId) {
      missing.push("eBay listing category ID is required");
    }

    if (!merchantLocationKey) {
      missing.push("eBay merchant inventory location key is required");
    }

    if (!fulfillmentId) {
      missing.push(`Fulfillment (shipping) policy required for ${mpInfo.marketplaceId}`);
    } else if (mpPolicies.length > 0 && !hasFulfillmentInCache) {
      missing.push(
        `Fulfillment policy ${fulfillmentId} is not valid for ${mpInfo.marketplaceId}`
      );
    }

    if (!returnId) {
      missing.push(`Return policy required for ${mpInfo.marketplaceId}`);
    } else if (mpPolicies.length > 0 && !hasReturnInCache) {
      missing.push(
        `Return policy ${returnId} is not valid for ${mpInfo.marketplaceId}`
      );
    }

    if (!paymentId) {
      missing.push(`Payment policy required for ${mpInfo.marketplaceId}`);
    } else if (mpPolicies.length > 0 && !hasPaymentInCache) {
      missing.push(
        `Payment policy ${paymentId} is not valid for ${mpInfo.marketplaceId}`
      );
    }

    if (!item.set_name) {
      warnings.push("Set name is blank (recommended item specific for Trading Cards)");
    }
    if (!item.card_number) {
      warnings.push("Card number is blank (recommended item specific)");
    }

    const condInfo = mapConditionToEbayInventoryCondition(item.condition);
    const title = generateEbayListingTitle({
      sku: item.sku,
      cardName: item.card_name,
      gameSlug: item.game_slug,
      setName: item.set_name,
      cardNumber: item.card_number,
      rarity: item.rarity,
      finish: item.finish,
      condition: item.condition,
      language: item.language,
      quantity: available,
      listingPrice: computedPrice,
      currency: mpInfo.currency,
    });
    const description = generateEbayListingDescription({
      sku: item.sku,
      cardName: item.card_name,
      gameSlug: item.game_slug,
      setName: item.set_name,
      cardNumber: item.card_number,
      rarity: item.rarity,
      finish: item.finish,
      condition: item.condition,
      language: item.language,
      quantity: available,
      listingPrice: computedPrice,
      currency: mpInfo.currency,
    });

    const itemSpecifics: Record<string, string[]> = {
      Game: [getEbayGameAspectName(item.game_slug)],
      "Card Name": [item.card_name],
      Condition: [condInfo.descriptorLabel],
    };
    if (item.set_name) itemSpecifics["Set"] = [item.set_name];
    if (item.card_number) itemSpecifics["Card Number"] = [item.card_number];
    if (item.rarity) itemSpecifics["Rarity"] = [item.rarity];
    if (item.finish) itemSpecifics["Finish"] = [item.finish];
    if (item.language) itemSpecifics["Language"] = [item.language.toUpperCase()];

    return {
      inventoryItemId: item.id,
      sku: item.sku,
      cardName: item.card_name,
      valid: missing.length === 0,
      missingRequirements: missing,
      warnings,
      preview: {
        title,
        description,
        marketplaceId: mpInfo.marketplaceId,
        categoryId,
        condition: condInfo.condition,
        quantity: available,
        price: computedPrice,
        currency: mpInfo.currency,
        merchantLocationKey,
        fulfillmentPolicyId: fulfillmentId,
        returnPolicyId: returnId,
        paymentPolicyId: paymentId,
        itemSpecifics,
      },
    };
  });
}

export async function publishValidatedEbayListings(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    profileId: string | null;
    validations: EbayListingValidationItem[];
    imageUrlByItemId?: Record<string, string | null>;
    fetchImpl?: FetchLike;
  }
): Promise<{
  publishedCount: number;
  failedCount: number;
  results: Array<{
    inventoryItemId: string;
    sku: string;
    status: "active" | "error";
    offerId?: string;
    listingId?: string;
    error?: string;
  }>;
}> {
  const tokenRes = await getValidEbayAccessToken(
    supabase,
    params.businessId,
    params.connection.id,
    params.fetchImpl
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return {
      publishedCount: 0,
      failedCount: params.validations.length,
      results: params.validations.map((v) => ({
        inventoryItemId: v.inventoryItemId,
        sku: v.sku,
        status: "error",
        error: tokenRes.error || "eBay OAuth token unavailable",
      })),
    };
  }

  const nowIso = new Date().toISOString();
  const results: Array<{
    inventoryItemId: string;
    sku: string;
    status: "active" | "error";
    offerId?: string;
    listingId?: string;
    error?: string;
  }> = [];

  let publishedCount = 0;
  let failedCount = 0;

  for (const item of params.validations) {
    if (!item.valid) {
      failedCount += 1;
      results.push({
        inventoryItemId: item.inventoryItemId,
        sku: item.sku,
        status: "error",
        error: item.missingRequirements.join("; "),
      });
      continue;
    }

    const p = item.preview;
    // Check for an existing non-ended offer for this (connection, marketplace, sku) to prevent duplicate offers
    const { data: existingListing } = await supabase
      .from("marketplace_listings")
      .select("id, external_offer_id, external_listing_id")
      .eq("business_id", params.businessId)
      .eq("connection_id", params.connection.id)
      .eq("marketplace_id", p.marketplaceId)
      .eq("sku", item.sku)
      .neq("status", "ended")
      .maybeSingle();

    const imgUrl = params.imageUrlByItemId?.[item.inventoryItemId] ?? null;

    // 1. Create or update Inventory Item
    const invRes = await upsertEbayInventoryItem({
      accessToken: tokenRes.accessToken,
      marketplaceId: p.marketplaceId,
      sku: item.sku,
      title: p.title,
      description: p.description,
      quantity: p.quantity,
      condition: p.condition,
      aspects: p.itemSpecifics,
      imageUrls: imgUrl ? [imgUrl] : undefined,
      fetchImpl: params.fetchImpl,
    });

    if (!invRes.ok) {
      failedCount += 1;
      const errMsg = `Inventory Item error: ${invRes.error?.message || "Unknown"}`;
      results.push({
        inventoryItemId: item.inventoryItemId,
        sku: item.sku,
        status: "error",
        error: errMsg,
      });
      continue;
    }

    // 2. Create or update Offer (reusing existing offerId if already created)
    const offerRes = await createOrUpdateEbayOffer({
      accessToken: tokenRes.accessToken,
      existingOfferId: existingListing?.external_offer_id ?? null,
      sku: item.sku,
      marketplaceId: p.marketplaceId,
      availableQuantity: p.quantity,
      categoryId: p.categoryId,
      listingDescription: p.description,
      price: p.price,
      currency: p.currency,
      fulfillmentPolicyId: p.fulfillmentPolicyId!,
      returnPolicyId: p.returnPolicyId!,
      paymentPolicyId: p.paymentPolicyId!,
      merchantLocationKey: p.merchantLocationKey!,
      fetchImpl: params.fetchImpl,
    });

    if (!offerRes.ok || !offerRes.data?.offerId) {
      failedCount += 1;
      const errMsg = `Offer error: ${offerRes.error?.message || "Unknown"}`;
      results.push({
        inventoryItemId: item.inventoryItemId,
        sku: item.sku,
        status: "error",
        error: errMsg,
      });
      continue;
    }

    const offerId = offerRes.data.offerId;

    // 3. Publish Offer (skip re-publish if already active with a listingId)
    let listingId = existingListing?.external_listing_id ?? null;
    if (!listingId) {
      const pubRes = await publishEbayOffer({
        accessToken: tokenRes.accessToken,
        marketplaceId: p.marketplaceId,
        offerId,
        fetchImpl: params.fetchImpl,
      });
      if (!pubRes.ok || !pubRes.data?.listingId) {
        failedCount += 1;
        const errMsg = `Publish error: ${pubRes.error?.message || "Unknown"}`;
        results.push({
          inventoryItemId: item.inventoryItemId,
          sku: item.sku,
          status: "error",
          offerId,
          error: errMsg,
        });
        continue;
      }
      listingId = pubRes.data.listingId;
    }

    const appliedPolicies = {
      fulfillmentPolicyId: p.fulfillmentPolicyId,
      returnPolicyId: p.returnPolicyId,
      paymentPolicyId: p.paymentPolicyId,
      merchantLocationKey: p.merchantLocationKey,
      sellerAccount: params.connection.account_identifier,
    };

    if (existingListing?.id) {
      await supabase
        .from("marketplace_listings")
        .update({
          title: p.title,
          listing_price: p.price,
          currency: p.currency,
          quantity: p.quantity,
          status: "active",
          external_offer_id: offerId,
          external_listing_id: listingId,
          selling_profile_id: params.profileId,
          applied_policies: appliedPolicies,
          validation_errors: [],
          last_synced_at: nowIso,
          last_error: null,
        })
        .eq("id", existingListing.id);
    } else {
      await supabase.from("marketplace_listings").insert({
        business_id: params.businessId,
        connection_id: params.connection.id,
        inventory_item_id: item.inventoryItemId,
        marketplace_id: p.marketplaceId,
        external_offer_id: offerId,
        external_listing_id: listingId,
        selling_profile_id: params.profileId,
        sku: item.sku,
        title: p.title,
        listing_price: p.price,
        currency: p.currency,
        quantity: p.quantity,
        status: "active",
        applied_policies: appliedPolicies,
        validation_errors: [],
        last_synced_at: nowIso,
      });
    }

    await supabase
      .from("inventory_items")
      .update({ listing_status: "listed" })
      .eq("id", item.inventoryItemId)
      .eq("business_id", params.businessId);

    publishedCount += 1;
    results.push({
      inventoryItemId: item.inventoryItemId,
      sku: item.sku,
      status: "active",
      offerId,
      listingId,
    });
  }

  await supabase.from("marketplace_sync_logs").insert({
    business_id: params.businessId,
    connection_id: params.connection.id,
    provider: "ebay",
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

export async function syncEbayOrdersToDb(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    sinceIso?: string;
    fetchImpl?: FetchLike;
  }
): Promise<{
  ok: boolean;
  imported: number;
  updated: number;
  stockDeducted: number;
  stockRestored: number;
  error?: string;
}> {
  const tokenRes = await getValidEbayAccessToken(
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
      stockDeducted: 0,
      stockRestored: 0,
      error: tokenRes.error || "Invalid eBay OAuth token.",
    };
  }

  const ordersRes = await fetchEbayOrders({
    accessToken: tokenRes.accessToken,
    sinceIso: params.sinceIso,
    fetchImpl: params.fetchImpl,
  });

  if (!ordersRes.ok || !ordersRes.data) {
    return {
      ok: false,
      imported: 0,
      updated: 0,
      stockDeducted: 0,
      stockRestored: 0,
      error: ordersRes.error?.message || "Could not retrieve eBay orders.",
    };
  }

  let imported = 0;
  let updated = 0;
  let stockDeducted = 0;
  let stockRestored = 0;
  const nowIso = new Date().toISOString();

  for (const eo of ordersRes.data.orders) {
    const isCanceled =
      eo.cancelStatus?.cancelState === "CANCELED" ||
      eo.cancelStatus?.cancelState === "CANCELLED";
    const fulfillmentStatus = isCanceled
      ? "canceled"
      : eo.orderFulfillmentStatus === "FULFILLED"
        ? "shipped"
        : "unfulfilled";
    const orderStatus = isCanceled
      ? "canceled"
      : eo.orderFulfillmentStatus === "FULFILLED"
        ? "shipped"
        : "awaiting_fulfillment";

    const totalVal = Number(eo.pricingSummary?.total?.value ?? 0) || 0;
    const currency = eo.pricingSummary?.total?.currency || "USD";

    const { data: existingOrder } = await supabase
      .from("orders")
      .select("id, stock_deducted, stock_restored, order_status")
      .eq("business_id", params.businessId)
      .eq("marketplace", "ebay")
      .eq("external_order_id", eo.orderId)
      .maybeSingle();

    let orderId = existingOrder?.id;
    let alreadyDeducted = Boolean(existingOrder?.stock_deducted);
    let alreadyRestored = Boolean(existingOrder?.stock_restored);

    if (!existingOrder) {
      const { data: inserted } = await supabase
        .from("orders")
        .insert({
          business_id: params.businessId,
          connection_id: params.connection.id,
          marketplace: "ebay",
          seller_account: params.connection.account_identifier,
          external_order_id: eo.orderId,
          order_date: eo.creationDate || nowIso,
          customer_reference: eo.buyer?.username ?? null,
          total_value: totalVal,
          currency,
          order_status: orderStatus,
          fulfillment_status: fulfillmentStatus,
          raw_payload: eo,
          stock_deducted: false,
          stock_restored: false,
        })
        .select("id")
        .single();
      orderId = inserted?.id;
      imported += 1;
    } else {
      await supabase
        .from("orders")
        .update({
          order_status: orderStatus,
          fulfillment_status: fulfillmentStatus,
          raw_payload: eo,
        })
        .eq("id", existingOrder.id);
      updated += 1;
    }

    if (!orderId) continue;

    // Import line items on first insert and perform idempotent stock deduction
    const lineItems = eo.lineItems ?? [];
    if (!existingOrder && lineItems.length > 0) {
      for (const li of lineItems) {
        let invItemId: string | null = null;
        if (li.sku) {
          const { data: inv } = await supabase
            .from("inventory_items")
            .select("id")
            .eq("business_id", params.businessId)
            .eq("sku", li.sku)
            .maybeSingle();
          invItemId = inv?.id ?? null;
        }
        await supabase.from("order_items").insert({
          business_id: params.businessId,
          order_id: orderId,
          inventory_item_id: invItemId,
          sku: li.sku ?? null,
          card_name: li.title,
          quantity: Math.max(1, li.quantity || 1),
          unit_price: Number(li.lineItemCost?.value ?? 0) || 0,
        });
      }
    }

    // Idempotent stock deduction (never decrement twice for the same order)
    if (!isCanceled && !alreadyDeducted) {
      const { data: oItems } = await supabase
        .from("order_items")
        .select("inventory_item_id, quantity")
        .eq("order_id", orderId)
        .not("inventory_item_id", "is", null);

      for (const oi of oItems ?? []) {
        if (!oi.inventory_item_id) continue;
        const { data: inv } = await supabase
          .from("inventory_items")
          .select("id, quantity, reserved_quantity")
          .eq("id", oi.inventory_item_id)
          .eq("business_id", params.businessId)
          .maybeSingle();
        if (!inv) continue;
        const nextQty = Math.max(0, inv.quantity - oi.quantity);
        const nextReserved = Math.min(inv.reserved_quantity, nextQty);
        await supabase
          .from("inventory_items")
          .update({
            quantity: nextQty,
            reserved_quantity: nextReserved,
            listing_status: nextQty === 0 ? "sold_out" : undefined,
          })
          .eq("id", inv.id);
        await supabase.from("inventory_movements").insert({
          business_id: params.businessId,
          inventory_item_id: inv.id,
          quantity_delta: -oi.quantity,
          movement_type: "order_fulfill",
          reference_type: "order",
          reference_id: orderId,
          notes: `eBay order ${eo.orderId}`,
        });
        stockDeducted += oi.quantity;
      }

      await supabase
        .from("orders")
        .update({ stock_deducted: true })
        .eq("id", orderId);
      alreadyDeducted = true;
    }

    // Idempotent stock restoration on cancellation (never restore twice)
    if (isCanceled && alreadyDeducted && !alreadyRestored) {
      const { data: oItems } = await supabase
        .from("order_items")
        .select("inventory_item_id, quantity")
        .eq("order_id", orderId)
        .not("inventory_item_id", "is", null);

      for (const oi of oItems ?? []) {
        if (!oi.inventory_item_id) continue;
        const { data: inv } = await supabase
          .from("inventory_items")
          .select("id, quantity")
          .eq("id", oi.inventory_item_id)
          .eq("business_id", params.businessId)
          .maybeSingle();
        if (!inv) continue;
        await supabase
          .from("inventory_items")
          .update({ quantity: inv.quantity + oi.quantity })
          .eq("id", inv.id);
        await supabase.from("inventory_movements").insert({
          business_id: params.businessId,
          inventory_item_id: inv.id,
          quantity_delta: oi.quantity,
          movement_type: "order_cancel",
          reference_type: "order",
          reference_id: orderId,
          notes: `eBay canceled order ${eo.orderId}`,
        });
        stockRestored += oi.quantity;
      }

      await supabase
        .from("orders")
        .update({ stock_restored: true })
        .eq("id", orderId);
      alreadyRestored = true;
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
    provider: "ebay",
    sync_type: "orders",
    status: "completed",
    items_processed: imported + updated,
    items_failed: 0,
    details: { imported, updated, stockDeducted, stockRestored },
    completed_at: nowIso,
  });

  return {
    ok: true,
    imported,
    updated,
    stockDeducted,
    stockRestored,
  };
}
