import type { SupabaseClient } from "@supabase/supabase-js";
import { getValidSquareAccessToken, getValidWixCredentials } from "@/lib/marketplaces/credentials";
import {
  publishSingleEbayListingRow,
  updateEbayListingQuantity,
  withdrawSingleEbayListingRow,
  type InventoryItemForPublish,
} from "@/lib/marketplaces/ebay-workflows";
import { archiveShopifyProduct } from "@/lib/marketplaces/shopify-api";
import {
  getValidShopifyConnection,
  publishInventoryItemToShopify,
} from "@/lib/marketplaces/shopify-workflows";
import { archiveSquareCatalogItem } from "@/lib/marketplaces/square-api";
import { publishInventoryItemsToSquare } from "@/lib/marketplaces/square-workflows";
import { unpublishWixProduct } from "@/lib/marketplaces/wix-api";
import { publishInventoryItemsToWix } from "@/lib/marketplaces/wix-workflows";
import { publishInventoryItemsToWooCommerce } from "@/lib/marketplaces/woocommerce-workflows";
import { publishInventoryItemsToWhatnot } from "@/lib/marketplaces/whatnot-workflows";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

export const SUPPORTED_LISTING_PROVIDERS = new Set([
  "ebay",
  "shopify",
  "square",
  "wix",
  "woocommerce",
  "whatnot",
]);

export interface ListingInventoryItem {
  id: string;
  sku: string;
  card_name?: string | null;
  game_slug?: string | null;
  set_name?: string | null;
  card_number?: string | null;
  rarity?: string | null;
  finish?: string | null;
  condition?: string | null;
  language?: string | null;
  quantity?: number | null;
  reserved_quantity?: number | null;
  listing_price?: number | null;
  estimated_market_value?: number | null;
  currency?: string | null;
  image_url?: string | null;
}

export interface ListingPatch {
  title: string;
  price: number;
  quantity: number;
}

