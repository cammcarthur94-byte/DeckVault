import type { SupabaseClient } from "@supabase/supabase-js";
import {
  extractConnectionFeeOverride,
  calculateMarketplaceEstimatedFees,
} from "@/lib/marketplaces/fee-schedules";
import {
  evaluateRepricingForItem,
  type RepricingMode,
  type RepricingRecommendation,
  type RepricingRuleRecord,
  type RepricingTargetItem,
} from "@/lib/repricing/engine";
import {
  updateMarketplaceListingPrice,
  type ListingPriceUpdateTarget,
} from "@/lib/repricing/marketplace-update";
import {
  getMarketPrice,
  positivePrice,
} from "@/lib/pricing/effective-price";

export interface RepricingSettings {
  business_id: string;
  auto_repricing_paused: boolean;
  default_mode: RepricingMode;
  default_min_profit_margin: number;
  default_max_percent_change: number;
  default_stale_price_hours: number;
  default_auto_approval_threshold_pct: number | null;
  default_seller_shipping_cost: number;
  default_min_confidence: number;
  default_frequency_minutes: number;
}

export function defaultRepricingSettings(businessId: string): RepricingSettings {
  return {
    business_id: businessId,
    auto_repricing_paused: false,
    default_mode: "manual",
    default_min_profit_margin: 15,
    default_max_percent_change: 20,
    default_stale_price_hours: 48,
    default_auto_approval_threshold_pct: null,
    default_seller_shipping_cost: 0,
    default_min_confidence: 80,
    default_frequency_minutes: 60,
  };
}

