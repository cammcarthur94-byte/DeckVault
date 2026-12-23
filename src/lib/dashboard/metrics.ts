import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadInventoryCleanupReport } from "@/lib/inventory/cleanup-server";
import type { InventoryHealthMetric } from "@/lib/inventory/cleanup";
import type { DashboardMetrics } from "@/types/database";

export async function getDashboardMetrics(
  businessId: string,
  currency: string
): Promise<{
  metrics: DashboardMetrics;
  error?: string;
  inventoryHealth?: InventoryHealthMetric[];
}> {
  const emptyMetrics: DashboardMetrics = {
    totalInventoryQuantity: 0,
    estimatedInventoryValue: null,
    activeListings: 0,
    openOrders: 0,
    ordersAwaitingFulfillment: 0,
    salesRevenue: null,
    estimatedGrossProfit: null,
    cardsRequiringReview: 0,
    potentialDuplicateGroups: 0,
    failedListings: 0,
    connectedMarketplaces: 0,
    totalScanSessions: 0,
    totalCardsScanned: 0,
    currency,
  };

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { metrics: emptyMetrics, error: "Supabase is not configured." };
  }

  try {
    const [
      inventoryRes,
      activeListingsRes,
      failedListingsRes,
      ordersRes,
      reviewScansRes,
      totalScansRes,
      sessionsRes,
      marketplacesRes,
    ] = await Promise.all([
      supabase
        .from("inventory_items")
        .select("quantity, acquisition_cost, estimated_market_value, currency")
        .eq("business_id", businessId),
      supabase
        .from("marketplace_listings")
        .select("id", { count: "exact", head: true })
        .eq("business_id", businessId)
        .eq("status", "active"),
      supabase
        .from("marketplace_listings")
        .select("id", { count: "exact", head: true })
        .eq("business_id", businessId)
        .eq("status", "error"),
      supabase
        .from("orders")
        .select("order_status, fulfillment_status, total_value, currency")
        .eq("business_id", businessId),
      supabase
        .from("scan_items")
        .select("id", { count: "exact", head: true })
        .eq("business_id", businessId)
        .eq("status", "needs_review"),
      supabase
        .from("scan_items")
        .select("id", { count: "exact", head: true })
        .eq("business_id", businessId),
      supabase
        .from("scan_sessions")
        .select("id", { count: "exact", head: true })
        .eq("business_id", businessId),
      supabase
        .from("marketplace_connections")
        .select("id", { count: "exact", head: true })
        .eq("business_id", businessId)
        .eq("status", "connected"),
    ]);

    let totalQty = 0;
    let totalCostBasis = 0;
    let hasAnyCostBasis = false;

    const baseCurrency = currency.toUpperCase();
    for (const item of inventoryRes.data ?? []) {
      const qty = Number(item.quantity ?? 0);
      totalQty += qty;
      const rowCurrency = String(item.currency || currency).toUpperCase();
      if (rowCurrency !== baseCurrency) continue;
      if (item.acquisition_cost !== null && item.acquisition_cost !== undefined) {
        hasAnyCostBasis = true;
        totalCostBasis += qty * Number(item.acquisition_cost);
      }
    }

    const orders = ordersRes.data ?? [];
    const openStatuses = new Set(["new", "awaiting_fulfillment", "picking", "packed"]);
    const awaitingStatuses = new Set(["new", "awaiting_fulfillment"]);

    let openOrders = 0;
    let ordersAwaitingFulfillment = 0;
    let salesRevenue = 0;
    let hasCompletedRevenue = false;
    const completedStatuses = new Set(["shipped", "completed"]);

    for (const order of orders) {
      if (openStatuses.has(order.order_status)) openOrders += 1;
      if (awaitingStatuses.has(order.order_status)) ordersAwaitingFulfillment += 1;
      const orderCurrency = String(order.currency || currency).toUpperCase();
      const normalizedStatus = String(order.order_status ?? "").trim().toLowerCase();
      if (
        completedStatuses.has(normalizedStatus) &&
        order.total_value !== null &&
        orderCurrency === baseCurrency
      ) {
        hasCompletedRevenue = true;
        salesRevenue += Number(order.total_value);
      }
    }

    let potentialDuplicateGroups = 0;
    let inventoryHealth: InventoryHealthMetric[] = [];
    try {
      const cleanup = await loadInventoryCleanupReport(supabase, businessId);
      inventoryHealth = cleanup.health;
      potentialDuplicateGroups =
        cleanup.health.find((metric) => metric.id === "potential_duplicates")
          ?.count ?? 0;
    } catch {
      potentialDuplicateGroups = 0;
    }

    return {
      ...(inventoryHealth.length > 0 ? { inventoryHealth } : {}),
      metrics: {
        totalInventoryQuantity: totalQty,
        estimatedInventoryValue: hasAnyCostBasis ? Number(totalCostBasis.toFixed(2)) : null,
        activeListings: activeListingsRes.count ?? 0,
        openOrders,
        ordersAwaitingFulfillment,
        salesRevenue: hasCompletedRevenue ? salesRevenue : null,
        // Gross profit requires acquisition cost matching on sold order items (Phase 6/9)
        estimatedGrossProfit: null,
        cardsRequiringReview: reviewScansRes.count ?? 0,
        potentialDuplicateGroups,
        failedListings: failedListingsRes.count ?? 0,
        connectedMarketplaces: marketplacesRes.count ?? 0,
        totalScanSessions: sessionsRes.count ?? 0,
        totalCardsScanned: totalScansRes.count ?? 0,
        currency,
      },
    };
  } catch (err) {
    return {
      metrics: emptyMetrics,
      error: err instanceof Error ? err.message : "Failed to load dashboard metrics.",
    };
  }
}

