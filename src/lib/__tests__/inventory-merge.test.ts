import { describe, expect, it } from "vitest";
import {
  buildCompatibleDuplicateGroups,
  buildMergePreview,
  buildPotentialDuplicateGroups,
  calculateCombinedQuantities,
  findMergeConflicts,
  formatPlainConflictMessages,
  getBulkEligibleDuplicateGroups,
  getRecordLocationLines,
  partitionSelectionForCombine,
  summarizePotentialDuplicates,
  weightedAverage,
  type MergeInventoryRecord,
  type MergeMarketplaceListing,
} from "@/lib/inventory/merge";

function record(
  id: string,
  overrides: Partial<MergeInventoryRecord> = {}
): MergeInventoryRecord {
  return {
    id,
    sku: `SKU-${id}`,
    card_name: "Pikachu",
    game_slug: "pokemon",
    set_name: "Scarlet & Violet 151",
    card_number: "025",
    rarity: "Common",
    finish: "Nonfoil",
    printing: null,
    edition: null,
    language: "en",
    condition: "near_mint",
    grading_status: null,
    grading_company: null,
    grade_value: null,
    currency: "USD",
    quantity: 1,
    reserved_quantity: 0,
    sold_quantity: 0,
    acquisition_cost: null,
    estimated_market_value: null,
    listing_price: null,
    location_id: null,
    location: null,
    allocations: [],
    ...overrides,
  };
}

function listing(
  id: string,
  inventoryItemId: string,
  overrides: Partial<MergeMarketplaceListing> = {}
): MergeMarketplaceListing {
  return {
    id,
    inventory_item_id: inventoryItemId,
    connection_id: "conn-1",
    provider: "ebay",
    account_identifier: "seller-1",
    title: "Pikachu 025",
    status: "active",
    quantity: 1,
    external_listing_id: "ext-1",
    ...overrides,
  };
}

describe("inventory merge quantity calculation", () => {
  it("combines two identical records", () => {
    const result = calculateCombinedQuantities([
      record("a", { quantity: 2 }),
      record("b", { quantity: 3 }),
    ]);
    expect(result.combinedQuantity).toBe(5);
    expect(result.combinedAvailable).toBe(5);
  });

  it("combines multiple records with different quantities", () => {
    const result = calculateCombinedQuantities([
      record("a", { quantity: 2 }),
      record("b", { quantity: 3 }),
      record("c", { quantity: 1 }),
    ]);
    expect(result.combinedQuantity).toBe(6);
  });

  it("never adds marketplace listing quantities to stock", () => {
    const preview = buildMergePreview({
      records: [
        record("a", { quantity: 2 }),
        record("b", { quantity: 3 }),
      ],
      marketplaceListings: [
        listing("l-1", "a", { quantity: 10 }),
        listing("l-2", "b", { quantity: 7 }),
      ],
      strategy: "keep",
    });
    expect(preview.combinedQuantity).toBe(5);
    expect(preview.marketplaceListingCount).toBe(2);
    expect(preview.marketplaceListings).toHaveLength(2);
  });

  it("tracks reserved and sold quantities without counting them as available", () => {
    const preview = buildMergePreview({
      records: [
        record("a", { quantity: 4, reserved_quantity: 1, sold_quantity: 2 }),
        record("b", { quantity: 3, reserved_quantity: 2, sold_quantity: 1 }),
      ],
      strategy: "keep",
    });
    expect(preview.combinedQuantity).toBe(7);
    expect(preview.combinedReserved).toBe(3);
    expect(preview.combinedSold).toBe(3);
    expect(preview.combinedAvailable).toBe(4);
    expect(preview.canCombine).toBe(true);
  });

  it("weights average price by inventory quantity", () => {
    const average = weightedAverage(
      [
        record("a", { quantity: 2, acquisition_cost: 10 }),
        record("b", { quantity: 3, acquisition_cost: 20 }),
      ],
      "acquisition_cost"
    );
    expect(average).toBe(16);
    expect(
      weightedAverage([record("a", { quantity: 1 })], "listing_price")
    ).toBeNull();
  });
});

