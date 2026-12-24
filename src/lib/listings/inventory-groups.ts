/**
 * Pure grouping helpers for the consolidated Listings view.
 *
 * Every inventory item is the grouping key. Marketplace listing rows are
 * attached to that inventory item as publications, never shown as separate
 * inventory rows. Multiple copies of the same card remain separate because
 * they have different inventory item IDs.
 */

import { classifyListingStatus } from "@/lib/listings/dashboard";

export type InventoryGroupTab =
  | "all"
  | "active"
  | "draft"
  | "sold_out"
  | "syncing"
  | "needs_attention";

export type InventoryPublicationStatus =
  | "active"
  | "draft"
  | "syncing"
  | "sync_failed"
  | "needs_attention"
  | "ended";

export type InventoryGroupStatus =
  | "active"
  | "draft"
  | "sold_out"
  | "syncing"
  | "sync_failed"
  | "needs_attention"
  | "ended"
  | "unlisted";

export type InventoryAvailabilityStatus = "available" | "sold_out" | "out_of_stock";

export type MarketplaceAccountStatus =
  | "active"
  | "syncing"
  | "needs_attention"
  | "draft"
  | "ended";

export interface MarketplaceAccountGroup {
  /** Unique account key (connectionId when present, otherwise provider fallback). */
  accountKey: string;
  connectionId: string | null;
  provider: string | null;
  /** Account/store label (e.g. "my-store.myshopify.com", "seller_us", or provider name). */
  accountName: string | null;
  /** Compact display label: shows provider name, or "Provider: Account" when multiple accounts share one provider. */
  displayLabel: string;
  status: MarketplaceAccountStatus;
  publications: InventoryPublication[];
  primaryPublication: InventoryPublication;
  listingCount: number;
  activeCount: number;
  draftCount: number;
  hasSyncFailure: boolean;
  isSyncing: boolean;
  hasError: boolean;
  hasDuplicateListings: boolean;
  latestError: string | null;
  latestSyncedAt: string | null;
}

export interface InventoryItemSnapshot {
  id: string;
  sku?: string | null;
  card_name: string;
  game_slug?: string | null;
  set_name?: string | null;
  set_code?: string | null;
  card_number?: string | null;
  condition?: string | null;
  rarity?: string | null;
  finish?: string | null;
  printing?: string | null;
  language?: string | null;
  quantity?: number | string | null;
  reserved_quantity?: number | string | null;
  sold_quantity?: number | string | null;
  listing_status?: string | null;
  acquisition_cost?: number | string | null;
  estimated_market_value?: number | string | null;
  listing_price?: number | string | null;
  currency?: string | null;
  image_url?: string | null;
  archived_at?: string | null;
  merged_into_item_id?: string | null;
  created_at?: string | null;
  card_catalog?:
    | { image_url: string | null }
    | Array<{ image_url: string | null }>
    | null;
}

export interface InventoryListingSnapshot {
  id: string;
  connection_id?: string | null;
  inventory_item_id?: string | null;
  sku: string;
  title: string;
  listing_price: number | string | null;
  currency?: string | null;
  quantity: number | string | null;
  status: string | null | undefined;
  last_error?: string | null;
  last_synced_at?: string | null;
  external_listing_id?: string | null;
  external_offer_id?: string | null;
  external_product_id?: string | null;
  external_variant_id?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string | null;
  connection?:
    | {
        id?: string;
        provider?: string | null;
        region?: string | null;
        status?: string | null;
        account_identifier?: string | null;
        shop_domain?: string | null;
        settings?: Record<string, unknown> | null;
      }
    | Array<{
        id?: string;
        provider?: string | null;
        region?: string | null;
        status?: string | null;
        account_identifier?: string | null;
        shop_domain?: string | null;
        settings?: Record<string, unknown> | null;
      }>
    | null;
  inventory_item?: InventoryItemSnapshot | InventoryItemSnapshot[] | null;
}

