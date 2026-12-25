import { createSupabaseServerClient } from "@/lib/supabase/server";
import { buildInventoryCleanupReport } from "@/lib/inventory/cleanup";
import {
  pickInventoryDisplayCurrency,
  summarizeInventory,
} from "@/lib/inventory/selectors";
import { isMissingMergeSchemaError } from "@/lib/inventory/merge-server";
import type {
  MergeInventoryRecord,
  MergeMarketplaceListing,
} from "@/lib/inventory/merge";
import {
  deduplicateMarketplaceConnections,
  getConnectionAccountLabel,
} from "@/lib/listings/create-workflow";
import {
  computeMarketplaceHealthStatus,
  getDiagnosticsAccountLabel,
  type MarketplaceHealthStatus,
} from "@/lib/marketplaces/diagnostics";
import { validateEbayConnectionPolicies } from "@/lib/marketplaces/ebay-workflows";
import type {
  EbayBusinessPolicyRecord,
  MarketplaceConnectionRecord,
} from "@/lib/marketplaces/types";

export type DashboardDatePreset = "today" | "7d" | "30d" | "90d" | "custom";

export interface DashboardDateRange {
  preset: DashboardDatePreset;
  fromIso: string;
  toIso: string;
  label: string;
}

export interface DashboardKpis {
  inventoryValue: number | null;
  costBasis: number | null;
  valuedUnits: number;
  totalCards: number;
  availableCards: number;
  uniqueItems: number;
  /** Units in currencies other than the workspace base currency. */
  otherCurrencyUnits: number;
  activeListings: number;
  connectedAccounts: number;
  salesRevenue: number | null;
  completedOrders: number;
  openOrders: number;
  ordersAwaitingFulfillment: number;
  currency: string;
}

export interface DashboardPerformancePoint {
  dateKey: string;
  label: string;
  revenue: number;
  orders: number;
  listingsCreated: number;
}

export interface DashboardPerformance {
  revenue: number;
  hasSales: boolean;
  completedOrders: number;
  cardsListed: number;
  averageSellingPrice: number | null;
  series: DashboardPerformancePoint[];
}

export interface DashboardMarketplaceHealthItem {
  connectionId: string;
  provider: string;
  accountLabel: string;
  healthStatus: MarketplaceHealthStatus;
  activeListings: number;
  errorCount: number;
  lastSyncedAt: string | null;
}

export interface DashboardActionIssue {
  id: string;
  label: string;
  description: string;
  count: number;
  href: string;
  actionLabel: string;
  priority: "critical" | "needs_review" | "cleanup";
}

export interface DashboardActionCenter {
  critical: DashboardActionIssue[];
  needsReview: DashboardActionIssue[];
  cleanup: DashboardActionIssue[];
  totalIssues: number;
  criticalCount: number;
  needsReviewCount: number;
  cleanupCount: number;
}

export type DashboardActivityKind =
  | "scan"
  | "listing_published"
  | "listing_failed"
  | "sync"
  | "order";

export interface DashboardActivityEvent {
  id: string;
  kind: DashboardActivityKind;
  title: string;
  summary: string;
  status: "success" | "warning" | "error" | "info";
  statusLabel: string;
  timestamp: string;
  href: string;
  actionLabel?: string;
  technicalDetails?: string | null;
  /** Number of underlying operations grouped into this event. */
  groupCount?: number;
  /** Individual records inside a grouped event (shown when expanded). */
  details?: Array<{ label: string; meta?: string | null }>;
  /** Provider key (for example shopify or ebay) used by activity search. */
  marketplace?: string | null;
}

export interface DashboardOverviewData {
  businessId: string;
  businessName?: string;
  currency: string;
  range: DashboardDateRange;
  kpis: DashboardKpis;
  performance: DashboardPerformance;
  marketplaceHealth: DashboardMarketplaceHealthItem[];
  actionCenter: DashboardActionCenter;
  recentActivity: DashboardActivityEvent[];
  generatedAt: string;
}

export function resolveDashboardDateRange(params: {
  preset?: string | null;
  from?: string | null;
  to?: string | null;
  now?: Date;
}): DashboardDateRange {
  const now = params.now ?? new Date();
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);

  const presetRaw = (params.preset || "30d").toLowerCase();
  const preset: DashboardDatePreset =
    presetRaw === "today" ||
    presetRaw === "7d" ||
    presetRaw === "30d" ||
    presetRaw === "90d" ||
    presetRaw === "custom"
      ? presetRaw
      : "30d";

  if (preset === "custom" && params.from && params.to) {
    const start = new Date(`${params.from}T00:00:00`);
    const end = new Date(`${params.to}T23:59:59.999`);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end) {
      return {
        preset: "custom",
        fromIso: start.toISOString(),
        toIso: end.toISOString(),
        label: `${start.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${end.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`,
      };
    }
  }

  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  if (preset === "today") {
    return {
      preset: "today",
      fromIso: start.toISOString(),
      toIso: endOfToday.toISOString(),
      label: "Today",
    };
  }

  const days = preset === "7d" ? 7 : preset === "90d" ? 90 : 30;
  start.setDate(start.getDate() - (days - 1));
  return {
    preset: preset === "custom" ? "30d" : preset,
    fromIso: start.toISOString(),
    toIso: endOfToday.toISOString(),
    label: `Last ${days} Days`,
  };
}

