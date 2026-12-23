import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeEbayOrder } from "@/lib/inventory/order-events";
import { processMarketplaceOrder } from "@/lib/inventory/order-processing";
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
  createEbayItemDraft,
  createOrUpdateEbayOffer,
  fetchEbayOrders,
  fetchEbayPoliciesForMarketplace,
  publishEbayOffer,
  updateEbayOfferQuantity,
  upsertEbayInventoryItem,
  withdrawEbayOffer,
  type FetchLike,
} from "@/lib/marketplaces/ebay-api";
import type {
  EbayBusinessPolicyRecord,
  EbayListingValidationItem,
  EbaySellingProfileRecord,
  MarketplaceConnectionRecord,
} from "@/lib/marketplaces/types";
import {
  acquireMarketplacePublishClaim,
  buildPublishIdempotencyKey,
  updateMarketplacePublishClaim,
} from "@/lib/marketplaces/publish-claims";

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

export interface EbayPolicyCompatibilityCheck {
  valid: boolean;
  marketplaceId: string;
  sellerHubPoliciesUrl: string;
  missingTypes: Array<"fulfillment" | "return" | "payment">;
  incompatibleTypes: Array<"fulfillment" | "return" | "payment">;
  missingMerchantLocation: boolean;
  availableByType: {
    fulfillment: number;
    return: number;
    payment: number;
  };
  errorMessage: string | null;
}

/**
 * Validates that an eBay connection's configured shipping, return, and payment
 * policies exist and are compatible with the target marketplace (e.g. EBAY_CA).
 * Never invents policy IDs.
 */
export function validateEbayConnectionPolicies(params: {
  connection: Pick<MarketplaceConnectionRecord, "region" | "policies">;
  profile?: Pick<
    EbaySellingProfileRecord,
    | "marketplace_id"
    | "fulfillment_policy_id"
    | "return_policy_id"
    | "payment_policy_id"
    | "merchant_location_key"
  > | null;
  marketplaceId?: string | null;
  cachedPolicies: readonly EbayBusinessPolicyRecord[];
}): EbayPolicyCompatibilityCheck {
  const mpInfo = getEbayMarketplaceInfo(
    params.marketplaceId ||
      params.profile?.marketplace_id ||
      params.connection.region
  );

  // Account-level policies take precedence over a selling profile. A profile
  // is only an explicit listing-level override and must never shadow newer
  // account defaults.
  const fulfillmentId =
    params.connection.policies?.shippingPolicyId ||
    params.profile?.fulfillment_policy_id ||
    null;
  const returnId =
    params.connection.policies?.returnPolicyId ||
    params.profile?.return_policy_id ||
    null;
  const paymentId =
    params.connection.policies?.paymentPolicyId ||
    params.profile?.payment_policy_id ||
    null;
  const merchantLocationKey =
    params.connection.policies?.merchantLocationKey ||
    params.profile?.merchant_location_key ||
    null;

  const mpPolicies = params.cachedPolicies.filter(
    (p) => p.marketplace_id === mpInfo.marketplaceId
  );
  const fulfillmentList = mpPolicies.filter((p) => p.policy_type === "fulfillment");
  const returnList = mpPolicies.filter((p) => p.policy_type === "return");
  const paymentList = mpPolicies.filter((p) => p.policy_type === "payment");

  const missingTypes: Array<"fulfillment" | "return" | "payment"> = [];
  const incompatibleTypes: Array<"fulfillment" | "return" | "payment"> = [];

  if (!fulfillmentId) {
    missingTypes.push("fulfillment");
  } else if (!fulfillmentList.some((p) => p.policy_id === fulfillmentId)) {
    incompatibleTypes.push("fulfillment");
  }

  if (!returnId) {
    missingTypes.push("return");
  } else if (!returnList.some((p) => p.policy_id === returnId)) {
    incompatibleTypes.push("return");
  }

  if (!paymentId) {
    missingTypes.push("payment");
  } else if (!paymentList.some((p) => p.policy_id === paymentId)) {
    incompatibleTypes.push("payment");
  }

  const missingMerchantLocation = !merchantLocationKey;
  const valid =
    missingTypes.length === 0 &&
    incompatibleTypes.length === 0 &&
    !missingMerchantLocation;

  const parts: string[] = [];
  if (missingTypes.length > 0) {
    const labels = missingTypes.map((t) =>
      t === "fulfillment" ? "Shipping" : t === "return" ? "Return" : "Payment"
    );
    parts.push(
      `Missing ${labels.join(", ")} policy ID(s) for ${mpInfo.marketplaceId}`
    );
  }
  if (incompatibleTypes.length > 0) {
    const labels = incompatibleTypes.map((t) =>
      t === "fulfillment" ? "Shipping" : t === "return" ? "Return" : "Payment"
    );
    parts.push(
      `Selected ${labels.join(", ")} policy ID(s) are not valid for ${mpInfo.marketplaceId}`
    );
  }
  if (missingMerchantLocation) {
    parts.push("Missing eBay merchant inventory location key");
  }

  return {
    valid,
    marketplaceId: mpInfo.marketplaceId,
    sellerHubPoliciesUrl: mpInfo.sellerHubPoliciesUrl,
    missingTypes,
    incompatibleTypes,
    missingMerchantLocation,
    availableByType: {
      fulfillment: fulfillmentList.length,
      return: returnList.length,
      payment: paymentList.length,
    },
    errorMessage:
      parts.length > 0
        ? `${parts.join(". ")}. Configure policies in Marketplaces → eBay Settings or eBay Seller Hub.`
        : null,
  };
}

const POLICY_ERROR_PATTERN =
  /policy|policies|merchant inventory location|merchant location/i;

/**
 * Rechecks listings for one eBay account after account-level policy or
 * location settings change. Errors are cleared only when validation succeeds.
 * Unlinked error rows with no external listing return to draft so they can be
 * published again; active listings keep their status and lose only the
 * resolved policy error.
 */