function numberOr(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalize(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function priceKey(
  catalogId: string,
  printing: unknown,
  finish: unknown,
  condition: unknown,
  language: unknown
): string | null {
  if (!catalogId) return null;
  const p = normalize(printing) || "normal";
  const f = normalize(finish);
  const c = normalize(condition);
  const l = normalize(language);
  if (!f || !c || !l) return null;
  return `${catalogId}|${p}|${f}|${c}|${l}`;
}

function firstRelation<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export async function getRepricingSettings(
  supabase: SupabaseClient,
  businessId: string
): Promise<RepricingSettings> {
  const defaults = defaultRepricingSettings(businessId);
  const { data, error } = await supabase
    .from("repricing_settings")
    .select("*")
    .eq("business_id", businessId)
    .maybeSingle();
  if (error || !data) return defaults;
  return {
    business_id: businessId,
    auto_repricing_paused: Boolean(data.auto_repricing_paused),
    default_mode: data.default_mode === "automatic" ? "automatic" : "manual",
    default_min_profit_margin: numberOr(data.default_min_profit_margin, defaults.default_min_profit_margin),
    default_max_percent_change: numberOr(data.default_max_percent_change, defaults.default_max_percent_change),
    default_stale_price_hours: numberOr(data.default_stale_price_hours, defaults.default_stale_price_hours),
    default_auto_approval_threshold_pct: nullableNumber(data.default_auto_approval_threshold_pct),
    default_seller_shipping_cost: numberOr(data.default_seller_shipping_cost, 0),
    default_min_confidence: numberOr(data.default_min_confidence, defaults.default_min_confidence),
    default_frequency_minutes: numberOr(data.default_frequency_minutes, defaults.default_frequency_minutes),
  };
}

export interface RepricingPreviewListing {
  listingId: string;
  inventoryItemId: string;
  connectionId: string;
  provider: string;
  accountLabel: string | null;
  status: string;
  sku: string;
  title: string;
  listingPrice: number;
  currency: string;
  quantity: number;
  externalListingId: string | null;
  externalProductId: string | null;
  externalVariantId: string | null;
  externalOfferId: string | null;
  metadata: Record<string, unknown>;
  lastSyncedAt: string | null;
  lastError: string | null;
  cardName: string;
  gameSlug: string;
  setName: string | null;
  rarity: string | null;
  finish: string | null;
  condition: string | null;
  language: string | null;
  createdAt: string | null;
}

export interface RepricingPreviewResult {
  recommendations: RepricingRecommendation[];
  listings: RepricingPreviewListing[];
  logs: Array<Record<string, unknown>>;
  rules: RepricingRuleRecord[];
  settings: RepricingSettings;
  metrics: {
    activeRules: number;
    listingsMonitored: number;
    pendingApprovals: number;
    priceChangesToday: number;
    blockedBySafeguards: number;
  };
}

export interface PreviewOptions {
  listingIds?: string[];
  ruleId?: string;
  proposeOnly?: boolean;
  /** Explicit opt-in to include cards with a manual price override. */
  includeManualPrices?: boolean;
  draftRule?: RepricingRuleRecord;
}

export async function loadRepricingPreview(
  supabase: SupabaseClient,
  businessId: string,
  options: PreviewOptions = {}
): Promise<RepricingPreviewResult> {
  const settings = await getRepricingSettings(supabase, businessId);

  let rulesQuery = supabase
    .from("repricing_rules")
    .select("*")
    .eq("business_id", businessId)
    .order("priority", { ascending: true })
    .order("created_at", { ascending: true });
  if (options.ruleId) rulesQuery = rulesQuery.eq("id", options.ruleId);

  let listingsQuery = supabase
    .from("marketplace_listings")
    .select(
      "id, connection_id, inventory_item_id, external_listing_id, external_product_id, external_variant_id, external_offer_id, marketplace_id, sku, title, listing_price, currency, quantity, status, last_synced_at, last_error, metadata, connection:marketplace_connections(id, provider, region, account_identifier, shop_domain, status, settings, currency)"
    )
    .eq("business_id", businessId)
    .in("status", ["active", "draft"])
    .order("updated_at", { ascending: false })
    .limit(500);
  if (options.listingIds && options.listingIds.length > 0) {
    listingsQuery = listingsQuery.in("id", options.listingIds);
  }

  const [{ data: rulesData, error: rulesError }, { data: listingData, error: listingsError }, { data: logData }] =
    await Promise.all([
      rulesQuery,
      listingsQuery,
      supabase
        .from("repricing_logs")
        .select("*, rule:repricing_rules(name, strategy, mode), inventory_item:inventory_items(sku, card_name)")
        .eq("business_id", businessId)
        .order("created_at", { ascending: false })
        .limit(100),
    ]);

  if (rulesError) throw new Error(rulesError.message);
  if (listingsError) throw new Error(listingsError.message);

  const rules = options.draftRule
    ? [options.draftRule]
    : ((rulesData as RepricingRuleRecord[] | null) ?? []);
  const rawListings = listingData ?? [];
  const inventoryIds = Array.from(new Set(rawListings.map((l) => l.inventory_item_id))).filter(Boolean);

  let inventoryItems: Array<Record<string, unknown>> = [];
  if (inventoryIds.length > 0) {
    const { data: invData, error: invError } = await supabase
      .from("inventory_items")
      .select(
        "id, sku, card_name, game_slug, card_catalog_id, set_name, rarity, finish, printing, condition, language, quantity, acquisition_cost, estimated_market_value, market_price, manual_price, price_status, price_updated_at, listing_price, currency, created_at"
      )
      .eq("business_id", businessId)
      .in("id", inventoryIds);
    if (invError) throw new Error(invError.message);
    inventoryItems = invData ?? [];
  }
  const inventoryById = new Map(inventoryItems.map((i) => [String(i.id), i]));

  const catalogIds = Array.from(
    new Set(
      inventoryItems
        .map((i) => (typeof i.card_catalog_id === "string" ? i.card_catalog_id : null))
        .filter((id): id is string => Boolean(id))
    )
  );

  const exactPriceByKey = new Map<
    string,
    {
      market_value: number;
      price_source: string;
      retrieved_at: string;
      currency: string;
    }
  >();
  if (catalogIds.length > 0) {
    const { data: prices } = await supabase
      .from("market_prices")
      .select("card_catalog_id, printing, finish, condition, language, market_value, price_source, retrieved_at, currency")
      .in("card_catalog_id", catalogIds)
      .order("retrieved_at", { ascending: false });
    for (const p of prices ?? []) {
      const key = priceKey(
        String(p.card_catalog_id),
        p.printing,
        p.finish,
        p.condition,
        p.language
      );
      if (key && !exactPriceByKey.has(key)) {
        exactPriceByKey.set(key, {
          market_value: Number(p.market_value),
          price_source: p.price_source,
          retrieved_at: p.retrieved_at,
          currency: p.currency,
        });
      }
    }
  }

  // Duplicate detection is per inventory item + connection for active/draft listings.
  const listingCountByItemConnection = new Map<string, number>();
  for (const l of rawListings) {
    const key = `${l.inventory_item_id}|${l.connection_id}`;
    listingCountByItemConnection.set(
      key,
      (listingCountByItemConnection.get(key) ?? 0) + 1
    );
  }

  const activeListingCountByItem = new Map<string, number>();
  for (const l of rawListings) {
    activeListingCountByItem.set(
      l.inventory_item_id,
      (activeListingCountByItem.get(l.inventory_item_id) ?? 0) + 1
    );
  }

  const previewListings: RepricingPreviewListing[] = [];
  const recommendations: RepricingRecommendation[] = [];

  for (const l of rawListings) {
    const inv = inventoryById.get(l.inventory_item_id);
    if (!inv) continue;
    if (Number(inv.quantity ?? 0) <= 0) continue;

    const conn = firstRelation(
      l.connection as
        | {
            id: string;
            provider: string;
            region: string | null;
            account_identifier: string | null;
            shop_domain: string | null;
            status: string;
            settings: Record<string, unknown> | null;
            currency: string | null;
          }
        | Array<{
            id: string;
            provider: string;
            region: string | null;
            account_identifier: string | null;
            shop_domain: string | null;
            status: string;
            settings: Record<string, unknown> | null;
            currency: string | null;
          }>
        | null
    );
    const provider = normalize(conn?.provider);
    const listingCurrency = String(l.currency ?? conn?.currency ?? inv.currency ?? "USD");
    const meta =
      l.metadata && typeof l.metadata === "object"
        ? (l.metadata as Record<string, unknown>)
        : {};

    const feature: RepricingPreviewListing = {
      listingId: l.id,
      inventoryItemId: inv.id as string,
      connectionId: l.connection_id,
      provider,
      accountLabel: conn?.account_identifier ?? conn?.shop_domain ?? null,
      status: l.status,
      sku: l.sku,
      title: l.title,
      listingPrice: Number(l.listing_price),
      currency: listingCurrency,
      quantity: Number(inv.quantity ?? 0),
      externalListingId: l.external_listing_id ?? null,
      externalProductId: l.external_product_id ?? null,
      externalVariantId: l.external_variant_id ?? null,
      externalOfferId: l.external_offer_id ?? null,
      metadata: meta,
      lastSyncedAt: l.last_synced_at ?? null,
      lastError: l.last_error ?? null,
      cardName: String(inv.card_name ?? l.title),
      gameSlug: String(inv.game_slug ?? ""),
      setName: (inv.set_name as string | null) ?? null,
      rarity: (inv.rarity as string | null) ?? null,
      finish: (inv.finish as string | null) ?? null,
      condition: (inv.condition as string | null) ?? null,
      language: (inv.language as string | null) ?? null,
      createdAt: (inv.created_at as string | null) ?? null,
    };
    previewListings.push(feature);

    let listingIssue: string | null = null;
    if (!["shopify", "ebay"].includes(provider)) {
      listingIssue = "this marketplace does not support price updates through DeckLedger.";
    } else if (!conn || conn.status !== "connected") {
      listingIssue = "marketplace connection is not connected.";
    } else if (provider === "shopify" && (!l.external_product_id || !l.external_variant_id)) {
      listingIssue = "Shopify product/variant ID is missing for this listing.";
    } else if (provider === "ebay" && !l.external_offer_id) {
      listingIssue = "eBay offer ID is missing for this listing.";
    }

    const priceLookupKey = priceKey(
      String(inv.card_catalog_id ?? ""),
      inv.printing,
      inv.finish,
      inv.condition,
      inv.language
    );
    const exactPrice = priceLookupKey ? exactPriceByKey.get(priceLookupKey) : undefined;
    const manualPrice = positivePrice(inv.manual_price);
    const inventoryMarketPrice = getMarketPrice(inv);
    const marketPrice = inventoryMarketPrice ?? exactPrice?.market_value ?? null;
    const effectivePrice = manualPrice ?? inventoryMarketPrice;

    const target: RepricingTargetItem = {
      inventoryItemId: inv.id as string,
      listingId: l.id,
      connectionId: l.connection_id,
      listingStatus: l.status,
      sku: String(inv.sku ?? l.sku),
      cardName: String(inv.card_name ?? l.title),
      gameSlug: String(inv.game_slug ?? ""),
      cardCatalogId: (inv.card_catalog_id as string | null) ?? null,
      setName: (inv.set_name as string | null) ?? null,
      rarity: (inv.rarity as string | null) ?? null,
      finish: (inv.finish as string | null) ?? null,
      condition: (inv.condition as string | null) ?? null,
      language: (inv.language as string | null) ?? null,
      quantity: Number(inv.quantity ?? 0),
      createdAt: (inv.created_at as string | null) ?? null,
      confidenceScore: inv.card_catalog_id ? 100 : 0,
      currentListingPrice: Number(l.listing_price),
      acquisitionCost: nullableNumber(inv.acquisition_cost),
      marketValue: marketPrice,
      manualPrice,
      priceStatus: effectivePrice === null ? "unavailable" : manualPrice !== null ? "manual" : "market",
      priceSource:
        exactPrice?.price_source ??
        (inv.market_price || inv.estimated_market_value ? "estimated market price" : null),
      priceRetrievedAt:
        (inv.price_updated_at as string | null) ??
        exactPrice?.retrieved_at ??
        (manualPrice !== null ? new Date().toISOString() : null),
      currency: exactPrice?.currency ?? listingCurrency,
      marketplace: provider || null,
      ambiguousListingMapping:
        (listingCountByItemConnection.get(`${l.inventory_item_id}|${l.connection_id}`) ?? 0) > 1,
      listingIssue,
      sellerShippingCost: settings.default_seller_shipping_cost,
      marketplaceRegion: conn?.region ?? "US",
      sellerTier: null,
      connectionFeeOverride: extractConnectionFeeOverride(conn?.settings),
    };

    recommendations.push(
      evaluateRepricingForItem(target, rules, new Date(), {
        emergencyPaused: settings.auto_repricing_paused,
        includeManualPrices: options.includeManualPrices === true,
      })
    );
  }

  if (options.proposeOnly) {
    for (const rec of recommendations) {
      if (rec.status === "ready_auto_apply") {
        rec.status = "pending_approval";
        rec.approvalReason = "Queued for manual approval from bulk repricing.";
      }
    }
  }

  const logs = (logData as Array<Record<string, unknown>> | null) ?? [];
  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);
  const todayIso = startOfToday.toISOString();

  return {
    recommendations,
    listings: previewListings,
    logs,
    rules,
    settings,
    metrics: {
      activeRules: rules.filter((r) => r.is_active).length,
      listingsMonitored: previewListings.length,
      pendingApprovals: logs.filter((l) => l.status === "pending_approval").length,
      priceChangesToday: logs.filter(
        (l) =>
          l.status === "applied" &&
          typeof l.created_at === "string" &&
          l.created_at >= todayIso
      ).length,
      blockedBySafeguards: recommendations.filter(
        (r) => r.status === "blocked_safeguard"
      ).length,
    },
  };
}

export function recommendationLogRow(
  businessId: string,
  rec: RepricingRecommendation,
  listing: RepricingPreviewListing | null,
  statusOverride?: string
) {
  const status = statusOverride ?? rec.status;
  return {
    business_id: businessId,
    inventory_item_id: rec.inventoryItemId,
    listing_id: rec.listingId ?? listing?.listingId ?? null,
    connection_id: rec.connectionId ?? listing?.connectionId ?? null,
    provider: rec.provider ?? listing?.provider ?? null,
    rule_id: rec.ruleId,
    strategy: rec.strategy ?? null,
    currency: rec.currency ?? listing?.currency ?? "USD",
    previous_price: rec.previousPrice,
    proposed_price: rec.proposedPrice,
    market_price_snapshot: rec.marketValue,
    market_price_source: rec.marketPriceSource ?? null,
    market_price_retrieved_at: rec.marketPriceRetrievedAt ?? null,
    estimated_fees: rec.estimatedFees ?? null,
    estimated_profit: rec.estimatedProfit ?? null,
    estimated_margin_pct: rec.estimatedMarginPct ?? null,
    status,
    block_reason: rec.blockReason,
    large_drop_warning: Boolean(rec.largeDropWarning),
    price_status: rec.marketValue === null ? "unavailable" : null,
    approval_status:
      status === "pending_approval"
        ? "pending"
        : status === "blocked_safeguard"
          ? "blocked"
          : rec.mode === "automatic"
            ? "auto_approved"
            : "not_required",
  };
}

export async function logRepricingRecommendations(
  supabase: SupabaseClient,
  businessId: string,
  recommendations: RepricingRecommendation[],
  listings: RepricingPreviewListing[],
  options: { includeUnchanged?: boolean; existingPending?: Set<string> } = {}
): Promise<{ pendingLogged: number }> {
  const listingById = new Map(listings.map((l) => [l.listingId, l]));
  const rows: Array<ReturnType<typeof recommendationLogRow>> = [];
  for (const rec of recommendations) {
    if (rec.status === "unchanged" || !rec.ruleId) {
      if (!options.includeUnchanged || rec.status !== "unchanged") continue;
      // Unchanged rows are only logged when explicitly requested and linked to a rule.
      if (!rec.ruleId) continue;
    }
    if (
      rec.status === "pending_approval" &&
      rec.listingId &&
      options.existingPending?.has(`${rec.listingId}|${rec.ruleId}|${rec.proposedPrice}`)
    ) {
      continue;
    }
    rows.push(
      recommendationLogRow(
        businessId,
        rec,
        rec.listingId ? listingById.get(rec.listingId) ?? null : null
      )
    );
  }
  if (rows.length === 0) return { pendingLogged: 0 };

  // Insert in chunks to keep payloads bounded.
  for (let i = 0; i < rows.length; i += 100) {
    const { error } = await supabase.from("repricing_logs").insert(rows.slice(i, i + 100));
    if (error) throw new Error(error.message);
  }
  return {
    pendingLogged: rows.filter((r) => r.status === "pending_approval").length,
  };
}

export interface ApplyResult {
  ok: boolean;
  status: number;
  error?: string;
  apiResult?: Record<string, unknown>;
}

/**
 * Applies an approved pending log to the exact listing, atomically claiming the
 * pending row first so concurrent approvals cannot push the same update twice.
 */
export async function applyPendingRepricingLog(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    userId: string;
    log: Record<string, unknown>;
    auto?: boolean;
    fetchImpl?: Parameters<typeof updateMarketplaceListingPrice>[1]["fetchImpl"];
  }
): Promise<ApplyResult> {
  const { businessId, userId, log } = params;
  const logId = String(log.id);
  const listingId = typeof log.listing_id === "string" ? log.listing_id : null;
  const proposedPrice = nullableNumber(log.proposed_price);

  // Nothing is ever pushed automatically. Only explicit manual approval pushes.
  if (params.auto) {
    return {
      ok: false,
      status: 400,
      error: "Automatic price pushes are disabled. Explicit approval is required.",
    };
  }
  if (!listingId) {
    return { ok: false, status: 400, error: "This repricing proposal is not linked to a marketplace listing." };
  }
  if (proposedPrice === null || !Number.isFinite(proposedPrice) || proposedPrice <= 0) {
    return {
      ok: false,
      status: 400,
      error: "Proposed price must be a valid number greater than $0.00.",
    };
  }

  // Atomic claim: only one concurrent request can move pending_approval -> applied.
  const { data: claimed, error: claimError } = await supabase
    .from("repricing_logs")
    .update({
      status: "applied",
      applied_price: proposedPrice,
      approved_by: userId,
      approved_at: new Date().toISOString(),
      approval_status: params.auto ? "auto_approved" : "approved",
      api_result: { ok: false, state: "processing" },
    })
    .eq("id", logId)
    .eq("business_id", businessId)
    .eq("status", "pending_approval")
    .select("id")
    .maybeSingle();

  if (claimError) {
    return { ok: false, status: 500, error: claimError.message };
  }
  if (!claimed) {
    return {
      ok: false,
      status: 409,
      error: "This proposal was already approved, rejected, or is being processed.",
    };
  }

  const releaseClaim = async (result: ApplyResult) => {
    await supabase
      .from("repricing_logs")
      .update({
        status: "failed",
        applied_price: null,
        api_result: {
          ok: false,
          error: result.error,
          status: result.status,
          ...(result.apiResult ?? {}),
        },
      })
      .eq("id", logId)
      .eq("business_id", businessId);
    return result;
  };

  const { data: listing } = await supabase
    .from("marketplace_listings")
    .select(
      "id, business_id, connection_id, inventory_item_id, external_listing_id, external_product_id, external_variant_id, external_offer_id, marketplace_id, status, currency, metadata"
    )
    .eq("id", listingId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (!listing) {
    return releaseClaim({ ok: false, status: 404, error: "Marketplace listing no longer exists." });
  }

  const update = await updateMarketplaceListingPrice(supabase, {
    businessId,
    listing: listing as ListingPriceUpdateTarget,
    price: proposedPrice,
    fetchImpl: params.fetchImpl,
  });

  if (!update.ok) {
    return releaseClaim({
      ok: false,
      status: update.status && update.status >= 400 && update.status < 600 ? update.status : 502,
      error: update.error || "Marketplace price update failed.",
      apiResult: { provider: update.provider, response: update.response ?? null },
    });
  }

  // Only update the shared inventory list price when this item has a single
  // non-ended listing; marketplace-specific prices must stay independent.
  const { count } = await supabase
    .from("marketplace_listings")
    .select("id", { count: "exact", head: true })
    .eq("business_id", businessId)
    .eq("inventory_item_id", listing.inventory_item_id)
    .in("status", ["active", "draft"]);
  if ((count ?? 0) <= 1) {
    await supabase
      .from("inventory_items")
      .update({ listing_price: proposedPrice })
      .eq("id", listing.inventory_item_id)
      .eq("business_id", businessId);
  }

  await supabase
    .from("repricing_logs")
    .update({
      status: "applied",
      applied_price: proposedPrice,
      api_result: {
        ok: true,
        provider: update.provider,
        status: update.status ?? null,
        response: update.response ?? null,
        synced_at: new Date().toISOString(),
      },
    })
    .eq("id", logId)
    .eq("business_id", businessId);

  return {
    ok: true,
    status: 200,
    apiResult: { provider: update.provider, response: update.response ?? null },
  };
}

function restoreSafeguardReason(
  params: {
    targetPrice: number;
    currentPrice: number;
    rule: RepricingRuleRecord | null;
    acquisitionCost: number | null;
    provider: string | null;
    currency: string;
    connectionFeeOverride: ReturnType<typeof extractConnectionFeeOverride>;
    sellerShippingCost: number;
  }
): string | null {
  const { targetPrice, currentPrice, rule } = params;
  if (rule) {
    if (rule.min_price !== null && rule.min_price !== undefined && targetPrice < Number(rule.min_price)) {
      return `Restore blocked: previous price ($${targetPrice.toFixed(2)}) is below the current rule's price floor ($${Number(rule.min_price).toFixed(2)}).`;
    }
    if (rule.max_price !== null && rule.max_price !== undefined && targetPrice > Number(rule.max_price)) {
      return `Restore blocked: previous price ($${targetPrice.toFixed(2)}) exceeds the current rule's price ceiling ($${Number(rule.max_price).toFixed(2)}).`;
    }
    if (currentPrice > 0 && Number(rule.max_percent_change ?? 0) > 0) {
      const swing = Math.abs(((targetPrice - currentPrice) / currentPrice) * 100);
      if (swing > Number(rule.max_percent_change)) {
        return `Restore blocked: price swing (${swing.toFixed(1)}%) exceeds the rule's max allowed change (${rule.max_percent_change}%).`;
      }
    }
    if (
      rule.min_profit_margin !== null &&
      rule.min_profit_margin !== undefined
    ) {
      if (params.acquisitionCost === null || params.acquisitionCost <= 0) {
        return "Restore blocked: acquisition cost is unavailable; minimum profit cannot be verified.";
      }
      const fee = calculateMarketplaceEstimatedFees({
        provider: params.provider,
        currency: params.currency,
        listingPrice: targetPrice,
        acquisitionCost: params.acquisitionCost,
        sellerPaidShipping: params.sellerShippingCost,
        connectionOverride: params.connectionFeeOverride,
      });
      if (fee.status === "unavailable" || fee.profit.estimatedMarginPct === null) {
        return "Restore blocked: fee information is unavailable; minimum profit cannot be verified.";
      }
      if (fee.profit.estimatedMarginPct < Number(rule.min_profit_margin)) {
        return `Restore blocked: previous price yields ${fee.profit.estimatedMarginPct.toFixed(1)}% estimated margin after fees, below the rule's minimum profit margin (${rule.min_profit_margin}%).`;
      }
    }
  }
  return null;
}

/** Manually restore the previous price from a history row, subject to safeguards. */
export async function restoreRepricingLogPrice(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    userId: string;
    log: Record<string, unknown>;
    fetchImpl?: Parameters<typeof updateMarketplaceListingPrice>[1]["fetchImpl"];
  }
): Promise<ApplyResult> {
  const { businessId, userId, log } = params;
  const previousPrice = nullableNumber(log.previous_price);
  const listingId = typeof log.listing_id === "string" ? log.listing_id : null;
  if (!listingId) return { ok: false, status: 400, error: "Log entry is not linked to a listing." };
  if (previousPrice === null || previousPrice <= 0) {
    return { ok: false, status: 400, error: "No valid previous price to restore." };
  }

  const [{ data: listing }, { data: item }, { data: rule }, settings] = await Promise.all([
    supabase
      .from("marketplace_listings")
      .select(
        "id, business_id, connection_id, inventory_item_id, external_listing_id, external_product_id, external_variant_id, external_offer_id, marketplace_id, status, currency, metadata, listing_price, connection:marketplace_connections(provider, settings)"
      )
      .eq("id", listingId)
      .eq("business_id", businessId)
      .maybeSingle(),
    supabase
      .from("inventory_items")
      .select("id, acquisition_cost, card_catalog_id")
      .eq("id", log.inventory_item_id)
      .eq("business_id", businessId)
      .maybeSingle(),
    log.rule_id
      ? supabase
          .from("repricing_rules")
          .select("*")
          .eq("id", log.rule_id)
          .eq("business_id", businessId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    getRepricingSettings(supabase, businessId),
  ]);

  if (!listing) return { ok: false, status: 404, error: "Marketplace listing no longer exists." };
  if (!item?.card_catalog_id) {
    return { ok: false, status: 409, error: "Restore blocked: card identity is unverified." };
  }
  if (!["active", "draft"].includes(String(listing.status))) {
    return { ok: false, status: 409, error: "Restore blocked: listing is no longer active or draft." };
  }
  const conn = firstRelation(
    listing.connection as
      | { provider: string; settings: Record<string, unknown> | null }
      | Array<{ provider: string; settings: Record<string, unknown> | null }>
      | null
  );
  if (!conn || !["shopify", "ebay"].includes(normalize(conn.provider))) {
    return { ok: false, status: 422, error: "Restore blocked: marketplace does not support price updates." };
  }
  const currentPrice = Number(listing.listing_price);
  const reason = restoreSafeguardReason({
    targetPrice: previousPrice,
    currentPrice,
    rule: (rule as RepricingRuleRecord | null) ?? null,
    acquisitionCost: nullableNumber(item.acquisition_cost),
    provider: conn.provider,
    currency: String(listing.currency ?? "USD"),
    connectionFeeOverride: extractConnectionFeeOverride(conn.settings),
    sellerShippingCost: settings.default_seller_shipping_cost,
  });
  if (reason) return { ok: false, status: 409, error: reason };

  const update = await updateMarketplaceListingPrice(supabase, {
    businessId,
    listing: listing as ListingPriceUpdateTarget,
    price: previousPrice,
    fetchImpl: params.fetchImpl,
  });
  if (!update.ok) {
    return {
      ok: false,
      status: update.status && update.status >= 400 && update.status < 600 ? update.status : 502,
      error: update.error || "Marketplace restore update failed.",
      apiResult: { provider: update.provider, response: update.response ?? null },
    };
  }

  const { count } = await supabase
    .from("marketplace_listings")
    .select("id", { count: "exact", head: true })
    .eq("business_id", businessId)
    .eq("inventory_item_id", listing.inventory_item_id)
    .in("status", ["active", "draft"]);
  if ((count ?? 0) <= 1) {
    await supabase
      .from("inventory_items")
      .update({ listing_price: previousPrice })
      .eq("id", listing.inventory_item_id)
      .eq("business_id", businessId);
  }

  const now = new Date().toISOString();
  await supabase.from("repricing_logs").insert({
    business_id: businessId,
    inventory_item_id: listing.inventory_item_id,
    listing_id: listing.id,
    connection_id: listing.connection_id,
    provider: conn.provider,
    rule_id: typeof log.rule_id === "string" ? log.rule_id : null,
    strategy: typeof log.strategy === "string" ? log.strategy : null,
    currency: listing.currency ?? "USD",
    previous_price: currentPrice,
    proposed_price: previousPrice,
    applied_price: previousPrice,
    market_price_snapshot: log.market_price_snapshot ?? null,
    market_price_source: log.market_price_source ?? null,
    market_price_retrieved_at: log.market_price_retrieved_at ?? null,
    estimated_fees: log.estimated_fees ?? null,
    estimated_profit: log.estimated_profit ?? null,
    estimated_margin_pct: log.estimated_margin_pct ?? null,
    status: "applied",
    approval_status: "manual_restore",
    approved_by: userId,
    approved_at: now,
    reverted_from_log_id: log.id,
    note: "Manual price restore from repricing history.",
    api_result: {
      ok: true,
      provider: update.provider,
      status: update.status ?? null,
      response: update.response ?? null,
      synced_at: now,
    },
  });

  return { ok: true, status: 200, apiResult: { provider: update.provider } };
}