export interface DashboardScanActivityItem {
  id: string;
  status: string;
  sourceType: string;
  confidenceScore: number | null;
  createdAt: string;
  cardName: string | null;
  setName: string | null;
  gameSlug: string | null;
}

export interface DashboardOrderActivityItem {
  id: string;
  marketplace: string;
  externalOrderId: string;
  orderStatus: string;
  totalValue: number;
  currency: string;
  orderDate: string;
  customerReference: string | null;
}

export interface DashboardMarketplaceConnection {
  id: string;
  provider: string;
  status: string;
  lastSyncedAt: string | null;
}

export interface DashboardGameBreakdown {
  gameSlug: string;
  units: number;
  value: number;
}

export interface DashboardScanSessionActivity {
  sessionId: string;
  shortId: string;
  name: string;
  status: string;
  totalCards: number;
  needsActionCount: number;
  notInInventoryCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardActivity {
  recentScans: DashboardScanActivityItem[];
  recentScanSessions: DashboardScanSessionActivity[];
  recentOrders: DashboardOrderActivityItem[];
  inventoryByGame: DashboardGameBreakdown[];
  salesByMarketplace: Array<{ marketplace: string; orders: number; revenue: number }>;
  connections: DashboardMarketplaceConnection[];
}

const EMPTY_ACTIVITY: DashboardActivity = {
  recentScans: [],
  recentScanSessions: [],
  recentOrders: [],
  inventoryByGame: [],
  salesByMarketplace: [],
  connections: [],
};

export async function getDashboardActivity(
  businessId: string,
  currency: string
): Promise<{ activity: DashboardActivity; error?: string }> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { activity: EMPTY_ACTIVITY, error: "Supabase is not configured." };
  }

  try {
    const [scansRes, sessionsRes, ordersRes, inventoryRes, connectionsRes] =
      await Promise.all([
        supabase
          .from("scan_items")
          .select(
            "id, status, source_type, confidence_score, created_at, matched_card:card_catalog(card_name, game_slug, set_name)"
          )
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(6),
        supabase
          .from("scan_sessions")
          .select("id, name, status, total_items, needs_review_items, created_at, updated_at")
          .eq("business_id", businessId)
          .order("updated_at", { ascending: false })
          .limit(6),
        supabase
          .from("orders")
          .select(
            "id, marketplace, external_order_id, order_status, total_value, currency, order_date, customer_reference"
          )
          .eq("business_id", businessId)
          .order("order_date", { ascending: false }),
        supabase
          .from("inventory_items")
          .select("game_slug, quantity, estimated_market_value")
          .eq("business_id", businessId),
        supabase
          .from("marketplace_connections")
          .select("id, provider, status, last_synced_at")
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(8),
      ]);

    const sessionRows = sessionsRes.data ?? [];
    const sessionIds = sessionRows.map((s) => String(s.id));
    const sessionItemsMap = new Map<
      string,
      { total: number; needsAction: number; notInInventory: number }
    >();

    if (sessionIds.length > 0) {
      const { data: sessionItems } = await supabase
        .from("scan_items")
        .select("session_id, status, inventory_item_id")
        .eq("business_id", businessId)
        .in("session_id", sessionIds);

      for (const row of sessionItems ?? []) {
        const sid = String(row.session_id);
        const cur = sessionItemsMap.get(sid) ?? {
          total: 0,
          needsAction: 0,
          notInInventory: 0,
        };
        cur.total += 1;
        if (row.status === "needs_review" || row.status === "failed") {
          cur.needsAction += 1;
        }
        if (!row.inventory_item_id) {
          cur.notInInventory += 1;
        }
        sessionItemsMap.set(sid, cur);
      }
    }

    const recentScanSessions: DashboardScanSessionActivity[] = sessionRows.map(
      (s) => {
        const sid = String(s.id);
        const stats = sessionItemsMap.get(sid);
        return {
          sessionId: sid,
          shortId: sid.slice(0, 8).toUpperCase(),
          name: String(s.name || "Scan Session"),
          status: String(s.status || "active"),
          totalCards: stats?.total ?? Number(s.total_items ?? 0),
          needsActionCount: stats?.needsAction ?? Number(s.needs_review_items ?? 0),
          notInInventoryCount: stats?.notInInventory ?? 0,
          createdAt: String(s.created_at),
          updatedAt: String(s.updated_at || s.created_at),
        };
      }
    );

    const recentScans: DashboardScanActivityItem[] = (scansRes.data ?? []).map((row) => {
      const card = Array.isArray(row.matched_card) ? row.matched_card[0] : row.matched_card;
      return {
        id: String(row.id),
        status: String(row.status),
        sourceType: String(row.source_type),
        confidenceScore: row.confidence_score !== null ? Number(row.confidence_score) : null,
        createdAt: String(row.created_at),
        cardName: card?.card_name ?? null,
        setName: card?.set_name ?? null,
        gameSlug: card?.game_slug ?? null,
      };
    });

    const allOrders: DashboardOrderActivityItem[] = (ordersRes.data ?? []).map((row) => ({
      id: String(row.id),
      marketplace: String(row.marketplace),
      externalOrderId: String(row.external_order_id),
      orderStatus: String(row.order_status),
      totalValue: Number(row.total_value ?? 0),
      currency: String(row.currency || currency),
      orderDate: String(row.order_date),
      customerReference: row.customer_reference ? String(row.customer_reference) : null,
    }));

    const gameMap = new Map<string, DashboardGameBreakdown>();
    for (const row of inventoryRes.data ?? []) {
      const key = String(row.game_slug || "other").toUpperCase();
      const prev = gameMap.get(key) ?? { gameSlug: key, units: 0, value: 0 };
      prev.units += Number(row.quantity ?? 0);
      if (row.estimated_market_value !== null && row.estimated_market_value !== undefined) {
        prev.value += Number(row.quantity ?? 0) * Number(row.estimated_market_value);
      }
      gameMap.set(key, prev);
    }
    const inventoryByGame = Array.from(gameMap.values())
      .map((g) => ({ ...g, value: Number(g.value.toFixed(2)) }))
      .sort((a, b) => b.units - a.units || b.value - a.value);

    const marketplaceMap = new Map<string, { orders: number; revenue: number }>();
    for (const order of allOrders) {
      if (order.orderStatus === "canceled") continue;
      if (order.currency !== currency) continue;
      const key = order.marketplace.toUpperCase();
      const prev = marketplaceMap.get(key) ?? { orders: 0, revenue: 0 };
      prev.orders += 1;
      prev.revenue = Number((prev.revenue + order.totalValue).toFixed(2));
      marketplaceMap.set(key, prev);
    }
    const salesByMarketplace = Array.from(marketplaceMap.entries())
      .map(([marketplace, stats]) => ({ marketplace, ...stats }))
      .sort((a, b) => b.revenue - a.revenue);

    const connections: DashboardMarketplaceConnection[] = (connectionsRes.data ?? []).map((row) => ({
      id: String(row.id),
      provider: String(row.provider),
      status: String(row.status),
      lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
    }));

    return {
      activity: {
        recentScans,
        recentScanSessions,
        recentOrders: allOrders.slice(0, 5),
        inventoryByGame,
        salesByMarketplace,
        connections,
      },
    };
  } catch (err) {
    return {
      activity: EMPTY_ACTIVITY,
      error: err instanceof Error ? err.message : "Failed to load dashboard activity.",
    };
  }
}
