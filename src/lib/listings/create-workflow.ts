/**
 * Pure helpers for the single-screen Create Listings workflow.
 */

import {
  calculateMarketplaceProfit,
  computeSmartListingPrice,
} from "@/lib/listings/pricing";
import {
  evaluateListingReadiness,
  type ExistingListingRef,
  type StudioInventoryItem,
  type StudioMarketplaceConnection,
} from "@/lib/listings/readiness";
import {
  generateListingFromTemplate,
  selectBestTemplateForCard,
  type SavedListingTemplate,
  type TemplateItemSpecific,
} from "@/lib/listings/templates";
import {
  toStudioPricingRule,
  type SavedSmartPricingDefaults,
} from "@/lib/listings/pricing-defaults";
import type { StudioPublishItemOutcome } from "@/app/api/listings/studio/publish/route";

export interface CreateListingPayload {
  inventoryItemId: string;
  connectionId: string;
  title: string;
  listingPrice: number;
  quantity: number;
  templateId?: string;
  templateName?: string;
  description?: string;
  descriptionHtml?: string;
  productType?: string;
  vendor?: string;
  tags?: string[];
  seoTitle?: string;
  seoDescription?: string;
  categoryHint?: string;
  itemSpecifics?: TemplateItemSpecific[];
  conditionDescription?: string;
  shippingPolicyId?: string;
  returnPolicyId?: string;
  paymentPolicyId?: string;
  listingFormat?: "fixed_price" | "auction" | "storefront";
  productStatus?: "active" | "draft";
  collections?: string[];
  inventoryTracking?: boolean;
}

export interface CreateIssue {
  itemId?: string;
  itemName?: string;
  connectionId?: string;
  actionHref?: string;
  actionLabel?: string;
  message: string;
}

export interface BuildPublishPayloadsInput {
  items: StudioInventoryItem[];
  connections: StudioMarketplaceConnection[];
  existingListings: ExistingListingRef[];
  getPrice: (
    item: StudioInventoryItem,
    connection?: StudioMarketplaceConnection
  ) => number;
  getQuantity?: (item: StudioInventoryItem) => number;
  templates: SavedListingTemplate[];
  templateId: string;
  mode?: "publish" | "draft";
}

export interface BuildPublishPayloadsResult {
  payloads: CreateListingPayload[];
  blockers: CreateIssue[];
  notices: CreateIssue[];
  duplicateComboCount: number;
}

export type CreateListingsSortOption =
  | "newest"
  | "oldest"
  | "name_asc"
  | "name_desc"
  | "price_asc"
  | "price_desc"
  | "qty_asc"
  | "qty_desc"
  | "set_asc"
  | "collector_number"
  | "rarity";

export type QuantityFilterOption =
  | "all"
  | "in_stock"
  | "multiple"
  | "out_of_stock";

export type ListingStateFilterOption = "all" | "unlisted" | "listed" | "draft";

export type DateAddedFilterOption = "all" | "today" | "7d" | "30d" | "90d";

export interface CreateListingsFilterState {
  search: string;
  games: string[];
  sets: string[];
  conditions: string[];
  rarities: string[];
  finishes: string[];
  languages: string[];
  minPrice: string;
  maxPrice: string;
  quantityFilter: QuantityFilterOption;
  locationIds: string[];
  listingState: ListingStateFilterOption;
  /**
   * "all" | "unlisted_selected" | "listed:<connectionId>" | "unlisted:<connectionId>"
   */
  marketplaceFilter: string;
  dateAdded: DateAddedFilterOption;
}

export const DEFAULT_CREATE_LISTINGS_FILTERS: CreateListingsFilterState = {
  search: "",
  games: [],
  sets: [],
  conditions: [],
  rarities: [],
  finishes: [],
  languages: [],
  minPrice: "",
  maxPrice: "",
  quantityFilter: "in_stock",
  locationIds: [],
  listingState: "all",
  marketplaceFilter: "all",
  dateAdded: "all",
};

export interface CreateInventoryFacets {
  games: string[];
  sets: string[];
  rarities: string[];
  finishes: string[];
  languages: string[];
  locations: Array<{ id: string; name: string }>;
  hasUnassignedLocation: boolean;
}

export interface CreateCurrencyTotals {
  currency: string;
  revenue: number;
  fees: number;
  netProceeds: number;
  profit: number;
  costedCount: number;
  missingCostCount: number;
  totalCount: number;
}

const PROVIDER_LABELS: Record<string, string> = {
  ebay: "eBay",
  shopify: "Shopify",
  tcgplayer: "TCGplayer",
  whatnot: "Whatnot",
  mana_pool: "Mana Pool",
  square: "Square",
  wix: "Wix",
  woocommerce: "WooCommerce",
  misprint: "Misprint",
  cardmarket: "Cardmarket",
};

