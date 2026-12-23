/**
 * Shared pure helpers for the standardized marketplace management page.
 * One row = one DeckLedger inventory item for one connected marketplace
 * account. Listings are grouped only by inventory_item_id, never by card
 * name or SKU.
 */

export interface ManagementInventoryItem {
  id: string;
  sku?: string | null;
  card_name: string;
  game_slug?: string | null;
  set_name?: string | null;
  card_number?: string | null;
  condition?: string | null;
  finish?: string | null;
  language?: string | null;
  quantity?: number | string | null;
  reserved_quantity?: number | string | null;
  sold_quantity?: number | string | null;
  listing_price?: number | string | null;
  estimated_market_value?: number | string | null;
  currency?: string | null;
  created_at?: string | null;
  image_url?: string | null;
  card_catalog?:
    | { image_url?: string | null }
    | Array<{ image_url?: string | null }>
    | null;
}

export interface ManagementListing {
  id: string;
  connection_id: string;
  inventory_item_id: string | null;
  sku?: string | null;
  title: string;
  listing_price: number | string | null;
  currency?: string | null;
  quantity: number | string | null;
  status: string | null;
  external_listing_id?: string | null;
  external_offer_id?: string | null;
  external_product_id?: string | null;
  external_variant_id?: string | null;
  last_synced_at?: string | null;
  last_error?: string | null;
  metadata?: Record<string, unknown> | null;
  inventory_item?: ManagementInventoryItem | ManagementInventoryItem[] | null;
}

export interface ManagementSyncJob {
  id: string;
  listing_id: string;
  inventory_item_id: string;
  connection_id?: string;
  action: "set_quantity" | "end_listing" | string;
  target_quantity?: number | null;
  status: "pending" | "processing" | "completed" | "failed" | string;
  attempts?: number | null;
  last_error?: string | null;
  next_attempt_at?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}

export interface ManagementSyncRun {
  id: string;
  job_type: string;
  status: string;
  attempts?: number | null;
  summary?: Record<string, unknown> | null;
  error_message?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  created_at?: string | null;
}

export interface ManagementConflict {
  id: string;
  inventory_item_id?: string | null;
  listing_id?: string | null;
  conflict_type: string;
  severity?: string;
  status?: string;
  details?: Record<string, unknown> | null;
  created_at?: string | null;
}

export type MarketplaceProductSyncStatus =
  | "synced"
  | "syncing"
  | "out_of_sync"
  | "failed"
  | "sold_out"
  | "draft"
  | "not_listed";

export interface MarketplaceProductGroup {
  inventoryItemId: string;
  inventory: ManagementInventoryItem;
  available: number;
  totalStock: number;
  reserved: number;
  sold: number;
  listings: ManagementListing[];
  activeListings: ManagementListing[];
  draftListings: ManagementListing[];
  primaryListing: ManagementListing | null;
  publishedQuantity: number;
  syncStatus: MarketplaceProductSyncStatus;
  publicationSummary:
    | "active"
    | "draft"
    | "error"
    | "ended"
    | "not_listed"
    | "mixed";
  hasDuplicateListings: boolean;
  hasError: boolean;
  hasOversellRisk: boolean;
  pendingJobs: ManagementSyncJob[];
  failedJobs: ManagementSyncJob[];
  lastSyncedAt: string | null;
  searchText: string;
  createdAt: string | null;
}

export interface MarketplaceManagementSummary {
  activeListings: number;
  outOfSync: number;
  soldOut: number;
  availableToPublish: number;
}

function unwrap<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