export interface InventorySyncJobSnapshot {
  id: string;
  connection_id: string;
  listing_id: string;
  inventory_item_id: string;
  provider: string;
  action: "set_quantity" | "end_listing";
  target_quantity: number;
  status: "pending" | "processing" | "completed" | "failed";
  attempts?: number | null;
  last_error?: string | null;
  next_attempt_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface InventoryConflictSnapshot {
  id: string;
  inventory_item_id?: string | null;
  listing_id?: string | null;
  connection_id?: string | null;
  conflict_type: string;
  severity: "info" | "warning" | "critical" | string;
  status: "open" | "resolved" | "ignored" | string;
  details?: Record<string, unknown> | null;
  created_at?: string | null;
}

export interface InventoryNumbers {
  totalStock: number;
  reservedQuantity: number;
  soldQuantity: number;
  availableQuantity: number;
  onHandQuantity: number;
}

/**
 * Available quantity uses the existing schema meaning of `quantity` as on-hand
 * units. `totalStock` includes sold units so the stock identity still holds:
 * available = totalStock - reserved - sold.
 */
export function calculateInventoryNumbers(
  item: Pick<
    InventoryItemSnapshot,
    "quantity" | "reserved_quantity" | "sold_quantity"
  >
): InventoryNumbers {
  const onHand = Math.max(0, Number(item.quantity ?? 0) || 0);
  const reserved = Math.max(0, Number(item.reserved_quantity ?? 0) || 0);
  const sold = Math.max(0, Number(item.sold_quantity ?? 0) || 0);
  const totalStock = onHand + sold;
  const available = Math.max(0, totalStock - reserved - sold);
  return {
    totalStock,
    reservedQuantity: Math.min(reserved, totalStock),
    soldQuantity: sold,
    availableQuantity: available,
    onHandQuantity: onHand,
  };
}

export function getInventoryAvailabilityStatus(
  numbers: InventoryNumbers,
  listingStatus?: string | null
): InventoryAvailabilityStatus {
  if (numbers.availableQuantity > 0) return "available";
  if (numbers.soldQuantity > 0 || listingStatus === "sold_out") {
    return "sold_out";
  }
  return "out_of_stock";
}

export interface InventoryPublication {
  listing: InventoryListingSnapshot;
  listingId: string;
  connectionId: string | null;
  provider: string | null;
  statusKey: ReturnType<typeof classifyListingStatus>;
  publicationStatus: InventoryPublicationStatus;
  quantity: number;
  pendingSync: boolean;
  failedSync: boolean;
  syncError: string | null;
  hasOversellConflict: boolean;
}

export interface InventoryGroup {
  inventoryItemId: string;
  inventory: InventoryItemSnapshot;
  numbers: InventoryNumbers;
  availabilityStatus: InventoryAvailabilityStatus;
  publications: InventoryPublication[];
  /** Deduplicated by unique connected marketplace account (connection_id). Never merges different accounts or deletes individual listings. */
  accountGroups: MarketplaceAccountGroup[];
  primaryListing: InventoryListingSnapshot | null;
  activeListingCount: number;
  draftListingCount: number;
  uniqueAccountCount: number;
  status: InventoryGroupStatus;
  hasOversellRisk: boolean;
  hasOpenConflict: boolean;
  hasDuplicateListings: boolean;
  isSyncing: boolean;
  hasSyncFailure: boolean;
  openConflictTypes: string[];
  latestSyncedAt: string | null;
  searchText: string;
  newestTimestamp: number;
}

export interface BuildInventoryGroupsInput {
  inventoryItems: InventoryItemSnapshot[];
  listings: InventoryListingSnapshot[];
  syncJobs?: InventorySyncJobSnapshot[];
  conflicts?: InventoryConflictSnapshot[];
  /** Optional connection metadata fallback keyed by connection_id. */
  connections?: Array<{
    id: string;
    provider?: string | null;
    account_identifier?: string | null;
    shop_domain?: string | null;
  }>;
}

function unwrap<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

function normalizeListingStatus(status: string | null | undefined): string {
  return (status || "").toLowerCase();
}

const PROVIDER_LABELS: Record<string, string> = {
  ebay: "eBay",
  shopify: "Shopify",
  tcgplayer: "TCGplayer",
  whatnot: "Whatnot",
  mana_pool: "Mana Pool",
  misprint: "Misprint",
  cardmarket: "Cardmarket",
  square: "Square",
  wix: "Wix",
  woocommerce: "WooCommerce",
};

function formatProviderName(provider: string | null | undefined): string {
  if (!provider) return "Marketplace";
  return PROVIDER_LABELS[provider] ?? provider.replace(/_/g, " ");
}

function cleanAccountName(
  shopDomain?: string | null,
  accountIdentifier?: string | null
): string | null {
  const domain = (shopDomain || "").trim();
  if (domain) return domain.replace(/^https?:\/\//i, "").replace(/\.myshopify\.com$/i, "");
  const ident = (accountIdentifier || "").trim();
  return ident || null;
}

function publicationPriority(pub: InventoryPublication): number {
  if (pub.failedSync || pub.hasOversellConflict) return 6;
  if (pub.publicationStatus === "needs_attention") return 5;
  if (pub.publicationStatus === "syncing") return 4;
  if (pub.publicationStatus === "active") return 3;
  if (pub.publicationStatus === "draft") return 2;
  return 1;
}

function listingCompletenessRank(listing: InventoryListingSnapshot): number {
  const status = normalizeListingStatus(listing.status);
  let score = 0;
  if (status === "active") score += 100;
  else if (status === "draft" || status === "publishing") score += 40;
  else if (status === "error") score += 20;
  if (listing.external_product_id) score += 25;
  if (listing.external_variant_id) score += 25;
  const meta = (listing.metadata ?? {}) as Record<string, unknown>;
  if (
    typeof meta.shopifyInventoryItemId === "string" &&
    meta.shopifyInventoryItemId
  ) {
    score += 40;
  }
  if (listing.last_synced_at) score += 5;
  return score;
}

function pickCanonicalListing(
  rows: InventoryListingSnapshot[]
): InventoryListingSnapshot {
  return [...rows].sort((a, b) => {
    const rankDiff = listingCompletenessRank(b) - listingCompletenessRank(a);
    if (rankDiff !== 0) return rankDiff;
    const ta = a.last_synced_at ? Date.parse(a.last_synced_at) : 0;
    const tb = b.last_synced_at ? Date.parse(b.last_synced_at) : 0;
    if (tb !== ta) return tb - ta;
    const ca = a.created_at ? Date.parse(a.created_at) : 0;
    const cb = b.created_at ? Date.parse(b.created_at) : 0;
    if (cb !== ca) return cb - ca;
    return a.id.localeCompare(b.id);
  })[0];
}

/**
 * Collapses duplicate internal DB rows that point to the same verified external
 * listing on the same connected account, so counts/badges/panels show one
 * verified listing. Different accounts and different external listing IDs are
 * kept separate (legitimate multiple listings stay visible).
 */
function deduplicateItemListings(
  listings: readonly InventoryListingSnapshot[]
): InventoryListingSnapshot[] {
  const byAccount = new Map<string, InventoryListingSnapshot[]>();
  for (const listing of listings) {
    const conn = unwrap(listing.connection);
    const cid = listing.connection_id ?? conn?.id ?? null;
    const accountKey = cid
      ? `conn:${cid}`
      : `provider:${conn?.provider ?? "unknown"}`;
    const group = byAccount.get(accountKey) ?? [];
    group.push(listing);
    byAccount.set(accountKey, group);
  }

  const out: InventoryListingSnapshot[] = [];
  for (const [accountKey, accountListings] of byAccount) {
    const buckets = new Map<string, InventoryListingSnapshot[]>();
    for (const listing of accountListings) {
      const base =
        (listing.external_product_id || listing.external_listing_id || listing.external_offer_id || "")
          .trim();
      const key = base
        ? `${accountKey}::ext:${base}`
        : `${accountKey}::row:${listing.id}`;
      const bucket = buckets.get(key) ?? [];
      bucket.push(listing);
      buckets.set(key, bucket);
    }

    for (const [, bucket] of buckets) {
      if (bucket.length === 1) {
        out.push(bucket[0]);
        continue;
      }
      const variantIds = Array.from(
        new Set(
          bucket
            .map((l) => l.external_variant_id)
            .filter((v): v is string => Boolean(v))
        )
      );
      if (variantIds.length > 1) {
        // Same product with multiple real variants: preserve one row per variant.
        const byVariant = new Map<string, InventoryListingSnapshot[]>();
        for (const row of bucket) {
          const key = row.external_variant_id || variantIds[0];
          const list = byVariant.get(key) ?? [];
          list.push(row);
          byVariant.set(key, list);
        }
        for (const [, variantRows] of byVariant) {
          out.push(pickCanonicalListing(variantRows));
        }
      } else {
        out.push(pickCanonicalListing(bucket));
      }
    }
  }
  return out;
}

export function buildInventoryGroups(
  input: BuildInventoryGroupsInput
): InventoryGroup[] {
  const { inventoryItems, listings, syncJobs = [], conflicts = [] } = input;
  const connectionMeta = new Map<
    string,
    { provider: string | null; accountName: string | null }
  >();
  const providerConnectionIds = new Map<string, Set<string>>();

  for (const conn of input.connections ?? []) {
    if (!conn.id) continue;
    const provider = conn.provider ?? null;
    const accountName = cleanAccountName(conn.shop_domain, conn.account_identifier);
    connectionMeta.set(conn.id, { provider, accountName });
    if (provider) {
      const set = providerConnectionIds.get(provider) ?? new Set<string>();
      set.add(conn.id);
      providerConnectionIds.set(provider, set);
    }
  }

  // Also discover connections referenced by listings so multi-account detection works
  for (const listing of listings) {
    const conn = unwrap(listing.connection);
    const cid = listing.connection_id ?? conn?.id ?? null;
    const provider = conn?.provider ?? (cid ? connectionMeta.get(cid)?.provider ?? null : null);
    if (cid && !connectionMeta.has(cid)) {
      connectionMeta.set(cid, {
        provider,
        accountName: cleanAccountName(conn?.shop_domain, conn?.account_identifier),
      });
    }
    if (cid && provider) {
      const set = providerConnectionIds.get(provider) ?? new Set<string>();
      set.add(cid);
      providerConnectionIds.set(provider, set);
    }
  }

  const inventoryById = new Map<string, InventoryItemSnapshot>();
  for (const item of inventoryItems) {
    if (item.archived_at || item.merged_into_item_id) continue;
    inventoryById.set(item.id, item);
  }

  const listingsByItem = new Map<string, InventoryListingSnapshot[]>();
  for (const listing of listings) {
    const inv = unwrap(listing.inventory_item);
    const itemId = listing.inventory_item_id ?? inv?.id;
    if (!itemId) continue;
    if (inv && (inv.archived_at || inv.merged_into_item_id)) continue;
    if (!inventoryById.has(itemId) && inv) {
      inventoryById.set(itemId, inv);
    }
    const list = listingsByItem.get(itemId) ?? [];
    list.push(listing);
    listingsByItem.set(itemId, list);
  }

  const jobsByItem = new Map<string, InventorySyncJobSnapshot[]>();
  for (const job of syncJobs) {
    const list = jobsByItem.get(job.inventory_item_id) ?? [];
    list.push(job);
    jobsByItem.set(job.inventory_item_id, list);
  }

  const conflictsByItem = new Map<string, InventoryConflictSnapshot[]>();
  for (const conflict of conflicts) {
    if (conflict.status !== "open") continue;
    const key = conflict.inventory_item_id ?? `listing:${conflict.listing_id ?? ""}`;
    const list = conflictsByItem.get(key) ?? [];
    list.push(conflict);
    conflictsByItem.set(key, list);
  }

  const groups: InventoryGroup[] = [];

  for (const [itemId, inventory] of inventoryById) {
    const itemListings = listingsByItem.get(itemId) ?? [];
    const itemJobs = jobsByItem.get(itemId) ?? [];
    const openConflicts = conflictsByItem.get(itemId) ?? [];
    const numbers = calculateInventoryNumbers(inventory);
    const availabilityStatus = getInventoryAvailabilityStatus(
      numbers,
      inventory.listing_status
    );

    const jobsByListing = new Map<string, InventorySyncJobSnapshot[]>();
    for (const job of itemJobs) {
      const list = jobsByListing.get(job.listing_id) ?? [];
      list.push(job);
      jobsByListing.set(job.listing_id, list);
    }

    const activeConflictTypes = new Set(
      openConflicts.map((conflict) => conflict.conflict_type)
    );
    const oversellConflictListings = new Set(
      openConflicts
        .filter((conflict) => conflict.conflict_type === "oversell")
        .map((conflict) => conflict.listing_id)
        .filter((id): id is string => Boolean(id))
    );

    const displayListings = deduplicateItemListings(itemListings);

    const publications: InventoryPublication[] = displayListings.map((listing) => {
      const conn = unwrap(listing.connection);
      const cid = listing.connection_id ?? conn?.id ?? null;
      const provider =
        conn?.provider ??
        (cid ? connectionMeta.get(cid)?.provider ?? null : null);
      const listingJobs = jobsByListing.get(listing.id) ?? [];
      const pendingJob = listingJobs.some(
        (job) => job.status === "pending" || job.status === "processing"
      );
      const failedJob = listingJobs.find((job) => job.status === "failed");
      const statusKey = classifyListingStatus(listing.status, listing.last_error);
      const normalized = normalizeListingStatus(listing.status);
      const hasOversellConflict = oversellConflictListings.has(listing.id);

      let publicationStatus: InventoryPublicationStatus;
      if (failedJob) publicationStatus = "sync_failed";
      else if (pendingJob) publicationStatus = "syncing";
      else if (statusKey === "needs_attention") publicationStatus = "needs_attention";
      else if (statusKey === "active") publicationStatus = "active";
      else if (statusKey === "ended") publicationStatus = "ended";
      else publicationStatus = "draft";

      return {
        listing,
        listingId: listing.id,
        connectionId: cid,
        provider,
        statusKey,
        publicationStatus,
        quantity: Math.max(0, Number(listing.quantity ?? 0) || 0),
        pendingSync: pendingJob,
        failedSync: Boolean(failedJob),
        syncError:
          failedJob?.last_error ??
          (normalized !== "ended" ? listing.last_error ?? null : null),
        hasOversellConflict,
      };
    });

    // Group publications by unique marketplace connection_id (account ID).
    // Preserves multiple legitimate listings within one account without
    // rendering duplicate badges for the same store/account.
    const accountBuckets = new Map<string, InventoryPublication[]>();
    for (const pub of publications) {
      const accountKey = pub.connectionId
        ? `conn:${pub.connectionId}`
        : `provider:${pub.provider ?? "unknown"}`;
      const list = accountBuckets.get(accountKey) ?? [];
      list.push(pub);
      accountBuckets.set(accountKey, list);
    }

    const accountGroups: MarketplaceAccountGroup[] = [];
    for (const [accountKey, pubs] of accountBuckets) {
      const sortedPubs = [...pubs].sort((a, b) => {
        const diff = publicationPriority(b) - publicationPriority(a);
        if (diff !== 0) return diff;
        return (
          new Date(b.listing.created_at ?? 0).getTime() -
          new Date(a.listing.created_at ?? 0).getTime()
        );
      });
      const primary = sortedPubs[0];
      const conn = unwrap(primary.listing.connection);
      const cid = primary.connectionId;
      const provider = primary.provider;
      const meta = cid ? connectionMeta.get(cid) : undefined;
      const accountName =
        cleanAccountName(conn?.shop_domain, conn?.account_identifier) ??
        meta?.accountName ??
        null;
      const multiAccountsForProvider =
        provider ? (providerConnectionIds.get(provider)?.size ?? 0) > 1 : false;
      const providerLabel = formatProviderName(provider);
      const displayLabel =
        multiAccountsForProvider && accountName
          ? `${providerLabel}: ${accountName}`
          : providerLabel;

      const hasSyncFailure = pubs.some((p) => p.failedSync);
      const isSyncing = pubs.some((p) => p.pendingSync);
      const hasError = pubs.some(
        (p) =>
          p.failedSync ||
          p.hasOversellConflict ||
          p.publicationStatus === "needs_attention" ||
          p.publicationStatus === "sync_failed"
      );
      const activeCount = pubs.filter((p) => p.statusKey === "active").length;
      const draftCount = pubs.filter((p) => p.statusKey === "draft").length;
      const duplicateCandidates = pubs.filter((p) => {
        if (p.statusKey !== "active") return false;
        const meta = (p.listing.metadata ?? {}) as Record<string, unknown>;
        return meta.additionalListingConfirmed !== true;
      });
      const hasDuplicateListings = duplicateCandidates.length > 1;

      let accountStatus: MarketplaceAccountStatus;
      if (hasError || hasDuplicateListings) accountStatus = "needs_attention";
      else if (isSyncing) accountStatus = "syncing";
      else if (activeCount > 0) accountStatus = "active";
      else if (draftCount > 0) accountStatus = "draft";
      else accountStatus = "ended";

      const latestError =
        sortedPubs.find((p) => p.syncError)?.syncError ?? null;
      const latestSyncedAtForAccount =
        pubs
          .map((p) => p.listing.last_synced_at)
          .filter((v): v is string => Boolean(v))
          .sort()
          .pop() ?? null;

      accountGroups.push({
        accountKey,
        connectionId: cid,
        provider,
        accountName,
        displayLabel,
        status: accountStatus,
        publications: sortedPubs,
        primaryPublication: primary,
        listingCount: pubs.length,
        activeCount,
        draftCount,
        hasSyncFailure,
        isSyncing,
        hasError,
        hasDuplicateListings,
        latestError,
        latestSyncedAt: latestSyncedAtForAccount,
      });
    }

    accountGroups.sort((a, b) => {
      const rank = (s: MarketplaceAccountStatus) => {
        if (s === "needs_attention") return 4;
        if (s === "syncing") return 3;
        if (s === "active") return 2;
        if (s === "draft") return 1;
        return 0;
      };
      const diff = rank(b.status) - rank(a.status);
      if (diff !== 0) return diff;
      return a.displayLabel.localeCompare(b.displayLabel);
    });

    const activePublications = publications.filter(
      (pub) => pub.statusKey === "active"
    );
    const draftPublications = publications.filter(
      (pub) => pub.statusKey === "draft"
    );
    const anyPendingSync = publications.some((pub) => pub.pendingSync);
    const anyFailedSync = publications.some((pub) => pub.failedSync);
    const anyListingNeedsAttention = publications.some(
      (pub) => pub.publicationStatus === "needs_attention"
    );
    const hasDuplicateListings = accountGroups.some(
      (account) => account.hasDuplicateListings
    );
    const hasOversellConflict = activeConflictTypes.has("oversell");

    const hasQuantityMismatch = activePublications.some(
      (pub) => pub.quantity > numbers.availableQuantity
    );
    const hasOversellRisk =
      hasQuantityMismatch ||
      hasOversellConflict ||
      activePublications.some((pub) => pub.hasOversellConflict);

    let status: InventoryGroupStatus;
    if (hasOversellRisk || anyListingNeedsAttention || hasDuplicateListings) {
      status = "needs_attention";
    } else if (anyFailedSync || activeConflictTypes.has("sync_failure")) {
      status = "sync_failed";
    } else if (anyPendingSync) {
      status = "syncing";
    } else if (numbers.availableQuantity <= 0 && publications.length > 0) {
      status = "sold_out";
    } else if (activePublications.length > 0) {
      status = "active";
    } else if (draftPublications.length > 0) {
      status = "draft";
    } else if (publications.some((pub) => pub.statusKey === "ended")) {
      status = "ended";
    } else {
      status = "unlisted";
    }

    // Primary listing priority: has oversell/sync failure, then active, draft,
    // error, ended, newest.
    const sortedForPrimary = [...publications].sort((a, b) => {
      const score = (pub: InventoryPublication) => {
        if (pub.failedSync || pub.hasOversellConflict) return 5;
        if (pub.publicationStatus === "active") return 4;
        if (pub.publicationStatus === "needs_attention") return 3;
        if (pub.publicationStatus === "draft") return 2;
        if (pub.publicationStatus === "syncing") return 1;
        return 0;
      };
      const diff = score(b) - score(a);
      if (diff !== 0) return diff;
      return (
        new Date(b.listing.created_at ?? 0).getTime() -
        new Date(a.listing.created_at ?? 0).getTime()
      );
    });
    const primaryListing = sortedForPrimary[0]?.listing ?? null;

    const latestSyncedAt =
      publications
        .map((pub) => pub.listing.last_synced_at)
        .filter((value): value is string => Boolean(value))
        .sort()
        .pop() ?? null;

    const newestTimestamp = Math.max(
      new Date(inventory.created_at ?? 0).getTime() || 0,
      ...itemListings.map(
        (listing) => new Date(listing.created_at ?? 0).getTime() || 0
      )
    );

    const searchText = [
      inventory.card_name,
      inventory.set_name ?? "",
      inventory.card_number ?? "",
      inventory.set_code ?? "",
      inventory.sku ?? "",
      inventory.game_slug ?? "",
      ...accountGroups.flatMap((acc) => [
        acc.displayLabel,
        acc.accountName ?? "",
      ]),
      ...publications.flatMap((pub) => [
        pub.listing.title,
        pub.listing.sku,
        pub.provider ?? "",
        pub.listing.external_listing_id ?? "",
      ]),
    ]
      .join(" ")
      .toLowerCase();

    groups.push({
      inventoryItemId: itemId,
      inventory,
      numbers,
      availabilityStatus,
      publications,
      accountGroups,
      primaryListing,
      activeListingCount: activePublications.length,
      draftListingCount: draftPublications.length,
      uniqueAccountCount: accountGroups.length,
      status,
      hasOversellRisk,
      hasOpenConflict: openConflicts.length > 0,
      hasDuplicateListings,
      isSyncing: anyPendingSync,
      hasSyncFailure: anyFailedSync,
      openConflictTypes: Array.from(activeConflictTypes),
      latestSyncedAt,
      searchText,
      newestTimestamp,
    });
  }

  return groups;
}

export function matchesInventoryGroupTab(
  group: InventoryGroup,
  tab: InventoryGroupTab
): boolean {
  switch (tab) {
    case "all":
      return true;
    case "active":
      return group.activeListingCount > 0;
    case "draft":
      return group.status === "draft";
    case "sold_out":
      return group.availabilityStatus === "sold_out";
    case "syncing":
      return group.isSyncing;
    case "needs_attention":
      return (
        group.status === "needs_attention" ||
        group.status === "sync_failed" ||
        group.hasOversellRisk ||
        group.hasSyncFailure ||
        group.hasDuplicateListings
      );
  }
}

export function countInventoryGroupsByTab(
  groups: readonly InventoryGroup[]
): Record<InventoryGroupTab, number> {
  const counts: Record<InventoryGroupTab, number> = {
    all: groups.length,
    active: 0,
    draft: 0,
    sold_out: 0,
    syncing: 0,
    needs_attention: 0,
  };
  for (const group of groups) {
    if (group.activeListingCount > 0) counts.active += 1;
    if (group.status === "draft") counts.draft += 1;
    if (group.availabilityStatus === "sold_out") counts.sold_out += 1;
    if (group.isSyncing) counts.syncing += 1;
    if (
      group.status === "needs_attention" ||
      group.status === "sync_failed" ||
      group.hasOversellRisk ||
      group.hasSyncFailure
    ) {
      counts.needs_attention += 1;
    }
  }
  return counts;
}

export function getOversellWarningCount(
  groups: readonly InventoryGroup[]
): number {
  return groups.filter((group) => matchesInventoryGroupTab(group, "needs_attention")).length;
}

export interface ListingsSummaryMetrics {
  totalInventoryItems: number;
  totalListings: number;
  activeItems: number;
  activeListings: number;
  draftItems: number;
  soldOutItems: number;
  syncingItems: number;
  needsAttentionItems: number;
}

export function summarizeInventoryGroups(
  groups: readonly InventoryGroup[]
): ListingsSummaryMetrics {
  const tabCounts = countInventoryGroupsByTab(groups);
  let totalListings = 0;
  let activeListings = 0;
  for (const group of groups) {
    totalListings += group.publications.length;
    activeListings += group.activeListingCount;
  }
  return {
    totalInventoryItems: groups.length,
    totalListings,
    activeItems: tabCounts.active,
    activeListings,
    draftItems: tabCounts.draft,
    soldOutItems: tabCounts.sold_out,
    syncingItems: tabCounts.syncing,
    needsAttentionItems: tabCounts.needs_attention,
  };
}

export function countUniqueInventoryRows(
  groups: readonly InventoryGroup[]
): number {
  return new Set(groups.map((group) => group.inventoryItemId)).size;
}
