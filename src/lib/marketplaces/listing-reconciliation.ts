import type { SupabaseClient } from "@supabase/supabase-js";
import {
  planDuplicateListingReconciliation,
  type ReconcilableListingRow,
} from "@/lib/inventory/duplicate-reconciliation";
import { fetchShopifyProducts } from "@/lib/marketplaces/shopify-api";
import { getValidShopifyConnection } from "@/lib/marketplaces/shopify-workflows";
import { getValidEbayAccessToken } from "@/lib/marketplaces/credentials";
import { ebayApiRequest } from "@/lib/marketplaces/ebay-api";
import { getEbayMarketplaceInfo } from "@/lib/marketplaces/ebay";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

export interface InternalListingForReconciliation
  extends ReconcilableListingRow {
  sku: string;
  title: string;
  quantity: number | null;
  listing_price?: number | null;
  last_error?: string | null;
  inventory?: {
    id: string;
    sku: string;
    card_name: string;
    quantity: number | null;
    reserved_quantity: number | null;
    archived_at?: string | null;
    merged_into_item_id?: string | null;
  } | null;
}

export interface ExternalListingForReconciliation {
  connectionId: string;
  provider: string;
  externalId: string;
  productId?: string | null;
  variantId?: string | null;
  offerId?: string | null;
  sku?: string | null;
  title: string;
  status: string | null;
  quantity: number;
  price?: number | null;
  currency?: string | null;
  url?: string | null;
}

export interface ReconciliationFinding {
  id: string;
  listingIds: string[];
  externalId?: string | null;
  title: string;
  detail: string;
}

export interface ListingReconciliationReport {
  ok: boolean;
  connectionId: string;
  provider: string;
  accountLabel: string;
  checkedAt: string;
  externalChecked: boolean;
  error?: string;
  summary: {
    internalListings: number;
    externalListings: number;
    duplicateInternalReferences: number;
    missingExternalListings: number;
    incorrectInventoryMappings: number;
    unlinkedMarketplaceProducts: number;
    quantityMismatches: number;
    manualReview: number;
  };
  duplicateInternalReferences: ReconciliationFinding[];
  missingExternalListings: ReconciliationFinding[];
  incorrectInventoryMappings: ReconciliationFinding[];
  unlinkedMarketplaceProducts: ReconciliationFinding[];
  quantityMismatches: ReconciliationFinding[];
  manualReview: ReconciliationFinding[];
}

function pointersForInternal(
  listing: Pick<
    InternalListingForReconciliation,
    "external_listing_id" | "external_product_id" | "external_offer_id"
  >
): string[] {
  return Array.from(
    new Set(
      [
        listing.external_listing_id,
        listing.external_product_id,
        listing.external_offer_id,
      ]
        .map((v) => (typeof v === "string" ? v.trim() : ""))
        .filter(Boolean)
    )
  );
}

function pointersForExternal(
  listing: ExternalListingForReconciliation
): string[] {
  return Array.from(
    new Set(
      [
        listing.externalId,
        listing.productId,
        listing.offerId,
      ]
        .map((v) => (typeof v === "string" ? v.trim() : ""))
        .filter(Boolean)
    )
  );
}

/**
 * Pure comparison of DeckLedger listing rows against live marketplace
 * listings. Read-only: never mutates external listings or internal records.
 */
