import { describe, expect, it } from "vitest";
import {
  NAV_SECTION_LABELS,
  NAV_SECTION_ORDER,
  SIDEBAR_NAVIGATION,
  findActiveNavItem,
  getBadgeActionHref,
  getNavItemsBySection,
} from "../config/navigation";
import { buildScanHistorySessions, summarizeScanHistory } from "../scanning/history";
import { buildActivityLog } from "../activity/log";

describe("sidebar navigation structure", () => {
  it("uses the required section order and labels", () => {
    expect([...NAV_SECTION_ORDER].map((s) => NAV_SECTION_LABELS[s])).toEqual([
      "Overview",
      "Scan & Process",
      "Inventory",
      "Selling",
      "Workspace",
    ]);
  });

  it("contains every required navigation item in its section", () => {
    expect(getNavItemsBySection("overview").map((i) => i.label)).toEqual([
      "Dashboard",
      "Action Center",
      "Analytics",
    ]);
    expect(getNavItemsBySection("scan").map((i) => i.label)).toEqual([
      "Scanning",
      "Scan & Sift",
      "Scan History",
    ]);
    expect(getNavItemsBySection("inventory").map((i) => i.label)).toEqual([
      "Inventory",
      "Locations",
      "Inventory Cleanup",
    ]);
    expect(getNavItemsBySection("selling").map((i) => i.label)).toEqual([
      "Listings",
      "Order Management",
      "Price Rules",
      "Marketplaces",
    ]);
    expect(getNavItemsBySection("workspace").map((i) => i.label)).toEqual([
      "Activity Log",
      "Settings",
      "Help & Support",
    ]);
    expect(
      SIDEBAR_NAVIGATION.every(
        (i) => i.href.startsWith("/") && i.description.length > 0
      )
    ).toBe(true);
  });
});

describe("findActiveNavItem", () => {
  it("uses the longest matching href", () => {
    expect(findActiveNavItem("/inventory")?.id).toBe("inventory");
    expect(findActiveNavItem("/inventory/cleanup")?.id).toBe("inventory-cleanup");
    expect(findActiveNavItem("/inventory/duplicates")?.id).toBe("inventory");
    expect(findActiveNavItem("/listings/create")?.id).toBe("listings");
  });

  it("matches top-level new routes and returns null for unknown routes", () => {
    expect(findActiveNavItem("/action-center")?.id).toBe("action-center");
    expect(findActiveNavItem("/scan-history")?.id).toBe("scan-history");
    expect(findActiveNavItem("/activity-log")?.id).toBe("activity-log");
    expect(findActiveNavItem("/help")?.id).toBe("help");
    expect(findActiveNavItem("/reports")?.id).toBe("reports");
    expect(findActiveNavItem("/unknown")).toBeNull();
  });

  it("links badge counts to the matching Action Center group", () => {
    expect(getBadgeActionHref("scans")).toBe("/action-center?category=scans");
    expect(getBadgeActionHref("cleanup")).toBe(
      "/action-center?category=cleanup"
    );
    expect(getBadgeActionHref("orders")).toBe(
      "/action-center?category=orders"
    );
  });
});