export interface RemoteListingResult {
  ok: boolean;
  error?: string;
  externalListingId?: string | null;
  externalOfferId?: string | null;
  marketplaceId?: string | null;
  unsupported?: boolean;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function appliedPolicies(listing: Record<string, unknown>): Record<string, unknown> {
  return asRecord(listing.applied_policies);
}

function listingMetadata(listing: Record<string, unknown>): Record<string, unknown> {
  return asRecord(listing.metadata);
}

export function listingRemoteIds(listing: Record<string, unknown>): {
  shopifyProductId: string | null;
  shopifyVariantId: string | null;
  squareItemId: string | null;
  wixProductId: string | null;
  ebayOfferId: string | null;
  externalListingId: string | null;
} {
  const policies = appliedPolicies(listing);
  const metadata = listingMetadata(listing);
  return {
    shopifyProductId:
      asString(metadata.shopifyProductId) ||
      asString(listing.external_product_id) ||
      asString(listing.external_listing_id),
    shopifyVariantId:
      asString(metadata.shopifyVariantId) ||
      asString(listing.external_variant_id),
    squareItemId:
      asString(policies.squareItemId) ||
      asString(listing.external_product_id) ||
      asString(listing.external_listing_id),
    wixProductId:
      asString(policies.wixProductId) ||
      asString(listing.external_product_id) ||
      asString(listing.external_listing_id),
    ebayOfferId: asString(listing.external_offer_id),
    externalListingId: asString(listing.external_listing_id),
  };
}

export function hasRemoteListingReference(listing: Record<string, unknown>): boolean {
  const ids = listingRemoteIds(listing);
  return Boolean(
    ids.shopifyProductId ||
      ids.shopifyVariantId ||
      ids.squareItemId ||
      ids.wixProductId ||
      ids.ebayOfferId ||
      asString(listing.external_listing_id) ||
      asString(listing.external_offer_id) ||
      asString(listing.external_product_id) ||
      asString(listing.external_variant_id)
  );
}

function buildCard(
  inv: ListingInventoryItem,
  patch: ListingPatch,
  fallbackCurrency: string
) {
  return {
    id: inv.id,
    sku: inv.sku,
    card_name: patch.title || inv.card_name || "Trading Card",
    game_slug: inv.game_slug || "pokemon",
    set_name: inv.set_name ?? null,
    card_number: inv.card_number ?? null,
    rarity: inv.rarity ?? null,
    finish: inv.finish ?? null,
    condition: inv.condition ?? "near_mint",
    language: inv.language ?? "en",
    quantity: patch.quantity,
    reserved_quantity: Number(inv.reserved_quantity ?? 0),
    listing_price: patch.price,
    estimated_market_value:
      inv.estimated_market_value !== null &&
      inv.estimated_market_value !== undefined
        ? Number(inv.estimated_market_value)
        : null,
    currency: inv.currency || fallbackCurrency || "USD",
    image_url: inv.image_url ?? null,
  };
}

function buildEbayInventoryItem(
  inv: ListingInventoryItem | null,
  listing: Record<string, unknown>,
  patch: ListingPatch
): InventoryItemForPublish | null {
  if (!inv) return null;
  return {
    id: inv.id,
    sku: inv.sku || asString(listing.sku) || "",
    card_name: inv.card_name || patch.title || asString(listing.title) || "Trading Card",
    game_slug: inv.game_slug || "pokemon",
    set_name: inv.set_name ?? null,
    card_number: inv.card_number ?? null,
    rarity: inv.rarity ?? null,
    finish: inv.finish ?? null,
    condition: inv.condition || "near_mint",
    language: inv.language || "en",
    quantity: patch.quantity,
    reserved_quantity: Number(inv.reserved_quantity ?? 0),
    listing_price: patch.price,
    estimated_market_value:
      inv.estimated_market_value !== null &&
      inv.estimated_market_value !== undefined
        ? Number(inv.estimated_market_value)
        : null,
    currency: inv.currency || asString(listing.currency) || "USD",
    image_url: inv.image_url ?? null,
  };
}

function listingCurrency(listing: Record<string, unknown>, inv: ListingInventoryItem | null) {
  return inv?.currency || asString(listing.currency) || "USD";
}

function workflowFailure(
  provider: string,
  result: { error?: string; status?: string; errorMessage?: string } | undefined
): RemoteListingResult {
  return {
    ok: false,
    error:
      result?.error ||
      result?.errorMessage ||
      `${provider} did not confirm the listing update.`,
  };
}

export async function publishRemoteListing(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    listing: Record<string, unknown>;
    inventoryItem: ListingInventoryItem | null;
    patch: ListingPatch;
  }
): Promise<RemoteListingResult> {
  const { businessId, connection, listing, inventoryItem, patch } = params;
  const provider = connection.provider;
  if (!SUPPORTED_LISTING_PROVIDERS.has(provider)) {
    return {
      ok: false,
      unsupported: true,
      error: `Direct marketplace publishing is not supported for ${provider.toUpperCase()}. Use CSV export or remove this connection.`,
    };
  }

  // An explicitly requested republish of an active listing updates the
  // existing remote listing instead of creating a duplicate.
  if (
    asString(listing.status) === "active" &&
    hasRemoteListingReference(listing)
  ) {
    return updateRemoteListing(supabase, params);
  }

  const listingId = asString(listing.id) || "";
  const currency = listingCurrency(listing, inventoryItem);

  if (provider === "ebay") {
    if (!inventoryItem) {
      return { ok: false, error: "Inventory item is missing for this eBay listing." };
    }
    const res = await publishSingleEbayListingRow(supabase, {
      businessId,
      connection,
      listing: {
        id: listingId,
        sku: inventoryItem.sku || asString(listing.sku) || "",
        title: patch.title.slice(0, 80),
        listing_price: patch.price,
        currency,
        quantity: patch.quantity,
        marketplace_id: asString(listing.marketplace_id),
        external_offer_id: asString(listing.external_offer_id),
        external_listing_id: asString(listing.external_listing_id),
        selling_profile_id: asString(listing.selling_profile_id),
      },
      inventoryItem: buildEbayInventoryItem(inventoryItem, listing, patch),
      contentOverride: { title: patch.title.slice(0, 80) },
    });
    if (!res.ok) {
      return {
        ok: false,
        error: res.error || "eBay did not confirm the listing publish.",
        externalListingId: res.listingId ?? null,
        externalOfferId: res.offerId ?? null,
        marketplaceId: res.marketplaceId ?? null,
      };
    }
    return {
      ok: true,
      externalListingId: res.listingId ?? null,
      externalOfferId: res.offerId ?? null,
      marketplaceId: res.marketplaceId ?? null,
    };
  }

  if (!inventoryItem) {
    return {
      ok: false,
      error: `Inventory item is missing for this ${provider} listing.`,
    };
  }

  const card = buildCard(inventoryItem, patch, currency);

  if (provider === "shopify") {
    const res = await publishInventoryItemToShopify(
      supabase,
      businessId,
      connection.id,
      inventoryItem.id,
      {
        status:
          asString(listing.status) === "draft" && !hasRemoteListingReference(listing)
            ? "DRAFT"
            : "ACTIVE",
        overridePrice: patch.price,
        overrideQuantity: patch.quantity,
        existingListingId: listingId,
        preclaimedListingId: listingId,
        contentOverride: { title: patch.title },
      }
    );
    if (!res.ok) {
      return { ok: false, error: res.error || "Shopify did not confirm the listing publish." };
    }
    return {
      ok: true,
      externalListingId: res.shopifyProductId ?? null,
      marketplaceId: "SHOPIFY",
    };
  }

  if (provider === "square") {
    const out = await publishInventoryItemsToSquare(supabase, {
      businessId,
      connection,
      items: [card],
    });
    const first = out.results?.[0];
    if (!first || first.status !== "active") {
      return workflowFailure("Square", first);
    }
    return {
      ok: true,
      externalListingId: first.catalogItemId ?? first.variationId ?? null,
      externalOfferId: first.variationId ?? null,
    };
  }

  if (provider === "wix") {
    const out = await publishInventoryItemsToWix(supabase, {
      businessId,
      connection,
      items: [card],
    });
    const first = out.results?.[0];
    if (!first || first.status !== "active") {
      return workflowFailure("Wix", first);
    }
    return { ok: true, externalListingId: first.productId ?? null };
  }

  if (provider === "woocommerce") {
    const out = await publishInventoryItemsToWooCommerce(supabase, {
      businessId,
      connection,
      items: [card],
    });
    const first = out.results?.[0];
    if (!first || first.status !== "active") {
      return workflowFailure("WooCommerce", first);
    }
    return { ok: true, externalListingId: first.productId ?? null };
  }

  const out = await publishInventoryItemsToWhatnot(supabase, {
    businessId,
    connection,
    items: [card],
  });
  const first = out.results?.[0];
  if (!first || first.status !== "active") {
    return workflowFailure("Whatnot", first);
  }
  return { ok: true, externalListingId: first.productId ?? null };
}

