import type {
  MergeInventoryRecord,
  MergeMarketplaceListing,
} from "@/lib/inventory/merge";
import { getCardVariantKey } from "@/lib/inventory/merge";

/**
 * Detects suspicious duplicate marketplace listings.
 *
 * Cross-listing the same card on different marketplace connections (for
 * example one eBay and one Shopify listing) is valid and is never flagged.
 * Only same-connection duplication and shared external listing identities are
 * reported for review.
 */

export type MarketplaceDuplicateKind =
  | "shared_external_listing"
  | "same_connection_same_item"
  | "same_connection_same_card";

export interface MarketplaceDuplicateListingSnapshot {
  id: string;
  inventoryItemId: string;
  connectionId: string;
  inventorySku: string | null;
  title: string;
  sku: string | null;
  status: string | null;
  quantity: number;
  price: number | null;
  currency: string | null;
  externalListingId: string | null;
  productId: string | null;
  variantId: string | null;
  offerId: string | null;
  externalUrl: string | null;
  lastSyncedAt: string | null;
}

export interface MarketplaceDuplicateFinding {
  key: string;
  kind: MarketplaceDuplicateKind;
  severity: "warning" | "critical";
  title: string;
  detail: string;
  connectionId: string;
  provider: string | null;
  accountLabel: string | null;
  listingIds: string[];
  inventoryItemIds: string[];
  externalListingId: string | null;
  cardLabel: string | null;
  suggestedKeepListingId: string | null;
  listings: MarketplaceDuplicateListingSnapshot[];
}

export interface MarketplaceDuplicateInput {
  listings: ReadonlyArray<MergeMarketplaceListing>;
  records: readonly MergeInventoryRecord[];
}

function statusOf(listing: MergeMarketplaceListing): string {
  return (listing.status || "").toLowerCase();
}

function isActiveStatus(status: string): boolean {
  return status === "active";
}

function isEndedStatus(status: string): boolean {
  return status === "ended";
}

function connectionLabel(listing: MergeMarketplaceListing): string | null {
  return (
    listing.shop_domain ||
    listing.account_identifier ||
    (listing.provider ? `${listing.provider} connection` : null)
  );
}

function cardLabelFor(record: MergeInventoryRecord | undefined): string | null {
  if (!record) return null;
  return [
    record.card_name,
    record.set_name,
    record.card_number ? `#${record.card_number}` : null,
    record.finish,
    record.condition,
  ]
    .filter(
      (part) =>
        part !== null && part !== undefined && String(part).trim() !== ""
    )
    .join(" · ");
}

