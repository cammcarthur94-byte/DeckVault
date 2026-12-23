/**
 * Shared inventory table helpers used by both the Inventory API (server-side
 * filtering/sorting/pagination) and the Inventory workspace (client UI).
 *
 * Every value comes from real inventory and marketplace rows. Currencies are
 * never converted or blended: listing prices are grouped per original currency.
 */

export type InventorySortKey =
  | "date_added"
  | "name"
  | "sku"
  | "quantity"
  | "market_value"
  | "listing_price"
  | "cost_basis"
  | "listing_status"
  | "location";

export type SortDirection = "asc" | "desc";

export type InventoryMissingDataKey =
  | "cost"
  | "market"
  | "listing"
  | "location"
  | "image";

export type InventoryIssueKey =
  | "sold_out"
  | "oversell"
  | "excluded"
  | "sync_error"
  | "no_listing";

export interface InventoryFilterState {
  q: string;
  game: string;
  status: string;
  locationId: string;
  set: string;
  condition: string;
  marketplace: string;
  priceMin: string;
  priceMax: string;
  qtyMin: string;
  qtyMax: string;
  rarity: string;
  finish: string;
  printing: string;
  missing: InventoryMissingDataKey[];
  dateFrom: string;
  dateTo: string;
  issues: InventoryIssueKey[];
}

export const DEFAULT_INVENTORY_FILTERS: InventoryFilterState = {
  q: "",
  game: "all",
  status: "all",
  locationId: "all",
  set: "",
  condition: "all",
  marketplace: "all",
  priceMin: "",
  priceMax: "",
  qtyMin: "",
  qtyMax: "",
  rarity: "",
  finish: "",
  printing: "",
  missing: [],
  dateFrom: "",
  dateTo: "",
  issues: [],
};

export const MISSING_DATA_OPTIONS: Array<{
  value: InventoryMissingDataKey;
  label: string;
}> = [
  { value: "cost", label: "Missing cost basis" },
  { value: "market", label: "Missing market value" },
  { value: "listing", label: "Missing listing price" },
  { value: "location", label: "No location" },
  { value: "image", label: "No card image" },
];

export const INVENTORY_ISSUE_OPTIONS: Array<{
  value: InventoryIssueKey;
  label: string;
}> = [
  { value: "sold_out", label: "Sold out" },
  { value: "oversell", label: "Oversell risk" },
  { value: "excluded", label: "Excluded from listing" },
  { value: "sync_error", label: "Listing sync error" },
  { value: "no_listing", label: "Not listed" },
];

export interface InventoryListingConnection {
  provider?: string | null;
  account_identifier?: string | null;
  shop_domain?: string | null;
}

export interface InventoryListingPriceRow {
  id?: string;
  connection_id?: string | null;
  title?: string | null;
  status?: string | null;
  quantity?: number | string | null;
  listing_price?: number | string | null;
  currency?: string | null;
  external_listing_id?: string | null;
  connection?:
    | InventoryListingConnection
    | InventoryListingConnection[]
    | null;
}

export interface InventoryTableRow {
  id: string;
  sku: string;
  card_name: string;
  game_slug?: string | null;
  set_name?: string | null;
  set_code?: string | null;
  card_number?: string | null;
  rarity?: string | null;
  finish?: string | null;
  printing?: string | null;
  language?: string | null;
  condition?: string | null;
  quantity?: number | string | null;
  reserved_quantity?: number | string | null;
  sold_quantity?: number | string | null;
  acquisition_cost?: number | string | null;
  estimated_market_value?: number | string | null;
  listing_price?: number | string | null;
  currency?: string | null;
  location_id?: string | null;
  location?: { code?: string | null; path?: string | null } | null;
  location_allocations?: Array<{
    location_id?: string | null;
    quantity?: number | string | null;
    location?: { code?: string | null; path?: string | null } | null;
  }>;
  marketplace_listings?: InventoryListingPriceRow[];
  image_url?: string | null;
  card_catalog?:
    | { image_url?: string | null }
    | Array<{ image_url?: string | null }>
    | null;
  listing_status?: string | null;
  created_at?: string | null;
  archived_at?: string | null;
  merged_into_item_id?: string | null;
}

