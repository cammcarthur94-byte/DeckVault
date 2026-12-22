/**
 * Listings dashboard status classification, summary metrics, cross-listing
 * rollup, action sets, and table column configuration.
 *
 * Status is derived from real marketplace publication records
 * (`marketplace_listings`), never from inventory readiness.
 */

export type ListingStatusKey =
  | "all"
  | "active"
  | "draft"
  | "needs_attention"
  | "ended";

export interface ListingStatusLike {
  id: string;
  status: string | null | undefined;
  last_error?: string | null;
  inventory_item_id?: string | null;
  listing_price: number | string | null | undefined;
  quantity: number | null | undefined;
  currency?: string | null;
}

export interface ListingStatusCounts {
  all: number;
  active: number;
  draft: number;
  needs_attention: number;
  ended: number;
}

export interface ListingValueSummary {
  total: number;
  currency: string | null;
  hasMixedCurrencies: boolean;
}

export type ListingActionId =
  | "view"
  | "edit"
  | "end"
  | "publish"
  | "fix"
  | "view_error"
  | "retry"
  | "relist";

export interface ListingActionDef {
  id: ListingActionId;
  label: string;
  primary: boolean;
}

/**
 * Classifies a marketplace listing record into one dashboard status.
 * Only a confirmed `active` publication counts as active. Records that
 * failed or carry a sync error need attention, and in-flight `publishing`
 * records stay in Drafts until the marketplace confirms them.
 */
export function classifyListingStatus(
  status: string | null | undefined,
  lastError?: string | null
): Exclude<ListingStatusKey, "all"> {
  const normalized = (status || "").toLowerCase();
  const hasError = Boolean(lastError && lastError.trim());

  if (normalized === "ended") return "ended";
  if (normalized === "error" || normalized === "failed") return "needs_attention";
  if (normalized === "active") return hasError ? "needs_attention" : "active";
  if (normalized === "draft" || normalized === "publishing") {
    return hasError ? "needs_attention" : "draft";
  }
  return hasError ? "needs_attention" : "draft";
}

export function countListingsByStatus(
  listings: readonly ListingStatusLike[]
): ListingStatusCounts {
  const counts: ListingStatusCounts = {
    all: listings.length,
    active: 0,
    draft: 0,
    needs_attention: 0,
    ended: 0,
  };
  for (const listing of listings) {
    const key = classifyListingStatus(listing.status, listing.last_error);
    counts[key] += 1;
  }
  return counts;
}

/**
 * Total value of confirmed active listings only. Draft, failed, and ended
 * records are never counted as listed value.
 */
export function summarizeActiveListingValue(
  listings: readonly ListingStatusLike[]
): ListingValueSummary {
  let total = 0;
  const currencies = new Set<string>();

  for (const listing of listings) {
    if (classifyListingStatus(listing.status, listing.last_error) !== "active") {
      continue;
    }
    const price = Number(listing.listing_price) || 0;
    const qty = Math.max(0, Number(listing.quantity) || 0);
    total += price * qty;
    if (listing.currency) currencies.add(listing.currency.toUpperCase());
  }

  const hasMixedCurrencies = currencies.size > 1;
  const currency =
    currencies.size === 1 ? Array.from(currencies)[0] : null;

  return {
    total: Number(total.toFixed(2)),
    currency,
    hasMixedCurrencies,
  };
}

export interface CrossListingPublication {
  listingId: string;
  connectionId: string | null;
  provider: string | null;
  status: string;
  statusKey: Exclude<ListingStatusKey, "all">;
  lastError: string | null;
}

export interface CrossListingSummary {
  inventoryItemId: string;
  publications: CrossListingPublication[];
  isFullyPublished: boolean;
  hasFailures: boolean;
}

/**
 * Groups listing records by inventory item so each marketplace publication is
 * shown separately. A card is only "fully published" when every connected
 * publication record is confirmed active.
 */