function clean(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function metadataString(
  listing: MergeMarketplaceListing,
  key: string
): string | null {
  const meta = listing.metadata;
  if (!meta || typeof meta !== "object") return null;
  return clean((meta as Record<string, unknown>)[key]);
}

function shopifyNumericId(value: string | null): string | null {
  if (!value) return null;
  const match = value.match(/(\d+)\s*$/);
  return match ? match[1] : null;
}

function buildExternalUrl(
  listing: MergeMarketplaceListing,
  productId: string | null,
  variantId: string | null
): string | null {
  const provider = (listing.provider || "").toLowerCase();
  const domain = clean(listing.shop_domain);
  if (provider === "shopify" && domain) {
    const handle = metadataString(listing, "shopifyHandle");
    if (handle) {
      return `https://${domain}/products/${encodeURIComponent(handle)}`;
    }
    const numeric = shopifyNumericId(productId || variantId);
    if (numeric) return `https://${domain}/admin/products/${numeric}`;
  }
  if (provider === "ebay") {
    const id = clean(listing.external_listing_id);
    if (id) return `https://www.ebay.com/itm/${encodeURIComponent(id)}`;
  }
  return null;
}

export function buildMarketplaceDuplicateSnapshot(
  listing: MergeMarketplaceListing,
  record?: MergeInventoryRecord
): MarketplaceDuplicateListingSnapshot {
  const productId =
    clean(listing.external_product_id) ||
    clean(metadataString(listing, "shopifyProductId")) ||
    clean(listing.external_listing_id);
  const variantId =
    clean(listing.external_variant_id) ||
    clean(metadataString(listing, "shopifyVariantId"));
  return {
    id: listing.id,
    inventoryItemId: listing.inventory_item_id,
    connectionId: listing.connection_id,
    inventorySku: record?.sku ?? null,
    title: listing.title || record?.card_name || "Marketplace listing",
    sku: listing.sku ?? null,
    status: listing.status ?? null,
    quantity: Math.max(0, Math.floor(Number(listing.quantity ?? 0) || 0)),
    price:
      listing.listing_price !== null && listing.listing_price !== undefined
        ? Number(listing.listing_price)
        : null,
    currency: listing.currency ?? record?.currency ?? null,
    externalListingId: clean(listing.external_listing_id),
    productId,
    variantId,
    offerId: clean(listing.external_offer_id),
    externalUrl: buildExternalUrl(listing, productId, variantId),
    lastSyncedAt: listing.last_synced_at ?? null,
  };
}

/**
 * A verified external listing identity on one account. Different variants of
 * the same product are treated as different identities and are never merged
 * by external-pointer matching.
 */
function externalIdentityKey(listing: MergeMarketplaceListing): string | null {
  const productId =
    clean(listing.external_product_id) ||
    clean(metadataString(listing, "shopifyProductId")) ||
    clean(listing.external_listing_id);
  const variantId =
    clean(listing.external_variant_id) ||
    clean(metadataString(listing, "shopifyVariantId"));
  const offerId = clean(listing.external_offer_id);
  if (productId) {
    return variantId ? `${productId}::${variantId}` : productId;
  }
  if (offerId) return `offer::${offerId}`;
  return null;
}

function snapshotCompleteness(snapshot: MarketplaceDuplicateListingSnapshot): number {
  let score = 0;
  if ((snapshot.status || "").toLowerCase() === "active") score += 100;
  if (snapshot.productId) score += 25;
  if (snapshot.variantId) score += 25;
  if (snapshot.externalUrl) score += 5;
  if (snapshot.lastSyncedAt) score += 5;
  return score;
}

function suggestedKeepListingId(
  snapshots: MarketplaceDuplicateListingSnapshot[]
): string | null {
  if (snapshots.length === 0) return null;
  return [...snapshots].sort((a, b) => {
    const scoreDiff = snapshotCompleteness(b) - snapshotCompleteness(a);
    if (scoreDiff !== 0) return scoreDiff;
    const aSynced = a.lastSyncedAt ? Date.parse(a.lastSyncedAt) : 0;
    const bSynced = b.lastSyncedAt ? Date.parse(b.lastSyncedAt) : 0;
    if (bSynced !== aSynced) return bSynced - aSynced;
    return a.id.localeCompare(b.id);
  })[0]!.id;
}

/**
 * Lists active duplicate listings for the same card on one marketplace
 * connection, plus listings that share one verified external listing identity.
 */
export function findMarketplaceDuplicateListings(
  input: MarketplaceDuplicateInput
): MarketplaceDuplicateFinding[] {
  const recordsById = new Map(
    input.records.map((record) => [record.id, record] as const)
  );
  const openListings = input.listings.filter(
    (listing) => !isEndedStatus(statusOf(listing))
  );
  const findings: MarketplaceDuplicateFinding[] = [];
  const seenKeys = new Set<string>();

  function addFinding(
    finding: Omit<MarketplaceDuplicateFinding, "listings" | "suggestedKeepListingId">,
    group: MergeMarketplaceListing[]
  ): void {
    const signature = `${finding.kind}:${finding.connectionId}:${group
      .map((l) => l.id)
      .sort()
      .join(",")}`;
    if (seenKeys.has(signature)) return;
    seenKeys.add(signature);
    const listings = group
      .map((item) =>
        buildMarketplaceDuplicateSnapshot(
          item,
          recordsById.get(item.inventory_item_id)
        )
      )
      .sort(
        (a, b) =>
          snapshotCompleteness(b) - snapshotCompleteness(a) ||
          a.title.localeCompare(b.title) ||
          a.id.localeCompare(b.id)
      );
    findings.push({
      ...finding,
      listings,
      suggestedKeepListingId: suggestedKeepListingId(listings),
    });
  }

  // 1. Several local listing rows point to the same verified external listing
  //    identity (product + variant, or offer) on the same connection.
  const byExternal = new Map<string, MergeMarketplaceListing[]>();
  for (const listing of openListings) {
    const identity = externalIdentityKey(listing);
    if (!identity) continue;
    const key = `${listing.connection_id}::${identity}`;
    const list = byExternal.get(key) ?? [];
    list.push(listing);
    byExternal.set(key, list);
  }
  for (const [key, group] of byExternal) {
    if (group.length < 2) continue;
    const first = group[0];
    const provider = first.provider ?? null;
    const account = connectionLabel(first);
    const externalId =
      group
        .map((l) => clean(l.external_product_id) || clean(l.external_listing_id))
        .find(Boolean) ?? null;
    addFinding(
      {
        key: `external:${key}`,
        kind: "shared_external_listing",
        severity: "critical",
        title: "Multiple listings map to one marketplace listing",
        detail: `${group.length} local listings on ${
          account || provider || "the same connection"
        } point to external listing ${externalId ?? "the same record"}. End or unlink the extra mappings.`,
        connectionId: first.connection_id,
        provider,
        accountLabel: account,
        listingIds: group.map((listing) => listing.id),
        inventoryItemIds: Array.from(
          new Set(group.map((listing) => listing.inventory_item_id))
        ),
        externalListingId: externalId,
        cardLabel: cardLabelFor(recordsById.get(first.inventory_item_id)),
      },
      group
    );
  }

  // 2. More than one active listing on the same connection for one inventory
  //    record. Groups that share one external identity are already reported
  //    by rule 1, so only distinct or missing external IDs are reported here.
  const byItemConnection = new Map<string, MergeMarketplaceListing[]>();
  for (const listing of openListings) {
    if (!isActiveStatus(statusOf(listing))) continue;
    const key = `${listing.connection_id}::${listing.inventory_item_id}`;
    const list = byItemConnection.get(key) ?? [];
    list.push(listing);
    byItemConnection.set(key, list);
  }
  for (const [key, group] of byItemConnection) {
    if (group.length < 2) continue;
    const externalIds = new Set(
      group.map((listing) => externalIdentityKey(listing)).filter(Boolean)
    );
    if (externalIds.size === 1) continue;
    const first = group[0];
    const provider = first.provider ?? null;
    const account = connectionLabel(first);
    addFinding(
      {
        key: `item:${key}`,
        kind: "same_connection_same_item",
        severity: "critical",
        title: "Duplicate active listings on one marketplace",
        detail: `${group.length} active listings on ${
          account || provider || "the same connection"
        } are linked to the same inventory record. Choose one listing to keep and archive the extras.`,
        connectionId: first.connection_id,
        provider,
        accountLabel: account,
        listingIds: group.map((listing) => listing.id),
        inventoryItemIds: [first.inventory_item_id],
        externalListingId: null,
        cardLabel: cardLabelFor(recordsById.get(first.inventory_item_id)),
      },
      group
    );
  }

  // 3. The same verified card is listed on one connection from two or more
  //    separate inventory records. This may be accidental duplicate products.
  const byCardConnection = new Map<string, MergeMarketplaceListing[]>();
  for (const listing of openListings) {
    if (!isActiveStatus(statusOf(listing))) continue;
    const record = recordsById.get(listing.inventory_item_id);
    if (!record) continue;
    const variantKey = getCardVariantKey(record);
    if (!variantKey) continue;
    const key = `${listing.connection_id}::${variantKey}`;
    const list = byCardConnection.get(key) ?? [];
    list.push(listing);
    byCardConnection.set(key, list);
  }
  for (const [key, group] of byCardConnection) {
    const itemIds = Array.from(
      new Set(group.map((listing) => listing.inventory_item_id))
    );
    if (itemIds.length < 2) continue;
    const first = group[0];
    const provider = first.provider ?? null;
    const account = connectionLabel(first);
    addFinding(
      {
        key: `card:${key}`,
        kind: "same_connection_same_card",
        severity: "warning",
        title: "Same card listed more than once on one marketplace",
        detail: `${group.length} active listings on ${
          account || provider || "the same connection"
        } for the same card across ${itemIds.length} inventory records. Check for duplicate marketplace listings before combining records.`,
        connectionId: first.connection_id,
        provider,
        accountLabel: account,
        listingIds: group.map((listing) => listing.id),
        inventoryItemIds: itemIds,
        externalListingId: null,
        cardLabel: cardLabelFor(recordsById.get(first.inventory_item_id)),
      },
      group
    );
  }

  return findings.sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "critical" ? -1 : 1) ||
      a.title.localeCompare(b.title) ||
      a.key.localeCompare(b.key)
  );
}
