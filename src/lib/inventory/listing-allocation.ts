/**
 * Shared listing stock allocation.
 *
 * One inventory record can have active listings on several marketplace
 * accounts. Those listings must not each advertise the full available stock.
 * This planner splits available stock across active accounts and reserves zero
 * stock for duplicate active listings on the same account. It never treats
 * duplicate listings as extra inventory and never deletes a marketplace
 * listing; duplicates get a zero quantity until a user resolves them.
 */

export interface AllocatableListing {
  id: string;
  connection_id: string;
  inventory_item_id?: string | null;
  status?: string | null;
  quantity?: number | null;
  external_listing_id?: string | null;
  external_product_id?: string | null;
  external_variant_id?: string | null;
  external_offer_id?: string | null;
  last_synced_at?: string | null;
  created_at?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface ListingStockTarget {
  listingId: string;
  connectionId: string;
  inventoryItemId: string | null;
  targetQuantity: number;
  action: "set_quantity" | "end_listing";
  reason: string;
  isDuplicate: boolean;
  canonical: boolean;
}

function hasExternalIdentity(listing: AllocatableListing): boolean {
  return Boolean(
    (listing.external_product_id && listing.external_product_id.trim()) ||
      (listing.external_listing_id && listing.external_listing_id.trim()) ||
      (listing.external_offer_id && listing.external_offer_id.trim())
  );
}

function listingPriority(listing: AllocatableListing): number {
  let score = 0;
  if (hasExternalIdentity(listing)) score += 100;
  if (listing.external_variant_id) score += 20;
  if (listing.external_product_id) score += 20;
  if (typeof (listing.metadata ?? {}).shopifyInventoryItemId === "string") {
    score += 20;
  }
  return score;
}

function compareCanonicalFirst(
  a: AllocatableListing,
  b: AllocatableListing
): number {
  const scoreDiff = listingPriority(b) - listingPriority(a);
  if (scoreDiff !== 0) return scoreDiff;
  const aSynced = a.last_synced_at ? Date.parse(a.last_synced_at) : 0;
  const bSynced = b.last_synced_at ? Date.parse(b.last_synced_at) : 0;
  if (bSynced !== aSynced) return bSynced - aSynced;
  const aCreated = a.created_at ? Date.parse(a.created_at) : 0;
  const bCreated = b.created_at ? Date.parse(b.created_at) : 0;
  if (aCreated !== bCreated) return aCreated - bCreated;
  return a.id.localeCompare(b.id);
}

/**
 * Picks the canonical active listing for one marketplace account. The same
 * ordering is used by duplicate detection so the suggested listing to keep
 * matches the listing that receives stock.
 */
export function pickCanonicalListing<T extends AllocatableListing>(
  listings: readonly T[]
): T | null {
  if (listings.length === 0) return null;
  return [...listings].sort(compareCanonicalFirst)[0] ?? null;
}

/**
 * Allocates shared available stock across active listings.
 *
 * - Only active listings receive stock. Non-active rows are ignored.
 * - One canonical listing per connected account shares the available stock
 *   evenly. Any remainder goes to the first accounts in stable order.
 * - Extra active listings on the same account get quantity 0 and are flagged
 *   as duplicates. They are not ended or deleted automatically.
 * - When available stock is zero, canonical listings are ended (the existing
 *   sold-out behavior) and duplicate extras are zeroed.
 */
export function allocateSharedListingStock(params: {
  availableQuantity: number;
  listings: readonly AllocatableListing[];
  reason?: string;
}): ListingStockTarget[] {
  const available = Math.max(
    0,
    Math.floor(Number(params.availableQuantity) || 0)
  );
  const reason = params.reason ?? "shared_inventory_sync";
  const active = params.listings.filter(
    (listing) => (listing.status || "").toLowerCase() === "active"
  );
  if (active.length === 0) return [];

  const byConnection = new Map<string, AllocatableListing[]>();
  for (const listing of active) {
    const list = byConnection.get(listing.connection_id) ?? [];
    list.push(listing);
    byConnection.set(listing.connection_id, list);
  }

  const canonicalByConnection: AllocatableListing[] = [];
  const duplicateExtras: AllocatableListing[] = [];
  for (const group of byConnection.values()) {
    const sorted = [...group].sort(compareCanonicalFirst);
    if (sorted[0]) canonicalByConnection.push(sorted[0]);
    duplicateExtras.push(...sorted.slice(1));
  }

  canonicalByConnection.sort((a, b) => {
    if (a.connection_id !== b.connection_id) {
      return a.connection_id.localeCompare(b.connection_id);
    }
    return a.id.localeCompare(b.id);
  });

  const targets: ListingStockTarget[] = [];
  const shareCount = canonicalByConnection.length;
  const base = shareCount > 0 ? Math.floor(available / shareCount) : 0;
  const remainder = shareCount > 0 ? available % shareCount : 0;

  canonicalByConnection.forEach((listing, index) => {
    const quantity = available <= 0 ? 0 : base + (index < remainder ? 1 : 0);
    targets.push({
      listingId: listing.id,
      connectionId: listing.connection_id,
      inventoryItemId: listing.inventory_item_id ?? null,
      targetQuantity: quantity,
      action: available <= 0 ? "end_listing" : "set_quantity",
      reason: available <= 0 ? "inventory_sold_out" : reason,
      isDuplicate: false,
      canonical: true,
    });
  });

  for (const listing of duplicateExtras) {
    targets.push({
      listingId: listing.id,
      connectionId: listing.connection_id,
      inventoryItemId: listing.inventory_item_id ?? null,
      targetQuantity: 0,
      action: "set_quantity",
      reason: "duplicate_listing_stock_guard",
      isDuplicate: true,
      canonical: false,
    });
  }

  return targets.sort((a, b) => a.listingId.localeCompare(b.listingId));
}

export function isZeroQuantityAction(
  target: Pick<ListingStockTarget, "targetQuantity" | "action">
): boolean {
  return target.action === "end_listing" || target.targetQuantity <= 0;
}