export async function revalidateEbayConnectionListings(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: Pick<MarketplaceConnectionRecord, "id" | "region" | "policies">;
  }
): Promise<{
  valid: boolean;
  clearedCount: number;
  remainingCount: number;
  error: string | null;
}> {
  const [{ data: cachedPolicies }, { data: rows }] = await Promise.all([
    supabase
      .from("ebay_business_policies")
      .select("*")
      .eq("business_id", params.businessId)
      .eq("connection_id", params.connection.id),
    supabase
      .from("marketplace_listings")
      .select(
        "id, status, external_listing_id, external_offer_id, last_error, metadata"
      )
      .eq("business_id", params.businessId)
      .eq("connection_id", params.connection.id)
      .neq("status", "ended"),
  ]);

  const check = validateEbayConnectionPolicies({
    connection: params.connection,
    cachedPolicies: (cachedPolicies as EbayBusinessPolicyRecord[] | null) ?? [],
  });
  const affected = (rows ?? []).filter(
    (row) =>
      typeof row.last_error === "string" &&
      POLICY_ERROR_PATTERN.test(row.last_error)
  );

  if (!check.valid) {
    return {
      valid: false,
      clearedCount: 0,
      remainingCount: affected.length,
      error: check.errorMessage,
    };
  }

  const nowIso = new Date().toISOString();
  let clearedCount = 0;
  for (const row of affected) {
    const prevMeta =
      row.metadata && typeof row.metadata === "object"
        ? (row.metadata as Record<string, unknown>)
        : {};
    const unlinkedError =
      String(row.status ?? "").toLowerCase() === "error" &&
      !row.external_listing_id &&
      !row.external_offer_id;
    const patch: Record<string, unknown> = {
      last_error: null,
      validation_errors: [],
      metadata: {
        ...prevMeta,
        policyValidatedAt: nowIso,
        policyErrorClearedAt: nowIso,
      },
    };
    if (unlinkedError) patch.status = "draft";
    const { error } = await supabase
      .from("marketplace_listings")
      .update(patch)
      .eq("id", row.id)
      .eq("business_id", params.businessId);
    if (!error) clearedCount += 1;
  }

  return {
    valid: true,
    clearedCount,
    remainingCount: Math.max(0, affected.length - clearedCount),
    error: null,
  };
}

export type EbayPublishMode = "publish" | "stage_offer" | "seller_hub_draft";

export function validateEbayListingBatch(params: {
  connection: MarketplaceConnectionRecord | null;
  hasValidCredentials: boolean;
  profile: EbaySellingProfileRecord | null;
  marketplaceId: string;
  cachedPolicies: EbayBusinessPolicyRecord[];
  items: InventoryItemForPublish[];
  overrideMerchantLocationKey?: string | null;
  mode?: EbayPublishMode;
}): EbayListingValidationItem[] {
  const mode: EbayPublishMode = params.mode ?? "publish";
  const requiresPoliciesAndLocation = mode !== "seller_hub_draft";
  const mpInfo = getEbayMarketplaceInfo(params.marketplaceId);
  const fulfillmentId =
    params.connection?.policies?.shippingPolicyId ||
    params.profile?.fulfillment_policy_id ||
    null;
  const returnId =
    params.connection?.policies?.returnPolicyId ||
    params.profile?.return_policy_id ||
    null;
  const paymentId =
    params.connection?.policies?.paymentPolicyId ||
    params.profile?.payment_policy_id ||
    null;
  const merchantLocationKey =
    params.overrideMerchantLocationKey ||
    params.connection?.policies?.merchantLocationKey ||
    params.profile?.merchant_location_key ||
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

    if (requiresPoliciesAndLocation) {
      if (!merchantLocationKey) {
        missing.push("eBay merchant inventory location key is required");
      }

      if (!fulfillmentId) {
        missing.push(`Fulfillment (shipping) policy required for ${mpInfo.marketplaceId}`);
      } else if (!hasFulfillmentInCache) {
        missing.push(
          `Fulfillment policy ${fulfillmentId} is not valid for ${mpInfo.marketplaceId}`
        );
      }

      if (!returnId) {
        missing.push(`Return policy required for ${mpInfo.marketplaceId}`);
      } else if (!hasReturnInCache) {
        missing.push(
          `Return policy ${returnId} is not valid for ${mpInfo.marketplaceId}`
        );
      }

      if (!paymentId) {
        missing.push(`Payment policy required for ${mpInfo.marketplaceId}`);
      } else if (!hasPaymentInCache) {
        missing.push(
          `Payment policy ${paymentId} is not valid for ${mpInfo.marketplaceId}`
        );
      }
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

const ebayPublishLocks = new Map<string, Promise<void>>();

async function withEbayPublishLock<T>(
  key: string,
  task: () => Promise<T>
): Promise<T> {
  const previous = ebayPublishLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  ebayPublishLocks.set(key, tail);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (ebayPublishLocks.get(key) === tail) {
      ebayPublishLocks.delete(key);
    }
  }
}

interface ExistingEbayListingRow {
  id: string;
  status?: string | null;
  external_offer_id?: string | null;
  external_listing_id?: string | null;
  applied_policies?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  updated_at?: string | null;
}

function pickPreferredEbayListingRow(
  rows: readonly ExistingEbayListingRow[]
): ExistingEbayListingRow | null {
  if (rows.length === 0) return null;
  const score = (row: ExistingEbayListingRow) => {
    const status = (row.status || "").toLowerCase();
    let value = 0;
    if (row.external_offer_id) value += 80;
    if (row.external_listing_id) value += 40;
    if (status === "active") value += 30;
    else if (status === "publishing") value += 20;
    else if (status === "draft") value += 10;
    else if (status === "error") value += 5;
    return value;
  };
  return [...rows].sort((a, b) => {
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    const aTime = a.updated_at ? Date.parse(a.updated_at) : 0;
    const bTime = b.updated_at ? Date.parse(b.updated_at) : 0;
    if (bTime !== aTime) return bTime - aTime;
    return a.id.localeCompare(b.id);
  })[0]!;
}

async function loadExistingEbayListing(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connectionId: string;
    marketplaceId: string;
    inventoryItemId: string;
  }
): Promise<{ listing: ExistingEbayListingRow | null; error?: string }> {
  const { data, error } = await supabase
    .from("marketplace_listings")
    .select(
      "id, status, external_offer_id, external_listing_id, applied_policies, metadata, updated_at"
    )
    .eq("business_id", params.businessId)
    .eq("connection_id", params.connectionId)
    .eq("marketplace_id", params.marketplaceId)
    .eq("inventory_item_id", params.inventoryItemId)
    .neq("status", "ended")
    .order("updated_at", { ascending: false })
    .limit(10);
  if (error) {
    return {
      listing: null,
      error: error.message || "Could not read existing eBay listings.",
    };
  }
  return {
    listing: pickPreferredEbayListingRow(
      ((data ?? []) as ExistingEbayListingRow[])
    ),
  };
}