describe("inventory merge identity validation", () => {
  it("allows identical identity attributes", () => {
    expect(findMergeConflicts([record("a"), record("b")])).toEqual([]);
  });

  it.each([
    ["condition", { condition: "lightly_played" }],
    ["finish", { finish: "Foil" }],
    ["set_name", { set_name: "Base Set" }],
    ["card_number", { card_number: "199" }],
    ["rarity", { rarity: "Rare" }],
    ["language", { language: "ja" }],
    ["currency", { currency: "CAD" }],
    ["grading_status", { grading_status: "graded" }],
  ] as const)("blocks combination on different %s", (field, overrides) => {
    const conflicts = findMergeConflicts([
      record("a"),
      record("b", overrides),
    ]);
    expect(conflicts.some((conflict) => conflict.field === field)).toBe(true);
    const preview = buildMergePreview({
      records: [record("a"), record("b", overrides)],
      strategy: "keep",
    });
    expect(preview.canCombine).toBe(false);
    expect(preview.conflicts).toHaveLength(conflicts.length);
  });

  it("requires at least two different records", () => {
    const preview = buildMergePreview({
      records: [record("a")],
      strategy: "keep",
    });
    expect(preview.canCombine).toBe(false);
    expect(preview.blockers.length).toBeGreaterThan(0);
  });
});

describe("inventory merge locations", () => {
  it("keeps existing locations with quantities", () => {
    const preview = buildMergePreview({
      records: [
        record("a", {
          quantity: 2,
          allocations: [
            {
              location_id: "loc-a",
              quantity: 2,
              location: { id: "loc-a", code: "Binder A", path: "Binder A" },
            },
          ],
        }),
        record("b", {
          quantity: 3,
          allocations: [
            {
              location_id: "loc-b",
              quantity: 3,
              location: { id: "loc-b", code: "Box B", path: "Box B" },
            },
          ],
        }),
        record("c", {
          quantity: 1,
          allocations: [
            {
              location_id: "loc-c",
              quantity: 1,
              location: { id: "loc-c", code: "Shelf C", path: "Shelf C" },
            },
          ],
        }),
      ],
      strategy: "keep",
    });
    expect(preview.canCombine).toBe(true);
    expect(preview.combinedQuantity).toBe(6);
    expect(preview.locationsAfter).toEqual([
      { location_id: "loc-a", code: "Binder A", path: "Binder A", quantity: 2 },
      { location_id: "loc-b", code: "Box B", path: "Box B", quantity: 3 },
      { location_id: "loc-c", code: "Shelf C", path: "Shelf C", quantity: 1 },
    ]);
  });

  it("combines records in the same location into one line", () => {
    const preview = buildMergePreview({
      records: [
        record("a", {
          quantity: 2,
          allocations: [
            {
              location_id: "loc-a",
              quantity: 2,
              location: { id: "loc-a", code: "Binder A", path: "Binder A" },
            },
          ],
        }),
        record("b", {
          quantity: 4,
          allocations: [
            {
              location_id: "loc-a",
              quantity: 4,
              location: { id: "loc-a", code: "Binder A", path: "Binder A" },
            },
          ],
        }),
      ],
      strategy: "keep",
    });
    expect(preview.locationsAfter).toEqual([
      { location_id: "loc-a", code: "Binder A", path: "Binder A", quantity: 6 },
    ]);
  });

  it("moves all stock to one destination location", () => {
    const preview = buildMergePreview({
      records: [
        record("a", { quantity: 2, location_id: "loc-a" }),
        record("b", { quantity: 3, location_id: "loc-b" }),
      ],
      strategy: "single",
      destinationLocationId: "loc-b",
      destinationLocation: { id: "loc-b", code: "Box B", path: "Box B" },
    });
    expect(preview.canCombine).toBe(true);
    expect(preview.locationsAfter).toEqual([
      { location_id: "loc-b", code: "Box B", path: "Box B", quantity: 5 },
    ]);
  });

  it("requires a valid destination when moving stock", () => {
    const preview = buildMergePreview({
      records: [record("a", { quantity: 2 }), record("b", { quantity: 3 })],
      strategy: "single",
    });
    expect(preview.canCombine).toBe(false);
    expect(preview.blockers.length).toBeGreaterThan(0);
  });

  it("falls back to single-location line when no allocation rows exist", () => {
    const lines = getRecordLocationLines(
      record("a", {
        quantity: 2,
        location_id: "loc-a",
        location: { id: "loc-a", code: "Binder A", path: "Binder A" },
      })
    );
    expect(lines).toEqual([
      { location_id: "loc-a", code: "Binder A", path: "Binder A", quantity: 2 },
    ]);
  });
});