export function buildListingReconciliationReport(params: {
  connectionId: string;
  provider: string;
  accountLabel: string;
  internalListings: readonly InternalListingForReconciliation[];
  externalListings: readonly ExternalListingForReconciliation[];
  externalChecked?: boolean;
  externalError?: string;
  checkedAt?: string;
}): ListingReconciliationReport {
  const {
    connectionId,
    provider,
    accountLabel,
    internalListings,
    externalListings,
    externalChecked = true,
    externalError,
    checkedAt = new Date().toISOString(),
  } = params;

  const open = internalListings.filter(
    (l) => (l.status || "").toLowerCase() !== "ended"
  );
  const externalPointerToRow = new Map<string, ExternalListingForReconciliation>();
  for (const ext of externalListings) {
    for (const pointer of pointersForExternal(ext)) {
      externalPointerToRow.set(pointer, ext);
    }
  }

  const matchedExternalByListingId = new Map<
    string,
    ExternalListingForReconciliation
  >();
  const matchedInternalIds = new Set<string>();
  for (const listing of open) {
    const ext = pointersForInternal(listing)
      .map((p) => externalPointerToRow.get(p))
      .find((value): value is ExternalListingForReconciliation => Boolean(value));
    if (ext) {
      matchedExternalByListingId.set(listing.id, ext);
      matchedInternalIds.add(ext.externalId);
    }
  }

  // 1. Duplicate internal references (same external pointer or same item/account
  //    with multiple active rows pending review).
  const plan = planDuplicateListingReconciliation(open);
  const duplicateInternalReferences: ReconciliationFinding[] =
    plan.dbPointerDuplicates.map((group) => ({
      id: `dup:${group.keepListingId}`,
      listingIds: [group.keepListingId, ...group.archiveListingIds],
      externalId: group.externalListingId,
      title: "Duplicate internal listing references",
      detail: `${group.archiveListingIds.length} extra local row(s) reference the same external listing. Canonical row ${group.keepListingId} is preserved.`,
    }));

  // 2. Missing external listings (active/mapped internal row not found live).
  const missingExternalListings: ReconciliationFinding[] = [];
  if (externalChecked) {
    for (const listing of open) {
      const pointers = pointersForInternal(listing);
      if (pointers.length === 0) continue;
      if (matchedExternalByListingId.has(listing.id)) continue;
      missingExternalListings.push({
        id: `missing:${listing.id}`,
        listingIds: [listing.id],
        externalId: pointers[0],
        title: "External listing not found",
        detail: `${listing.sku || listing.title} is marked ${listing.status || "open"} locally but was not found on ${accountLabel}.`,
      });
    }
  }

  // 3. Incorrect inventory mappings.
  const incorrectInventoryMappings: ReconciliationFinding[] = [];
  for (const listing of open) {
    const inv = listing.inventory;
    const meta = (listing.metadata ?? {}) as Record<string, unknown>;
    const issues: string[] = [];
    if (!inv) {
      issues.push("inventory item is missing");
    } else if (inv.archived_at || inv.merged_into_item_id) {
      issues.push("inventory item is archived/merged");
    } else if (Number(inv.quantity ?? 0) <= 0 && (listing.status || "") === "active") {
      issues.push("active listing points to zero-stock inventory");
    }
    if (listing.sku && inv?.sku && listing.sku !== inv.sku) {
      issues.push(`listing SKU ${listing.sku} differs from inventory SKU ${inv.sku}`);
    }
    if (provider === "shopify") {
      const hasVariant = Boolean(
        listing.external_variant_id ||
          (typeof meta.shopifyVariantId === "string" && meta.shopifyVariantId)
      );
      const hasInventoryItem = Boolean(
        typeof meta.shopifyInventoryItemId === "string" &&
          meta.shopifyInventoryItemId
      );
      if ((listing.status || "") !== "draft") {
        if (!listing.external_product_id && !listing.external_listing_id) {
          issues.push("Shopify product ID is missing");
        }
        if (!hasVariant) issues.push("Shopify variant ID is missing");
        if (!hasInventoryItem) issues.push("Shopify inventory item ID is missing");
      }
    }
    const ext = matchedExternalByListingId.get(listing.id);
    if (ext) {
      if (
        listing.sku &&
        ext.sku &&
        listing.sku.trim().toLowerCase() !== ext.sku.trim().toLowerCase()
      ) {
        issues.push(`external variant SKU ${ext.sku} does not match ${listing.sku}`);
      }
      if (
        listing.external_variant_id &&
        ext.variantId &&
        listing.external_variant_id !== ext.variantId
      ) {
        issues.push("external variant ID does not match internal mapping");
      }
    }
    if (issues.length > 0) {
      incorrectInventoryMappings.push({
        id: `mapping:${listing.id}`,
        listingIds: [listing.id],
        externalId:
          listing.external_product_id ||
          listing.external_listing_id ||
          ext?.externalId ||
          null,
        title: "Incorrect inventory mapping",
        detail: `${listing.sku || listing.title}: ${issues.join("; ")}.`,
      });
    }
  }

  // 4. Unlinked marketplace products/variants (live on the store, no verified
  //    DeckLedger internal listing pointer).
  const internalPointers = new Set<string>();
  const internalSkus = new Set<string>();
  for (const listing of open) {
    for (const p of pointersForInternal(listing)) internalPointers.add(p);
    if (listing.sku) internalSkus.add(listing.sku.trim().toLowerCase());
    if (listing.inventory?.sku) {
      internalSkus.add(listing.inventory.sku.trim().toLowerCase());
    }
  }
  const unlinkedMarketplaceProducts: ReconciliationFinding[] = [];
  if (externalChecked) {
    for (const ext of externalListings) {
      const pointed = pointersForExternal(ext).some((p) =>
        internalPointers.has(p)
      );
      const sku = (ext.sku || "").trim().toLowerCase();
      const skuMatchesInternal = Boolean(sku && internalSkus.has(sku));
      // A matching SKU without a pointer is also a mapping gap worth showing.
      if (pointed || skuMatchesInternal) continue;
      unlinkedMarketplaceProducts.push({
        id: `unlinked:${ext.externalId}`,
        listingIds: [],
        externalId: ext.externalId,
        title: "Unlinked marketplace product",
        detail: `${
          ext.title || ext.sku || ext.externalId
        } is live on ${accountLabel} but has no linked DeckLedger inventory listing.`,
      });
    }
  }

  // 5. Quantity mismatches (external vs internal, and internal vs inventory).
  const quantityMismatches: ReconciliationFinding[] = [];
  for (const listing of open) {
    if ((listing.status || "").toLowerCase() !== "active") continue;
    const ext = matchedExternalByListingId.get(listing.id);
    const internalQty = Math.max(0, Math.floor(Number(listing.quantity ?? 0)));
    if (ext && ext.quantity !== internalQty) {
      quantityMismatches.push({
        id: `qty-ext:${listing.id}`,
        listingIds: [listing.id],
        externalId: ext.externalId,
        title: "Marketplace quantity mismatch",
        detail: `${listing.sku || listing.title}: DeckLedger shows ${internalQty}, ${accountLabel} shows ${ext.quantity}.`,
      });
    }
    if (listing.inventory) {
      const available = Math.max(
        0,
        Math.floor(Number(listing.inventory.quantity ?? 0)) -
          Math.floor(Number(listing.inventory.reserved_quantity ?? 0))
      );
      if (available !== internalQty) {
        quantityMismatches.push({
          id: `qty-inv:${listing.id}`,
          listingIds: [listing.id],
          externalId: ext?.externalId ?? null,
          title: "Inventory quantity mismatch",
          detail: `${listing.sku || listing.title}: listing quantity ${internalQty} differs from available inventory ${available}.`,
        });
      } else if (externalChecked && !ext) {
        // Already counted as missing external; no duplicate qty noise.
      }
    }
  }

  // 6. Manual review: same item/account with distinct external listings.
  const manualReview: ReconciliationFinding[] =
    plan.distinctExternalDuplicates.map((group) => ({
      id: `review:${group.connectionId}:${group.inventoryItemId}`,
      listingIds: group.listingIds,
      externalId: group.externalListingIds.join(", "),
      title: "Multiple active external listings for one inventory item",
      detail: `Review whether these ${group.listingIds.length} listings on ${accountLabel} are intentionally separate. They were not merged automatically.`,
    }));
  for (const listing of open) {
    if ((listing.status || "").toLowerCase() !== "active") continue;
    if (pointersForInternal(listing).length === 0) {
      manualReview.push({
        id: `review-noext:${listing.id}`,
        listingIds: [listing.id],
        externalId: null,
        title: "Active listing has no external ID",
        detail: `${listing.sku || listing.title} is marked active but has no verified external listing ID.`,
      });
    }
  }

  return {
    ok: !externalError,
    connectionId,
    provider,
    accountLabel,
    checkedAt,
    externalChecked,
    error: externalError,
    summary: {
      internalListings: open.length,
      externalListings: externalListings.length,
      duplicateInternalReferences: duplicateInternalReferences.length,
      missingExternalListings: missingExternalListings.length,
      incorrectInventoryMappings: incorrectInventoryMappings.length,
      unlinkedMarketplaceProducts: unlinkedMarketplaceProducts.length,
      quantityMismatches: quantityMismatches.length,
      manualReview: manualReview.length,
    },
    duplicateInternalReferences,
    missingExternalListings,
    incorrectInventoryMappings,
    unlinkedMarketplaceProducts,
    quantityMismatches,
    manualReview,
  };
}