async function persistEbayListingRow(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    existingListingId?: string | null;
    data: Record<string, unknown>;
    lookup: {
      connectionId: string;
      marketplaceId: string;
      inventoryItemId: string;
    };
  }
): Promise<{ ok: boolean; listingId?: string; error?: string }> {
  const updateRow = async (
    id: string
  ): Promise<{ ok: boolean; listingId?: string; error?: string }> => {
    const { data, error } = await supabase
      .from("marketplace_listings")
      .update(params.data)
      .eq("id", id)
      .eq("business_id", params.businessId)
      .select("id");
    if (error) return { ok: false, error: error.message };
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof (row as { id?: string }).id !== "string") {
      return { ok: false, error: "Listing update did not match a listing row." };
    }
    return { ok: true, listingId: id };
  };

  if (params.existingListingId) {
    const updated = await updateRow(params.existingListingId);
    if (updated.ok) return updated;
  }

  const reload = async (): Promise<{
    rows: ExistingEbayListingRow[];
    error?: string;
  }> => {
    const { data, error } = await supabase
      .from("marketplace_listings")
      .select(
        "id, status, external_offer_id, external_listing_id, applied_policies, metadata, updated_at"
      )
      .eq("business_id", params.businessId)
      .eq("connection_id", params.lookup.connectionId)
      .eq("marketplace_id", params.lookup.marketplaceId)
      .eq("inventory_item_id", params.lookup.inventoryItemId)
      .neq("status", "ended")
      .order("updated_at", { ascending: false })
      .limit(10);
    if (error) return { rows: [], error: error.message };
    return { rows: (data ?? []) as ExistingEbayListingRow[] };
  };

  const existing = await reload();
  if (existing.error) return { ok: false, error: existing.error };
  const picked = pickPreferredEbayListingRow(existing.rows);
  if (picked) {
    const updated = await updateRow(picked.id);
    if (updated.ok) return updated;
    return {
      ok: false,
      error: updated.error || "Could not update the existing eBay listing row.",
    };
  }

  const { data: inserted, error: insertErr } = await supabase
    .from("marketplace_listings")
    .insert(params.data)
    .select("id")
    .single();
  if (!insertErr && inserted) {
    const row = Array.isArray(inserted) ? inserted[0] : inserted;
    const id = (row as { id?: string } | null)?.id;
    if (id) return { ok: true, listingId: id };
    return { ok: false, error: "Listing insert did not return a listing ID." };
  }
  if (insertErr) {
    const err = insertErr as { code?: string; message?: string };
    const msg = (err.message || "").toLowerCase();
    const isUniqueConflict =
      err.code === "23505" || msg.includes("duplicate key") || msg.includes("unique");
    if (isUniqueConflict) {
      const raced = await reload();
      const racedRow = pickPreferredEbayListingRow(raced.rows);
      if (racedRow) {
        const updated = await updateRow(racedRow.id);
        if (updated.ok) return updated;
        return {
          ok: false,
          error: updated.error || "Could not update the raced eBay listing row.",
        };
      }
    }
    return { ok: false, error: insertErr.message || "Could not save the eBay listing row." };
  }
  return { ok: false, error: "Could not save the eBay listing row." };
}

type PublishValidatedEbayResult = {
  mode: EbayPublishMode;
  publishedCount: number;
  stagedCount: number;
  draftedCount: number;
  failedCount: number;
  logError?: string;
  results: Array<{
    inventoryItemId: string;
    sku: string;
    status: "active" | "draft" | "error";
    offerId?: string;
    listingId?: string;
    itemDraftId?: string;
    sellFlowUrl?: string;
    error?: string;
  }>;
};

export async function publishValidatedEbayListings(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    profileId: string | null;
    validations: EbayListingValidationItem[];
    imageUrlByItemId?: Record<string, string | null>;
    mode?: EbayPublishMode;
    fetchImpl?: FetchLike;
  }
): Promise<PublishValidatedEbayResult> {
  return withEbayPublishLock(
    `ebay-publish:${params.businessId}:${params.connection.id}`,
    () => publishValidatedEbayListingsUnlocked(supabase, params)
  );
}