const GAME_LABELS: Record<string, string> = {
  pokemon: "Pokémon",
  mtg: "Magic: The Gathering",
  yugioh: "Yu-Gi-Oh!",
  lorcana: "Disney Lorcana",
  "one-piece": "One Piece",
  "star-wars-unlimited": "Star Wars: Unlimited",
  "flesh-and-blood": "Flesh and Blood",
  digimon: "Digimon",
  "dragon-ball-super": "Dragon Ball Super",
  riftbound: "Riftbound",
  naruto: "Naruto",
  sports: "Sports Cards",
};

export function createProviderLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider.replace(/_/g, " ");
}

export function formatGameDisplayLabel(slug: string | null | undefined): string {
  if (!slug) return "Unknown";
  if (GAME_LABELS[slug]) return GAME_LABELS[slug];
  return slug
    .split("-")
    .map((part) =>
      part.length <= 3
        ? part.toUpperCase()
        : part[0].toUpperCase() + part.slice(1)
    )
    .join(" ");
}

export function getAvailableQuantity(item: StudioInventoryItem): number {
  return Math.max(
    0,
    Number(item.quantity ?? 0) - Number(item.reserved_quantity ?? 0)
  );
}

/**
 * Normalizes a connection's account/store identifier for display and deduping.
 */