async function fetchExternalListingsForConnection(
  supabase: SupabaseClient,
  businessId: string,
  connection: MarketplaceConnectionRecord
): Promise<{
  ok: boolean;
  listings: ExternalListingForReconciliation[];
  error?: string;
}> {
  const provider = (connection.provider || "").toLowerCase();
  if (provider === "shopify") {
    const ctx = await getValidShopifyConnection(supabase, businessId, connection.id);
    if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken) {
      return { ok: false, listings: [], error: ctx.error || "Shopify is not connected." };
    }
    const res = await fetchShopifyProducts(ctx.shopDomain, ctx.accessToken, 250);
    if (!res.ok || !res.data) {
      return {
        ok: false,
        listings: [],
        error: res.error?.message || "Could not load Shopify products.",
      };
    }
    const listings: ExternalListingForReconciliation[] = [];
    for (const product of res.data) {
      const variants =
        (product.variants?.nodes ?? []).length > 0
          ? product.variants.nodes
          : [null];
      for (const variant of variants) {
        listings.push({
          connectionId: connection.id,
          provider: "shopify",
          externalId: product.id,
          productId: product.id,
          variantId: variant?.id ?? null,
          sku: variant?.sku ?? null,
          title: product.title,
          status: product.status ?? null,
          quantity: Math.max(0, Math.floor(Number(variant?.inventoryQuantity ?? product.totalInventory ?? 0))),
          price: variant?.price !== undefined ? Number(variant.price) : null,
          currency: connection.currency ?? null,
          url: product.handle
            ? `https://${ctx.shopDomain}/products/${product.handle}`
            : null,
        });
      }
    }
    return { ok: true, listings };
  }

  if (provider === "ebay") {
    const token = await getValidEbayAccessToken(supabase, businessId, connection.id);
    if (!token.ok || !token.accessToken) {
      return { ok: false, listings: [], error: token.error || "eBay is not connected." };
    }
    const accessToken = token.accessToken;
    const mp = getEbayMarketplaceInfo(connection.region);

    // getOffers requires a SKU, so list the seller's inventory items first.
    type EbayInventoryItemRecord = {
      sku?: string;
      product?: { title?: string };
      availability?: {
        shipToLocationAvailability?: { quantity?: number };
      };
    };
    const inventoryItems: EbayInventoryItemRecord[] = [];
    for (let page = 0; page < 10; page += 1) {
      const itemsRes = await ebayApiRequest<{
        inventoryItems?: EbayInventoryItemRecord[];
      }>(
        `/sell/inventory/v1/inventory_item?limit=200&offset=${page}`,
        {
          method: "GET",
          accessToken,
          marketplaceId: mp.marketplaceId,
        }
      );
      if (!itemsRes.ok) {
        return {
          ok: false,
          listings: [],
          error:
            itemsRes.error?.message || "Could not load eBay inventory items.",
        };
      }
      const pageItems = itemsRes.data?.inventoryItems ?? [];
      inventoryItems.push(...pageItems);
      if (pageItems.length < 200) break;
    }

    const skus = Array.from(
      new Set(
        inventoryItems
          .map((item) => (item.sku || "").trim())
          .filter(Boolean)
      )
    );
    const titleBySku = new Map<string, string>();
    for (const item of inventoryItems) {
      const sku = (item.sku || "").trim();
      if (sku && item.product?.title) titleBySku.set(sku, item.product.title);
    }

    const listings: ExternalListingForReconciliation[] = [];
    let offerError: string | null = null;
    const BATCH_SIZE = 8;
    for (let i = 0; i < skus.length && !offerError; i += BATCH_SIZE) {
      const batch = skus.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map(async (sku) => {
          const qs = new URLSearchParams({
            sku,
            limit: "100",
            offset: "0",
          });
          const offersRes = await ebayApiRequest<{
            offers?: Array<Record<string, unknown>>;
          }>(`/sell/inventory/v1/offer?${qs.toString()}`, {
            method: "GET",
            accessToken,
            marketplaceId: mp.marketplaceId,
          });
          return { sku, offersRes };
        })
      );
      for (const { sku, offersRes } of results) {
        if (!offersRes.ok) {
          offerError =
            offersRes.error?.message ||
            `Could not load eBay offers for SKU ${sku}.`;
          break;
        }
        for (const offer of offersRes.data?.offers ?? []) {
          const listing = (offer.listing ?? {}) as Record<string, unknown>;
          const pricing = (offer.pricingSummary ?? {}) as Record<string, unknown>;
          const price =
            (pricing.price as Record<string, unknown> | undefined) ??
            ((offer.price ?? {}) as Record<string, unknown>);
          const listingId =
            typeof listing.listingId === "string" ? listing.listingId : null;
          const offerId =
            typeof offer.offerId === "string" ? offer.offerId : null;
          const status =
            (typeof listing.listingStatus === "string" &&
              listing.listingStatus) ||
            (typeof offer.status === "string" ? offer.status : null) ||
            (listingId ? "PUBLISHED" : "UNPUBLISHED");
          listings.push({
            connectionId: connection.id,
            provider: "ebay",
            externalId: listingId || offerId || "",
            offerId,
            sku: typeof offer.sku === "string" ? offer.sku : sku,
            title:
              (typeof listing.listingTitle === "string" &&
                listing.listingTitle) ||
              titleBySku.get(sku) ||
              String(offer.sku ?? sku ?? "eBay offer"),
            status,
            quantity: Math.max(
              0,
              Math.floor(Number(offer.availableQuantity ?? 0))
            ),
            price: price.value !== undefined ? Number(price.value) : null,
            currency:
              typeof price.currency === "string" ? price.currency : null,
            url: listingId
              ? `https://www.ebay.${connection.region === "CA" ? "ca" : "com"}/itm/${listingId}`
              : null,
          });
        }
      }
    }
    if (offerError) {
      return { ok: false, listings: [], error: offerError };
    }
    return { ok: true, listings };
  }

  return {
    ok: false,
    listings: [],
    error: `Live listing reconciliation is not supported for ${connection.provider}.`,
  };
}

