import type { SupabaseClient } from "@supabase/supabase-js";
import { getValidShopifyConnection } from "@/lib/marketplaces/shopify-workflows";
import { archiveShopifyProduct } from "@/lib/marketplaces/shopify-api";
import { withdrawSingleEbayListingRow } from "@/lib/marketplaces/ebay-workflows";
import {
  processInventorySyncQueue,
  type InventorySyncQueueSummary,
} from "@/lib/inventory/sync-worker";
import { queueInventorySyncForItem } from "@/lib/inventory/stock";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

interface DuplicateListingRow {
  id: string;
  business_id: string;
  connection_id: string;
  inventory_item_id: string;
  status: string | null;
  quantity: number | null;
  external_listing_id: string | null;
  external_product_id: string | null;
  external_variant_id: string | null;
  external_offer_id: string | null;
  metadata: Record<string, unknown> | null;
}

export interface ResolveDuplicateListingsResult {
  ok: boolean;
  keptListingId?: string;
  archivedListingIds: string[];
  externalActions: Array<{
    listingId: string;
    action: "archived_shopify_product" | "withdrawn_ebay_offer" | "local_only";
    externalId: string | null;
  }>;
  sync?: InventorySyncQueueSummary | null;
  error?: string;
  failedListingId?: string;
}

function isShopifyProductGid(value: string | null | undefined): value is string {
  return typeof value === "string" && value.startsWith("gid://shopify/Product/");
}

/**
 * Resolves duplicate active marketplace listings for one inventory item and
 * connected account. The unwanted listings are archived on the marketplace
 * first (Shopify product archive or eBay offer withdrawal) and only then are
 * the local rows marked ended. The kept listing is synchronized from shared
 * inventory. Physical inventory quantity is never changed here.
 */