async function publishValidatedEbayListingsUnlocked(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    profileId: string | null;
    validations: EbayListingValidationItem[];
    imageUrlByItemId?: Record<string, string | null>;
    mode?: EbayPublishMode;
    fetchImpl?: FetchLike;
  }
): Promise<PublishValidatedEbayResult> {
  const mode: EbayPublishMode = params.mode ?? "publish";
  const tokenRes = await getValidEbayAccessToken(
    supabase,
    params.businessId,
    params.connection.id,
    params.fetchImpl
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return {
      mode,
      publishedCount: 0,
      stagedCount: 0,
      draftedCount: 0,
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
    status: "active" | "draft" | "error";
    offerId?: string;
    listingId?: string;
    itemDraftId?: string;
    sellFlowUrl?: string;
    error?: string;
  }> = [];

  let publishedCount = 0;
  let stagedCount = 0;
  let draftedCount = 0;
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
    // Match by inventory item, not SKU. A SKU change must update the existing
    // listing instead of creating a duplicate offer.
    const loadedExisting = await loadExistingEbayListing(supabase, {
      businessId: params.businessId,
      connectionId: params.connection.id,
      marketplaceId: p.marketplaceId,
      inventoryItemId: item.inventoryItemId,
    });
    if (loadedExisting.error) {
      failedCount += 1;
      results.push({
        inventoryItemId: item.inventoryItemId,
        sku: item.sku,
        status: "error",
        error: loadedExisting.error,
      });
      continue;
    }
    let existingListing = loadedExisting.listing;

    const idempotencyKey = buildPublishIdempotencyKey({
      provider: "ebay",
      connectionId: params.connection.id,
      marketplaceId: p.marketplaceId,
      inventoryItemId: item.inventoryItemId,
      mode,
    });
    const claimRes = await acquireMarketplacePublishClaim(supabase, {
      businessId: params.businessId,
      connectionId: params.connection.id,
      provider: "ebay",
      marketplaceId: p.marketplaceId,
      inventoryItemId: item.inventoryItemId,
      listingId: existingListing?.id ?? null,
      sku: item.sku,
      idempotencyKey,
    });
    if (!claimRes.ok || !claimRes.claim) {
      failedCount += 1;
      results.push({
        inventoryItemId: item.inventoryItemId,
        sku: item.sku,
        status: "error",
        error: claimRes.error || "Could not acquire the eBay publish claim.",
      });
      continue;
    }
    const claim = claimRes.claim;
    const failClaim = async (
      message: string,
      patch: {
        external_offer_id?: string | null;
        external_listing_id?: string | null;
        listing_id?: string | null;
      } = {}
    ) => {
      await updateMarketplacePublishClaim(supabase, {
        businessId: params.businessId,
        claimId: claim.id,
        patch: { status: "failed", last_error: message, ...patch },
      });
    };
    const completeClaim = async (patch: {
      external_offer_id?: string | null;
      external_listing_id?: string | null;
      listing_id?: string | null;
    }) =>
      updateMarketplacePublishClaim(supabase, {
        businessId: params.businessId,
        claimId: claim.id,
        patch: { status: "completed", last_error: null, ...patch },
      });

    const imgUrl = params.imageUrlByItemId?.[item.inventoryItemId] ?? null;

    // Mode 3: eBay Sell Listing API (/sell/listing/v1_beta/item_draft) -> Seller Hub Drafts
    if (mode === "seller_hub_draft") {
      const priorDraft = existingListing?.applied_policies ?? null;
      const reusableDraftId =
        existingListing &&
        (existingListing.status || "").toLowerCase() === "draft" &&
        priorDraft?.draftKind === "seller_hub_draft" &&
        typeof existingListing.external_listing_id === "string" &&
        existingListing.external_listing_id.length > 0
          ? existingListing.external_listing_id
          : null;
      let itemDraftId: string | null = reusableDraftId;
      let sellFlowUrl =
        typeof priorDraft?.sellFlowUrl === "string"
          ? priorDraft.sellFlowUrl
          : undefined;
      if (!itemDraftId) {
        const draftRes = await createEbayItemDraft({
          accessToken: tokenRes.accessToken,
          marketplaceId: p.marketplaceId,
          sku: item.sku,
          title: p.title,
          description: p.description,
          categoryId: p.categoryId,
          condition: p.condition,
          price: p.price,
          currency: p.currency,
          aspects: p.itemSpecifics,
          imageUrls: imgUrl ? [imgUrl] : undefined,
          fetchImpl: params.fetchImpl,
        });
        if (!draftRes.ok || !draftRes.data?.itemDraftId) {
          failedCount += 1;
          const errMsg = draftRes.error?.message || "Could not create Seller Hub draft.";
          await failClaim(errMsg);
          results.push({
            inventoryItemId: item.inventoryItemId,
            sku: item.sku,
            status: "error",
            error: errMsg,
          });
          continue;
        }
        itemDraftId = draftRes.data.itemDraftId;
        sellFlowUrl = draftRes.data.sellFlowUrl;
      }

      const appliedPolicies = {
        sellerAccount: params.connection.account_identifier,
        draftKind: "seller_hub_draft",
        itemDraftId,
        ...(sellFlowUrl ? { sellFlowUrl } : {}),
      };
      const persisted = await persistEbayListingRow(supabase, {
        businessId: params.businessId,
        existingListingId: existingListing?.id ?? claim.listing_id ?? null,
        lookup: {
          connectionId: params.connection.id,
          marketplaceId: p.marketplaceId,
          inventoryItemId: item.inventoryItemId,
        },
        data: {
          business_id: params.businessId,
          connection_id: params.connection.id,
          inventory_item_id: item.inventoryItemId,
          marketplace_id: p.marketplaceId,
          external_listing_id: itemDraftId,
          external_offer_id: null,
          selling_profile_id: params.profileId,
          sku: item.sku,
          title: p.title,
          listing_price: p.price,
          currency: p.currency,
          quantity: p.quantity,
          status: "draft",
          applied_policies: appliedPolicies,
          validation_errors: [],
          last_synced_at: nowIso,
          last_error: null,
        },
      });
      if (!persisted.ok) {
        failedCount += 1;
        const errMsg =
          persisted.error || "Could not save the Seller Hub draft listing row.";
        await failClaim(errMsg, {
          external_listing_id: itemDraftId,
          listing_id: persisted.listingId ?? null,
        });
        results.push({
          inventoryItemId: item.inventoryItemId,
          sku: item.sku,
          status: "error",
          itemDraftId,
          sellFlowUrl,
          error: errMsg,
        });
        continue;
      }

      await supabase
        .from("inventory_items")
        .update({ listing_status: "draft" })
        .eq("id", item.inventoryItemId)
        .eq("business_id", params.businessId)
        .eq("listing_status", "unlisted");

      const claimDone = await completeClaim({
        external_listing_id: itemDraftId,
        listing_id: persisted.listingId ?? null,
      });
      if (!claimDone.ok) {
        failedCount += 1;
        results.push({
          inventoryItemId: item.inventoryItemId,
          sku: item.sku,
          status: "error",
          itemDraftId,
          sellFlowUrl,
          error: `Draft saved but publish claim update failed: ${claimDone.error}`,
        });
        continue;
      }

      draftedCount += 1;
      results.push({
        inventoryItemId: item.inventoryItemId,
        sku: item.sku,
        status: "draft",
        itemDraftId,
        sellFlowUrl,
      });
      continue;
    }

    // 1. Create or update Inventory Item (used by both "publish" and "stage_offer")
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
      await failClaim(errMsg);
      results.push({
        inventoryItemId: item.inventoryItemId,
        sku: item.sku,
        status: "error",
        error: errMsg,
      });
      continue;
    }

    // 2. Create or update Offer. Reuse the offer ID from the local row or the
    // persistent claim so retries after interrupted requests update the same
    // offer instead of creating another one.
    const knownOfferId =
      existingListing?.external_offer_id ?? claim.external_offer_id ?? null;
    const offerRes = await createOrUpdateEbayOffer({
      accessToken: tokenRes.accessToken,
      existingOfferId: knownOfferId,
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
      await failClaim(errMsg);
      results.push({
        inventoryItemId: item.inventoryItemId,
        sku: item.sku,
        status: "error",
        error: errMsg,
      });
      continue;
    }

    const offerId = offerRes.data.offerId;
    // Persist the external offer ID before any further external action so an
    // interrupted request can safely retry against this offer.
    const offerClaimSave = await updateMarketplacePublishClaim(supabase, {
      businessId: params.businessId,
      claimId: claim.id,
      patch: {
        external_offer_id: offerId,
        listing_id: existingListing?.id ?? claim.listing_id ?? null,
      },
    });
    if (!offerClaimSave.ok) {
      failedCount += 1;
      const errMsg = `eBay offer ${offerId} was created but its publish claim could not be saved: ${offerClaimSave.error}`;
      await failClaim(errMsg, { external_offer_id: offerId });
      results.push({
        inventoryItemId: item.inventoryItemId,
        sku: item.sku,
        status: "error",
        offerId,
        error: errMsg,
      });
      continue;
    }
    if (existingListing?.id) {
      const { data: offerSaved, error: offerSaveErr } = await supabase
        .from("marketplace_listings")
        .update({ external_offer_id: offerId, last_error: null })
        .eq("id", existingListing.id)
        .eq("business_id", params.businessId)
        .select("id");
      if (offerSaveErr || !(Array.isArray(offerSaved) ? offerSaved[0] : offerSaved)) {
        failedCount += 1;
        const errMsg = `eBay offer ${offerId} was created but the local listing row could not store its offer ID: ${offerSaveErr?.message || "No row updated"}`;
        await failClaim(errMsg, { external_offer_id: offerId });
        results.push({
          inventoryItemId: item.inventoryItemId,
          sku: item.sku,
          status: "error",
          offerId,
          error: errMsg,
        });
        continue;
      }
      existingListing = { ...existingListing, external_offer_id: offerId };
    }

    // Mode 2: Stage as unpublished eBay Inventory API offer (do not publish live yet)
    if (mode === "stage_offer") {
      const appliedPolicies = {
        fulfillmentPolicyId: p.fulfillmentPolicyId,
        returnPolicyId: p.returnPolicyId,
        paymentPolicyId: p.paymentPolicyId,
        merchantLocationKey: p.merchantLocationKey,
        sellerAccount: params.connection.account_identifier,
        draftKind: "staged_offer",
      };

      const persisted = await persistEbayListingRow(supabase, {
        businessId: params.businessId,
        existingListingId: existingListing?.id ?? claim.listing_id ?? null,
        lookup: {
          connectionId: params.connection.id,
          marketplaceId: p.marketplaceId,
          inventoryItemId: item.inventoryItemId,
        },
        data: {
          business_id: params.businessId,
          connection_id: params.connection.id,
          inventory_item_id: item.inventoryItemId,
          marketplace_id: p.marketplaceId,
          external_offer_id: offerId,
          selling_profile_id: params.profileId,
          sku: item.sku,
          title: p.title,
          listing_price: p.price,
          currency: p.currency,
          quantity: p.quantity,
          status: "draft",
          applied_policies: appliedPolicies,
          validation_errors: [],
          last_synced_at: nowIso,
          last_error: null,
        },
      });
      if (!persisted.ok) {
        failedCount += 1;
        const errMsg =
          persisted.error || "Could not save the staged eBay offer listing row.";
        await failClaim(errMsg, {
          external_offer_id: offerId,
          listing_id: persisted.listingId ?? null,
        });
        results.push({
          inventoryItemId: item.inventoryItemId,
          sku: item.sku,
          status: "error",
          offerId,
          error: errMsg,
        });
        continue;
      }

      await supabase
        .from("inventory_items")
        .update({ listing_status: "draft" })
        .eq("id", item.inventoryItemId)
        .eq("business_id", params.businessId)
        .eq("listing_status", "unlisted");

      const claimDone = await completeClaim({
        external_offer_id: offerId,
        listing_id: persisted.listingId ?? null,
      });
      if (!claimDone.ok) {
        failedCount += 1;
        results.push({
          inventoryItemId: item.inventoryItemId,
          sku: item.sku,
          status: "error",
          offerId,
          error: `Staged offer saved but publish claim update failed: ${claimDone.error}`,
        });
        continue;
      }

      stagedCount += 1;
      results.push({
        inventoryItemId: item.inventoryItemId,
        sku: item.sku,
        status: "draft",
        offerId,
      });
      continue;
    }

    // Mode 1: Publish Offer live (skip re-publish if already active with a listingId)
    let listingId =
      existingListing?.external_listing_id ?? claim.external_listing_id ?? null;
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
        await failClaim(errMsg, { external_offer_id: offerId });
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

    const persisted = await persistEbayListingRow(supabase, {
      businessId: params.businessId,
      existingListingId: existingListing?.id ?? claim.listing_id ?? null,
      lookup: {
        connectionId: params.connection.id,
        marketplaceId: p.marketplaceId,
        inventoryItemId: item.inventoryItemId,
      },
      data: {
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
        last_error: null,
      },
    });
    if (!persisted.ok) {
      failedCount += 1;
      const errMsg =
        persisted.error || "Could not save the active eBay listing row.";
      await failClaim(errMsg, {
        external_offer_id: offerId,
        external_listing_id: listingId,
        listing_id: persisted.listingId ?? null,
      });
      results.push({
        inventoryItemId: item.inventoryItemId,
        sku: item.sku,
        status: "error",
        offerId,
        listingId,
        error: errMsg,
      });
      continue;
    }

    await supabase
      .from("inventory_items")
      .update({ listing_status: "listed" })
      .eq("id", item.inventoryItemId)
      .eq("business_id", params.businessId);

    const claimDone = await completeClaim({
      external_offer_id: offerId,
      external_listing_id: listingId,
      listing_id: persisted.listingId ?? null,
    });
    if (!claimDone.ok) {
      failedCount += 1;
      results.push({
        inventoryItemId: item.inventoryItemId,
        sku: item.sku,
        status: "error",
        offerId,
        listingId,
        error: `Active listing saved but publish claim update failed: ${claimDone.error}`,
      });
      continue;
    }

    publishedCount += 1;
    results.push({
      inventoryItemId: item.inventoryItemId,
      sku: item.sku,
      status: "active",
      offerId,
      listingId,
    });
  }

  const processedTotal = publishedCount + stagedCount + draftedCount;
  const { error: syncLogError } = await supabase
    .from("marketplace_sync_logs")
    .insert({
      business_id: params.businessId,
      connection_id: params.connection.id,
      provider: "ebay",
      sync_type: "listings",
      status:
        failedCount === 0
          ? "completed"
          : processedTotal > 0
            ? "partial"
            : "failed",
      items_processed: processedTotal,
      items_failed: failedCount,
      details: { mode },
      error_message:
        failedCount > 0
          ? results.find((r) => r.status === "error")?.error ?? null
          : null,
      completed_at: nowIso,
    });

  return {
    mode,
    publishedCount,
    stagedCount,
    draftedCount,
    failedCount,
    results,
    ...(syncLogError
      ? { logError: syncLogError.message || "Could not save eBay sync log." }
      : {}),
  };
}