export async function runListingReconciliation(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string
): Promise<ListingReconciliationReport> {
  const { data: conn } = await supabase
    .from("marketplace_connections")
    .select("*")
    .eq("id", connectionId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (!conn) {
    return buildListingReconciliationReport({
      connectionId,
      provider: "unknown",
      accountLabel: "Unknown account",
      internalListings: [],
      externalListings: [],
      externalChecked: false,
      externalError: "Marketplace connection not found.",
    });
  }
  const connection = conn as MarketplaceConnectionRecord;

  const { data: rows } = await supabase
    .from("marketplace_listings")
    .select(
      "id, connection_id, inventory_item_id, sku, title, external_listing_id, external_product_id, external_variant_id, external_offer_id, status, quantity, listing_price, last_synced_at, last_error, metadata, inventory:inventory_items(id, sku, card_name, quantity, reserved_quantity, archived_at, merged_into_item_id)"
    )
    .eq("business_id", businessId)
    .eq("connection_id", connectionId)
    .neq("status", "ended")
    .limit(1000);

  const internalListings: InternalListingForReconciliation[] = (rows ?? []).map(
    (row) => {
      const rawInv = (row as Record<string, unknown>).inventory;
      const inv = Array.isArray(rawInv) ? rawInv[0] ?? null : rawInv ?? null;
      return {
        id: String(row.id),
        connection_id: String(row.connection_id),
        inventory_item_id: String(row.inventory_item_id),
        sku: String(row.sku ?? ""),
        title: String(row.title ?? ""),
        external_listing_id: (row.external_listing_id as string | null) ?? null,
        external_product_id: (row.external_product_id as string | null) ?? null,
        external_variant_id: (row.external_variant_id as string | null) ?? null,
        external_offer_id: (row.external_offer_id as string | null) ?? null,
        status: (row.status as string | null) ?? null,
        quantity:
          row.quantity !== null && row.quantity !== undefined
            ? Number(row.quantity)
            : null,
        listing_price:
          row.listing_price !== null && row.listing_price !== undefined
            ? Number(row.listing_price)
            : null,
        last_synced_at: (row.last_synced_at as string | null) ?? null,
        last_error: (row.last_error as string | null) ?? null,
        metadata:
          row.metadata && typeof row.metadata === "object"
            ? (row.metadata as Record<string, unknown>)
            : null,
        inventory: inv
          ? {
              id: String((inv as Record<string, unknown>).id),
              sku: String((inv as Record<string, unknown>).sku ?? ""),
              card_name: String((inv as Record<string, unknown>).card_name ?? ""),
              quantity: Number((inv as Record<string, unknown>).quantity ?? 0),
              reserved_quantity: Number(
                (inv as Record<string, unknown>).reserved_quantity ?? 0
              ),
              archived_at:
                ((inv as Record<string, unknown>).archived_at as string | null) ??
                null,
              merged_into_item_id:
                ((inv as Record<string, unknown>).merged_into_item_id as
                  | string
                  | null) ?? null,
            }
          : null,
      };
    }
  );

  let externalResult: {
    ok: boolean;
    listings: ExternalListingForReconciliation[];
    error?: string;
  };
  try {
    externalResult = await fetchExternalListingsForConnection(
      supabase,
      businessId,
      connection
    );
  } catch (err) {
    externalResult = {
      ok: false,
      listings: [],
      error:
        err instanceof Error
          ? err.message
          : "Could not load external marketplace listings.",
    };
  }

  const accountLabel =
    connection.account_identifier ||
    connection.shop_domain ||
    `${connection.provider} (${connection.region || "US"})`;

  return buildListingReconciliationReport({
    connectionId: connection.id,
    provider: connection.provider,
    accountLabel,
    internalListings,
    externalListings: externalResult.listings,
    externalChecked: externalResult.ok,
    externalError: externalResult.ok ? undefined : externalResult.error,
  });
}