export function isActiveInventoryRow(
  row: Pick<InventoryTableRow, "archived_at" | "merged_into_item_id">
): boolean {
  return !row.archived_at && !row.merged_into_item_id;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toNumber(value: unknown, fallback = 0): number {
  return toNullableNumber(value) ?? fallback;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

export function unwrapConnection(
  connection: InventoryListingPriceRow["connection"]
): InventoryListingConnection | null {
  if (!connection) return null;
  return Array.isArray(connection) ? connection[0] ?? null : connection;
}

export function getRowImageUrl(row: InventoryTableRow): string | null {
  if (row.image_url) return row.image_url;
  const catalog = Array.isArray(row.card_catalog)
    ? row.card_catalog[0]
    : row.card_catalog;
  return catalog?.image_url ?? null;
}

export function getRowQuantity(row: InventoryTableRow): number {
  return Math.max(0, Math.floor(toNumber(row.quantity, 0)));
}

export function getRowReserved(row: InventoryTableRow): number {
  return Math.max(0, Math.floor(toNumber(row.reserved_quantity, 0)));
}

export function getRowAvailable(row: InventoryTableRow): number {
  return Math.max(0, getRowQuantity(row) - getRowReserved(row));
}

export function getRowListings(row: InventoryTableRow): InventoryListingPriceRow[] {
  return Array.isArray(row.marketplace_listings)
    ? row.marketplace_listings
    : [];
}

export function getRowLocationLabel(row: InventoryTableRow): string {
  if (row.location?.code) return row.location.code;
  if (row.location?.path) return row.location.path;
  const alloc = row.location_allocations?.find((entry) => entry.location?.code);
  if (alloc?.location?.code) return alloc.location.code;
  return "";
}

const NON_ACTIVE_LISTING_STATUSES = new Set([
  "ended",
  "archived",
  "closed",
  "deleted",
  "inactive",
]);

function isLiveListingStatus(status: string | null | undefined): boolean {
  return !NON_ACTIVE_LISTING_STATUSES.has(str(status).trim().toLowerCase());
}

export interface ListingPriceEntry {
  currency: string;
  min: number;
  max: number;
  count: number;
}

export interface ListingPriceSummary {
  /** marketplace = actual marketplace listing rows, manual = stored listing price, none = missing. */
  source: "marketplace" | "manual" | "none";
  /** One entry per currency. Currencies are never blended. */
  entries: ListingPriceEntry[];
}

/**
 * Builds the listing price summary for one inventory row.
 * Actual live marketplace listing prices take priority; the row's manual
 * listing price is used only when no marketplace listing has a price.
 */
export function getListingPriceSummary(
  row: InventoryTableRow
): ListingPriceSummary {
  const groups = new Map<string, number[]>();
  const fallbackCurrency = (str(row.currency) || "USD").toUpperCase();
  for (const listing of getRowListings(row)) {
    if (!isLiveListingStatus(listing.status)) continue;
    const price = toNullableNumber(listing.listing_price);
    if (price === null || price < 0) continue;
    const currency = (str(listing.currency) || fallbackCurrency).toUpperCase();
    const list = groups.get(currency) ?? [];
    list.push(price);
    groups.set(currency, list);
  }
  if (groups.size > 0) {
    const entries: ListingPriceEntry[] = Array.from(groups.entries())
      .map(([currency, prices]) => ({
        currency,
        min: Math.min(...prices),
        max: Math.max(...prices),
        count: prices.length,
      }))
      .sort((a, b) => a.currency.localeCompare(b.currency));
    return { source: "marketplace", entries };
  }

  const manual = toNullableNumber(row.listing_price);
  if (manual !== null && manual >= 0) {
    return {
      source: "manual",
      entries: [
        {
          currency: fallbackCurrency,
          min: manual,
          max: manual,
          count: 1,
        },
      ],
    };
  }
  return { source: "none", entries: [] };
}

export function getListingPriceNumber(row: InventoryTableRow): number | null {
  const summary = getListingPriceSummary(row);
  if (summary.entries.length === 0) return null;
  return Math.min(...summary.entries.map((entry) => entry.min));
}

export function formatMoney(value: number, currency: string): string {
  const code = (currency || "USD").toUpperCase();
  const safe = Number.isFinite(value) ? value : 0;
  try {
    const digits = code === "JPY" ? 0 : 2;
    const formatted = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(safe);
    return formatted;
  } catch {
    return `${code} ${safe.toFixed(2)}`;
  }
}

export function formatPriceRange(min: number, max: number, currency: string): string {
  if (min === max) return formatMoney(min, currency);
  return `${formatMoney(min, currency)} – ${formatMoney(max, currency)}`;
}

export function formatListingPriceEntries(
  entries: readonly ListingPriceEntry[]
): string[] {
  return entries.map((entry) =>
    formatPriceRange(entry.min, entry.max, entry.currency)
  );
}

export function formatListingPriceSummary(summary: ListingPriceSummary): string[] {
  if (summary.source === "none" || summary.entries.length === 0) {
    return ["Not set"];
  }
  return formatListingPriceEntries(summary.entries);
}

export function formatOptionalMoney(
  value: unknown,
  currency: string | null | undefined
): string {
  const parsed = toNullableNumber(value);
  if (parsed === null) return "Not set";
  return formatMoney(parsed, str(currency) || "USD");
}

export function formatConditionText(condition: string | null | undefined): string {
  const raw = str(condition).trim();
  if (!raw) return "—";
  return raw
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function formatListingStatusText(status: string | null | undefined): string {
  const raw = str(status).trim();
  if (!raw) return "—";
  return raw
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

const STATUS_SORT_RANK: Record<string, number> = {
  listed: 0,
  partially_listed: 1,
  draft: 2,
  unlisted: 3,
  sold_out: 4,
  excluded: 5,
};

function compareNullableNumbers(
  a: number | null,
  b: number | null,
  direction: SortDirection
): number {
  const aMissing = a === null;
  const bMissing = b === null;
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1; // missing values always last
  if (bMissing) return -1;
  return direction === "asc" ? a - b : b - a;
}

function compareNullableStrings(
  a: string,
  b: string,
  direction: SortDirection
): number {
  const aMissing = !a;
  const bMissing = !b;
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;
  const cmp = a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  return direction === "asc" ? cmp : -cmp;
}

export function compareInventoryRows(
  a: InventoryTableRow,
  b: InventoryTableRow,
  key: InventorySortKey,
  direction: SortDirection
): number {
  let result = 0;
  switch (key) {
    case "name":
      result = compareNullableStrings(a.card_name, b.card_name, direction);
      break;
    case "sku":
      result = compareNullableStrings(a.sku, b.sku, direction);
      break;
    case "quantity":
      result = compareNullableNumbers(
        getRowQuantity(a),
        getRowQuantity(b),
        direction
      );
      break;
    case "market_value":
      result = compareNullableNumbers(
        toNullableNumber(a.estimated_market_value),
        toNullableNumber(b.estimated_market_value),
        direction
      );
      break;
    case "listing_price":
      result = compareNullableNumbers(
        getListingPriceNumber(a),
        getListingPriceNumber(b),
        direction
      );
      break;
    case "cost_basis":
      result = compareNullableNumbers(
        toNullableNumber(a.acquisition_cost),
        toNullableNumber(b.acquisition_cost),
        direction
      );
      break;
    case "listing_status": {
      const rankA = STATUS_SORT_RANK[str(a.listing_status).toLowerCase()] ?? 99;
      const rankB = STATUS_SORT_RANK[str(b.listing_status).toLowerCase()] ?? 99;
      result = direction === "asc" ? rankA - rankB : rankB - rankA;
      break;
    }
    case "location":
      result = compareNullableStrings(
        getRowLocationLabel(a),
        getRowLocationLabel(b),
        direction
      );
      break;
    case "date_added":
    default: {
      const ta = Date.parse(str(a.created_at));
      const tb = Date.parse(str(b.created_at));
      result = compareNullableNumbers(
        Number.isFinite(ta) ? ta : null,
        Number.isFinite(tb) ? tb : null,
        direction
      );
      break;
    }
  }
  if (result !== 0) return result;
  // Stable tie-breaker so pagination never duplicates or drops rows.
  return a.id.localeCompare(b.id);
}

export function sortInventoryRows<T extends InventoryTableRow>(
  rows: readonly T[],
  key: InventorySortKey,
  direction: SortDirection
): T[] {
  return [...rows].sort((a, b) => compareInventoryRows(a, b, key, direction));
}

export interface InventoryFilterOptions {
  marketplaces: string[];
  conditions: string[];
  sets: string[];
  rarities: string[];
  finishes: string[];
  printings: string[];
}

function containsText(value: unknown, needle: string): boolean {
  return str(value).toLowerCase().includes(needle);
}

function listingProviders(row: InventoryTableRow): string[] {
  return getRowListings(row)
    .map((listing) => {
      const conn = unwrapConnection(listing.connection);
      return str(conn?.provider).toLowerCase();
    })
    .filter(Boolean);
}

export function getInventoryIssues(row: InventoryTableRow): InventoryIssueKey[] {
  const issues = new Set<InventoryIssueKey>();
  const status = str(row.listing_status).toLowerCase();
  const listings = getRowListings(row);
  const available = getRowAvailable(row);
  const activeListings = listings.filter((listing) => {
    const s = str(listing.status).toLowerCase();
    return s === "active";
  });

  if (status === "sold_out" || (available <= 0 && activeListings.length > 0)) {
    issues.add("sold_out");
  }
  if (status === "excluded") issues.add("excluded");
  if (
    activeListings.some(
      (listing) => toNumber(listing.quantity, 0) > available
    )
  ) {
    issues.add("oversell");
  }
  if (
    listings.some((listing) => {
      const s = str(listing.status).toLowerCase();
      return s === "error" || s === "failed";
    })
  ) {
    issues.add("sync_error");
  }
  if (listings.length === 0) issues.add("no_listing");

  return Array.from(issues);
}

export function matchesInventoryFilters(
  row: InventoryTableRow,
  filters: InventoryFilterState
): boolean {
  const q = filters.q.trim().toLowerCase();
  if (q) {
    const haystack = [
      row.card_name,
      row.sku,
      str(row.set_name),
      str(row.set_code),
      str(row.card_number),
      str(row.game_slug),
      str(row.rarity),
      str(row.finish),
      str(row.printing),
      getRowLocationLabel(row),
      row.location?.path ?? "",
      ...getRowListings(row).flatMap((listing) => {
        const conn = unwrapConnection(listing.connection);
        return [
          str(listing.title),
          str(conn?.provider),
          str(conn?.account_identifier),
          str(conn?.shop_domain),
        ];
      }),
    ]
      .join(" ")
      .toLowerCase();
    if (!haystack.includes(q)) return false;
  }

  if (filters.game !== "all" && str(row.game_slug) !== filters.game) {
    return false;
  }
  if (filters.status !== "all" && str(row.listing_status) !== filters.status) {
    return false;
  }
  if (filters.locationId === "unassigned") {
    if (row.location_id) return false;
  } else if (
    filters.locationId !== "all" &&
    row.location_id !== filters.locationId
  ) {
    return false;
  }
  if (filters.set.trim() && !containsText(row.set_name, filters.set.trim().toLowerCase())) {
    return false;
  }
  if (filters.condition !== "all" && str(row.condition) !== filters.condition) {
    return false;
  }
  if (filters.marketplace !== "all") {
    const wanted = filters.marketplace.toLowerCase();
    if (!listingProviders(row).includes(wanted)) return false;
  }
  if (filters.rarity.trim() && !containsText(row.rarity, filters.rarity.trim().toLowerCase())) {
    return false;
  }
  if (filters.finish.trim() && !containsText(row.finish, filters.finish.trim().toLowerCase())) {
    return false;
  }
  if (
    filters.printing.trim() &&
    !containsText(row.printing, filters.printing.trim().toLowerCase())
  ) {
    return false;
  }

  const priceMin = toNullableNumber(filters.priceMin);
  const priceMax = toNullableNumber(filters.priceMax);
  if (priceMin !== null || priceMax !== null) {
    const market = toNullableNumber(row.estimated_market_value);
    if (market === null) return false;
    if (priceMin !== null && market < priceMin) return false;
    if (priceMax !== null && market > priceMax) return false;
  }

  const qtyMin = toNullableNumber(filters.qtyMin);
  const qtyMax = toNullableNumber(filters.qtyMax);
  if (qtyMin !== null || qtyMax !== null) {
    const qty = getRowQuantity(row);
    if (qtyMin !== null && qty < qtyMin) return false;
    if (qtyMax !== null && qty > qtyMax) return false;
  }

  if (filters.missing.length > 0) {
    const summary = getListingPriceSummary(row);
    const missingMatch = filters.missing.some((key) => {
      switch (key) {
        case "cost":
          return toNullableNumber(row.acquisition_cost) === null;
        case "market":
          return toNullableNumber(row.estimated_market_value) === null;
        case "listing":
          return summary.source === "none";
        case "location":
          return !row.location_id && !row.location_allocations?.length;
        case "image":
          return !getRowImageUrl(row);
      }
    });
    if (!missingMatch) return false;
  }

  if (filters.dateFrom.trim() || filters.dateTo.trim()) {
    const created = Date.parse(str(row.created_at));
    if (!Number.isFinite(created)) return false;
    if (filters.dateFrom.trim()) {
      const from = Date.parse(`${filters.dateFrom.trim()}T00:00:00.000Z`);
      if (Number.isFinite(from) && created < from) return false;
    }
    if (filters.dateTo.trim()) {
      const to = Date.parse(`${filters.dateTo.trim()}T23:59:59.999Z`);
      if (Number.isFinite(to) && created > to) return false;
    }
  }

  if (filters.issues.length > 0) {
    const issues = getInventoryIssues(row);
    if (!filters.issues.some((issue) => issues.includes(issue))) return false;
  }

  return true;
}

export function hasActiveInventoryFilters(filters: InventoryFilterState): boolean {
  const defaults = DEFAULT_INVENTORY_FILTERS;
  return (
    filters.q.trim() !== defaults.q ||
    filters.game !== defaults.game ||
    filters.status !== defaults.status ||
    filters.locationId !== defaults.locationId ||
    filters.set.trim() !== defaults.set ||
    filters.condition !== defaults.condition ||
    filters.marketplace !== defaults.marketplace ||
    filters.priceMin.trim() !== defaults.priceMin ||
    filters.priceMax.trim() !== defaults.priceMax ||
    filters.qtyMin.trim() !== defaults.qtyMin ||
    filters.qtyMax.trim() !== defaults.qtyMax ||
    filters.rarity.trim() !== defaults.rarity ||
    filters.finish.trim() !== defaults.finish ||
    filters.printing.trim() !== defaults.printing ||
    filters.missing.length > 0 ||
    filters.dateFrom.trim() !== defaults.dateFrom ||
    filters.dateTo.trim() !== defaults.dateTo ||
    filters.issues.length > 0
  );
}

function normalizeStringArray<T extends string>(
  value: unknown,
  allowed: readonly T[]
): T[] {
  if (!Array.isArray(value)) return [];
  const allowedSet = new Set<string>(allowed);
  return Array.from(
    new Set(
      value.filter(
        (entry): entry is T =>
          typeof entry === "string" && allowedSet.has(entry)
      )
    )
  );
}

export function normalizeInventoryFilters(raw: unknown): InventoryFilterState {
  const input =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const stringOr = (key: keyof InventoryFilterState, fallback = "") => {
    const value = input[key];
    return typeof value === "string" ? value : fallback;
  };
  return {
    q: stringOr("q"),
    game: stringOr("game", "all") || "all",
    status: stringOr("status", "all") || "all",
    locationId: stringOr("locationId", "all") || "all",
    set: stringOr("set"),
    condition: stringOr("condition", "all") || "all",
    marketplace: stringOr("marketplace", "all") || "all",
    priceMin: stringOr("priceMin"),
    priceMax: stringOr("priceMax"),
    qtyMin: stringOr("qtyMin"),
    qtyMax: stringOr("qtyMax"),
    rarity: stringOr("rarity"),
    finish: stringOr("finish"),
    printing: stringOr("printing"),
    missing: normalizeStringArray(input.missing, [
      "cost",
      "market",
      "listing",
      "location",
      "image",
    ]),
    dateFrom: stringOr("dateFrom"),
    dateTo: stringOr("dateTo"),
    issues: normalizeStringArray(input.issues, [
      "sold_out",
      "oversell",
      "excluded",
      "sync_error",
      "no_listing",
    ]),
  };
}

const SORT_KEYS: readonly InventorySortKey[] = [
  "date_added",
  "name",
  "sku",
  "quantity",
  "market_value",
  "listing_price",
  "cost_basis",
  "listing_status",
  "location",
];

export interface InventorySortState {
  key: InventorySortKey;
  direction: SortDirection;
}

export const DEFAULT_INVENTORY_SORT: InventorySortState = {
  key: "date_added",
  direction: "desc",
};

export function parseInventorySort(
  sortParam: string | null | undefined,
  dirParam?: string | null | undefined
): InventorySortState {
  const sort = (sortParam || "").trim();
  const dir = (dirParam || "").trim().toLowerCase();
  const direction: SortDirection = dir === "asc" ? "asc" : "desc";

  // Legacy sort values kept for existing links and API callers.
  const legacy: Record<string, InventorySortState> = {
    newest: { key: "date_added", direction: "desc" },
    oldest: { key: "date_added", direction: "asc" },
    name: { key: "name", direction: "asc" },
    qty_desc: { key: "quantity", direction: "desc" },
    price_desc: { key: "listing_price", direction: "desc" },
  };
  if (legacy[sort]) return legacy[sort];
  if ((SORT_KEYS as readonly string[]).includes(sort)) {
    return { key: sort as InventorySortKey, direction };
  }
  return { ...DEFAULT_INVENTORY_SORT };
}

function splitList(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function parseInventoryFiltersFromSearchParams(
  params: URLSearchParams
): InventoryFilterState {
  return normalizeInventoryFilters({
    q: params.get("q") ?? "",
    game: params.get("game") ?? "all",
    status: params.get("status") ?? "all",
    locationId: params.get("locationId") ?? "all",
    set: params.get("set") ?? "",
    condition: params.get("condition") ?? "all",
    marketplace: params.get("marketplace") ?? "all",
    priceMin: params.get("priceMin") ?? "",
    priceMax: params.get("priceMax") ?? "",
    qtyMin: params.get("qtyMin") ?? "",
    qtyMax: params.get("qtyMax") ?? "",
    rarity: params.get("rarity") ?? "",
    finish: params.get("finish") ?? "",
    printing: params.get("printing") ?? "",
    missing: splitList(params.get("missing")),
    dateFrom: params.get("dateFrom") ?? "",
    dateTo: params.get("dateTo") ?? "",
    issues: splitList(params.get("issues")),
  });
}

export function buildInventorySearchParams(params: {
  filters: InventoryFilterState;
  sort: InventorySortState;
  page: number;
  pageSize: number;
}): URLSearchParams {
  const { filters, sort, page, pageSize } = params;
  const qs = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    sort: sort.key,
    dir: sort.direction,
  });
  if (filters.q.trim()) qs.set("q", filters.q.trim());
  if (filters.game !== "all") qs.set("game", filters.game);
  if (filters.status !== "all") qs.set("status", filters.status);
  if (filters.locationId !== "all") qs.set("locationId", filters.locationId);
  if (filters.set.trim()) qs.set("set", filters.set.trim());
  if (filters.condition !== "all") qs.set("condition", filters.condition);
  if (filters.marketplace !== "all") qs.set("marketplace", filters.marketplace);
  if (filters.priceMin.trim()) qs.set("priceMin", filters.priceMin.trim());
  if (filters.priceMax.trim()) qs.set("priceMax", filters.priceMax.trim());
  if (filters.qtyMin.trim()) qs.set("qtyMin", filters.qtyMin.trim());
  if (filters.qtyMax.trim()) qs.set("qtyMax", filters.qtyMax.trim());
  if (filters.rarity.trim()) qs.set("rarity", filters.rarity.trim());
  if (filters.finish.trim()) qs.set("finish", filters.finish.trim());
  if (filters.printing.trim()) qs.set("printing", filters.printing.trim());
  if (filters.missing.length > 0) qs.set("missing", filters.missing.join(","));
  if (filters.dateFrom.trim()) qs.set("dateFrom", filters.dateFrom.trim());
  if (filters.dateTo.trim()) qs.set("dateTo", filters.dateTo.trim());
  if (filters.issues.length > 0) qs.set("issues", filters.issues.join(","));
  return qs;
}

export function buildInventoryFilterOptions(
  rows: readonly InventoryTableRow[]
): InventoryFilterOptions {
  const sets = new Set<string>();
  const conditions = new Set<string>();
  const marketplaces = new Set<string>();
  const rarities = new Set<string>();
  const finishes = new Set<string>();
  const printings = new Set<string>();
  for (const row of rows) {
    if (row.set_name) sets.add(row.set_name);
    if (row.condition) conditions.add(row.condition);
    if (row.rarity) rarities.add(row.rarity);
    if (row.finish) finishes.add(row.finish);
    if (row.printing) printings.add(row.printing);
    for (const listing of getRowListings(row)) {
      const conn = unwrapConnection(listing.connection);
      const provider = str(conn?.provider).toLowerCase();
      if (provider) marketplaces.add(provider);
    }
  }
  const sorted = (values: Set<string>) =>
    Array.from(values).sort((a, b) => a.localeCompare(b));
  return {
    marketplaces: sorted(marketplaces),
    conditions: sorted(conditions),
    sets: sorted(sets),
    rarities: sorted(rarities),
    finishes: sorted(finishes),
    printings: sorted(printings),
  };
}

/* -------------------------------------------------------------------------- */
/* Column layout, density, saved views                                        */
/* -------------------------------------------------------------------------- */

export type InventoryColumnId =
  | "card"
  | "sku"
  | "condition"
  | "quantity"
  | "market_value"
  | "listing_price"
  | "cost_basis"
  | "location"
  | "status";

export interface InventoryColumnDef {
  id: InventoryColumnId;
  label: string;
  align: "left" | "right";
  sortKey: InventorySortKey | null;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  hideable: boolean;
}

export const INVENTORY_COLUMN_DEFS: readonly InventoryColumnDef[] = [
  {
    id: "card",
    label: "Card / Set",
    align: "left",
    sortKey: "name",
    defaultWidth: 320,
    minWidth: 220,
    maxWidth: 640,
    hideable: false,
  },
  {
    id: "sku",
    label: "SKU",
    align: "left",
    sortKey: "sku",
    defaultWidth: 132,
    minWidth: 96,
    maxWidth: 260,
    hideable: true,
  },
  {
    id: "condition",
    label: "Condition",
    align: "left",
    sortKey: null,
    defaultWidth: 112,
    minWidth: 92,
    maxWidth: 180,
    hideable: true,
  },
  {
    id: "quantity",
    label: "Qty",
    align: "right",
    sortKey: "quantity",
    defaultWidth: 78,
    minWidth: 64,
    maxWidth: 160,
    hideable: true,
  },
  {
    id: "market_value",
    label: "Market Value",
    align: "right",
    sortKey: "market_value",
    defaultWidth: 126,
    minWidth: 104,
    maxWidth: 220,
    hideable: true,
  },
  {
    id: "listing_price",
    label: "Listing Price",
    align: "right",
    sortKey: "listing_price",
    defaultWidth: 158,
    minWidth: 116,
    maxWidth: 300,
    hideable: true,
  },
  {
    id: "cost_basis",
    label: "Cost Basis",
    align: "right",
    sortKey: "cost_basis",
    defaultWidth: 118,
    minWidth: 96,
    maxWidth: 220,
    hideable: true,
  },
  {
    id: "location",
    label: "Location",
    align: "left",
    sortKey: "location",
    defaultWidth: 112,
    minWidth: 84,
    maxWidth: 240,
    hideable: true,
  },
  {
    id: "status",
    label: "Status",
    align: "left",
    sortKey: "listing_status",
    defaultWidth: 118,
    minWidth: 92,
    maxWidth: 200,
    hideable: true,
  },
];

export type InventoryDensity = "compact" | "comfortable";

export interface InventoryTableLayout {
  density: InventoryDensity;
  columnOrder: InventoryColumnId[];
  visibleColumns: InventoryColumnId[];
  columnWidths: Partial<Record<InventoryColumnId, number>>;
}

export const DEFAULT_INVENTORY_LAYOUT: InventoryTableLayout = {
  density: "compact",
  columnOrder: INVENTORY_COLUMN_DEFS.map((def) => def.id),
  visibleColumns: INVENTORY_COLUMN_DEFS.map((def) => def.id),
  columnWidths: Object.fromEntries(
    INVENTORY_COLUMN_DEFS.map((def) => [def.id, def.defaultWidth])
  ),
};

export function getInventoryColumnDef(
  id: InventoryColumnId
): InventoryColumnDef {
  return (
    INVENTORY_COLUMN_DEFS.find((def) => def.id === id) ??
    INVENTORY_COLUMN_DEFS[0]
  );
}

function isColumnId(value: unknown): value is InventoryColumnId {
  return (
    typeof value === "string" &&
    INVENTORY_COLUMN_DEFS.some((def) => def.id === value)
  );
}

export function clampColumnWidth(id: InventoryColumnId, width: unknown): number {
  const def = getInventoryColumnDef(id);
  const parsed = toNullableNumber(width);
  if (parsed === null) return def.defaultWidth;
  return Math.round(Math.min(def.maxWidth, Math.max(def.minWidth, parsed)));
}

export function normalizeInventoryTableLayout(raw: unknown): InventoryTableLayout {
  const input =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const density: InventoryDensity =
    input.density === "comfortable" ? "comfortable" : "compact";

  const rawOrder = Array.isArray(input.columnOrder)
    ? input.columnOrder.filter(isColumnId)
    : [];
  const seen = new Set<InventoryColumnId>();
  const columnOrder: InventoryColumnId[] = [];
  for (const id of [...rawOrder, ...DEFAULT_INVENTORY_LAYOUT.columnOrder]) {
    if (seen.has(id)) continue;
    seen.add(id);
    columnOrder.push(id);
  }

  const rawVisible = Array.isArray(input.visibleColumns)
    ? input.visibleColumns.filter(isColumnId)
    : null;
  const visibleSet = new Set<InventoryColumnId>(
    rawVisible ?? DEFAULT_INVENTORY_LAYOUT.visibleColumns
  );
  // The primary card column must always stay visible.
  visibleSet.add("card");
  const visibleColumns = columnOrder.filter((id) => visibleSet.has(id));

  const rawWidths =
    input.columnWidths && typeof input.columnWidths === "object"
      ? (input.columnWidths as Record<string, unknown>)
      : {};
  const columnWidths: Partial<Record<InventoryColumnId, number>> = {};
  for (const def of INVENTORY_COLUMN_DEFS) {
    columnWidths[def.id] =
      def.id in rawWidths
        ? clampColumnWidth(def.id, rawWidths[def.id])
        : def.defaultWidth;
  }

  return { density, columnOrder, visibleColumns, columnWidths };
}

export interface SavedInventoryView {
  id: string;
  name: string;
  filters: InventoryFilterState;
  sort: InventorySortState;
  layout?: InventoryTableLayout;
}

export function normalizeSavedInventoryViews(raw: unknown): SavedInventoryView[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedInventoryView[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (!name) continue;
    const id =
      typeof record.id === "string" && record.id
        ? record.id
        : `${Date.now()}-${out.length}`;
    const sortRaw = record.sort;
    const sort = Array.isArray(sortRaw)
      ? DEFAULT_INVENTORY_SORT
      : parseInventorySort(
          (sortRaw as { key?: string } | undefined)?.key,
          (sortRaw as { direction?: string } | undefined)?.direction
        );
    out.push({
      id,
      name: name.slice(0, 60),
      filters: normalizeInventoryFilters(record.filters),
      sort,
      ...(record.layout
        ? { layout: normalizeInventoryTableLayout(record.layout) }
        : {}),
    });
  }
  return out;
}

export interface PersistedInventoryViewState {
  layout: InventoryTableLayout;
  savedViews: SavedInventoryView[];
  filters: InventoryFilterState;
  sort: InventorySortState;
}

export const DEFAULT_PERSISTED_INVENTORY_STATE: PersistedInventoryViewState = {
  layout: DEFAULT_INVENTORY_LAYOUT,
  savedViews: [],
  filters: DEFAULT_INVENTORY_FILTERS,
  sort: DEFAULT_INVENTORY_SORT,
};

export function normalizePersistedInventoryState(
  raw: unknown
): PersistedInventoryViewState {
  const input =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    layout: normalizeInventoryTableLayout(input.layout),
    savedViews: normalizeSavedInventoryViews(input.savedViews),
    filters: normalizeInventoryFilters(input.filters),
    sort: parseInventorySort(
      (input.sort as { key?: string } | undefined)?.key,
      (input.sort as { direction?: string } | undefined)?.direction
    ),
  };
}