export interface ComputeDashboardInput {
  businessId: string;
  currency: string;
  range: DashboardDateRange;
  inventoryItems: Array<{
    id: string;
    sku: string;
    card_name: string;
    game_slug: string;
    set_name: string | null;
    card_number: string | null;
    rarity: string | null;
    finish: string | null;
    condition: string;
    language: string | null;
    card_catalog_id: string | null;
    quantity: number;
    reserved_quantity: number;
    acquisition_cost: number | null;
    estimated_market_value: number | null;
    currency: string | null;
    location_id: string | null;
    archived_at?: string | null;
    merged_into_item_id?: string | null;
  }>;
  locationAllocations?: Array<{
    inventory_item_id: string;
    location_id: string | null;
    quantity: number;
  }>;
  connections: MarketplaceConnectionRecord[];
  listings: Array<{
    id: string;
    connection_id: string;
    inventory_item_id: string;
    title: string;
    status: string;
    quantity: number;
    external_listing_id: string | null;
    external_product_id?: string | null;
    external_variant_id?: string | null;
    last_error: string | null;
    last_synced_at: string | null;
    created_at: string;
    updated_at?: string | null;
    metadata?: Record<string, unknown> | null;
  }>;
  orders: Array<{
    id: string;
    marketplace: string;
    external_order_id: string;
    order_status: string;
    total_value: number | null;
    currency: string | null;
    order_date: string;
  }>;
  scanSessions: Array<{
    id: string;
    name: string;
    status: string;
    total_items: number;
    needs_review_items: number;
    created_at: string;
    updated_at: string;
  }>;
  scanReviewCount: number;
  openConflicts?: Array<{
    id: string;
    inventory_item_id: string | null;
    listing_id: string | null;
    conflict_type: string;
    severity: string;
    status: string;
    details?: Record<string, unknown> | null;
  }>;
  syncJobs?: Array<{
    id: string;
    connection_id: string;
    provider: string;
    job_type: string;
    status: string;
    error_message?: string | null;
    completed_at?: string | null;
    created_at: string;
  }>;
  cachedEbayPolicies?: EbayBusinessPolicyRecord[];
  nowIso?: string;
}

function toDayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDayLabel(dayKey: string): string {
  const d = new Date(`${dayKey}T12:00:00`);
  if (Number.isNaN(d.getTime())) return dayKey;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function providerLabel(provider: string): string {
  const map: Record<string, string> = {
    ebay: "eBay",
    shopify: "Shopify",
    square: "Square",
    whatnot: "Whatnot",
    wix: "Wix",
    woocommerce: "WooCommerce",
    tcgplayer: "TCGplayer",
    mana_pool: "Mana Pool",
    misprint: "Misprint",
  };
  return map[provider.toLowerCase()] ?? provider;
}

/**
 * Pure computation of the entire Dashboard overview from raw workspace rows.
 * Guarantees accurate market valuation (separate from cost basis), deduplicated
 * active listings and marketplace accounts, non-overlapping Action Center counts,
 * and chronological unified activity.
 */
export function computeDashboardOverview(
  input: ComputeDashboardInput
): DashboardOverviewData {
  const {
    businessId,
    currency,
    range,
    inventoryItems,
    locationAllocations = [],
    connections,
    listings,
    orders,
    scanSessions,
    scanReviewCount,
    openConflicts = [],
    syncJobs = [],
    cachedEbayPolicies = [],
    nowIso = new Date().toISOString(),
  } = input;

  const baseCurrency = (currency || "USD").toUpperCase();
  const fromMs = Date.parse(range.fromIso);
  const toMs = Date.parse(range.toIso);

  const activeInventory = inventoryItems.filter(
    (item) => !item.archived_at && !item.merged_into_item_id
  );

  // 1. Inventory Value (Estimated Market Value of available stock) vs Cost Basis (secondary).
  // Uses the shared selector so Dashboard and Analytics use the same definitions.
  const inventorySummary = summarizeInventory(activeInventory, baseCurrency);
  const {
    totalCards,
    availableCards,
    uniqueItems,
    valuedUnits,
    otherCurrencyUnits,
  } = inventorySummary;

  // 2. Deduplicated marketplace connections & active listings (prevent duplicate DB rows from inflating totals)
  const dedupedConnections = deduplicateMarketplaceConnections(
    connections.map((c) => ({
      id: c.id,
      provider: c.provider,
      region: c.region,
      status: c.status,
      account_identifier: c.account_identifier,
      shop_domain: c.shop_domain,
      policies: c.policies as Record<string, unknown> | null,
      settings: c.settings as Record<string, unknown> | null,
    }))
  );
  const connRecordById = new Map(connections.map((c) => [c.id, c] as const));
  // Map every raw connection row onto its canonical deduped account so a
  // duplicate placeholder row cannot split or inflate listing counts.
  const canonicalConnIdByRawId = new Map<string, string>();
  for (const conn of connections) {
    const provider = (conn.provider || "").trim().toLowerCase();
    const account = getConnectionAccountLabel(conn)?.toLowerCase() ?? "";
    const match =
      dedupedConnections.find((d) => d.id === conn.id) ??
      dedupedConnections.find(
        (d) =>
          (d.provider || "").trim().toLowerCase() === provider &&
          (getConnectionAccountLabel(d)?.toLowerCase() ?? "") === account
      );
    if (match) canonicalConnIdByRawId.set(conn.id, match.id);
  }
  const canonicalConnId = (id: string) => canonicalConnIdByRawId.get(id) ?? id;

  const seenActiveKeys = new Set<string>();
  const activeCountByConn = new Map<string, number>();
  const errorCountByConn = new Map<string, number>();
  const failedListingItemIds = new Set<string>();
  const syncFailureItemIds = new Set<string>();

  for (const listing of listings) {
    const status = (listing.status || "").toLowerCase();
    if (status === "ended") continue;

    const connectionId = canonicalConnId(listing.connection_id);
    const extId = (
      listing.external_listing_id ||
      listing.external_product_id ||
      ""
    ).trim();
    const dedupKey = extId
      ? `${connectionId}::ext::${extId}`
      : `${connectionId}::row::${listing.id}`;

    if (status === "active") {
      if (!seenActiveKeys.has(dedupKey)) {
        seenActiveKeys.add(dedupKey);
        activeCountByConn.set(
          connectionId,
          (activeCountByConn.get(connectionId) ?? 0) + 1
        );
      }
    }

    const hasErrorText = Boolean(listing.last_error && listing.last_error.trim());
    if (status === "error" || status === "failed" || hasErrorText) {
      errorCountByConn.set(
        connectionId,
        (errorCountByConn.get(connectionId) ?? 0) + 1
      );
      if (status === "error" || status === "failed") {
        failedListingItemIds.add(listing.id);
      } else {
        syncFailureItemIds.add(listing.id);
      }
    }
  }

  for (const conflict of openConflicts) {
    if (conflict.status !== "open") continue;
    if (conflict.conflict_type === "sync_failure") {
      const key = conflict.listing_id || conflict.inventory_item_id || conflict.id;
      if (!failedListingItemIds.has(key)) {
        syncFailureItemIds.add(key);
      }
    }
  }

  const activeListings = seenActiveKeys.size;
  const connectedAccounts = dedupedConnections.filter(
    (c) => c.status === "connected" || c.status === "csv_only"
  ).length;

  // 3. Marketplace Health summary per unique connected account
  const marketplaceHealth: DashboardMarketplaceHealthItem[] = dedupedConnections.map(
    (dedupConn) => {
      const fullConn = connRecordById.get(dedupConn.id);
      const settings = (fullConn?.settings ?? {}) as Record<string, unknown>;
      const errorCount = errorCountByConn.get(dedupConn.id) ?? 0;

      let hasConfigBlocker = false;
      if (fullConn?.provider === "ebay" && fullConn.status === "connected") {
        const policiesForConn = cachedEbayPolicies.filter(
          (p) => p.connection_id === fullConn.id
        );
        const check = validateEbayConnectionPolicies({
          connection: fullConn,
          cachedPolicies: policiesForConn,
        });
        if (!check.valid) hasConfigBlocker = true;
      } else if (
        fullConn?.provider === "shopify" &&
        fullConn.status === "connected"
      ) {
        if (
          typeof settings.defaultLocationId !== "string" ||
          !settings.defaultLocationId
        ) {
          hasConfigBlocker = true;
        }
      }

      const isSyncing = syncJobs.some(
        (j) => canonicalConnId(j.connection_id) === dedupConn.id && j.status === "running"
      );

      const healthStatus = computeMarketplaceHealthStatus({
        connectionStatus: dedupConn.status,
        hasValidCredentials: dedupConn.status !== "error" && dedupConn.status !== "disconnected",
        hasConfigBlocker,
        hasOperationalFailure: errorCount > 0 || Boolean(fullConn?.last_error),
        isSyncing,
      });

      return {
        connectionId: dedupConn.id,
        provider: dedupConn.provider,
        accountLabel: fullConn
          ? getDiagnosticsAccountLabel(fullConn)
          : getConnectionAccountLabel(dedupConn) ||
            providerLabel(dedupConn.provider),
        healthStatus,
        activeListings: activeCountByConn.get(dedupConn.id) ?? 0,
        errorCount,
        lastSyncedAt: fullConn?.last_synced_at ?? null,
      };
    }
  );

  // 4. Orders, Revenue & Performance in selected date range
  const openStatuses = new Set([
    "new",
    "awaiting_fulfillment",
    "picking",
    "packed",
  ]);
  const awaitingStatuses = new Set(["new", "awaiting_fulfillment"]);

  let openOrders = 0;
  let ordersAwaitingFulfillment = 0;
  let rangeRevenue = 0;
  let rangeCompletedOrders = 0;

  const seriesMap = new Map<string, DashboardPerformancePoint>();
  // Pre-seed date buckets for continuous chart axis (up to 90 days)
  if (Number.isFinite(fromMs) && Number.isFinite(toMs) && fromMs <= toMs) {
    const spanDays = Math.min(
      92,
      Math.max(1, Math.ceil((toMs - fromMs) / (24 * 60 * 60 * 1000)))
    );
    const cursor = new Date(fromMs);
    for (let i = 0; i < spanDays; i += 1) {
      const key = toDayKey(cursor.toISOString());
      if (key && !seriesMap.has(key)) {
        seriesMap.set(key, {
          dateKey: key,
          label: formatDayLabel(key),
          revenue: 0,
          orders: 0,
          listingsCreated: 0,
        });
      }
      cursor.setDate(cursor.getDate() + 1);
    }
  }

  for (const order of orders) {
    if (openStatuses.has(order.order_status)) openOrders += 1;
    if (awaitingStatuses.has(order.order_status)) {
      ordersAwaitingFulfillment += 1;
    }

    const orderMs = Date.parse(order.order_date);
    const inRange =
      Number.isFinite(orderMs) && orderMs >= fromMs && orderMs <= toMs;
    const orderCurrency = String(order.currency || baseCurrency).toUpperCase();

    const normalizedOrderStatus = String(order.order_status ?? "")
      .trim()
      .toLowerCase();
    if (
      inRange &&
      (normalizedOrderStatus === "shipped" ||
        normalizedOrderStatus === "completed") &&
      order.total_value !== null &&
      orderCurrency === baseCurrency
    ) {
      const val = Number(order.total_value);
      if (Number.isFinite(val)) {
        rangeRevenue += val;
        rangeCompletedOrders += 1;
        const dayKey = toDayKey(order.order_date);
        const bucket = seriesMap.get(dayKey);
        if (bucket) {
          bucket.revenue = Number((bucket.revenue + val).toFixed(2));
          bucket.orders += 1;
        }
      }
    }
  }

  let cardsListedInRange = 0;
  const seenRangeListingKeys = new Set<string>();
  for (const listing of listings) {
    // Only live listings count as "listed". Failed publications and drafts do not.
    if ((listing.status || "").toLowerCase() !== "active") continue;
    const createdMs = Date.parse(listing.created_at);
    if (!Number.isFinite(createdMs) || createdMs < fromMs || createdMs > toMs) {
      continue;
    }
    const ext = (
      listing.external_listing_id ||
      listing.external_product_id ||
      listing.id
    ).trim();
    const key = `${canonicalConnId(listing.connection_id)}::${ext}`;
    if (seenRangeListingKeys.has(key)) continue;
    seenRangeListingKeys.add(key);
    cardsListedInRange += 1;
    const dayKey = toDayKey(listing.created_at);
    const bucket = seriesMap.get(dayKey);
    if (bucket) {
      bucket.listingsCreated += 1;
    }
  }

  const series = Array.from(seriesMap.values()).sort((a, b) =>
    a.dateKey.localeCompare(b.dateKey)
  );
  const roundedRevenue = Number(rangeRevenue.toFixed(2));
  const avgSellingPrice =
    rangeCompletedOrders > 0
      ? Number((roundedRevenue / rangeCompletedOrders).toFixed(2))
      : null;

  // 5. Unified Action Center (single source of truth via cleanup report + deduplicated counts)
  const allocByItem = new Map<
    string,
    Array<{ location_id: string | null; quantity: number; location: null }>
  >();
  for (const alloc of locationAllocations) {
    const list = allocByItem.get(alloc.inventory_item_id) ?? [];
    list.push({
      location_id: alloc.location_id,
      quantity: alloc.quantity,
      location: null,
    });
    allocByItem.set(alloc.inventory_item_id, list);
  }

  const mergeRecords: MergeInventoryRecord[] = activeInventory.map((item) => ({
    id: item.id,
    sku: item.sku,
    card_name: item.card_name,
    game_slug: item.game_slug,
    set_name: item.set_name,
    card_number: item.card_number,
    rarity: item.rarity,
    finish: item.finish,
    condition: item.condition,
    language: item.language,
    card_catalog_id: item.card_catalog_id,
    quantity: item.quantity,
    reserved_quantity: item.reserved_quantity,
    acquisition_cost: item.acquisition_cost,
    currency: item.currency,
    location_id: item.location_id,
    location_allocations: allocByItem.get(item.id) ?? [],
  }));

  const mergeListings: MergeMarketplaceListing[] = listings.map((l) => {
    const conn = connRecordById.get(l.connection_id);
    return {
      id: l.id,
      connection_id: l.connection_id,
      inventory_item_id: l.inventory_item_id,
      title: l.title,
      status: l.status,
      quantity: l.quantity,
      external_listing_id: l.external_listing_id,
      last_error: l.last_error,
      provider: conn?.provider ?? null,
      account_identifier: conn?.account_identifier ?? null,
      shop_domain: conn?.shop_domain ?? null,
    };
  });

  const cleanup = buildInventoryCleanupReport({
    records: mergeRecords,
    listings: mergeListings,
    conflicts: openConflicts,
  });

  const healthById = new Map(cleanup.health.map((h) => [h.id, h.count] as const));
  const oversellCount = healthById.get("oversell_risks") ?? 0;
  const duplicateListingCount = cleanup.duplicateFindings.length;
  const missingDetailsCount = healthById.get("missing_card_details") ?? 0;
  const unassignedLocationsCount = healthById.get("unassigned_locations") ?? 0;
  const missingCostsCount = healthById.get("missing_acquisition_costs") ?? 0;

  const criticalIssues: DashboardActionIssue[] = (
    [
      {
        id: "sync_failures",
        label: "Marketplace synchronization failures",
        description: "Active listings with sync errors or missing mappings",
        count: syncFailureItemIds.size,
        href: "/inventory/cleanup?category=marketplace_conflicts",
        actionLabel: "Repair sync",
        priority: "critical",
      },
      {
        id: "oversell_risks",
        label: "Overselling risks",
        description: "Listed quantity exceeds available inventory stock",
        count: oversellCount,
        href: "/inventory/cleanup?category=marketplace_conflicts",
        actionLabel: "Fix stock",
        priority: "critical",
      },
      {
        id: "failed_publications",
        label: "Failed listing publications",
        description: "Listings rejected by a marketplace API",
        count: failedListingItemIds.size,
        href: "/listings?status=error",
        actionLabel: "Review listings",
        priority: "critical",
      },
    ] satisfies DashboardActionIssue[]
  ).filter((i) => i.count > 0);

  const needsReviewIssues: DashboardActionIssue[] = (
    [
      {
        id: "unidentified_scans",
        label: "Unidentified card scans",
        description: "Scanned cards awaiting verification before inventory",
        count: scanReviewCount,
        href: "/scanning/issues",
        actionLabel: "Review scans",
        priority: "needs_review",
      },
      {
        id: "duplicate_listings",
        label: "Duplicate marketplace listings",
        description: "Multiple records or active listings on one account",
        count: duplicateListingCount,
        href: "/inventory/cleanup?category=marketplace_conflicts",
        actionLabel: "Review duplicates",
        priority: "needs_review",
      },
      {
        id: "missing_details",
        label: "Missing card information",
        description: "Cards missing set, number, finish, or condition details",
        count: missingDetailsCount,
        href: "/inventory/cleanup?category=missing_details",
        actionLabel: "Complete details",
        priority: "needs_review",
      },
    ] satisfies DashboardActionIssue[]
  ).filter((i) => i.count > 0);

  const cleanupIssues: DashboardActionIssue[] = (
    [
      {
        id: "missing_locations",
        label: "Missing storage locations",
        description: "In-stock cards not yet assigned to a binder or box",
        count: unassignedLocationsCount,
        href: "/inventory/cleanup?category=unassigned_locations",
        actionLabel: "Assign locations",
        priority: "cleanup",
      },
      {
        id: "missing_costs",
        label: "Missing acquisition costs",
        description: "Cards without cost basis for profit tracking",
        count: missingCostsCount,
        href: "/inventory/cleanup?category=missing_costs",
        actionLabel: "Add costs",
        priority: "cleanup",
      },
    ] satisfies DashboardActionIssue[]
  ).filter((i) => i.count > 0);

  const criticalCount = criticalIssues.reduce((s, i) => s + i.count, 0);
  const needsReviewCount = needsReviewIssues.reduce((s, i) => s + i.count, 0);
  const cleanupCount = cleanupIssues.reduce((s, i) => s + i.count, 0);

  // 6. Unified Chronological Recent Activity Feed.
  // Repeated operations are grouped (same account + day for publishes, same
  // error for failures, same connection + status for syncs). Each group keeps
  // the individual records so the UI can expand them.
  const events: DashboardActivityEvent[] = [];

  for (const sess of scanSessions.slice(0, 8)) {
    const total = Number(sess.total_items ?? 0);
    if (total <= 0) continue;
    const needsReview = Number(sess.needs_review_items ?? 0);
    const identified = Math.max(0, total - needsReview);
    events.push({
      id: `scan:${sess.id}`,
      kind: "scan",
      title: `${total} card${total === 1 ? "" : "s"} scanned`,
      summary:
        needsReview > 0
          ? `${identified} identified · ${needsReview} awaiting review`
          : `${identified} card${identified === 1 ? "" : "s"} identified`,
      status: needsReview > 0 ? "warning" : "success",
      statusLabel: needsReview > 0 ? "Needs review" : "Identified",
      timestamp: sess.updated_at || sess.created_at,
      href: `/scanning?session=${encodeURIComponent(sess.id)}`,
      actionLabel: "Review Scan",
      technicalDetails: `Session: ${sess.name} (${sess.id.slice(0, 8).toUpperCase()})`,
      details: [{ label: sess.name, meta: `${total} cards` }],
    });
  }

  const publishedBatches = new Map<
    string,
    {
      providerKey: string;
      items: Array<{ title: string; externalId: string | null; createdAt: string }>;
      seenExternalIds: Set<string>;
      latestAt: string;
    }
  >();
  const failedBatches = new Map<
    string,
    {
      providerKey: string;
      errorText: string;
      items: Array<{ title: string; at: string }>;
      latestAt: string;
    }
  >();

  for (const listing of listings) {
    const status = (listing.status || "").toLowerCase();
    const conn = connRecordById.get(listing.connection_id);
    const providerKey = (conn?.provider || "marketplace").toLowerCase();
    const connectionId = canonicalConnId(listing.connection_id);
    const ext = (
      listing.external_listing_id ||
      listing.external_product_id ||
      ""
    ).trim();

    if (status === "active") {
      if (!Number.isFinite(Date.parse(listing.created_at))) continue;
      const day = toDayKey(listing.created_at);
      const batchKey = `${connectionId}::${day}`;
      const batch = publishedBatches.get(batchKey) ?? {
        providerKey,
        items: [],
        seenExternalIds: new Set<string>(),
        latestAt: listing.created_at,
      };
      // Duplicate DB pointers to one external listing stay one record.
      const dedupeKey = ext || `row:${listing.id}`;
      if (!batch.seenExternalIds.has(dedupeKey)) {
        batch.seenExternalIds.add(dedupeKey);
        batch.items.push({
          title: listing.title,
          externalId: ext || null,
          createdAt: listing.created_at,
        });
      }
      if (Date.parse(listing.created_at) > Date.parse(batch.latestAt)) {
        batch.latestAt = listing.created_at;
      }
      publishedBatches.set(batchKey, batch);
    } else if (status === "error" || status === "failed") {
      const at = listing.updated_at || listing.created_at;
      if (!Number.isFinite(Date.parse(at))) continue;
      const errorText = (listing.last_error || "Marketplace rejected the listing.").trim();
      const batchKey = `${connectionId}::${providerKey}::${errorText.toLowerCase()}`;
      const batch = failedBatches.get(batchKey) ?? {
        providerKey,
        errorText,
        items: [],
        latestAt: at,
      };
      batch.items.push({ title: listing.title, at });
      if (Date.parse(at) > Date.parse(batch.latestAt)) batch.latestAt = at;
      failedBatches.set(batchKey, batch);
    }
  }

  for (const [batchKey, batch] of publishedBatches) {
    const count = batch.items.length;
    const mp = providerLabel(batch.providerKey);
    const firstTitle = batch.items[0]?.title ?? "Card";
    const moreCount = count - 1;
    events.push({
      id: `listing:${batchKey}`,
      kind: "listing_published",
      title:
        count === 1
          ? `Listing published on ${mp}`
          : `${count} listings published on ${mp}`,
      summary:
        count === 1
          ? firstTitle
          : `${firstTitle}${moreCount > 0 ? ` +${moreCount} more` : ""}`,
      status: "success",
      statusLabel: "Published",
      timestamp: batch.latestAt,
      href: "/listings",
      actionLabel: count === 1 ? "View Listing" : "View Listings",
      technicalDetails:
        count === 1
          ? batch.items[0]?.externalId
            ? `External ID: ${batch.items[0].externalId}`
            : null
          : `${count} listings published in one batch on ${toDayKey(batch.latestAt)}`,
      groupCount: count,
      marketplace: batch.providerKey,
      details: batch.items.map((item) => ({
        label: item.title,
        meta: item.externalId ? `External ID: ${item.externalId}` : null,
      })),
    });
  }

  for (const [batchKey, batch] of failedBatches) {
    const count = batch.items.length;
    const mp = providerLabel(batch.providerKey);
    const shortError = batch.errorText.replace(/\s+/g, " ").trim();
    events.push({
      id: `listing_err:${batchKey}`,
      kind: "listing_failed",
      title:
        count === 1
          ? `Listing failed on ${mp}`
          : `${count} listings failed on ${mp}`,
      summary:
        shortError.length > 130 ? `${shortError.slice(0, 127)}…` : shortError,
      status: "error",
      statusLabel: "Failed",
      timestamp: batch.latestAt,
      href: "/listings?status=error",
      actionLabel: "Review Listings",
      technicalDetails: batch.errorText,
      groupCount: count,
      marketplace: batch.providerKey,
      details: batch.items.map((item) => ({
        label: item.title,
        meta: new Date(item.at).toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }),
      })),
    });
  }

  const syncGroups = new Map<
    string,
    {
      providerKey: string;
      status: string;
      jobTypes: string[];
      errorMessage: string | null;
      latestAt: string;
    }
  >();
  for (const job of syncJobs.slice(0, 30)) {
    const at = job.completed_at || job.created_at;
    if (!Number.isFinite(Date.parse(at))) continue;
    const providerKey = (job.provider || "marketplace").toLowerCase();
    const key = `${canonicalConnId(job.connection_id)}::${providerKey}::${job.status}`;
    const group = syncGroups.get(key) ?? {
      providerKey,
      status: job.status,
      jobTypes: [],
      errorMessage: null,
      latestAt: at,
    };
    if (job.job_type && !group.jobTypes.includes(job.job_type)) {
      group.jobTypes.push(job.job_type);
    }
    if (!group.errorMessage && job.error_message) {
      group.errorMessage = job.error_message;
    }
    if (Date.parse(at) > Date.parse(group.latestAt)) group.latestAt = at;
    syncGroups.set(key, group);
  }
  for (const [key, group] of syncGroups) {
    const mp = providerLabel(group.providerKey);
    const ok = group.status === "completed";
    const failed = group.status === "failed";
    const count = group.jobTypes.length || 1;
    events.push({
      id: `sync:${key}`,
      kind: "sync",
      title: ok
        ? `${mp} inventory synchronized`
        : failed
          ? `${mp} synchronization failed`
          : `${mp} synchronization running`,
      summary:
        count > 1
          ? `${count} job types: ${group.jobTypes.map((t) => t.replace(/_/g, " ")).join(", ")}`
          : (group.jobTypes[0] ?? "inventory sync").replace(/_/g, " "),
      status: ok ? "success" : failed ? "error" : "info",
      statusLabel: ok ? "Synced" : failed ? "Failed" : "Syncing",
      timestamp: group.latestAt,
      href: "/marketplaces",
      actionLabel: failed ? "Retry Failed Operation" : "View Marketplaces",
      technicalDetails: group.errorMessage,
      groupCount: 1,
      marketplace: group.providerKey,
      details: group.jobTypes.map((jobType) => ({
        label: jobType.replace(/_/g, " "),
      })),
    });
  }

  for (const order of orders.slice(0, 20)) {
    const mp = providerLabel(order.marketplace);
    const cur = (order.currency || baseCurrency).toUpperCase();
    const amount =
      order.total_value !== null
        ? new Intl.NumberFormat("en-US", {
            style: "currency",
            currency: cur,
            maximumFractionDigits: 2,
          }).format(Number(order.total_value))
        : "";
    events.push({
      id: `order:${order.id}`,
      kind: "order",
      title: `New ${mp} order${amount ? ` · ${amount}` : ""}`,
      summary: `Status: ${order.order_status.replace(/_/g, " ")}`,
      status: order.order_status === "canceled" ? "warning" : "info",
      statusLabel: order.order_status.replace(/_/g, " "),
      timestamp: order.order_date,
      href: "/orders",
      actionLabel: "View Order",
      technicalDetails: `Order #${order.external_order_id}`,
      marketplace: order.marketplace.toLowerCase(),
    });
  }

  const recentActivity = events
    .filter((e) => Number.isFinite(Date.parse(e.timestamp)))
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    .slice(0, 150);

  return {
    businessId,
    currency: baseCurrency,
    range,
    kpis: {
      inventoryValue: inventorySummary.marketValue,
      costBasis: inventorySummary.costBasis,
      valuedUnits,
      totalCards,
      availableCards,
      uniqueItems,
      otherCurrencyUnits,
      activeListings,
      connectedAccounts,
      salesRevenue: rangeCompletedOrders > 0 ? roundedRevenue : null,
      completedOrders: rangeCompletedOrders,
      openOrders,
      ordersAwaitingFulfillment,
      currency: baseCurrency,
    },
    performance: {
      revenue: roundedRevenue,
      hasSales: rangeCompletedOrders > 0,
      completedOrders: rangeCompletedOrders,
      cardsListed: cardsListedInRange,
      averageSellingPrice: avgSellingPrice,
      series,
    },
    marketplaceHealth,
    actionCenter: {
      critical: criticalIssues,
      needsReview: needsReviewIssues,
      cleanup: cleanupIssues,
      totalIssues: criticalCount + needsReviewCount + cleanupCount,
      criticalCount,
      needsReviewCount,
      cleanupCount,
    },
    recentActivity,
    generatedAt: nowIso,
  };
}