describe("scan history aggregation", () => {
  it("summarizes recognition results, rates, and values", () => {
    const sessions = buildScanHistorySessions(
      [
        {
          id: "s1",
          name: "Morning Scan",
          status: "completed",
          total_items: 3,
          processed_items: 3,
          needs_review_items: 1,
          created_at: "2026-12-20T10:00:00Z",
        },
      ],
      [
        {
          id: "i1",
          session_id: "s1",
          status: "matched",
          confidence_score: 0.92,
          market_price_snapshot: 5.5,
          created_at: "2026-12-20T10:00:01Z",
          matched_card: {
            card_name: "Pikachu",
            set_name: "Base Set",
            rarity: "Rare",
          },
        },
        {
          id: "i2",
          session_id: "s1",
          status: "needs_review",
          confidence_score: 0.4,
          market_price_snapshot: null,
          created_at: "2026-12-20T10:00:02Z",
          matched_card: null,
        },
        {
          id: "i3",
          session_id: "s1",
          status: "added_to_inventory",
          confidence_score: 0.95,
          market_price_snapshot: 2,
          created_at: "2026-12-20T10:00:03Z",
          matched_card: [{ card_name: "Charizard" }],
        },
      ]
    );
    expect(sessions[0].recognizedCount).toBe(2);
    expect(sessions[0].needsReviewCount).toBe(1);
    expect(sessions[0].recognitionRate).toBe(67);
    expect(sessions[0].totalMarketValue).toBe(7.5);
    expect(sessions[0].missingPriceCount).toBe(1);
    expect(sessions[0].items[0].confidencePercent).toBe(95);
    expect(summarizeScanHistory(sessions)).toEqual({
      sessionCount: 1,
      totalScans: 3,
      recognized: 2,
      needsReview: 1,
      failed: 0,
    });
  });
});

describe("activity log mapping", () => {
  it("maps recorded rows to categorized, linked events sorted newest first", () => {
    const events = buildActivityLog({
      movements: [
        {
          id: "m1",
          movement_type: "location_move",
          quantity_delta: 0,
          notes: "Moved",
          created_at: "2026-12-20T12:00:00Z",
          inventory_item: { card_name: "Pikachu", sku: "PKM-1" },
          from_location: { code: "A1" },
          to_location: { code: "B2" },
        },
      ],
      inventoryItems: [
        {
          id: "it1",
          sku: "PKM-2",
          card_name: "Charizard",
          quantity: 2,
          created_at: "2026-12-20T11:00:00Z",
        },
      ],
      scanSessions: [
        {
          id: "s1",
          name: "Morning Scan",
          total_items: 3,
          status: "completed",
          created_at: "2026-12-20T10:00:00Z",
        },
      ],
      listings: [
        {
          id: "l1",
          title: "Pikachu",
          status: "active",
          quantity: 1,
          last_error: "Missing category",
          created_at: "2026-12-20T09:00:00Z",
          updated_at: "2026-12-20T09:30:00Z",
          connection: { provider: "ebay", account_identifier: "shop" },
        },
      ],
      orders: [
        {
          id: "o1",
          marketplace: "shopify",
          external_order_id: "#1001",
          order_date: "2026-12-20T13:00:00Z",
          total_value: 12.5,
          currency: "USD",
          order_status: "new",
        },
      ],
      conflicts: [
        {
          id: "c1",
          conflict_type: "sync_failure",
          severity: "warning",
          status: "open",
          details: { error: "Rate limited" },
          created_at: "2026-12-20T14:00:00Z",
        },
      ],
    });
    expect(events).toHaveLength(7);
    expect(events.map((e) => e.category)).toEqual([
      "issues",
      "orders",
      "inventory",
      "inventory",
      "scanning",
      "issues",
      "marketplace",
    ]);
    const move = events.find((e) => e.id === "movement-m1");
    expect(move?.detail).toContain("A1 → B2");
    expect(move?.href).toBe("/inventory?q=PKM-1");
    expect(move?.quantityDelta).toBe(0);
    expect(events.find((e) => e.id === "item-it1")?.quantityDelta).toBe(2);
    expect(events.find((e) => e.id === "scan-session-s1")?.href).toBe(
      "/scanning?session=s1"
    );
    const listingError = events.find((e) => e.id === "listing-error-l1");
    expect(listingError?.href).toBe("/marketplaces");
    expect(listingError?.title).toBe("EBAY Sync Failure");
    expect(listingError?.timestamp).toBe("2026-12-20T09:30:00Z");
    const orderEvent = events.find((e) => e.id === "order-o1");
    expect(orderEvent?.detail).toContain("#1001");
    expect(orderEvent?.detail).toContain("USD 12.50");
  });
});