export function buildCrossListingSummary(
  listings: ReadonlyArray<{
    id: string;
    inventory_item_id?: string | null;
    connection_id?: string | null;
    status: string | null | undefined;
    last_error?: string | null;
    connection?: { provider?: string | null } | Array<{ provider?: string | null }> | null;
  }>
): Map<string, CrossListingSummary> {
  const map = new Map<string, CrossListingSummary>();

  for (const listing of listings) {
    const itemId = listing.inventory_item_id;
    if (!itemId) continue;
    const conn = Array.isArray(listing.connection)
      ? listing.connection[0] ?? null
      : listing.connection ?? null;
    const statusKey = classifyListingStatus(listing.status, listing.last_error);
    const pub: CrossListingPublication = {
      listingId: listing.id,
      connectionId: listing.connection_id ?? null,
      provider: conn?.provider ?? null,
      status: (listing.status || "").toLowerCase(),
      statusKey,
      lastError: listing.last_error ?? null,
    };
    const existing = map.get(itemId);
    if (existing) {
      existing.publications.push(pub);
    } else {
      map.set(itemId, {
        inventoryItemId: itemId,
        publications: [pub],
        isFullyPublished: false,
        hasFailures: false,
      });
    }
  }

  for (const summary of map.values()) {
    summary.isFullyPublished =
      summary.publications.length > 0 &&
      summary.publications.every((p) => p.statusKey === "active");
    summary.hasFailures = summary.publications.some(
      (p) => p.statusKey === "needs_attention"
    );
  }

  return map;
}

export function getListingActions(
  status: string | null | undefined,
  lastError?: string | null
): ListingActionDef[] {
  const key = classifyListingStatus(status, lastError);
  switch (key) {
    case "active":
      return [
        { id: "view", label: "View Listing", primary: true },
        { id: "edit", label: "Edit", primary: false },
        { id: "end", label: "End Listing", primary: false },
      ];
    case "draft":
      return [
        { id: "publish", label: "Publish", primary: true },
        { id: "edit", label: "Edit", primary: false },
      ];
    case "needs_attention":
      return [
        { id: "fix", label: "Fix Issue", primary: true },
        { id: "view_error", label: "View Error", primary: false },
        { id: "retry", label: "Retry", primary: false },
      ];
    case "ended":
      return [
        { id: "relist", label: "Relist", primary: true },
        { id: "view", label: "View", primary: false },
      ];
  }
}

export type ListingColumnId =
  | "card"
  | "marketplace"
  | "price"
  | "fees"
  | "status"
  | "actions"
  | "set"
  | "rarity"
  | "finish"
  | "condition"
  | "sku"
  | "quantity"
  | "marketValue"
  | "estimatedProfit"
  | "listingTemplate";

export const DEFAULT_LISTING_COLUMNS: readonly ListingColumnId[] = [
  "card",
  "quantity",
  "marketplace",
  "status",
  "actions",
];

export const OPTIONAL_LISTING_COLUMNS: ReadonlyArray<{
  id: ListingColumnId;
  label: string;
}> = [
  { id: "set", label: "Set" },
  { id: "rarity", label: "Rarity" },
  { id: "finish", label: "Finish" },
  { id: "condition", label: "Condition" },
  { id: "sku", label: "SKU" },
  { id: "price", label: "Listing Price" },
  { id: "fees", label: "Estimated Fees" },
  { id: "marketValue", label: "Market Value" },
  { id: "estimatedProfit", label: "Estimated Profit" },
  { id: "listingTemplate", label: "Listing Template" },
];

export function resolveVisibleColumns(
  optional: readonly ListingColumnId[]
): ListingColumnId[] {
  const allowed = new Set(OPTIONAL_LISTING_COLUMNS.map((c) => c.id));
  const extras = optional.filter((id) => allowed.has(id));
  return [...DEFAULT_LISTING_COLUMNS, ...Array.from(new Set(extras))];
}

export function resolveExternalListingUrl(
  provider: string | null | undefined,
  externalListingId: string | null | undefined
): string | null {
  if (!externalListingId) return null;
  const id = externalListingId.trim();
  if (!id) return null;
  switch ((provider || "").toLowerCase()) {
    case "ebay":
      return `https://www.ebay.com/itm/${encodeURIComponent(id)}`;
    default:
      return null;
  }
}