export async function resolveDuplicateMarketplaceListings(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connectionId: string;
    inventoryItemId: string;
    keepListingId: string;
    archiveListingIds: string[];
  }
): Promise<ResolveDuplicateListingsResult> {
  const archiveIds = Array.from(
    new Set(params.archiveListingIds.filter((id) => id && id !== params.keepListingId))
  );
  if (archiveIds.length === 0) {
    return {
      ok: false,
      archivedListingIds: [],
      externalActions: [],
      error: "Choose at least one unwanted duplicate listing to archive.",
    };
  }

  const { data: connection } = await supabase
    .from("marketplace_connections")
    .select("*")
    .eq("id", params.connectionId)
    .eq("business_id", params.businessId)
    .maybeSingle();
  if (!connection) {
    return {
      ok: false,
      archivedListingIds: [],
      externalActions: [],
      error: "Marketplace account not found.",
    };
  }

  const { data: rows, error: rowsErr } = await supabase
    .from("marketplace_listings")
    .select(
      "id, business_id, connection_id, inventory_item_id, status, quantity, external_listing_id, external_product_id, external_variant_id, external_offer_id, metadata"
    )
    .eq("business_id", params.businessId)
    .eq("connection_id", params.connectionId)
    .eq("inventory_item_id", params.inventoryItemId)
    .in("id", [params.keepListingId, ...archiveIds])
    .neq("status", "ended");
  if (rowsErr) {
    return {
      ok: false,
      archivedListingIds: [],
      externalActions: [],
      error: rowsErr.message,
    };
  }

  const listings = (rows ?? []) as DuplicateListingRow[];
  const keep = listings.find((row) => row.id === params.keepListingId);
  if (!keep) {
    return {
      ok: false,
      archivedListingIds: [],
      externalActions: [],
      error: "The listing to keep was not found or is already ended.",
    };
  }
  if (listings.length !== archiveIds.length + 1) {
    return {
      ok: false,
      archivedListingIds: [],
      externalActions: [],
      error:
        "One or more duplicate listings no longer exist for this inventory item and account. Refresh and try again.",
    };
  }

  const provider = (connection.provider || "").toLowerCase();
  const archivedListingIds: string[] = [];
  const externalActions: ResolveDuplicateListingsResult["externalActions"] = [];

  for (const archiveId of archiveIds) {
    const row = listings.find((item) => item.id === archiveId);
    if (!row) continue;

    const productId = isShopifyProductGid(row.external_product_id)
      ? row.external_product_id
      : isShopifyProductGid(row.external_listing_id)
        ? row.external_listing_id
        : null;
    const offerId =
      typeof row.external_offer_id === "string" && row.external_offer_id.trim()
        ? row.external_offer_id.trim()
        : null;
    const hasAnyExternalPointer = Boolean(
      productId ||
        row.external_listing_id ||
        row.external_product_id ||
        row.external_offer_id ||
        row.external_variant_id
    );

    let action: ResolveDuplicateListingsResult["externalActions"][number] | null =
      null;

    if (provider === "shopify" && productId) {
      const ctx = await getValidShopifyConnection(
        supabase,
        params.businessId,
        params.connectionId
      );
      if (!ctx.ok || !ctx.shopDomain || !ctx.accessToken) {
        return {
          ok: false,
          keptListingId: keep.id,
          archivedListingIds,
          externalActions,
          failedListingId: row.id,
          error:
            ctx.error ||
            "Shopify is not connected. Reconnect Shopify before archiving the duplicate listing.",
        };
      }
      const archived = await archiveShopifyProduct(
        ctx.shopDomain,
        ctx.accessToken,
        productId
      );
      if (!archived.ok || !archived.data) {
        return {
          ok: false,
          keptListingId: keep.id,
          archivedListingIds,
          externalActions,
          failedListingId: row.id,
          error:
            archived.error?.message ||
            "Shopify did not confirm the duplicate product archive. The listing was left unchanged.",
        };
      }
      action = {
        listingId: row.id,
        action: "archived_shopify_product",
        externalId: productId,
      };
    } else if (provider === "ebay" && offerId) {
      const marketplaceId =
        (row.metadata as Record<string, unknown> | null)?.marketplaceId &&
        typeof (row.metadata as Record<string, unknown>).marketplaceId === "string"
          ? ((row.metadata as Record<string, unknown>).marketplaceId as string)
          : null;
      const withdrawn = await withdrawSingleEbayListingRow(supabase, {
        businessId: params.businessId,
        connection: connection as MarketplaceConnectionRecord,
        offerId,
        marketplaceId:
          marketplaceId ||
          (connection as { region?: string | null }).region ||
          null,
      });
      if (!withdrawn.ok) {
        return {
          ok: false,
          keptListingId: keep.id,
          archivedListingIds,
          externalActions,
          failedListingId: row.id,
          error:
            withdrawn.error ||
            "eBay did not confirm the duplicate offer withdrawal. The listing was left unchanged.",
        };
      }
      action = {
        listingId: row.id,
        action: "withdrawn_ebay_offer",
        externalId: offerId,
      };
    } else if (hasAnyExternalPointer) {
      return {
        ok: false,
        keptListingId: keep.id,
        archivedListingIds,
        externalActions,
        failedListingId: row.id,
        error:
          "This marketplace does not support automatic removal for that listing. Archive or end it in the marketplace admin, then refresh.",
      };
    } else {
      action = {
        listingId: row.id,
        action: "local_only",
        externalId: null,
      };
    }

    const nowIso = new Date().toISOString();
    const prevMeta =
      row.metadata && typeof row.metadata === "object" ? row.metadata : {};
    const { error: patchErr } = await supabase
      .from("marketplace_listings")
      .update({
        status: "ended",
        ended_at: nowIso,
        quantity: 0,
        last_error: null,
        last_synced_at: nowIso,
        metadata: {
          ...prevMeta,
          reconciledDuplicateOf: keep.id,
          reconciledAt: nowIso,
          reconciliationNote:
            action.action === "local_only"
              ? "Unlinked duplicate local row archived during manual duplicate resolution."
              : "Marketplace confirmed the duplicate listing was archived before the local row was ended.",
          marketplaceArchiveAction: action.action,
          marketplaceArchiveExternalId: action.externalId,
        },
      })
      .eq("id", row.id)
      .eq("business_id", params.businessId);
    if (patchErr) {
      return {
        ok: false,
        keptListingId: keep.id,
        archivedListingIds,
        externalActions,
        failedListingId: row.id,
        error: `The marketplace action succeeded, but DeckLedger could not update the local listing row: ${patchErr.message}`,
      };
    }
    archivedListingIds.push(row.id);
    externalActions.push(action);
  }

  // Synchronize the remaining listing using shared inventory allocation.
  let sync: InventorySyncQueueSummary | null = null;
  try {
    await queueInventorySyncForItem(supabase, {
      businessId: params.businessId,
      inventoryItemId: params.inventoryItemId,
      mode: "manual",
      reason: "duplicate_listing_resolved",
    });
    sync = await processInventorySyncQueue(supabase, {
      businessId: params.businessId,
      limit: 10,
    });
  } catch (error) {
    sync = {
      processed: 0,
      completed: 0,
      failed: 1,
      retried: 0,
      errors: [
        error instanceof Error
          ? error.message
          : "Could not queue synchronization for the kept listing.",
      ],
    };
  }

  const nowIso = new Date().toISOString();
  try {
    await supabase
      .from("inventory_conflicts")
      .update({
        status: "resolved",
        resolved_at: nowIso,
        details: {
          resolution: `Duplicate listings resolved. Kept listing ${keep.id}; archived ${archivedListingIds.join(", ")}.`,
          keptListingId: keep.id,
          archivedListingIds,
        },
      })
      .eq("business_id", params.businessId)
      .eq("status", "open")
      .eq("conflict_type", "duplicate_listing")
      .eq("inventory_item_id", params.inventoryItemId);
  } catch {
    // Conflict cleanup is best effort.
  }

  return {
    ok: true,
    keptListingId: keep.id,
    archivedListingIds,
    externalActions,
    sync,
  };
}
