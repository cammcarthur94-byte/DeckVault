import type { SupabaseClient } from "@supabase/supabase-js";
import { updateShopifyVariantPrice, type FetchLike } from "@/lib/marketplaces/shopify-api";
import { getValidShopifyConnection } from "@/lib/marketplaces/shopify-workflows";
import { updateEbayOfferPrice } from "@/lib/marketplaces/ebay-api";
import { getEbayMarketplaceInfo } from "@/lib/marketplaces/ebay";
import { getValidEbayAccessToken } from "@/lib/marketplaces/credentials";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

export interface ListingPriceUpdateTarget {
  id: string;
  business_id: string;
  connection_id: string;
  inventory_item_id: string;
  external_listing_id?: string | null;
  external_product_id?: string | null;
  external_variant_id?: string | null;
  external_offer_id?: string | null;
  status: string | null;
  currency?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface ListingPriceUpdateResult {
  ok: boolean;
  provider: string | null;
  error?: string;
  status?: number | null;
  response?: Record<string, unknown>;
}

function shopifyGid(value: string | null | undefined, resource: string): string | null {
  const v = (value ?? "").trim();
  if (!v) return null;
  if (v.startsWith("gid://")) return v;
  if (/^\d+$/.test(v)) return `gid://shopify/${resource}/${v}`;
  return v;
}

function metadataString(
  metadata: Record<string, unknown> | null | undefined,
  key: string
): string | null {
  const value = metadata?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Pushes a repricing change to the exact existing marketplace listing.
 * Never creates a listing, never touches inventory quantities, and only updates
 * the single marketplace_listings row after the marketplace confirms success.
 */
export async function updateMarketplaceListingPrice(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    listing: ListingPriceUpdateTarget;
    price: number;
    fetchImpl?: FetchLike;
  }
): Promise<ListingPriceUpdateResult> {
  const { listing, businessId } = params;
  const price = Number(params.price);

  if (!Number.isFinite(price) || price <= 0) {
    return { ok: false, provider: null, error: "New price must be greater than $0.00." };
  }
  if (listing.business_id !== businessId) {
    return { ok: false, provider: null, error: "Listing does not belong to this business." };
  }
  if (!["active", "draft"].includes(String(listing.status ?? ""))) {
    return {
      ok: false,
      provider: null,
      error: "Only active or draft listings can be repriced; ended listings are not updated.",
    };
  }

  const { data: connection } = await supabase
    .from("marketplace_connections")
    .select("*")
    .eq("id", listing.connection_id)
    .eq("business_id", businessId)
    .maybeSingle();

  if (!connection) {
    return { ok: false, provider: null, error: "Marketplace connection not found." };
  }
  const provider = String(connection.provider ?? "").toLowerCase();
  if (connection.status !== "connected") {
    return {
      ok: false,
      provider,
      error: `Marketplace connection is not connected (status: ${connection.status ?? "unknown"}).`,
    };
  }

  const recordFailure = async (message: string, status?: number | null) => {
    await supabase
      .from("marketplace_listings")
      .update({ last_error: message })
      .eq("id", listing.id)
      .eq("business_id", businessId);
    return { ok: false, provider, error: message, status: status ?? null };
  };

  let externalResult: ListingPriceUpdateResult;

  if (provider === "shopify") {
    const ctx = await getValidShopifyConnection(supabase, businessId, listing.connection_id);
    if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken) {
      return recordFailure(ctx.error || "Shopify connection is not usable.", 401);
    }
    const metadata = listing.metadata ?? {};
    const productId = shopifyGid(
      listing.external_product_id ?? metadataString(metadata, "shopifyProductId"),
      "Product"
    );
    const variantId = shopifyGid(
      listing.external_variant_id ?? metadataString(metadata, "shopifyVariantId"),
      "ProductVariant"
    );
    if (!productId || !variantId) {
      return recordFailure(
        "Shopify product/variant ID is missing. Sync the listing before repricing.",
        409
      );
    }
    const res = await updateShopifyVariantPrice(
      ctx.shopDomain,
      ctx.accessToken,
      { productId, variantId, price, currency: listing.currency ?? "USD" },
      params.fetchImpl
    );
    externalResult = res.ok
      ? {
          ok: true,
          provider,
          status: 200,
          response: { productId, variantId, price: res.data?.price },
        }
      : {
          ok: false,
          provider,
          status: res.error?.status ?? null,
          error: res.error?.message || "Shopify price update failed.",
          response: { code: res.error?.code },
        };
  } else if (provider === "ebay") {
    const metadata = listing.metadata ?? {};
    const offerId =
      listing.external_offer_id ?? metadataString(metadata, "ebayOfferId");
    if (!offerId) {
      return recordFailure(
        "eBay offer ID is missing. Publish/sync the listing before repricing.",
        409
      );
    }
    const token = await getValidEbayAccessToken(
      supabase,
      businessId,
      listing.connection_id,
      params.fetchImpl
    );
    if (!token.ok || !token.accessToken) {
      return recordFailure(token.error || "eBay OAuth token unavailable.", 401);
    }
    const mpInfo = getEbayMarketplaceInfo(
      metadataString(metadata, "marketplaceId") ||
        (connection as MarketplaceConnectionRecord).region
    );
    const res = await updateEbayOfferPrice({
      accessToken: token.accessToken,
      marketplaceId: mpInfo.marketplaceId,
      offerId,
      price,
      currency: listing.currency ?? "USD",
      fetchImpl: params.fetchImpl,
    });
    externalResult = res.ok
      ? {
          ok: true,
          provider,
          status: res.status,
          response: { offerId, price: res.data?.price, currency: res.data?.currency },
        }
      : {
          ok: false,
          provider,
          status: res.error?.status ?? res.status ?? null,
          error: res.error?.message || "eBay price update failed.",
          response: { code: res.error?.code },
        };
  } else {
    return recordFailure(
      `Automatic price updates are not supported for ${provider || "this marketplace"}.`,
      422
    );
  }

  if (!externalResult.ok) {
    return recordFailure(
      externalResult.error || "Marketplace price update failed.",
      externalResult.status
    );
  }

  const now = new Date().toISOString();
  const { error: syncError } = await supabase
    .from("marketplace_listings")
    .update({
      listing_price: Number(price.toFixed(2)),
      currency: listing.currency ?? "USD",
      last_synced_at: now,
      last_error: null,
    })
    .eq("id", listing.id)
    .eq("business_id", businessId)
    .in("status", ["active", "draft"]);

  if (syncError) {
    return {
      ok: false,
      provider,
      error: `Marketplace price updated, but local listing sync failed: ${syncError.message}`,
      status: externalResult.status,
      response: externalResult.response,
    };
  }

  return externalResult;
}