/**
 * Loads all dashboard data in a single parallel batch without redundant queries.
 */
export async function loadDashboardOverview(params: {
  businessId: string;
  businessName?: string;
  currency: string;
  preset?: string | null;
  from?: string | null;
  to?: string | null;
}): Promise<{ data: DashboardOverviewData | null; error?: string }> {
  const range = resolveDashboardDateRange({
    preset: params.preset,
    from: params.from,
    to: params.to,
  });

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { data: null, error: "Supabase is not configured." };
  }

  try {
    const fetchInventory = (applyArchiveFilter: boolean) => {
      let q = supabase
        .from("inventory_items")
        .select(
          "id, sku, card_name, game_slug, set_name, card_number, rarity, finish, condition, language, card_catalog_id, quantity, reserved_quantity, acquisition_cost, estimated_market_value, currency, location_id, archived_at, merged_into_item_id"
        )
        .eq("business_id", params.businessId);
      if (applyArchiveFilter) {
        q = q.is("archived_at", null).is("merged_into_item_id", null);
      }
      return q;
    };

    const [
      invResInitial,
      allocRes,
      connRes,
      listingsRes,
      ordersRes,
      sessionsRes,
      reviewScansRes,
      conflictsRes,
      syncJobsRes,
      ebayPoliciesRes,
    ] = await Promise.all([
      fetchInventory(true),
      supabase
        .from("inventory_item_locations")
        .select("inventory_item_id, location_id, quantity")
        .eq("business_id", params.businessId),
      supabase
        .from("marketplace_connections")
        .select("*")
        .eq("business_id", params.businessId)
        .order("created_at", { ascending: true }),
      supabase
        .from("marketplace_listings")
        .select(
          "id, connection_id, inventory_item_id, title, status, quantity, external_listing_id, external_product_id, external_variant_id, last_error, last_synced_at, created_at, updated_at, metadata"
        )
        .eq("business_id", params.businessId)
        .neq("status", "ended"),
      supabase
        .from("orders")
        .select(
          "id, marketplace, external_order_id, order_status, total_value, currency, order_date"
        )
        .eq("business_id", params.businessId)
        .order("order_date", { ascending: false }),
      supabase
        .from("scan_sessions")
        .select("id, name, status, total_items, needs_review_items, created_at, updated_at")
        .eq("business_id", params.businessId)
        .order("updated_at", { ascending: false })
        .limit(8),
      supabase
        .from("scan_items")
        .select("id", { count: "exact", head: true })
        .eq("business_id", params.businessId)
        .in("status", ["needs_review", "failed"]),
      supabase
        .from("inventory_conflicts")
        .select("id, inventory_item_id, listing_id, conflict_type, severity, status, details")
        .eq("business_id", params.businessId)
        .eq("status", "open"),
      supabase
        .from("marketplace_sync_jobs")
        .select("id, connection_id, provider, job_type, status, error_message, completed_at, created_at")
        .eq("business_id", params.businessId)
        .order("created_at", { ascending: false })
        .limit(10),
      supabase
        .from("ebay_business_policies")
        .select("*")
        .eq("business_id", params.businessId),
    ]);

    let invData = invResInitial.data;
    if (invResInitial.error && isMissingMergeSchemaError(invResInitial.error)) {
      const retry = await supabase
        .from("inventory_items")
        .select(
          "id, sku, card_name, game_slug, set_name, card_number, rarity, finish, condition, language, card_catalog_id, quantity, reserved_quantity, acquisition_cost, estimated_market_value, currency, location_id"
        )
        .eq("business_id", params.businessId);
      invData = retry.data as typeof invData;
    }

    const displayCurrency = pickInventoryDisplayCurrency(
      params.currency,
      (invData ?? []) as ComputeDashboardInput["inventoryItems"],
      (ordersRes.data ?? []) as ComputeDashboardInput["orders"]
    );

    const overview = computeDashboardOverview({
      businessId: params.businessId,
      currency: displayCurrency,
      range,
      inventoryItems: (invData ?? []) as ComputeDashboardInput["inventoryItems"],
      locationAllocations: allocRes.error
        ? []
        : ((allocRes.data ?? []) as ComputeDashboardInput["locationAllocations"]),
      connections: (connRes.data ?? []) as MarketplaceConnectionRecord[],
      listings: (listingsRes.data ?? []) as ComputeDashboardInput["listings"],
      orders: (ordersRes.data ?? []) as ComputeDashboardInput["orders"],
      scanSessions: (sessionsRes.data ?? []) as ComputeDashboardInput["scanSessions"],
      scanReviewCount: reviewScansRes.count ?? 0,
      openConflicts: conflictsRes.error
        ? []
        : ((conflictsRes.data ?? []) as ComputeDashboardInput["openConflicts"]),
      syncJobs: syncJobsRes.error
        ? []
        : ((syncJobsRes.data ?? []) as ComputeDashboardInput["syncJobs"]),
      cachedEbayPolicies: ebayPoliciesRes.error
        ? []
        : ((ebayPoliciesRes.data ?? []) as EbayBusinessPolicyRecord[]),
    });

    return {
      data: {
        ...overview,
        businessName: params.businessName,
      },
    };
  } catch (err) {
    return {
      data: null,
      error:
        err instanceof Error ? err.message : "Failed to load dashboard overview.",
    };
  }
}
