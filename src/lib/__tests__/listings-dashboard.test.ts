import { describe, expect, it } from "vitest";
import {
  buildCrossListingSummary,
  classifyListingStatus,
  countListingsByStatus,
  DEFAULT_LISTING_COLUMNS,
  getListingActions,
  resolveExternalListingUrl,
  resolveVisibleColumns,
  summarizeActiveListingValue,
} from "@/lib/listings/dashboard";

const rows = [
  {
    id: "l1",
    inventory_item_id: "inv1",
    connection_id: "c1",
    connection: { provider: "ebay" },
    status: "active",
    last_error: null,
    listing_price: 10,
    quantity: 2,
    currency: "USD",
  },
  {
    id: "l2",
    inventory_item_id: "inv1",
    connection_id: "c2",
    connection: { provider: "shopify" },
    status: "error",
    last_error: "Missing required field",
    listing_price: 10,
    quantity: 2,
    currency: "USD",
  },
  {
    id: "l3",
    inventory_item_id: "inv2",
    connection_id: "c1",
    connection: { provider: "ebay" },
    status: "draft",
    last_error: null,
    listing_price: 50,
    quantity: 1,
    currency: "USD",
  },
  {
    id: "l4",
    inventory_item_id: "inv3",
    connection_id: "c1",
    connection: { provider: "ebay" },
    status: "ended",
    last_error: null,
    listing_price: 20,
    quantity: 1,
    currency: "USD",
  },
];

describe("Listings dashboard status classification", () => {
  it("counts active, drafts, needs attention, and ended separately", () => {
    const counts = countListingsByStatus(rows);
    expect(counts.all).toBe(4);
    expect(counts.active).toBe(1);
    expect(counts.draft).toBe(1);
    expect(counts.needs_attention).toBe(1);
    expect(counts.ended).toBe(1);
  });

  it("does not treat drafts or publishing records as active", () => {
    expect(classifyListingStatus("draft")).toBe("draft");
    expect(classifyListingStatus("publishing")).toBe("draft");
    expect(classifyListingStatus("active")).toBe("active");
    expect(classifyListingStatus("error")).toBe("needs_attention");
    expect(classifyListingStatus("active", "sync failed")).toBe(
      "needs_attention"
    );
    expect(classifyListingStatus("ended")).toBe("ended");
  });

  it("counts only confirmed active listings in total listed value", () => {
    const summary = summarizeActiveListingValue(rows);
    expect(summary.total).toBe(20);
    expect(summary.currency).toBe("USD");
    expect(summary.hasMixedCurrencies).toBe(false);
  });

  it("flags mixed currencies instead of adding them together", () => {
    const summary = summarizeActiveListingValue([
      {
        id: "a",
        status: "active",
        listing_price: 10,
        quantity: 1,
        currency: "USD",
      },
      {
        id: "b",
        status: "active",
        listing_price: 10,
        quantity: 1,
        currency: "EUR",
      },
    ]);
    expect(summary.hasMixedCurrencies).toBe(true);
    expect(summary.currency).toBeNull();
  });

  it("marks a cross-listed card as not fully published when one channel fails", () => {
    const summary = buildCrossListingSummary(rows);
    const inv1 = summary.get("inv1");
    expect(inv1).toBeDefined();
    expect(inv1?.publications).toHaveLength(2);
    expect(inv1?.isFullyPublished).toBe(false);
    expect(inv1?.hasFailures).toBe(true);

    const inv2 = summary.get("inv2");
    expect(inv2?.isFullyPublished).toBe(false);
    expect(inv2?.hasFailures).toBe(false);
  });

  it("returns contextual actions with one primary action per status", () => {
    const active = getListingActions("active");
    expect(active.filter((a) => a.primary)).toHaveLength(1);
    expect(active[0].id).toBe("view");
    expect(active.map((a) => a.id)).toEqual(["view", "edit", "end"]);

    const draft = getListingActions("draft");
    expect(draft[0]).toMatchObject({ id: "publish", primary: true });

    const failed = getListingActions("error");
    expect(failed[0]).toMatchObject({ id: "fix", primary: true });
    expect(failed.map((a) => a.id)).toEqual(["fix", "view_error", "retry"]);

    const ended = getListingActions("ended");
    expect(ended[0]).toMatchObject({ id: "relist", primary: true });
  });

  it("keeps the five consolidated default columns and adds only valid optional columns", () => {
    expect([...DEFAULT_LISTING_COLUMNS]).toEqual([
      "card",
      "quantity",
      "marketplace",
      "status",
      "actions",
    ]);
    expect(resolveVisibleColumns([])).toEqual([...DEFAULT_LISTING_COLUMNS]);
    expect(
      resolveVisibleColumns(["sku", "sku", "not_a_column" as never])
    ).toEqual([...DEFAULT_LISTING_COLUMNS, "sku"]);
  });

  it("builds external listing URLs only when an id exists", () => {
    expect(resolveExternalListingUrl("ebay", "12345")).toBe(
      "https://www.ebay.com/itm/12345"
    );
    expect(resolveExternalListingUrl("ebay", null)).toBeNull();
    expect(resolveExternalListingUrl("shopify", "12345")).toBeNull();
  });
});