export async function updateRemoteListing(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    listing: Record<string, unknown>;
    inventoryItem: ListingInventoryItem | null;
    patch: ListingPatch;
  }
): Promise<RemoteListingResult> {
  const { businessId, connection, listing, inventoryItem, patch } = params;
  const provider = connection.provider;

  if (!hasRemoteListingReference(listing)) {
    // A local draft/error row with no remote IDs has nothing to update remotely.
    return { ok: true };
  }

  if (!SUPPORTED_LISTING_PROVIDERS.has(provider)) {
    return {
      ok: false,
      unsupported: true,
      error: `Editing a published ${provider.toUpperCase()} listing is not supported from DeckLedger. Update it in ${provider.toUpperCase()}, then refresh.`,
    };
  }

  if (!inventoryItem) {
    return {
      ok: false,
      error: `Inventory item is missing for this ${provider} listing.`,
    };
  }

  const previousTitle = asString(listing.title) || "";
  const previousPrice = Number(listing.listing_price ?? NaN);
  const previousQuantity = Number(listing.quantity ?? NaN);
  const titleChanged = previousTitle !== patch.title;
  const priceChanged =
    !Number.isFinite(previousPrice) ||
    Math.abs(previousPrice - patch.price) > 0.0001;
  const quantityChanged =
    !Number.isFinite(previousQuantity) || previousQuantity !== patch.quantity;

  if (provider === "ebay") {
    const offerId = listingRemoteIds(listing).ebayOfferId;
    if (!offerId) {
      return {
        ok: false,
        unsupported: true,
        error:
          "This eBay listing is missing its offer ID. Refresh or republish it before editing.",
      };
    }
    if (titleChanged || priceChanged) {
      return {
        ok: false,
        unsupported: true,
        error:
          "Title and price changes for an eBay listing must be made in eBay Seller Hub, then refreshed. Quantity updates are supported here.",
      };
    }
    if (!quantityChanged) return { ok: true };
    const res = await updateEbayListingQuantity(supabase, {
      businessId,
      connection,
      offerId,
      marketplaceId: asString(listing.marketplace_id),
      quantity: patch.quantity,
    });
    if (!res.ok) {
      return { ok: false, error: res.error || "eBay did not confirm the quantity update." };
    }
    return { ok: true, externalOfferId: offerId };
  }

  const currency = listingCurrency(listing, inventoryItem);
  const card = buildCard(inventoryItem, patch, currency);

  if (provider === "shopify") {
    const res = await publishInventoryItemToShopify(
      supabase,
      businessId,
      connection.id,
      inventoryItem.id,
      {
        status: asString(listing.status) === "draft" ? "DRAFT" : "ACTIVE",
        overridePrice: patch.price,
        overrideQuantity: patch.quantity,
        existingListingId: asString(listing.id),
        contentOverride: { title: patch.title },
      }
    );
    if (!res.ok) {
      return { ok: false, error: res.error || "Shopify did not confirm the listing update." };
    }
    return {
      ok: true,
      externalListingId: res.shopifyProductId ?? null,
      marketplaceId: "SHOPIFY",
    };
  }

  if (provider === "square") {
    const out = await publishInventoryItemsToSquare(supabase, {
      businessId,
      connection,
      items: [card],
    });
    const first = out.results?.[0];
    if (!first || first.status !== "active") {
      return workflowFailure("Square", first);
    }
    return {
      ok: true,
      externalListingId: first.catalogItemId ?? first.variationId ?? null,
      externalOfferId: first.variationId ?? null,
    };
  }

  if (provider === "wix") {
    const out = await publishInventoryItemsToWix(supabase, {
      businessId,
      connection,
      items: [card],
    });
    const first = out.results?.[0];
    if (!first || first.status !== "active") {
      return workflowFailure("Wix", first);
    }
    return { ok: true, externalListingId: first.productId ?? null };
  }

  if (provider === "woocommerce") {
    const out = await publishInventoryItemsToWooCommerce(supabase, {
      businessId,
      connection,
      items: [card],
    });
    const first = out.results?.[0];
    if (!first || first.status !== "active") {
      return workflowFailure("WooCommerce", first);
    }
    return { ok: true, externalListingId: first.productId ?? null };
  }

  const out = await publishInventoryItemsToWhatnot(supabase, {
    businessId,
    connection,
    items: [card],
  });
  const first = out.results?.[0];
  if (!first || first.status !== "active") {
    return workflowFailure("Whatnot", first);
  }
  return { ok: true, externalListingId: first.productId ?? null };
}