describe("inventory merge preview and labels", () => {
  it("labels the confirm button with the selected record count", () => {
    const preview = buildMergePreview({
      records: [record("a"), record("b"), record("c")],
      strategy: "keep",
    });
    expect(preview.combineButtonLabel).toBe("Combine 3 Cards");
    expect(preview.canCombine).toBe(true);
  });

  it("keeps distinct marketplace listings linked to their own source records", () => {
    const listings = [
      listing("l-1", "a", { connection_id: "ebay", provider: "ebay" }),
      listing("l-2", "b", { connection_id: "shopify", provider: "shopify" }),
      listing("l-3", "other", { connection_id: "ebay", provider: "ebay" }),
    ];
    const preview = buildMergePreview({
      records: [record("a"), record("b")],
      marketplaceListings: listings,
      strategy: "keep",
    });
    expect(preview.marketplaceListings.map((entry) => entry.id)).toEqual([
      "l-1",
      "l-2",
    ]);
    expect(
      preview.marketplaceListings.map((entry) => entry.inventory_item_id)
    ).toEqual(["a", "b"]);
    expect(preview.marketplaceListings[0].connection_id).not.toBe(
      preview.marketplaceListings[1].connection_id
    );
  });
});

describe("potential duplicate finder", () => {
  it("groups same game, card name, set, and number for review", () => {
    const groups = buildPotentialDuplicateGroups([
      record("a", { card_name: "Pikachu" }),
      record("b", { card_name: "Pikachu" }),
      record("c", { card_name: "Charizard ex", card_number: "199" }),
      record("d", { card_name: "Minccino", card_number: "SV093/122" }),
      record("e", { card_name: "Minccino", card_number: "SV093/122" }),
    ]);
    expect(groups).toHaveLength(2);
    const pikachu = groups.find((group) =>
      group.records.some((item) => item.card_name === "Pikachu")
    );
    expect(pikachu?.records).toHaveLength(2);
    expect(pikachu?.compatible).toBe(true);
    expect(pikachu?.suggestedIds).toEqual(["a", "b"]);
  });

  it("keeps incompatible variants visible but marks them incompatible", () => {
    const [group] = buildPotentialDuplicateGroups([
      record("a", { condition: "near_mint" }),
      record("b", { condition: "lightly_played" }),
    ]);
    expect(group.compatible).toBe(false);
    expect(group.partitionCount).toBe(2);
    expect(group.suggestedIds).toEqual([]);
    expect(group.conflicts.some((c) => c.field === "condition")).toBe(true);
  });

  it("ignores archived and already merged records", () => {
    const groups = buildPotentialDuplicateGroups([
      record("a"),
      record("b", { archived_at: "2026-01-01T00:00:00.000Z" }),
      record("c", { merged_into_item_id: "a" }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("classifies identical records across locations as exact match", () => {
    const [group] = buildPotentialDuplicateGroups([
      record("a", {
        quantity: 2,
        card_catalog_id: "cat-1",
        image_url: "https://img.test/pikachu.png",
        allocations: [
          { location_id: "loc-1", quantity: 1, location: { id: "loc-1", code: "BIN-A", path: "Room / BIN-A" } },
          { location_id: "loc-2", quantity: 1, location: { id: "loc-2", code: "BIN-B", path: "Room / BIN-B" } },
        ],
      }),
      record("b", {
        quantity: 3,
        card_catalog_id: "cat-1",
        allocations: [
          { location_id: "loc-2", quantity: 3, location: { id: "loc-2", code: "BIN-B", path: "Room / BIN-B" } },
        ],
      }),
    ]);
    expect(group.matchStatus).toBe("exact_match");
    expect(group.matchLabel).toBe("Exact Match");
    expect(group.combinedQuantity).toBe(5);
    expect(group.locationCount).toBe(2);
    expect(group.imageUrl).toBe("https://img.test/pikachu.png");
    expect(group.verifiedIdentifier).toBe(true);
    expect(group.missingFields).toEqual([]);
    expect(getBulkEligibleDuplicateGroups([group]).map((g) => g.key)).toEqual([
      group.key,
    ]);
  });

  it("never bulk-combines foil with non-foil, or other distinct variants", () => {
    const cases: Array<[string, Partial<MergeInventoryRecord>, Partial<MergeInventoryRecord>]> = [
      ["finish", { finish: "Foil" }, { finish: "Nonfoil" }],
      ["rarity", { rarity: "Rare" }, { rarity: "Common" }],
      ["condition", { condition: "near_mint" }, { condition: "lightly_played" }],
      ["language", { language: "en" }, { language: "ja" }],
      ["edition", { edition: "1st Edition" }, { edition: "Unlimited" }],
      ["printing", { printing: "Holo" }, { printing: "Reverse Holo" }],
      ["grading", { grading_status: "graded", grading_company: "PSA", grade_value: "10" }, {}],
    ];
    expect(
      buildPotentialDuplicateGroups([
        record("a", { set_name: "Base Set" }),
        record("b", { set_name: "Jungle" }),
      ])
    ).toHaveLength(0);
    for (const [label, a, b] of cases) {
      const [group] = buildPotentialDuplicateGroups([
        record("a", a),
        record("b", b),
      ]);
      expect(group, label).toBeDefined();
      expect(group.matchStatus, label).toBe("not_compatible");
      expect(group.suggestedIds, label).toEqual([]);
      expect(getBulkEligibleDuplicateGroups([group]), label).toEqual([]);
    }
  });

  it("marks a partial variant conflict as needs review and suggests only identical records", () => {
    const [group] = buildPotentialDuplicateGroups([
      record("a", { quantity: 1 }),
      record("b", { quantity: 2 }),
      record("c", { condition: "lightly_played", quantity: 4 }),
    ]);
    expect(group.matchStatus).toBe("needs_review");
    expect(group.conflicts.some((c) => c.field === "condition")).toBe(true);
    expect(group.suggestedIds.sort()).toEqual(["a", "b"]);
    expect(group.combinedQuantity).toBe(3);
    expect(getBulkEligibleDuplicateGroups([group])).toEqual([]);
  });

  it("marks records with missing attributes as needs review", () => {
    const [group] = buildPotentialDuplicateGroups([
      record("a", { rarity: null, card_number: null, card_catalog_id: "cat-missing" }),
      record("b", { rarity: null, card_number: null, card_catalog_id: "cat-missing" }),
    ]);
    expect(group.matchStatus).toBe("needs_review");
    expect(group.missingFields).toContain("Rarity");
    expect(group.missingFields).toContain("Collector number");
    expect(getBulkEligibleDuplicateGroups([group])).toEqual([]);
  });

  it("never groups records by card name alone when catalog ID and set/number are missing", () => {
    const groups = buildPotentialDuplicateGroups([
      record("a", { set_name: "Base Set", card_number: null, card_catalog_id: null }),
      record("b", { set_name: "Base Set", card_number: null, card_catalog_id: null }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("does not group by card name alone across different sets or numbers", () => {
    const groups = buildPotentialDuplicateGroups([
      record("a", { set_name: "Base Set", card_number: "025" }),
      record("b", { set_name: "Jungle", card_number: "025" }),
      record("c", { set_name: "Base Set", card_number: "058" }),
      record("d", { set_name: "Base Set", card_number: "058" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].records.map((r) => r.id).sort()).toEqual(["c", "d"]);
  });

  it("uses catalog identifiers when set and collector number are missing", () => {
    const groups = buildPotentialDuplicateGroups([
      record("a", { set_name: null, card_number: null, card_catalog_id: "cat-9" }),
      record("b", { set_name: null, card_number: null, card_catalog_id: "cat-9" }),
      record("c", { set_name: null, card_number: null, card_catalog_id: "cat-10" }),
      record("d", { set_name: null, card_number: null, card_catalog_id: "cat-10" }),
    ]);
    expect(groups).toHaveLength(2);
  });

  it("summarizes groups and preserves marketplace listings on records", () => {
    const groups = buildPotentialDuplicateGroups([
      record("a", {
        quantity: 2,
        marketplace_listings: [listing("l-1", "a")],
      }),
      record("b", { quantity: 1 }),
      record("g", { condition: "lightly_played", quantity: 4 }),
      record("c", { card_name: "Eevee", quantity: 2 }),
      record("d", { card_name: "Eevee", quantity: 3 }),
      record("e", { card_name: "Charizard", condition: "near_mint" }),
      record("f", { card_name: "Charizard", condition: "heavily_played" }),
    ]);
    const summary = summarizePotentialDuplicates(groups);
    expect(summary.duplicateGroups).toBe(3);
    expect(summary.recordsInvolved).toBe(7);
    expect(summary.needsReview).toBe(1);
    expect(summary.notCompatibleGroups).toBe(1);
    expect(summary.exactMatchGroups).toBe(1);
    expect(summary.combinedQuantity).toBe(10);
    const pikachu = groups.find((g) => g.records.some((r) => r.id === "a"));
    expect(pikachu?.records.find((r) => r.id === "a")?.marketplace_listings).toHaveLength(1);
    expect(getBulkEligibleDuplicateGroups(groups)).toHaveLength(1);
  });
});

describe("compatible duplicate grouping and mixed-selection partitioning", () => {
  it("groups only strictly compatible records of 2+ and preserves locations and marketplace links", () => {
    const items = [
      record("p1", {
        card_name: "Pikachu",
        quantity: 2,
        allocations: [
          { location_id: "loc-1", quantity: 2, location: { id: "loc-1", code: "BIN-A", path: "BIN-A" } },
        ],
      }),
      record("p2", {
        card_name: "Pikachu",
        quantity: 3,
        allocations: [
          { location_id: "loc-2", quantity: 3, location: { id: "loc-2", code: "BIN-B", path: "BIN-B" } },
        ],
      }),
      // Incompatible finish — must NOT be placed in the Pikachu Nonfoil group
      record("p3", { card_name: "Pikachu", finish: "Holofoil", quantity: 1 }),
      // Single unique card — must NOT produce a duplicate group
      record("u1", { card_name: "Charizard", card_number: "006", quantity: 1 }),
    ];
    const listings = [
      listing("l-1", "p1", { provider: "ebay" }),
      listing("l-2", "p2", { provider: "shopify" }),
    ];

    const groups = buildCompatibleDuplicateGroups(items, listings);
    expect(groups).toHaveLength(1);
    expect(groups[0].cardName).toBe("Pikachu");
    expect(groups[0].recordCount).toBe(2);
    expect(groups[0].combinedQuantity).toBe(5);
    expect(groups[0].locationCount).toBe(2);
    expect(groups[0].marketplaceListingCount).toBe(2);
    expect(groups[0].matchStatus).toBe("exact_match");
  });

  it("never groups by card name alone in compatible duplicate groups", () => {
    const groups = buildCompatibleDuplicateGroups([
      record("a", { set_name: null, card_number: null, card_catalog_id: null }),
      record("b", { set_name: null, card_number: null, card_catalog_id: null }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("automatically separates mixed selections into compatible groups, near-misses, and unmatched records", () => {
    const result = partitionSelectionForCombine([
      // Compatible group 1: Pikachu Nonfoil NM
      record("p1", { card_name: "Pikachu", quantity: 2 }),
      record("p2", { card_name: "Pikachu", quantity: 1 }),
      // Compatible group 2: Eevee Common NM
      record("e1", { card_name: "Eevee", card_number: "133", quantity: 4 }),
      record("e2", { card_name: "Eevee", card_number: "133", quantity: 2 }),
      // Near-miss: Charizard with different finishes & conditions
      record("c1", {
        card_name: "Charizard",
        card_number: "006",
        finish: "Holofoil",
        condition: "near_mint",
      }),
      record("c2", {
        card_name: "Charizard",
        card_number: "006",
        finish: "Reverse Holo",
        condition: "lightly_played",
      }),
      // Standalone unmatched record
      record("s1", { card_name: "Mewtwo", card_number: "150", quantity: 1 }),
    ]);

    expect(result.isMixedSelection).toBe(true);
    expect(result.totalSelected).toBe(7);
    expect(result.compatibleGroups).toHaveLength(2);
    expect(result.combinableRecordCount).toBe(4);
    expect(result.nearMissGroups).toHaveLength(1);
    expect(result.nearMissGroups[0].cardName).toBe("Charizard");
    expect(result.nearMissGroups[0].reasons).toContain(
      "These cards have different finishes."
    );
    expect(result.nearMissGroups[0].reasons).toContain(
      "These cards have different conditions."
    );
    expect(result.unmatchedRecords.map((r) => r.id)).toEqual(["s1"]);
  });

  it("formats plain-English conflict messages without exposing internal SKUs or IDs", () => {
    const conflicts = findMergeConflicts([
      record("a", { set_name: "Base Set", finish: "Nonfoil", condition: "near_mint" }),
      record("b", { set_name: "Jungle", finish: "Holofoil", condition: "heavily_played" }),
    ]);
    const messages = formatPlainConflictMessages(conflicts);
    expect(messages).toContain("These cards have different sets.");
    expect(messages).toContain("These cards have different finishes.");
    expect(messages).toContain("These cards have different conditions.");
    for (const msg of messages) {
      expect(msg).not.toContain("SKU-");
    }
  });
});