/**
 * Publishes a single existing eBay listing row (local draft or staged offer)
 * via the official eBay Sell Inventory API.
 */
async function publishSingleEbayListingRowUnlocked(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    listing: {
      id: string;
      sku: string;
      title: string;
      listing_price: number;
      currency: string;
      quantity: number;
      marketplace_id?: string | null;
      external_offer_id?: string | null;
      external_listing_id?: string | null;
      selling_profile_id?: string | null;
    };
    inventoryItem: InventoryItemForPublish | null;
    contentOverride?: {
      title?: string;
      description?: string;
      descriptionHtml?: string;
      categoryId?: string;
      itemSpecifics?: Array<{ name: string; value: string }>;
      conditionDescription?: string;
      shippingPolicyId?: string;
      returnPolicyId?: string;
      paymentPolicyId?: string;
      listingFormat?: "fixed_price" | "auction" | "storefront";
    };
    fetchImpl?: FetchLike;
  }
): Promise<{
  ok: boolean;
  offerId?: string;
  listingId?: string;
  marketplaceId?: string;
  error?: string;
}> {
  const tokenRes = await getValidEbayAccessToken(
    supabase,
    params.businessId,
    params.connection.id,
    params.fetchImpl
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return { ok: false, error: tokenRes.error || "eBay OAuth token unavailable." };
  }

  const [{ data: profile }, { data: cachedPolicies }] = await Promise.all([
    params.listing.selling_profile_id
      ? supabase
          .from("ebay_selling_profiles")
          .select("*")
          .eq("id", params.listing.selling_profile_id)
          .eq("business_id", params.businessId)
          .maybeSingle()
      : supabase
          .from("ebay_selling_profiles")
          .select("*")
          .eq("connection_id", params.connection.id)
          .eq("business_id", params.businessId)
          .eq("is_default", true)
          .maybeSingle(),
    supabase
      .from("ebay_business_policies")
      .select("*")
      .eq("connection_id", params.connection.id)
      .eq("business_id", params.businessId),
  ]);

  const typedProfile = (profile as EbaySellingProfileRecord | null) ?? null;
  const mpInfo = getEbayMarketplaceInfo(
    params.listing.marketplace_id ||
      typedProfile?.marketplace_id ||
      params.connection.region
  );

  const override = params.contentOverride;
  // Explicit template override > account-level policy defaults > profile.
  const fulfillmentId = (
    override?.shippingPolicyId?.trim() ||
    params.connection.policies?.shippingPolicyId ||
    typedProfile?.fulfillment_policy_id
  )!;
  const returnId = (
    override?.returnPolicyId?.trim() ||
    params.connection.policies?.returnPolicyId ||
    typedProfile?.return_policy_id
  )!;
  const paymentId = (
    override?.paymentPolicyId?.trim() ||
    params.connection.policies?.paymentPolicyId ||
    typedProfile?.payment_policy_id
  )!;
  const merchantLocationKey = (
    params.connection.policies?.merchantLocationKey ||
    typedProfile?.merchant_location_key
  )!;

  // Template policy IDs may intentionally differ from the selling profile.
  // Validate the effective values that will actually be sent to eBay.
  const effectiveProfile = {
    ...(typedProfile ?? {}),
    fulfillment_policy_id: fulfillmentId || "",
    return_policy_id: returnId || "",
    payment_policy_id: paymentId || "",
    merchant_location_key: merchantLocationKey || "",
    ...(typedProfile ? {} : { marketplace_id: mpInfo.marketplaceId }),
  } as unknown as EbaySellingProfileRecord;

  const policyCheck = validateEbayConnectionPolicies({
    connection: params.connection,
    profile: effectiveProfile,
    marketplaceId: mpInfo.marketplaceId,
    cachedPolicies: (cachedPolicies as EbayBusinessPolicyRecord[] | null) ?? [],
  });

  if (!policyCheck.valid) {
    return {
      ok: false,
      error:
        policyCheck.errorMessage ||
        `Configure eBay Shipping, Return, and Payment Policy IDs for ${mpInfo.marketplaceId} in Marketplaces before publishing.`,
    };
  }

  const inv = params.inventoryItem;
  const claimRes = await acquireMarketplacePublishClaim(supabase, {
    businessId: params.businessId,
    connectionId: params.connection.id,
    provider: "ebay",
    marketplaceId: mpInfo.marketplaceId,
    inventoryItemId: inv?.id ?? null,
    listingId: params.listing.id,
    sku: params.listing.sku,
    idempotencyKey: buildPublishIdempotencyKey({
      provider: "ebay",
      connectionId: params.connection.id,
      marketplaceId: mpInfo.marketplaceId,
      listingId: params.listing.id,
      mode: "single",
    }),
  });
  if (!claimRes.ok || !claimRes.claim) {
    return {
      ok: false,
      marketplaceId: mpInfo.marketplaceId,
      error: claimRes.error || "Could not acquire the eBay publish claim.",
    };
  }
  const claim = claimRes.claim;
  const failClaim = async (
    message: string,
    patch: {
      external_offer_id?: string | null;
      external_listing_id?: string | null;
    } = {}
  ) => {
    await updateMarketplacePublishClaim(supabase, {
      businessId: params.businessId,
      claimId: claim.id,
      patch: { status: "failed", last_error: message, ...patch },
    });
  };
  const condInfo = mapConditionToEbayInventoryCondition(
    inv?.condition || "near_mint"
  );
  const categoryOverride = override?.categoryId?.trim();
  const categoryId =
    (categoryOverride && /^\d+$/.test(categoryOverride)
      ? categoryOverride
      : null) ||
    typedProfile?.listing_category_id ||
    getEbayCategoryId(inv?.game_slug || "pokemon");
  const title = override?.title?.trim() || params.listing.title;

  const baseDescription = inv
    ? generateEbayListingDescription({
        sku: params.listing.sku,
        cardName: inv.card_name,
        gameSlug: inv.game_slug,
        setName: inv.set_name,
        cardNumber: inv.card_number,
        rarity: inv.rarity,
        finish: inv.finish,
        condition: inv.condition,
        language: inv.language,
        quantity: params.listing.quantity,
        listingPrice: Number(params.listing.listing_price),
        currency: mpInfo.currency,
      })
    : params.listing.title;
  const description =
    override?.descriptionHtml?.trim() ||
    override?.description?.trim() ||
    baseDescription;

  const aspects: Record<string, string[]> = {
    Game: [getEbayGameAspectName(inv?.game_slug || "pokemon")],
    "Card Name": [inv?.card_name || title],
    Condition: [condInfo.descriptorLabel],
  };
  if (inv?.set_name) aspects["Set"] = [inv.set_name];
  if (inv?.card_number) aspects["Card Number"] = [inv.card_number];
  if (inv?.rarity) aspects["Rarity"] = [inv.rarity];
  if (inv?.finish) aspects["Finish"] = [inv.finish];
  if (inv?.language) aspects["Language"] = [inv.language.toUpperCase()];
  for (const specific of override?.itemSpecifics ?? []) {
    const name = specific.name?.trim();
    const value = specific.value?.trim();
    if (name && value) aspects[name] = [value];
  }

  // 1. Upsert Inventory Item with latest title/price/qty/image
  const invRes = await upsertEbayInventoryItem({
    accessToken: tokenRes.accessToken,
    marketplaceId: mpInfo.marketplaceId,
    sku: params.listing.sku,
    title,
    description,
    quantity: params.listing.quantity,
    condition: condInfo.condition,
    aspects,
    imageUrls: inv?.image_url ? [inv.image_url] : undefined,
    ...(override?.conditionDescription?.trim()
      ? { conditionDescription: override.conditionDescription.trim() }
      : {}),
    fetchImpl: params.fetchImpl,
  });
  if (!invRes.ok) {
    const error = `eBay Inventory Item error: ${invRes.error?.message || "Unknown"}`;
    await failClaim(error);
    return { ok: false, marketplaceId: mpInfo.marketplaceId, error };
  }

  // 2. Create or update Offer (reusing staged external_offer_id or the claim)
  const knownOfferId =
    params.listing.external_offer_id ?? claim.external_offer_id ?? null;
  const offerRes = await createOrUpdateEbayOffer({
    accessToken: tokenRes.accessToken,
    existingOfferId: knownOfferId,
    sku: params.listing.sku,
    marketplaceId: mpInfo.marketplaceId,
    format:
      override?.listingFormat === "auction" ? "AUCTION" : "FIXED_PRICE",
    availableQuantity: params.listing.quantity,
    categoryId,
    listingDescription: description,
    price: Number(params.listing.listing_price),
    currency: mpInfo.currency,
    fulfillmentPolicyId: fulfillmentId,
    returnPolicyId: returnId,
    paymentPolicyId: paymentId,
    merchantLocationKey,
    fetchImpl: params.fetchImpl,
  });
  if (!offerRes.ok || !offerRes.data?.offerId) {
    const error = `eBay Offer error: ${offerRes.error?.message || "Unknown"}`;
    await failClaim(error);
    return { ok: false, marketplaceId: mpInfo.marketplaceId, error };
  }

  const offerId = offerRes.data.offerId;
  const nowIso = new Date().toISOString();
  const listingRowId = claim.listing_id ?? params.listing.id;

  // Store the offer ID immediately: a retry after an interrupted publish must
  // update this offer, never create another offer.
  const offerClaimSave = await updateMarketplacePublishClaim(supabase, {
    businessId: params.businessId,
    claimId: claim.id,
    patch: { external_offer_id: offerId, listing_id: listingRowId },
  });
  if (!offerClaimSave.ok) {
    const error = `eBay offer ${offerId} was created but its publish claim could not be saved: ${offerClaimSave.error}`;
    await failClaim(error, { external_offer_id: offerId });
    return { ok: false, offerId, marketplaceId: mpInfo.marketplaceId, error };
  }
  const { data: offerSaved, error: offerSaveErr } = await supabase
    .from("marketplace_listings")
    .update({ external_offer_id: offerId, last_error: null })
    .eq("id", listingRowId)
    .eq("business_id", params.businessId)
    .select("id");
  if (offerSaveErr || !(Array.isArray(offerSaved) ? offerSaved[0] : offerSaved)) {
    const error = `eBay offer ${offerId} was created but the local listing row could not store its offer ID: ${offerSaveErr?.message || "No row updated"}`;
    await failClaim(error, { external_offer_id: offerId });
    return { ok: false, offerId, marketplaceId: mpInfo.marketplaceId, error };
  }

  // 3. Publish Offer live on eBay
  const pubRes = await publishEbayOffer({
    accessToken: tokenRes.accessToken,
    marketplaceId: mpInfo.marketplaceId,
    offerId,
    fetchImpl: params.fetchImpl,
  });
  if (!pubRes.ok || !pubRes.data?.listingId) {
    const error = `eBay Publish error: ${pubRes.error?.message || "Unknown"}`;
    await failClaim(error, { external_offer_id: offerId });
    return { ok: false, offerId, marketplaceId: mpInfo.marketplaceId, error };
  }
  const listingId = pubRes.data.listingId;

  // Store both external IDs and active status so listing status stays accurate.
  const { data: activeSaved, error: activeSaveErr } = await supabase
    .from("marketplace_listings")
    .update({
      external_offer_id: offerId,
      external_listing_id: listingId,
      status: "active",
      last_synced_at: nowIso,
      last_error: null,
    })
    .eq("id", listingRowId)
    .eq("business_id", params.businessId)
    .select("id");
  if (activeSaveErr || !(Array.isArray(activeSaved) ? activeSaved[0] : activeSaved)) {
    const error = `eBay listing ${listingId} is active but its local listing row could not be updated: ${activeSaveErr?.message || "No row updated"}`;
    await failClaim(error, {
      external_offer_id: offerId,
      external_listing_id: listingId,
    });
    return { ok: false, offerId, listingId, marketplaceId: mpInfo.marketplaceId, error };
  }
  if (inv?.id) {
    const { error: invStatusErr } = await supabase
      .from("inventory_items")
      .update({ listing_status: "listed" })
      .eq("id", inv.id)
      .eq("business_id", params.businessId);
    if (invStatusErr) {
      const error = `eBay listing ${listingId} is active but the inventory listing status could not be updated: ${invStatusErr.message}`;
      await failClaim(error, {
        external_offer_id: offerId,
        external_listing_id: listingId,
      });
      return { ok: false, offerId, listingId, marketplaceId: mpInfo.marketplaceId, error };
    }
  }

  const claimDone = await updateMarketplacePublishClaim(supabase, {
    businessId: params.businessId,
    claimId: claim.id,
    patch: {
      status: "completed",
      last_error: null,
      external_offer_id: offerId,
      external_listing_id: listingId,
      listing_id: listingRowId,
    },
  });
  if (!claimDone.ok) {
    return {
      ok: false,
      offerId,
      listingId,
      marketplaceId: mpInfo.marketplaceId,
      error: `eBay listing ${listingId} is active but the publish claim could not be completed: ${claimDone.error}`,
    };
  }

  return {
    ok: true,
    offerId,
    listingId,
    marketplaceId: mpInfo.marketplaceId,
  };
}

