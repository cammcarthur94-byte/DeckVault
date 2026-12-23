import { describe, expect, it } from "vitest";
import {
  buildInventoryFilterOptions,
  buildInventorySearchParams,
  compareInventoryRows,
  DEFAULT_INVENTORY_FILTERS,
  DEFAULT_INVENTORY_LAYOUT,
  formatListingPriceSummary,
  formatMoney,
  formatOptionalMoney,
  getInventoryIssues,
  getListingPriceSummary,
  getRowAvailable,
  getRowQuantity,
  getRowReserved,
  hasActiveInventoryFilters,
  matchesInventoryFilters,
  normalizeInventoryFilters,
  normalizeInventoryTableLayout,
  normalizePersistedInventoryState,
  parseInventoryFiltersFromSearchParams,
  parseInventorySort,
  sortInventoryRows,
  type InventoryTableRow,
} from "@/lib/inventory/table";

function row(overrides: Partial<InventoryTableRow>): InventoryTableRow {
  return {
    id: "row-1",
    sku: "SKU-1",
    card_name: "Pikachu",
    game_slug: "pokemon",
    set_name: "Base Set",
    condition: "near_mint",
    quantity: 1,
    reserved_quantity: 0,
    acquisition_cost: null,
    estimated_market_value: null,
    listing_price: null,
    currency: "USD",
    location_id: null,
    listing_status: "unlisted",
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

const rows: InventoryTableRow[] = [
  row({
    id: "a",
    sku: "SKU-2",
    card_name: "Charizard",
    game_slug: "pokemon",
    set_name: "Base Set",
    condition: "lightly_played",
    quantity: 3,
    reserved_quantity: 1,
    acquisition_cost: 10,
    estimated_market_value: 100,
    listing_price: 120,
    location_id: "loc-1",
    location: { code: "A1", path: "Box A / Row 1" },
    listing_status: "listed",
    rarity: "holo rare",
    finish: "holo",
    created_at: "2026-01-10T00:00:00.000Z",
    marketplace_listings: [
      {
        id: "l1",
        status: "active",
        quantity: 2,
        listing_price: 125,
        currency: "USD",
        connection: { provider: "shopify" },
      },
      {
        id: "l2",
        status: "active",
        quantity: 1,
        listing_price: 140,
        currency: "USD",
        connection: { provider: "ebay" },
      },
    ],
  }),
  row({
    id: "b",
    sku: "SKU-10",
    card_name: "Bulbasaur",
    game_slug: "pokemon",
    set_name: "Jungle",
    condition: "near_mint",
    quantity: 10,
    acquisition_cost: 2,
    estimated_market_value: 9,
    listing_status: "unlisted",
    location_id: null,
    created_at: "2026-02-01T00:00:00.000Z",
  }),
  row({
    id: "c",
    sku: "SKU-1",
    card_name: "Blue-Eyes White Dragon",
    game_slug: "yugioh",
    set_name: "Legend of Blue Eyes",
    condition: "near_mint",
    quantity: 1,
    acquisition_cost: null,
    estimated_market_value: null,
    listing_status: "sold_out",
    location_id: "loc-2",
    location: { code: "B2", path: "Box B / Row 2" },
    created_at: "2025-12-01T00:00:00.000Z",
  }),
];

describe("inventory sorting", () => {
  it("sorts quantity numerically, descending, with stable tie-breaker", () => {
    const sorted = sortInventoryRows(rows, "quantity", "desc");
    expect(sorted.map((r) => r.quantity)).toEqual([10, 3, 1]);
  });

  it("sorts SKU with numeric awareness", () => {
    const sorted = sortInventoryRows(rows, "sku", "asc");
    expect(sorted.map((r) => r.sku)).toEqual(["SKU-1", "SKU-2", "SKU-10"]);
  });

  it("sorts market value numerically and puts missing values last in both directions", () => {
    expect(
      sortInventoryRows(rows, "market_value", "desc").map((r) => r.id)
    ).toEqual(["a", "b", "c"]);
    expect(
      sortInventoryRows(rows, "market_value", "asc").map((r) => r.id)
    ).toEqual(["b", "a", "c"]);
  });

  it("sorts listing price using live marketplace prices over manual price", () => {
    // a has live marketplace listings 125/140 -> sorted by 125; missing stay last
    expect(
      sortInventoryRows(rows, "listing_price", "desc").map((r) => r.id)
    ).toEqual(["a", "b", "c"]);
  });

  it("sorts listing status by workflow rank", () => {
    const sorted = sortInventoryRows(rows, "listing_status", "asc");
    expect(sorted.map((r) => r.listing_status)).toEqual([
      "listed",
      "unlisted",
      "sold_out",
    ]);
  });

  it("sorts by location label and date added", () => {
    expect(
      sortInventoryRows(rows, "location", "asc").map((r) => r.id)
    ).toEqual(["a", "c", "b"]);
    expect(
      sortInventoryRows(rows, "date_added", "desc").map((r) => r.id)
    ).toEqual(["b", "a", "c"]);
  });

  it("uses row id as deterministic tie-breaker", () => {
    const tieA = row({ id: "z", card_name: "Same" });
    const tieB = row({ id: "a", card_name: "Same" });
    expect(sortInventoryRows([tieA, tieB], "name", "asc").map((r) => r.id)).toEqual([
      "a",
      "z",
    ]);
    expect(compareInventoryRows(tieA, tieB, "name", "asc")).toBeGreaterThan(0);
  });
});

describe("inventory pricing", () => {
  it("prefers actual marketplace listing prices and shows a range per currency", () => {
    const summary = getListingPriceSummary(rows[0]);
    expect(summary.source).toBe("marketplace");
    expect(summary.entries).toEqual([
      { currency: "USD", min: 125, max: 140, count: 2 },
    ]);
    expect(formatListingPriceSummary(summary)).toEqual(["$125.00 – $140.00"]);
  });

  it("never blends currencies and groups marketplace prices per currency", () => {
    const multi = row({
      id: "m",
      marketplace_listings: [
        {
          status: "active",
          listing_price: 100,
          currency: "USD",
          connection: { provider: "shopify" },
        },
        {
          status: "active",
          listing_price: 150,
          currency: "CAD",
          connection: { provider: "ebay" },
        },
      ],
    });
    const summary = getListingPriceSummary(multi);
    expect(summary.entries.map((e) => e.currency)).toEqual(["CAD", "USD"]);
    expect(formatListingPriceSummary(summary)).toEqual([
      "CA$150.00",
      "$100.00",
    ]);
  });

  it("falls back to manual listing price when no live marketplace price exists", () => {
    const manual = row({
      listing_price: 12.5,
      currency: "EUR",
      marketplace_listings: [
        {
          status: "ended",
          listing_price: 99,
          currency: "USD",
          connection: { provider: "shopify" },
        },
      ],
    });
    const summary = getListingPriceSummary(manual);
    expect(summary.source).toBe("manual");
    expect(formatListingPriceSummary(summary)).toEqual(["€12.50"]);
  });

  it("shows Not set for missing listing price instead of $0.00", () => {
    const summary = getListingPriceSummary(rows[2]);
    expect(summary.source).toBe("none");
    expect(formatListingPriceSummary(summary)).toEqual(["Not set"]);
    expect(formatOptionalMoney(null, "USD")).toBe("Not set");
    expect(formatOptionalMoney(0, "USD")).toBe("$0.00");
    expect(formatOptionalMoney(undefined, "USD")).toBe("Not set");
  });

  it("formats currencies with correct code and decimals", () => {
    expect(formatMoney(1234.5, "usd")).toBe("$1,234.50");
    expect(formatMoney(1500, "JPY")).toBe("¥1,500");
    expect(formatMoney(10, "GBP")).toBe("£10.00");
  });
});

describe("inventory filtering", () => {
  it("applies combined filters together", () => {
    const filters = normalizeInventoryFilters({
      game: "pokemon",
      status: "listed",
      locationId: "loc-1",
      condition: "lightly_played",
      priceMin: "50",
      priceMax: "150",
      qtyMin: "2",
      qtyMax: "5",
      set: "base",
      rarity: "holo",
      finish: "holo",
      dateFrom: "2026-01-01",
      dateTo: "2026-01-31",
    });
    expect(rows.filter((r) => matchesInventoryFilters(r, filters)).map((r) => r.id)).toEqual([
      "a",
    ]);
  });

  it("filters by quantity range and missing data flags", () => {
    const qtyFilters = { ...DEFAULT_INVENTORY_FILTERS, qtyMin: "10" };
    expect(rows.filter((r) => matchesInventoryFilters(r, qtyFilters)).map((r) => r.id)).toEqual([
      "b",
    ]);

    const missingListing = normalizeInventoryFilters({ missing: ["listing"] });
    expect(
      rows.filter((r) => matchesInventoryFilters(r, missingListing)).map((r) => r.id)
    ).toEqual(["b", "c"]);

    const missingCost = normalizeInventoryFilters({ missing: ["cost"] });
    expect(
      rows.filter((r) => matchesInventoryFilters(r, missingCost)).map((r) => r.id)
    ).toEqual(["c"]);
  });

  it("filters by marketplace provider and inventory issues", () => {
    const ebay = normalizeInventoryFilters({ marketplace: "ebay" });
    expect(rows.filter((r) => matchesInventoryFilters(r, ebay)).map((r) => r.id)).toEqual([
      "a",
    ]);
    const noListing = normalizeInventoryFilters({ issues: ["no_listing"] });
    expect(
      rows.filter((r) => matchesInventoryFilters(r, noListing)).map((r) => r.id)
    ).toEqual(["b", "c"]);
  });

  it("handles unassigned location filter", () => {
    const filters = { ...DEFAULT_INVENTORY_FILTERS, locationId: "unassigned" };
    expect(rows.filter((r) => matchesInventoryFilters(r, filters)).map((r) => r.id)).toEqual([
      "b",
    ]);
  });

  it("detects active filters", () => {
    expect(hasActiveInventoryFilters(DEFAULT_INVENTORY_FILTERS)).toBe(false);
    expect(
      hasActiveInventoryFilters({ ...DEFAULT_INVENTORY_FILTERS, q: "char" })
    ).toBe(true);
    expect(
      hasActiveInventoryFilters({ ...DEFAULT_INVENTORY_FILTERS, missing: ["cost"] })
    ).toBe(true);
  });

  it("builds filters from search params and round-trips them", () => {
    const filters = normalizeInventoryFilters({
      q: "pika",
      game: "pokemon",
      status: "listed",
      locationId: "loc-1",
      set: "Base",
      condition: "near_mint",
      marketplace: "shopify",
      priceMin: "1",
      priceMax: "50",
      qtyMin: "1",
      qtyMax: "4",
      rarity: "holo",
      finish: "holo",
      printing: "first_edition",
      missing: ["cost", "image"],
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
      issues: ["sold_out"],
    });
    const qs = buildInventorySearchParams({
      filters,
      sort: { key: "listing_price", direction: "desc" },
      page: 2,
      pageSize: 25,
    });
    const parsedFilters = parseInventoryFiltersFromSearchParams(qs);
    expect(parsedFilters).toEqual(filters);
    expect(parseInventorySort(qs.get("sort"), qs.get("dir"))).toEqual({
      key: "listing_price",
      direction: "desc",
    });
  });

  it("supports legacy sort values", () => {
    expect(parseInventorySort("newest")).toEqual({
      key: "date_added",
      direction: "desc",
    });
    expect(parseInventorySort("price_desc")).toEqual({
      key: "listing_price",
      direction: "desc",
    });
    expect(parseInventorySort("name")).toEqual({ key: "name", direction: "asc" });
  });

  it("builds filter options from real row data", () => {
    const options = buildInventoryFilterOptions(rows);
    expect(options.marketplaces).toEqual(["ebay", "shopify"]);
    expect(options.sets).toEqual([
      "Base Set",
      "Jungle",
      "Legend of Blue Eyes",
    ]);
    expect(options.rarities).toEqual(["holo rare"]);
    expect(options.finishes).toEqual(["holo"]);
    expect(options.conditions).toEqual(["lightly_played", "near_mint"]);
  });
});

describe("inventory quantities and issues", () => {
  it("computes quantity, reserved, and available accurately", () => {
    const parsed = row({ quantity: "7", reserved_quantity: "2" });
    expect(getRowQuantity(parsed)).toBe(7);
    expect(getRowReserved(parsed)).toBe(2);
    expect(getRowAvailable(parsed)).toBe(5);
    expect(getRowQuantity(row({ quantity: "-3" }))).toBe(0);
  });

  it("flags oversell, sold out, sync errors, and missing listings", () => {
    expect(getInventoryIssues(rows[0])).not.toContain("oversell");
    expect(getInventoryIssues(rows[2])).toEqual(
      expect.arrayContaining(["sold_out", "no_listing"])
    );
    const bad = row({
      quantity: 1,
      listing_status: "listed",
      location_id: "loc-1",
      marketplace_listings: [
        {
          status: "active",
          quantity: 5,
          listing_price: 10,
          currency: "USD",
          connection: { provider: "shopify" },
        },
        {
          status: "error",
          listing_price: 10,
          currency: "USD",
          connection: { provider: "ebay" },
        },
      ],
    });
    expect(getInventoryIssues(bad)).toEqual(
      expect.arrayContaining(["oversell", "sync_error"])
    );
  });
});

describe("inventory layout and saved views", () => {
  it("normalizes layout: clamps widths, keeps card visible, drops invalid columns", () => {
    const layout = normalizeInventoryTableLayout({
      density: "comfortable",
      columnOrder: ["status", "card", "bogus", "sku"],
      visibleColumns: ["status", "sku", "card", "nope"],
      columnWidths: { card: 10, sku: 9999, quantity: "abc", status: 120 },
    });
    expect(layout.density).toBe("comfortable");
    expect(layout.columnOrder.slice(0, 4)).toEqual(["status", "card", "sku", "condition"]);
    expect(layout.columnOrder).toHaveLength(9);
    expect(layout.visibleColumns).toEqual(["status", "card", "sku"]);
    expect(layout.columnWidths.card).toBe(220);
    expect(layout.columnWidths.sku).toBe(260);
    expect(layout.columnWidths.quantity).toBe(
      DEFAULT_INVENTORY_LAYOUT.columnWidths.quantity
    );
    expect(layout.columnWidths.status).toBe(120);
  });

  it("forces card visible even if hidden in saved layout", () => {
    const layout = normalizeInventoryTableLayout({
      visibleColumns: ["sku", "quantity"],
    });
    expect(layout.visibleColumns).toContain("card");
  });

  it("normalizes persisted state and saved views", () => {
    const persisted = normalizePersistedInventoryState({
      filters: { q: "char", status: "listed", issues: ["sold_out", "bogus"] },
      sort: { key: "quantity", direction: "asc" },
      layout: { density: "comfortable" },
      savedViews: [
        {
          id: "v1",
          name: "  Listed Pokemon  ",
          filters: { game: "pokemon", status: "listed" },
          sort: { key: "listing_price", direction: "desc" },
          layout: { density: "compact" },
        },
        { name: "" },
        null,
      ],
    });
    expect(persisted.filters.q).toBe("char");
    expect(persisted.filters.issues).toEqual(["sold_out"]);
    expect(persisted.sort).toEqual({ key: "quantity", direction: "asc" });
    expect(persisted.layout.density).toBe("comfortable");
    expect(persisted.savedViews).toHaveLength(1);
    expect(persisted.savedViews[0].name).toBe("Listed Pokemon");
    expect(persisted.savedViews[0].filters.status).toBe("listed");
    expect(persisted.savedViews[0].sort).toEqual({
      key: "listing_price",
      direction: "desc",
    });
  });

  it("falls back safely for malformed persisted data", () => {
    expect(normalizePersistedInventoryState("broken")).toEqual({
      layout: DEFAULT_INVENTORY_LAYOUT,
      savedViews: [],
      filters: DEFAULT_INVENTORY_FILTERS,
      sort: { key: "date_added", direction: "desc" },
    });
  });
});