export function getConnectionAccountLabel(
  conn: StudioMarketplaceConnection
): string | null {
  const raw =
    (conn.account_identifier && conn.account_identifier.trim()) ||
    (conn.shop_domain && conn.shop_domain.trim()) ||
    null;
  if (!raw) return null;
  return raw.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

function connectionPriority(conn: StudioMarketplaceConnection): number {
  let score = 0;
  if (conn.status === "connected") score += 100;
  else if (conn.status === "csv_only") score += 50;
  if (getConnectionAccountLabel(conn)) score += 20;
  const policies = (conn.policies ?? {}) as Record<string, unknown>;
  if (
    policies.shippingPolicyId &&
    policies.returnPolicyId &&
    policies.paymentPolicyId
  ) {
    score += 10;
  }
  return score;
}

/**
 * Deduplicates marketplace connections so the same marketplace only appears
 * multiple times when genuinely different accounts or stores are connected.
 * Uses unique connection IDs and normalized provider + account identity keys.
 */
export function deduplicateMarketplaceConnections(
  connections: StudioMarketplaceConnection[]
): StudioMarketplaceConnection[] {
  const byId = new Map<string, StudioMarketplaceConnection>();
  for (const conn of connections) {
    if (!conn.id) continue;
    if (!byId.has(conn.id)) {
      byId.set(conn.id, conn);
    }
  }

  const byAccountKey = new Map<string, StudioMarketplaceConnection>();
  for (const conn of byId.values()) {
    const provider = (conn.provider || "").trim().toLowerCase();
    const account = getConnectionAccountLabel(conn)?.toLowerCase() ?? "";
    const isConnectedLike =
      conn.status === "connected" || conn.status === "csv_only";

    // Genuinely distinct accounts/stores for the same provider get distinct keys.
    // Duplicate placeholders or identical account identifiers collapse to one.
    const accountKey = account
      ? `${provider}::account::${account}`
      : isConnectedLike
        ? `${provider}::default::${conn.status}::${(conn.region || "").toUpperCase()}`
        : `${provider}::disconnected`;

    const existing = byAccountKey.get(accountKey);
    if (!existing) {
      byAccountKey.set(accountKey, conn);
    } else if (connectionPriority(conn) > connectionPriority(existing)) {
      byAccountKey.set(accountKey, conn);
    }
  }

  // If a provider has a connected account AND a stale disconnected placeholder
  // with no account identifier, hide the redundant disconnected placeholder.
  const connectedProviders = new Set<string>();
  for (const conn of byAccountKey.values()) {
    if (conn.status === "connected" || conn.status === "csv_only") {
      connectedProviders.add((conn.provider || "").trim().toLowerCase());
    }
  }

  return Array.from(byAccountKey.values()).filter((conn) => {
    const provider = (conn.provider || "").trim().toLowerCase();
    const isConnectedLike =
      conn.status === "connected" || conn.status === "csv_only";
    if (
      !isConnectedLike &&
      !getConnectionAccountLabel(conn) &&
      connectedProviders.has(provider)
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Returns a human-readable marketplace label, disambiguating with the store or
 * account name whenever multiple accounts exist for the same provider.
 */
export function getConnectionDisplayTitle(
  conn: StudioMarketplaceConnection,
  allConnections: StudioMarketplaceConnection[]
): string {
  const base = createProviderLabel(conn.provider);
  const sameProviderCount = allConnections.filter(
    (c) => c.provider === conn.provider
  ).length;
  const account = getConnectionAccountLabel(conn);
  if (sameProviderCount > 1 && account) {
    return `${base} (${account})`;
  }
  if (sameProviderCount > 1 && conn.region) {
    return `${base} (${conn.region})`;
  }
  return base;
}

export interface ConnectionValidationResult {
  valid: boolean;
  blocker?: CreateIssue;
  warning?: CreateIssue;
}

/**
 * Validates that a selected marketplace connection is connected and has
 * required policies configured before publishing.
 */
export function validateMarketplaceConnectionForPublish(
  conn: StudioMarketplaceConnection,
  mode: "publish" | "draft",
  allConnections: StudioMarketplaceConnection[] = [conn]
): ConnectionValidationResult {
  const label = getConnectionDisplayTitle(conn, allConnections);

  if (conn.status !== "connected" && conn.status !== "csv_only") {
    return {
      valid: false,
      blocker: {
        connectionId: conn.id,
        message: `${label} is not connected (${conn.status.replace(/_/g, " ")}). Reconnect it before publishing.`,
        actionHref: "/marketplaces",
        actionLabel: "Manage connection",
      },
    };
  }

  if (
    mode === "publish" &&
    conn.status === "connected" &&
    conn.provider === "ebay" &&
    conn.policies !== undefined
  ) {
    const policies = (conn.policies ?? {}) as Record<string, unknown>;
    const missing: string[] = [];
    if (!policies.shippingPolicyId) missing.push("shipping");
    if (!policies.returnPolicyId) missing.push("return");
    if (!policies.paymentPolicyId) missing.push("payment");
    if (missing.length > 0) {
      return {
        valid: false,
        blocker: {
          connectionId: conn.id,
          message: `${label} is missing required eBay business policies (${missing.join(", ")}). Configure policies or save as drafts.`,
          actionHref: "/marketplaces",
          actionLabel: "Configure policies",
        },
      };
    }
  }

  if (
    mode === "publish" &&
    conn.status === "connected" &&
    (conn.provider === "shopify" || conn.provider === "woocommerce") &&
    !getConnectionAccountLabel(conn)
  ) {
    return {
      valid: false,
      blocker: {
        connectionId: conn.id,
        message: `${label} is missing a store domain. Complete store setup before publishing.`,
        actionHref: "/marketplaces",
        actionLabel: "Configure store",
      },
    };
  }

  return { valid: true };
}

/**
 * Image priority: original scanned image, stored inventory image, verified
 * catalog image. Empty values are removed.
 */
export function resolveCreateItemImageUrls(
  item: Pick<
    StudioInventoryItem,
    "scanned_image_url" | "image_url" | "catalog_image_url"
  > & {
    card_catalog?:
      | { image_url: string | null }
      | Array<{ image_url: string | null }>
      | null;
  }
): string[] {
  const catalogRef = Array.isArray(item.card_catalog)
    ? item.card_catalog[0] ?? null
    : item.card_catalog ?? null;
  const candidates = [
    item.scanned_image_url,
    item.image_url,
    item.catalog_image_url,
    catalogRef?.image_url ?? null,
  ];
  return Array.from(
    new Set(
      candidates.filter(
        (url): url is string => typeof url === "string" && url.trim().length > 0
      )
    )
  );
}

function hasUncertainFinish(item: StudioInventoryItem): boolean {
  const finish = (item.finish || "").trim().toLowerCase();
  return !finish || finish === "unknown" || finish === "needs_review";
}

/**
 * Suggested price uses an existing listing price first, then saved smart
 * pricing defaults, then the verified market value.
 */
export function suggestCreateListingPrice(params: {
  item: StudioInventoryItem;
  provider: string;
  defaults: SavedSmartPricingDefaults;
}): number {
  const { item, provider, defaults } = params;
  if (
    item.listing_price !== null &&
    item.listing_price !== undefined &&
    Number(item.listing_price) > 0
  ) {
    return Number(Number(item.listing_price).toFixed(2));
  }

  const result = computeSmartListingPrice({
    marketValue:
      item.estimated_market_value !== null &&
      item.estimated_market_value !== undefined
        ? Number(item.estimated_market_value)
        : null,
    acquisitionCost:
      item.acquisition_cost !== null && item.acquisition_cost !== undefined
        ? Number(item.acquisition_cost)
        : null,
    provider,
    rule: toStudioPricingRule(defaults),
    hasUncertainFinish: hasUncertainFinish(item),
  });

  if (result.price !== null && result.price > 0) {
    return Number(result.price.toFixed(2));
  }

  if (
    item.estimated_market_value !== null &&
    item.estimated_market_value !== undefined &&
    Number(item.estimated_market_value) > 0
  ) {
    return Number(Number(item.estimated_market_value).toFixed(2));
  }

  return 0;
}

function duplicateKey(connectionId: string, inventoryItemId: string): string {
  return `${connectionId}:${inventoryItemId}`;
}

export function getActiveListingConnectionIds(
  inventoryItemId: string,
  existingListings: ExistingListingRef[]
): Set<string> {
  const ids = new Set<string>();
  for (const listing of existingListings) {
    if (
      listing.inventory_item_id === inventoryItemId &&
      (listing.status === "active" || listing.status === "publishing")
    ) {
      ids.add(listing.connection_id);
    }
  }
  return ids;
}

export function getDraftListingConnectionIds(
  inventoryItemId: string,
  existingListings: ExistingListingRef[]
): Set<string> {
  const ids = new Set<string>();
  for (const listing of existingListings) {
    if (
      listing.inventory_item_id === inventoryItemId &&
      listing.status === "draft"
    ) {
      ids.add(listing.connection_id);
    }
  }
  return ids;
}

export function isItemAlreadyListed(
  inventoryItemId: string,
  existingListings: ExistingListingRef[]
): boolean {
  return getActiveListingConnectionIds(inventoryItemId, existingListings).size > 0;
}

/**
 * Multi-token, partial, case-insensitive search across all 8 card attributes:
 * name, set, collector number, SKU, game, rarity, finish, and language.
 */
export function matchesCreateSearch(
  item: StudioInventoryItem,
  rawQuery: string
): boolean {
  const trimmed = rawQuery.trim().toLowerCase();
  if (!trimmed) return true;

  const haystack = [
    item.card_name,
    item.set_name ?? "",
    item.card_number ?? "",
    item.sku ?? "",
    item.game_slug ?? "",
    formatGameDisplayLabel(item.game_slug),
    item.rarity ?? "",
    item.finish ?? "",
    item.language ?? "",
  ]
    .join(" ")
    .toLowerCase();

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return tokens.every((token) => haystack.includes(token));
}

export function filterCreateInventoryItems(params: {
  items: StudioInventoryItem[];
  filters: CreateListingsFilterState;
  existingListings: ExistingListingRef[];
  selectedConnectionIds: string[];
  getEffectivePrice: (item: StudioInventoryItem) => number;
  nowMs?: number;
}): StudioInventoryItem[] {
  const {
    items,
    filters,
    existingListings,
    selectedConnectionIds,
    getEffectivePrice,
    nowMs = Date.now(),
  } = params;

  const minPriceVal =
    filters.minPrice.trim() !== "" && Number.isFinite(Number(filters.minPrice))
      ? Number(filters.minPrice)
      : null;
  const maxPriceVal =
    filters.maxPrice.trim() !== "" && Number.isFinite(Number(filters.maxPrice))
      ? Number(filters.maxPrice)
      : null;

  const dateWindowMs: Record<Exclude<DateAddedFilterOption, "all">, number> = {
    today: 24 * 60 * 60 * 1000,
    "7d": 7 * 24 * 60 * 60 * 1000,
    "30d": 30 * 24 * 60 * 60 * 1000,
    "90d": 90 * 24 * 60 * 60 * 1000,
  };

  return items.filter((item) => {
    if (!matchesCreateSearch(item, filters.search)) return false;

    const available = getAvailableQuantity(item);
    if (filters.quantityFilter === "in_stock" && available <= 0) return false;
    if (filters.quantityFilter === "multiple" && available < 2) return false;
    if (filters.quantityFilter === "out_of_stock" && available > 0) return false;

    if (filters.games.length > 0 && !filters.games.includes(item.game_slug)) {
      return false;
    }

    if (filters.sets.length > 0) {
      if (!item.set_name || !filters.sets.includes(item.set_name)) return false;
    }

    if (
      filters.conditions.length > 0 &&
      !filters.conditions.includes(item.condition)
    ) {
      return false;
    }

    if (filters.rarities.length > 0) {
      if (!item.rarity || !filters.rarities.includes(item.rarity)) return false;
    }

    if (filters.finishes.length > 0) {
      const normalizedFinish = item.finish || "unconfirmed";
      if (!filters.finishes.includes(normalizedFinish)) return false;
    }

    if (filters.languages.length > 0) {
      if (!item.language || !filters.languages.includes(item.language)) {
        return false;
      }
    }

    if (filters.locationIds.length > 0) {
      const itemLocKey = item.location_id || "unassigned";
      if (!filters.locationIds.includes(itemLocKey)) return false;
    }

    if (minPriceVal !== null || maxPriceVal !== null) {
      const price = getEffectivePrice(item);
      if (minPriceVal !== null && price < minPriceVal) return false;
      if (maxPriceVal !== null && price > maxPriceVal) return false;
    }

    const activeConnIds = getActiveListingConnectionIds(
      item.id,
      existingListings
    );
    const draftConnIds = getDraftListingConnectionIds(item.id, existingListings);
    const isListed =
      activeConnIds.size > 0 ||
      item.listing_status === "listed" ||
      item.listing_status === "partially_listed";
    const isDraft =
      !isListed &&
      (draftConnIds.size > 0 || item.listing_status === "draft");

    if (filters.listingState === "unlisted" && (isListed || isDraft)) {
      return false;
    }
    if (filters.listingState === "listed" && !isListed) return false;
    if (filters.listingState === "draft" && !isDraft) return false;

    if (filters.marketplaceFilter === "unlisted_selected") {
      if (
        selectedConnectionIds.length > 0 &&
        selectedConnectionIds.every((id) => activeConnIds.has(id))
      ) {
        return false;
      }
    } else if (filters.marketplaceFilter.startsWith("listed:")) {
      const connId = filters.marketplaceFilter.slice("listed:".length);
      if (!activeConnIds.has(connId)) return false;
    } else if (filters.marketplaceFilter.startsWith("unlisted:")) {
      const connId = filters.marketplaceFilter.slice("unlisted:".length);
      if (activeConnIds.has(connId)) return false;
    }

    if (filters.dateAdded !== "all") {
      const windowMs = dateWindowMs[filters.dateAdded];
      const createdMs = item.created_at ? Date.parse(item.created_at) : NaN;
      if (!Number.isFinite(createdMs) || nowMs - createdMs > windowMs) {
        return false;
      }
    }

    return true;
  });
}

function parseCollectorNumber(raw: string | null | undefined): {
  hasValue: boolean;
  prefix: string;
  num: number;
  suffix: string;
  raw: string;
} {
  const cleaned = (raw || "").trim();
  if (!cleaned) {
    return { hasValue: false, prefix: "", num: Number.MAX_SAFE_INTEGER, suffix: "", raw: "" };
  }
  const primary = cleaned.split("/")[0].trim();
  const match = primary.match(/^([A-Za-z-]*)(\d+)(.*)$/);
  if (match) {
    return {
      hasValue: true,
      prefix: match[1].toUpperCase(),
      num: parseInt(match[2], 10),
      suffix: match[3].toUpperCase(),
      raw: cleaned.toUpperCase(),
    };
  }
  return {
    hasValue: true,
    prefix: primary.toUpperCase(),
    num: Number.MAX_SAFE_INTEGER,
    suffix: "",
    raw: cleaned.toUpperCase(),
  };
}

export function compareCollectorNumbers(
  a: string | null | undefined,
  b: string | null | undefined
): number {
  const pa = parseCollectorNumber(a);
  const pb = parseCollectorNumber(b);
  if (pa.hasValue !== pb.hasValue) return pa.hasValue ? -1 : 1;
  if (pa.prefix !== pb.prefix) return pa.prefix.localeCompare(pb.prefix);
  if (pa.num !== pb.num) return pa.num - pb.num;
  if (pa.suffix !== pb.suffix) return pa.suffix.localeCompare(pb.suffix);
  return pa.raw.localeCompare(pb.raw);
}

function rarityRank(rarity: string | null | undefined): number {
  const r = (rarity || "").trim().toLowerCase();
  if (!r) return 999;
  if (r.includes("secret") || r.includes("hyper") || r.includes("mythic") || r.includes("starlight") || r.includes("ghost") || r.includes("enchanted")) return 10;
  if (r.includes("special illustration") || r.includes("illustration") || r.includes("alt") || r.includes("ultimate")) return 20;
  if (r.includes("ultra") || r.includes("double rare") || r.includes("super") || r.includes("legendary")) return 30;
  if (r.includes("holo") || r.includes("rare") || r.includes("promo")) return 40;
  if (r.includes("uncommon")) return 50;
  if (r.includes("common")) return 60;
  return 70;
}

export function sortCreateInventoryItems(
  items: StudioInventoryItem[],
  sort: CreateListingsSortOption,
  getEffectivePrice: (item: StudioInventoryItem) => number
): StudioInventoryItem[] {
  const withIndex = items.map((item, idx) => ({ item, idx }));

  withIndex.sort((a, b) => {
    const ia = a.item;
    const ib = b.item;
    let cmp = 0;

    switch (sort) {
      case "name_asc":
        cmp = ia.card_name.localeCompare(ib.card_name, undefined, {
          sensitivity: "base",
        });
        break;
      case "name_desc":
        cmp = ib.card_name.localeCompare(ia.card_name, undefined, {
          sensitivity: "base",
        });
        break;
      case "price_asc":
        cmp = getEffectivePrice(ia) - getEffectivePrice(ib);
        break;
      case "price_desc":
        cmp = getEffectivePrice(ib) - getEffectivePrice(ia);
        break;
      case "qty_asc":
        cmp = getAvailableQuantity(ia) - getAvailableQuantity(ib);
        break;
      case "qty_desc":
        cmp = getAvailableQuantity(ib) - getAvailableQuantity(ia);
        break;
      case "set_asc": {
        const setA = (ia.set_name || "").trim();
        const setB = (ib.set_name || "").trim();
        if (!setA && setB) cmp = 1;
        else if (setA && !setB) cmp = -1;
        else cmp = setA.localeCompare(setB, undefined, { sensitivity: "base" });
        if (cmp === 0) {
          cmp = compareCollectorNumbers(ia.card_number, ib.card_number);
        }
        break;
      }
      case "collector_number":
        cmp = compareCollectorNumbers(ia.card_number, ib.card_number);
        break;
      case "rarity": {
        cmp = rarityRank(ia.rarity) - rarityRank(ib.rarity);
        if (cmp === 0) {
          cmp = (ia.rarity || "").localeCompare(ib.rarity || "", undefined, {
            sensitivity: "base",
          });
        }
        break;
      }
      case "oldest": {
        const ta = ia.created_at ? Date.parse(ia.created_at) : 0;
        const tb = ib.created_at ? Date.parse(ib.created_at) : 0;
        cmp = (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
        break;
      }
      case "newest":
      default: {
        const ta = ia.created_at ? Date.parse(ia.created_at) : 0;
        const tb = ib.created_at ? Date.parse(ib.created_at) : 0;
        cmp = (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
        break;
      }
    }

    if (cmp !== 0) return cmp;
    const nameTie = ia.card_name.localeCompare(ib.card_name, undefined, {
      sensitivity: "base",
    });
    if (nameTie !== 0) return nameTie;
    return a.idx - b.idx;
  });

  return withIndex.map((entry) => entry.item);
}

export function extractCreateInventoryFacets(
  items: StudioInventoryItem[],
  serverFacets?: CreateInventoryFacets | null
): CreateInventoryFacets {
  const games = new Set<string>(serverFacets?.games ?? []);
  const sets = new Set<string>(serverFacets?.sets ?? []);
  const rarities = new Set<string>(serverFacets?.rarities ?? []);
  const finishes = new Set<string>(serverFacets?.finishes ?? []);
  const languages = new Set<string>(serverFacets?.languages ?? []);
  const locMap = new Map<string, string>();
  for (const loc of serverFacets?.locations ?? []) {
    locMap.set(loc.id, loc.name);
  }
  let hasUnassignedLocation = Boolean(serverFacets?.hasUnassignedLocation);

  for (const item of items) {
    if (item.game_slug) games.add(item.game_slug);
    if (item.set_name && item.set_name.trim()) sets.add(item.set_name.trim());
    if (item.rarity && item.rarity.trim()) rarities.add(item.rarity.trim());
    if (item.finish && item.finish.trim()) finishes.add(item.finish.trim());
    if (item.language && item.language.trim()) {
      languages.add(item.language.trim());
    }
    if (item.location_id) {
      if (!locMap.has(item.location_id)) {
        locMap.set(
          item.location_id,
          item.location_path || item.location_name || "Location"
        );
      }
    } else {
      hasUnassignedLocation = true;
    }
  }

  return {
    games: Array.from(games).sort((a, b) => a.localeCompare(b)),
    sets: Array.from(sets).sort((a, b) => a.localeCompare(b)),
    rarities: Array.from(rarities).sort((a, b) => a.localeCompare(b)),
    finishes: Array.from(finishes).sort((a, b) => a.localeCompare(b)),
    languages: Array.from(languages).sort((a, b) => a.localeCompare(b)),
    locations: Array.from(locMap.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    hasUnassignedLocation,
  };
}

export function countActiveCreateFilters(
  filters: CreateListingsFilterState
): number {
  let count = 0;
  count += filters.games.length;
  count += filters.sets.length;
  count += filters.conditions.length;
  count += filters.rarities.length;
  count += filters.finishes.length;
  count += filters.languages.length;
  count += filters.locationIds.length;
  if (filters.minPrice.trim() !== "") count += 1;
  if (filters.maxPrice.trim() !== "") count += 1;
  if (filters.quantityFilter !== DEFAULT_CREATE_LISTINGS_FILTERS.quantityFilter) {
    count += 1;
  }
  if (filters.listingState !== "all") count += 1;
  if (filters.marketplaceFilter !== "all") count += 1;
  if (filters.dateAdded !== "all") count += 1;
  return count;
}

export function buildPublishPayloads(
  input: BuildPublishPayloadsInput
): BuildPublishPayloadsResult {
  const {
    items,
    connections,
    existingListings,
    getPrice,
    getQuantity,
    templates,
    templateId,
    mode = "publish",
  } = input;

  const payloads: CreateListingPayload[] = [];
  const blockers: CreateIssue[] = [];
  const notices: CreateIssue[] = [];
  let duplicateComboCount = 0;

  if (connections.length === 0) {
    blockers.push({ message: "Choose at least one marketplace." });
  }

  // Validate selected marketplace connections and required policies
  const validConnections: StudioMarketplaceConnection[] = [];
  for (const conn of connections) {
    const check = validateMarketplaceConnectionForPublish(
      conn,
      mode,
      connections
    );
    if (!check.valid && check.blocker) {
      blockers.push(check.blocker);
    } else {
      validConnections.push(conn);
    }
  }

  const activeKeys = new Set<string>();
  for (const listing of existingListings) {
    if (
      listing.status === "active" ||
      listing.status === "publishing"
    ) {
      activeKeys.add(
        duplicateKey(listing.connection_id, listing.inventory_item_id)
      );
    }
  }

  for (const item of items) {
    const available = getAvailableQuantity(item);
    const requestedQty = getQuantity ? getQuantity(item) : available;
    const basePrice = Number(getPrice(item, validConnections[0])) || 0;

    const readiness = evaluateListingReadiness(item, {
      targetConnections: validConnections,
      existingListings,
      overridePrice: basePrice,
      overrideQuantity: requestedQty,
    });

    if (readiness.status === "cannot_list") {
      for (const blocker of readiness.blockers) {
        blockers.push({
          itemId: item.id,
          itemName: item.card_name,
          message: blocker.message,
        });
      }
      continue;
    }

    const duplicatedAccounts: string[] = [];
    let nonDuplicateCount = 0;

    for (const conn of validConnections) {
      const connLabel = getConnectionDisplayTitle(conn, connections);
      if (activeKeys.has(duplicateKey(conn.id, item.id))) {
        duplicateComboCount += 1;
        duplicatedAccounts.push(connLabel);
        continue;
      }

      const connPrice = Number(getPrice(item, conn)) || 0;
      if (!Number.isFinite(connPrice) || connPrice <= 0) {
        blockers.push({
          itemId: item.id,
          itemName: item.card_name,
          connectionId: conn.id,
          message: `Set a valid price above $0.00 for ${connLabel}.`,
        });
        continue;
      }

      nonDuplicateCount += 1;

      const template =
        templateId !== "auto"
          ? templates.find((t) => t.id === templateId) ?? null
          : selectBestTemplateForCard(templates, item, conn.provider, conn.id) ??
            templates[0] ??
            null;

      const generated = generateListingFromTemplate(
        {
          sku: item.sku,
          card_name: item.card_name,
          game_slug: item.game_slug,
          set_name: item.set_name,
          card_number: item.card_number,
          rarity: item.rarity,
          finish: item.finish,
          printing: item.printing,
          language: item.language,
          condition: item.condition,
          quantity: requestedQty,
          listing_price: connPrice,
          estimated_market_value: item.estimated_market_value,
          currency: item.currency,
          scannedImageUrl: item.scanned_image_url ?? item.image_url,
          catalogImageUrl: item.catalog_image_url,
          imageUrl: item.image_url,
        },
        conn.provider,
        template
      );

      if (generated.title.trim().length < 2) {
        blockers.push({
          itemId: item.id,
          itemName: item.card_name,
          connectionId: conn.id,
          message: "Could not build a listing title.",
        });
        continue;
      }
      if (generated.validationErrors.length > 0) {
        for (const message of generated.validationErrors) {
          blockers.push({
            itemId: item.id,
            itemName: item.card_name,
            connectionId: conn.id,
            message,
          });
        }
        continue;
      }
      for (const warning of generated.validationWarnings) {
        notices.push({
          itemId: item.id,
          itemName: item.card_name,
          connectionId: conn.id,
          message: warning,
        });
      }

      payloads.push({
        inventoryItemId: item.id,
        connectionId: conn.id,
        title: generated.title,
        listingPrice: Number(connPrice.toFixed(2)),
        quantity: requestedQty,
        templateId: template?.id ?? generated.templateId ?? undefined,
        templateName: template?.name ?? generated.templateName ?? undefined,
        description: generated.description,
        descriptionHtml: generated.descriptionHtml,
        productType: generated.productType,
        vendor: generated.vendor,
        tags: generated.tags,
        seoTitle: generated.seoTitle,
        seoDescription: generated.seoDescription,
        categoryHint: generated.categoryHint,
        itemSpecifics: generated.itemSpecifics,
        conditionDescription: generated.conditionDescription,
        shippingPolicyId: generated.shippingPolicyId,
        returnPolicyId: generated.returnPolicyId,
        paymentPolicyId: generated.paymentPolicyId,
        listingFormat: generated.listingFormat,
        productStatus: generated.productStatus,
        collections: generated.collections,
        inventoryTracking: generated.inventoryTracking,
      });
    }

    if (duplicatedAccounts.length > 0) {
      if (nonDuplicateCount === 0 && validConnections.length > 0) {
        blockers.push({
          itemId: item.id,
          itemName: item.card_name,
          message: `Already listed on ${duplicatedAccounts.join(", ")}.`,
        });
      } else {
        notices.push({
          itemId: item.id,
          itemName: item.card_name,
          message: `Skipped ${duplicatedAccounts.join(", ")} — already listed.`,
        });
      }
    }
  }

  return { payloads, blockers, notices, duplicateComboCount };
}

/**
 * Computes per-currency estimated revenue (listing value), marketplace fees,
 * net proceeds, and estimated profit (strictly only for listings where
 * acquisition_cost is present).
 */
export function calculateCreateListingTotals(params: {
  payloads: CreateListingPayload[];
  connections: StudioMarketplaceConnection[];
  itemsById: Map<string, StudioInventoryItem>;
  baseCurrency: string;
}): CreateCurrencyTotals[] {
  const { payloads, connections, itemsById, baseCurrency } = params;
  const map = new Map<string, CreateCurrencyTotals>();
  const connectionById = new Map(
    connections.map((conn) => [conn.id, conn] as const)
  );

  for (const payload of payloads) {
    const item = itemsById.get(payload.inventoryItemId);
    const conn = connectionById.get(payload.connectionId);
    if (!item || !conn) continue;

    const currency = (item.currency || baseCurrency || "USD").toUpperCase();
    const entry = map.get(currency) ?? {
      currency,
      revenue: 0,
      fees: 0,
      netProceeds: 0,
      profit: 0,
      costedCount: 0,
      missingCostCount: 0,
      totalCount: 0,
    };

    const breakdown = calculateMarketplaceProfit(
      payload.listingPrice,
      conn.provider,
      item.acquisition_cost
    );
    const qty = payload.quantity;

    entry.revenue = Number((entry.revenue + payload.listingPrice * qty).toFixed(2));
    entry.fees = Number((entry.fees + breakdown.estimatedFees * qty).toFixed(2));
    entry.netProceeds = Number(
      (entry.netProceeds + breakdown.netProceeds * qty).toFixed(2)
    );
    entry.totalCount += 1;

    if (breakdown.netProfit !== null) {
      entry.profit = Number((entry.profit + breakdown.netProfit * qty).toFixed(2));
      entry.costedCount += 1;
    } else {
      entry.missingCostCount += 1;
    }

    map.set(currency, entry);
  }

  return Array.from(map.values()).sort((a, b) =>
    a.currency.localeCompare(b.currency)
  );
}

export interface PublishOutcomeSummary {
  published: number;
  drafts: number;
  failed: number;
  skippedDuplicates: number;
  failedOutcomes: StudioPublishItemOutcome[];
}

export function summarizePublishOutcomes(
  outcomes: StudioPublishItemOutcome[]
): PublishOutcomeSummary {
  return {
    published: outcomes.filter((o) => o.status === "published").length,
    drafts: outcomes.filter((o) => o.status === "draft_created").length,
    failed: outcomes.filter((o) => o.status === "failed").length,
    skippedDuplicates: outcomes.filter((o) => o.status === "skipped_duplicate")
      .length,
    failedOutcomes: outcomes.filter((o) => o.status === "failed"),
  };
}

export function buildRetryPayloads(
  payloads: CreateListingPayload[],
  outcomes: StudioPublishItemOutcome[]
): CreateListingPayload[] {
  const failedKeys = new Set(
    outcomes
      .filter((o) => o.status === "failed")
      .map((o) => duplicateKey(o.connectionId, o.inventoryItemId))
  );
  return payloads.filter((p) =>
    failedKeys.has(duplicateKey(p.connectionId, p.inventoryItemId))
  );
}