export async function publishSingleEbayListingRow(
  supabase: SupabaseClient,
  params: Parameters<typeof publishSingleEbayListingRowUnlocked>[1]
): ReturnType<typeof publishSingleEbayListingRowUnlocked> {
  return withEbayPublishLock(
    `ebay-publish:${params.businessId}:${params.connection.id}`,
    () => publishSingleEbayListingRowUnlocked(supabase, params)
  );
}

/**
 * Withdraws an active eBay offer when ending a listing from DeckLedger.
 */
export async function withdrawSingleEbayListingRow(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    offerId: string;
    marketplaceId?: string | null;
    fetchImpl?: FetchLike;
  }
): Promise<{ ok: boolean; error?: string }> {
  const tokenRes = await getValidEbayAccessToken(
    supabase,
    params.businessId,
    params.connection.id,
    params.fetchImpl
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return { ok: false, error: tokenRes.error || "eBay OAuth token unavailable." };
  }

  const mpInfo = getEbayMarketplaceInfo(
    params.marketplaceId || params.connection.region
  );
  const res = await withdrawEbayOffer({
    accessToken: tokenRes.accessToken,
    marketplaceId: mpInfo.marketplaceId,
    offerId: params.offerId,
    fetchImpl: params.fetchImpl,
  });
  if (!res.ok) {
    return {
      ok: false,
      error: `eBay Withdraw error: ${res.error?.message || "Unknown"}`,
    };
  }
  return { ok: true };
}