export async function archiveRemoteListing(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connection: MarketplaceConnectionRecord;
    listing: Record<string, unknown>;
  }
): Promise<RemoteListingResult> {
  const { businessId, connection, listing } = params;
  const provider = connection.provider;

  if (!hasRemoteListingReference(listing)) {
    return { ok: true };
  }

  if (provider === "ebay") {
    const offerId = listingRemoteIds(listing).ebayOfferId;
    if (!offerId) {
      return {
        ok: false,
        unsupported: true,
        error:
          "This eBay listing is missing its offer ID. End it in eBay Seller Hub, then reconcile the local listing.",
      };
    }
    const res = await withdrawSingleEbayListingRow(supabase, {
      businessId,
      connection,
      offerId,
      marketplaceId: asString(listing.marketplace_id),
    });
    if (!res.ok) {
      return { ok: false, error: res.error || "eBay did not confirm the listing withdrawal." };
    }
    return { ok: true };
  }

  if (provider === "shopify") {
    const productId = listingRemoteIds(listing).shopifyProductId;
    if (!productId) {
      return {
        ok: false,
        unsupported: true,
        error:
          "This Shopify listing is missing its product ID. Archive it in Shopify admin, then reconcile the local listing.",
      };
    }
    const ctx = await getValidShopifyConnection(supabase, businessId, connection.id);
    if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken) {
      return { ok: false, error: ctx.error || "Shopify credentials unavailable." };
    }
    const res = await archiveShopifyProduct(
      ctx.shopDomain,
      ctx.accessToken,
      productId
    );
    if (!res.ok) {
      return {
        ok: false,
        error: res.error?.message || "Shopify did not confirm the product archive.",
      };
    }
    return { ok: true };
  }

  if (provider === "square") {
    const itemId = listingRemoteIds(listing).squareItemId;
    if (!itemId) {
      return {
        ok: false,
        unsupported: true,
        error:
          "This Square listing is missing its catalog item ID. Archive it in Square, then reconcile the local listing.",
      };
    }
    const tokenRes = await getValidSquareAccessToken(supabase, businessId, connection.id);
    if (!tokenRes.ok || !tokenRes.accessToken) {
      return { ok: false, error: tokenRes.error || "Square access token unavailable." };
    }
    const res = await archiveSquareCatalogItem({
      accessToken: tokenRes.accessToken,
      itemId,
    });
    if (!res.ok) {
      return {
        ok: false,
        error: res.error?.message || "Square did not confirm the catalog archive.",
      };
    }
    return { ok: true };
  }

  if (provider === "wix") {
    const productId = listingRemoteIds(listing).wixProductId;
    if (!productId) {
      return {
        ok: false,
        unsupported: true,
        error:
          "This Wix listing is missing its product ID. Hide it in Wix, then reconcile the local listing.",
      };
    }
    const creds = await getValidWixCredentials(
      supabase,
      businessId,
      connection.id,
      (connection.settings ?? {}) as Record<string, unknown>
    );
    if (!creds.ok || !creds.apiKey) {
      return { ok: false, error: creds.error || "Wix credentials unavailable." };
    }
    const res = await unpublishWixProduct({
      apiKey: creds.apiKey,
      siteId: creds.siteId,
      productId,
    });
    if (!res.ok) {
      return {
        ok: false,
        error: res.error?.message || "Wix did not confirm the product unpublish.",
      };
    }
    return { ok: true };
  }

  return {
    ok: false,
    unsupported: true,
    error: `${provider.toUpperCase()} does not support automatic ending from DeckLedger. End the listing in ${provider.toUpperCase()}, then reconcile the local listing.`,
  };
}