function numberValue(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function getManagementAvailable(item: ManagementInventoryItem): number {
  return Math.max(
    0,
    numberValue(item.quantity) - numberValue(item.reserved_quantity)
  );
}

function normalizeStatus(status: string | null | undefined): string {
  return (status || "").toLowerCase();
}

export function buildMarketplaceProductGroups(params: {
  inventoryItems: ManagementInventoryItem[];
  listings: ManagementListing[];
  syncJobs?: ManagementSyncJob[];
  conflicts?: ManagementConflict[];
}): MarketplaceProductGroup[] {
  const { inventoryItems, listings, syncJobs = [], conflicts = [] } = params;

  const inventoryById = new Map<string, ManagementInventoryItem>();
  for (const item of inventoryItems) inventoryById.set(item.id, item);
  for (const listing of listings) {
    const inv = unwrap(listing.inventory_item);
    if (inv && !inventoryById.has(inv.id)) inventoryById.set(inv.id, inv);
  }

  const listingsByInventory = new Map<string, ManagementListing[]>();
  for (const listing of listings) {
    if (!listing.inventory_item_id) continue;
    const list = listingsByInventory.get(listing.inventory_item_id) ?? [];
    list.push(listing);
    listingsByInventory.set(listing.inventory_item_id, list);
  }

  const jobsByInventory = new Map<string, ManagementSyncJob[]>();
  for (const job of syncJobs) {
    if (!job.inventory_item_id) continue;
    const list = jobsByInventory.get(job.inventory_item_id) ?? [];
    list.push(job);
    jobsByInventory.set(job.inventory_item_id, list);
  }

  const conflictsByInventory = new Map<string, ManagementConflict[]>();
  for (const conflict of conflicts) {
    if (conflict.status && conflict.status !== "open") continue;
    if (!conflict.inventory_item_id) continue;
    const list = conflictsByInventory.get(conflict.inventory_item_id) ?? [];
    list.push(conflict);
    conflictsByInventory.set(conflict.inventory_item_id, list);
  }

  const groups: MarketplaceProductGroup[] = [];

  for (const [inventoryItemId, inventory] of inventoryById) {
    const itemListings = listingsByInventory.get(inventoryItemId) ?? [];
    const itemJobs = jobsByInventory.get(inventoryItemId) ?? [];
    const itemConflicts = conflictsByInventory.get(inventoryItemId) ?? [];

    const quantity = Math.max(0, numberValue(inventory.quantity));
    const reserved = Math.max(0, numberValue(inventory.reserved_quantity));
    const sold = Math.max(0, numberValue(inventory.sold_quantity));
    const available = Math.max(0, quantity - reserved);
    const totalStock = quantity + sold;

    const activeListings = itemListings.filter(
      (l) => normalizeStatus(l.status) === "active"
    );
    const draftListings = itemListings.filter((l) => {
      const s = normalizeStatus(l.status);
      return s === "draft" || s === "publishing";
    });
    const errorListings = itemListings.filter((l) => {
      const s = normalizeStatus(l.status);
      return s === "error" || s === "failed";
    });
    const endedListings = itemListings.filter(
      (l) => normalizeStatus(l.status) === "ended"
    );

    const pendingJobs = itemJobs.filter(
      (j) => j.status === "pending" || j.status === "processing"
    );
    const failedJobs = itemJobs.filter((j) => j.status === "failed");
    const failedConflicts = itemConflicts.filter(
      (c) => c.conflict_type === "sync_failure" || c.conflict_type === "oversell"
    );

    const publishedQuantity = activeListings.reduce(
      (max, l) => Math.max(max, Math.max(0, numberValue(l.quantity))),
      0
    );

    const listingHasError =
      errorListings.length > 0 ||
      itemListings.some(
        (l) =>
          normalizeStatus(l.status) !== "ended" &&
          typeof l.last_error === "string" &&
          l.last_error.trim().length > 0
      );
    const hasError =
      listingHasError || failedJobs.length > 0 || failedConflicts.length > 0;

    const hasOversellRisk = activeListings.some(
      (l) => Math.max(0, numberValue(l.quantity)) > available
    );

    let syncStatus: MarketplaceProductSyncStatus;
    if (hasError) {
      syncStatus = "failed";
    } else if (pendingJobs.length > 0) {
      syncStatus = "syncing";
    } else if (itemListings.length === 0) {
      syncStatus = "not_listed";
    } else if (activeListings.length > 0) {
      if (available <= 0) {
        syncStatus = publishedQuantity > 0 ? "out_of_sync" : "sold_out";
      } else if (activeListings.some((l) => numberValue(l.quantity) !== available)) {
        syncStatus = "out_of_sync";
      } else {
        syncStatus = "synced";
      }
    } else if (draftListings.length > 0) {
      syncStatus = "draft";
    } else if (endedListings.length === itemListings.length) {
      syncStatus = "not_listed";
    } else {
      syncStatus = "out_of_sync";
    }

    let publicationSummary: MarketplaceProductGroup["publicationSummary"];
    if (itemListings.length === 0) publicationSummary = "not_listed";
    else if (activeListings.length > 0 && activeListings.length === itemListings.length)
      publicationSummary = "active";
    else if (activeListings.length > 0) publicationSummary = "mixed";
    else if (errorListings.length > 0) publicationSummary = "error";
    else if (draftListings.length > 0) publicationSummary = "draft";
    else if (endedListings.length > 0) publicationSummary = "ended";
    else publicationSummary = "not_listed";

    const sortedForPrimary = [...itemListings].sort((a, b) => {
      const rank = (listing: ManagementListing) => {
        const status = normalizeStatus(listing.status);
        if (status === "error" || status === "failed") return 5;
        if (status === "active") return 4;
        if (status === "draft" || status === "publishing") return 3;
        if (status === "ended") return 1;
        return 2;
      };
      return rank(b) - rank(a);
    });
    const primaryListing = sortedForPrimary[0] ?? null;

    const lastSyncedAt =
      itemListings
        .map((l) => l.last_synced_at)
        .filter((value): value is string => Boolean(value))
        .sort()
        .pop() ??
      itemJobs
        .map((j) => j.updated_at)
        .filter((value): value is string => Boolean(value))
        .sort()
        .pop() ??
      null;

    const searchText = [
      inventory.card_name,
      inventory.set_name ?? "",
      inventory.card_number ?? "",
      inventory.sku ?? "",
      inventory.game_slug ?? "",
      ...itemListings.flatMap((l) => [l.title, l.sku ?? ""]),
    ]
      .join(" ")
      .toLowerCase();

    groups.push({
      inventoryItemId,
      inventory,
      available,
      totalStock,
      reserved,
      sold,
      listings: itemListings,
      activeListings,
      draftListings,
      primaryListing,
      publishedQuantity,
      syncStatus,
      publicationSummary,
      hasDuplicateListings: itemListings.length > 1,
      hasError,
      hasOversellRisk,
      pendingJobs,
      failedJobs,
      lastSyncedAt,
      searchText,
      createdAt: inventory.created_at ?? null,
    });
  }

  return groups;
}

export function summarizeMarketplaceManagement(
  groups: readonly MarketplaceProductGroup[],
  listings: readonly ManagementListing[]
): MarketplaceManagementSummary {
  const activeListings = listings.filter(
    (listing) => normalizeStatus(listing.status) === "active"
  ).length;
  const outOfSync = groups.filter(
    (group) => group.syncStatus === "out_of_sync" || group.syncStatus === "failed"
  ).length;
  const soldOut = groups.filter(
    (group) =>
      group.available <= 0 &&
      (group.syncStatus === "sold_out" ||
        group.activeListings.length > 0 ||
        group.publishedQuantity > 0)
  ).length;
  const availableToPublish = groups.filter(
    (group) =>
      group.available > 0 &&
      !group.listings.some((listing) => {
        const status = normalizeStatus(listing.status);
        return status === "active" || status === "publishing" || status === "draft";
      })
  ).length;
  return { activeListings, outOfSync, soldOut, availableToPublish };
}

export function resolveManagementListingUrl(params: {
  provider: string;
  listing: ManagementListing;
  shopDomain?: string | null;
  region?: string | null;
}): string | null {
  const { provider, listing, shopDomain, region } = params;
  const externalListingId =
    listing.external_listing_id ||
    listing.external_offer_id ||
    listing.external_product_id ||
    null;
  switch (provider) {
    case "ebay": {
      if (!externalListingId) return null;
      const domain =
        region === "CA" ? "www.ebay.ca" : region === "GB" ? "www.ebay.co.uk" : "www.ebay.com";
      return `https://${domain}/itm/${encodeURIComponent(externalListingId)}`;
    }
    case "shopify": {
      const meta = listing.metadata ?? {};
      const handle =
        typeof meta.handle === "string"
          ? meta.handle
          : typeof meta.productHandle === "string"
            ? meta.productHandle
            : null;
      if (handle && shopDomain) {
        const domain = shopDomain.replace(/^https?:\/\//, "").replace(/\/$/, "");
        return `https://${domain}/products/${encodeURIComponent(handle)}`;
      }
      if (externalListingId && /^\d+$/.test(externalListingId) && shopDomain) {
        const domain = shopDomain.replace(/^https?:\/\//, "").replace(/\/$/, "");
        return `https://${domain}/admin/products/${externalListingId}`;
      }
      return null;
    }
    case "square": {
      return externalListingId
        ? `https://squareup.com/dashboard/items/library/${encodeURIComponent(externalListingId)}`
        : null;
    }
    case "whatnot": {
      return externalListingId
        ? `https://www.whatnot.com/listing/${encodeURIComponent(externalListingId)}`
        : null;
    }
    case "wix": {
      if (!externalListingId) return null;
      return shopDomain
        ? `https://${shopDomain.replace(/^https?:\/\//, "")}/product-page/${encodeURIComponent(externalListingId)}`
        : null;
    }
    case "woocommerce": {
      if (!externalListingId) return null;
      return shopDomain
        ? `https://${shopDomain.replace(/^https?:\/\//, "")}/?p=${encodeURIComponent(externalListingId)}`
        : null;
    }
    default:
      return null;
  }
}

export type ManagementActionId =
  | "view_listing"
  | "edit_listing"
  | "update_price"
  | "sync_inventory"
  | "end_listing"
  | "view_sync_error"
  | "retry_failed_action"
  | "publish_inventory";

export interface ManagementCapabilities {
  productListing?: boolean;
  inventorySynchronization?: boolean;
  orderRetrieval?: boolean;
  priceUpdates?: boolean;
  listingUpdates?: boolean;
  listingDeletion?: boolean;
  csvExportFallback?: boolean;
  authentication?: string;
}

export function getManagementActions(params: {
  capabilities?: ManagementCapabilities | null;
  group: MarketplaceProductGroup;
  connectionStatus?: string;
  hasViewableUrl?: boolean;
}): ManagementActionId[] {
  const { capabilities, group, connectionStatus, hasViewableUrl = false } = params;
  const caps = capabilities ?? {};
  const actions: ManagementActionId[] = [];
  const isConnected =
    connectionStatus === "connected" || connectionStatus === "csv_only";

  if (hasViewableUrl) actions.push("view_listing");

  const hasLiveListing = group.listings.some((listing) => {
    const status = normalizeStatus(listing.status);
    return status === "active" || status === "draft" || status === "error";
  });
  if (
    isConnected &&
    hasLiveListing &&
    (caps.listingUpdates !== false || caps.priceUpdates)
  ) {
    actions.push("edit_listing");
  }
  if (isConnected && group.activeListings.length > 0 && caps.priceUpdates) {
    actions.push("update_price");
  }
  if (
    isConnected &&
    caps.inventorySynchronization &&
    group.listings.some((listing) => normalizeStatus(listing.status) === "active")
  ) {
    actions.push("sync_inventory");
  }
  if (
    isConnected &&
    caps.listingDeletion &&
    group.activeListings.length > 0
  ) {
    actions.push("end_listing");
  }
  if (group.hasError || group.hasOversellRisk) {
    actions.push("view_sync_error");
    if (
      isConnected &&
      (caps.inventorySynchronization ||
        caps.listingUpdates ||
        caps.orderRetrieval)
    ) {
      actions.push("retry_failed_action");
    }
  }
  if (
    caps.productListing &&
    isConnected &&
    !group.listings.some((listing) =>
      ["active", "publishing", "draft", "error", "failed"].includes(
        normalizeStatus(listing.status)
      )
    )
  ) {
    actions.push("publish_inventory");
  }
  return actions;
}

export const MANAGEMENT_SYNC_STATUS_LABEL: Record<
  MarketplaceProductSyncStatus,
  string
> = {
  synced: "Synced",
  syncing: "Syncing",
  out_of_sync: "Out of Sync",
  failed: "Failed",
  sold_out: "Sold Out",
  draft: "Draft",
  not_listed: "Not listed",
};

export const MANAGEMENT_PUBLICATION_LABEL: Record<
  MarketplaceProductGroup["publicationSummary"],
  string
> = {
  active: "Active",
  draft: "Draft",
  error: "Needs Attention",
  ended: "Ended",
  not_listed: "Not listed",
  mixed: "Partially active",
};