export async function updateEbayListingQuantity(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    offerId: string;
    marketplaceId?: string | null;
    quantity: number;
    fetchImpl?: FetchLike;
  }
): Promise<{ ok: boolean; error?: string }> {
  const tokenRes = await getValidEbayAccessToken(
    supabase,
    params.businessId,
    params.connection.id,
    params.fetchImpl
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return { ok: false, error: tokenRes.error || "eBay OAuth token unavailable." };
  }

  const mpInfo = getEbayMarketplaceInfo(
    params.marketplaceId || params.connection.region
  );
  const res = await updateEbayOfferQuantity({
    accessToken: tokenRes.accessToken,
    marketplaceId: mpInfo.marketplaceId,
    offerId: params.offerId,
    quantity: params.quantity,
    fetchImpl: params.fetchImpl,
  });
  if (!res.ok) {
    return {
      ok: false,
      error: `eBay quantity update error: ${res.error?.message || "Unknown"}`,
    };
  }
  return { ok: true };
}

const EBAY_ORDER_SYNC_OVERLAP_MS = 5 * 60 * 1000;
const EBAY_DEFAULT_ORDER_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
const EBAY_MAX_ORDER_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000;

function parseEbaySyncTime(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Uses an explicit recovery window when given, but never narrows an older
 * stored cursor (so missed orders are recovered). Falls back to the last sync
 * with a 30-day first-run lookback and a 5-minute overlap. eBay's
 * lastmodifieddate filter only supports the most recent 90 days.
 */
function resolveEbayOrderSyncSince(
  connection: MarketplaceConnectionRecord,
  explicitSinceIso?: string
): { sinceIso: string; source: string } {
  const settings = (connection.settings ?? {}) as Record<string, unknown>;
  const nowMs = Date.now();
  const cursorMs = parseEbaySyncTime(settings.ordersSyncSince);
  const explicitMs = parseEbaySyncTime(explicitSinceIso);
  let chosenMs: number;
  let source: string;

  if (explicitMs !== null) {
    const candidates = [explicitMs];
    if (cursorMs !== null) candidates.push(cursorMs);
    chosenMs = Math.min(...candidates);
    source = cursorMs !== null && cursorMs < explicitMs ? "ordersSyncSince" : "explicit_window";
  } else if (cursorMs !== null) {
    chosenMs = cursorMs;
    source = "ordersSyncSince";
  } else {
    const legacyMs =
      parseEbaySyncTime(connection.last_successful_sync_at) ??
      parseEbaySyncTime(connection.last_synced_at);
    const initialMs = nowMs - EBAY_DEFAULT_ORDER_LOOKBACK_MS;
    chosenMs = legacyMs !== null ? Math.min(legacyMs, initialMs) : initialMs;
    source = legacyMs !== null ? "last_sync_overlap" : "initial_lookback";
  }

  const earliestAllowedMs = nowMs - EBAY_MAX_ORDER_LOOKBACK_MS;
  const sinceMs = Math.max(chosenMs - EBAY_ORDER_SYNC_OVERLAP_MS, earliestAllowedMs);
  return { sinceIso: new Date(sinceMs).toISOString(), source };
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
  failed: number;
  partial: boolean;
  stockDeducted: number;
  stockRestored: number;
  pages: number;
  sinceIso?: string;
  error?: string;
}> {
  const empty = {
    imported: 0,
    updated: 0,
    failed: 0,
    partial: false,
    stockDeducted: 0,
    stockRestored: 0,
    pages: 0,
  };
  const tokenRes = await getValidEbayAccessToken(
    supabase,
    params.businessId,
    params.connection.id,
    params.fetchImpl
  );
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return {
      ok: false,
      ...empty,
      error: tokenRes.error || "Invalid eBay OAuth token.",
    };
  }

  const settings = { ...(params.connection.settings ?? {}) };
  const { sinceIso, source } = resolveEbayOrderSyncSince(
    params.connection,
    params.sinceIso
  );
  const nowIso = new Date().toISOString();

  const logResult = async (
    status: "completed" | "partial" | "failed",
    errorMessage: string | null,
    details: Record<string, unknown>
  ) => {
    await supabase.from("marketplace_sync_logs").insert({
      business_id: params.businessId,
      connection_id: params.connection.id,
      provider: "ebay",
      sync_type: "orders",
      status,
      items_processed: Number(details.imported ?? 0) + Number(details.updated ?? 0),
      items_failed: Number(details.failed ?? 0),
      error_message: errorMessage,
      details,
      completed_at: nowIso,
    });
  };

  const ordersRes = await fetchEbayOrders({
    accessToken: tokenRes.accessToken,
    sinceIso,
    limit: 100,
    maxPages: 50,
    fetchImpl: params.fetchImpl,
  });

  if (!ordersRes.ok || !ordersRes.data) {
    const errorMessage =
      ordersRes.error?.message || "Could not retrieve eBay orders.";
    await supabase
      .from("marketplace_connections")
      .update({ last_error: errorMessage, last_sync_attempt_at: nowIso })
      .eq("id", params.connection.id)
      .eq("business_id", params.businessId);
    await logResult("failed", errorMessage, {
      ...empty,
      pages: ordersRes.pageInfo?.pages ?? 0,
      sinceIso,
      cursorSource: source,
    });
    return {
      ok: false,
      ...empty,
      pages: ordersRes.pageInfo?.pages ?? 0,
      sinceIso,
      error: errorMessage,
    };
  }

  let imported = 0;
  let updated = 0;
  let failed = 0;
  let stockDeducted = 0;
  let stockRestored = 0;
  const errors: string[] = [];

  for (const eo of ordersRes.data.orders) {
    const normalized = normalizeEbayOrder(eo);
    if (!normalized.externalOrderId) {
      failed += 1;
      errors.push("eBay order is missing an order ID.");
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
        `${normalized.externalOrderId}: ${result.error || "eBay order processing failed."}`
      );
    }
  }

  const pages = ordersRes.pageInfo?.pages ?? 0;
  if (failed > 0) {
    const errorMessage = `${failed} eBay order(s) failed: ${errors[0]}`;
    await supabase
      .from("marketplace_connections")
      .update({ last_error: errorMessage, last_sync_attempt_at: nowIso })
      .eq("id", params.connection.id)
      .eq("business_id", params.businessId);
    await logResult("partial", errorMessage, {
      imported,
      updated,
      failed,
      stockDeducted,
      stockRestored,
      pages,
      sinceIso,
      cursorSource: source,
      errors: errors.slice(0, 5),
    });
    return {
      ok: false,
      imported,
      updated,
      failed,
      partial: true,
      stockDeducted,
      stockRestored,
      pages,
      sinceIso,
      error: errorMessage,
    };
  }

  const cursorResult = await supabase
    .from("marketplace_connections")
    .update({
      settings: { ...settings, ordersSyncSince: nowIso },
      last_synced_at: nowIso,
      last_successful_sync_at: nowIso,
      last_sync_attempt_at: nowIso,
      last_error: null,
    })
    .eq("id", params.connection.id)
    .eq("business_id", params.businessId);
  if (cursorResult.error) {
    const errorMessage = `eBay orders synced but the order cursor could not be saved: ${cursorResult.error.message}`;
    return {
      ok: false,
      imported,
      updated,
      failed,
      partial: true,
      stockDeducted,
      stockRestored,
      pages,
      sinceIso,
      error: errorMessage,
    };
  }

  await logResult("completed", null, {
    imported,
    updated,
    failed: 0,
    stockDeducted,
    stockRestored,
    pages,
    sinceIso,
    cursorSource: source,
  });

  return {
    ok: true,
    imported,
    updated,
    failed: 0,
    partial: false,
    stockDeducted,
    stockRestored,
    pages,
    sinceIso,
  };
}
