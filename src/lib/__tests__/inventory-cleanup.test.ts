import { describe, expect, it } from "vitest";
import {
  findMergeConflicts,
  getBulkEligibleDuplicateGroups,
  buildPotentialDuplicateGroups,
  type MergeInventoryRecord,
  type MergeMarketplaceListing,
} from "@/lib/inventory/merge";
import {
  normalizeCollectorNumberKey,
  normalizeCondition,
  normalizeFinish,
  normalizeLanguage,
} from "@/lib/inventory/attributes";
import { findMarketplaceDuplicateListings } from "@/lib/inventory/marketplace-duplicates";
import { buildInventoryCleanupReport } from "@/lib/inventory/cleanup";

function record(
  id: string,
  overrides: Partial<MergeInventoryRecord> = {}
): MergeInventoryRecord {
  return {
    id,
    sku: `SKU-${id}`,
    card_name: "Pikachu",
    game_slug: "pokemon",
    card_catalog_id: null,
    set_code: null,
    set_name: "Sword & Shield",
    card_number: "65/202",
    rarity: "Common",
    finish: "normal",
    printing: "standard",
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
    acquisition_cost: 2,
    estimated_market_value: null,
    listing_price: null,
    location_id: "loc-1",
    location: { id: "loc-1", name: "Binder A", code: "BINDER-A", path: "Binder A" },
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
    connection_id: "conn-shopify",
    provider: "shopify",
    account_identifier: "shop-1",
    shop_domain: "shop-1.myshopify.com",
    title: "Pikachu 65/202",
    status: "active",
    quantity: 1,
    external_listing_id: `ext-${id}`,
    last_error: null,
    ...overrides,
  };
}

describe("verified attribute normalization", () => {
  it("treats known condition aliases as equal without merging different conditions", () => {
    expect(normalizeCondition("NM")).toBe("near_mint");
    expect(normalizeCondition("Near Mint")).toBe("near_mint");
    expect(normalizeCondition("near_mint")).toBe("near_mint");
    expect(normalizeCondition("LP")).toBe("lightly_played");
    expect(normalizeCondition("Near Mint")).not.toBe(
      normalizeCondition("Lightly Played")
    );
    expect(normalizeCondition("weird custom value")).toBe("weird custom value");
  });

  it("maps holo finish aliases but keeps reverse holo and nonfoil separate", () => {
    expect(normalizeFinish("Holofoil")).toBe("holo_foil");
    expect(normalizeFinish("Holo Foil")).toBe("holo_foil");
    expect(normalizeFinish("Holo")).toBe("holo_foil");
    expect(normalizeFinish("Reverse Holo")).toBe("reverse_holo");
    expect(normalizeFinish("Nonfoil")).toBe("non_foil");
    expect(normalizeFinish("Holofoil")).not.toBe(normalizeFinish("Reverse Holo"));
    expect(normalizeFinish("Holofoil")).not.toBe(normalizeFinish("Nonfoil"));
  });

  it("normalizes language and collector numbers", () => {
    expect(normalizeLanguage("EN")).toBe("en");
    expect(normalizeLanguage("English")).toBe("en");
    expect(normalizeLanguage("Japanese")).toBe("ja");
    expect(normalizeCollectorNumberKey("057/191")).toBe(
      normalizeCollectorNumberKey("57/191")
    );
    expect(normalizeCollectorNumberKey("#065/165")).toBe("65/165");
  });
});

describe("duplicate accuracy with verified identifiers and aliases", () => {
  it("classifies alias-equal records as Exact Match and bulk eligible", () => {
    const groups = buildPotentialDuplicateGroups([
      record("a", { condition: "near_mint", finish: "Holofoil" }),
      record("b", { condition: "NM", finish: "Holo Foil" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(findMergeConflicts(groups[0].records)).toEqual([]);
    expect(groups[0].matchStatus).toBe("exact_match");
    expect(groups[0].suggestedIds.sort()).toEqual(["a", "b"]);
    expect(getBulkEligibleDuplicateGroups(groups)).toHaveLength(1);
  });

  it("never treats reverse holo and holo as the same card", () => {
    const groups = buildPotentialDuplicateGroups([
      record("a", { finish: "Holofoil" }),
      record("b", { finish: "Reverse Holo" }),
    ]);
    expect(groups[0].matchStatus).toBe("not_compatible");
    expect(groups[0].conflicts.some((c) => c.field === "finish")).toBe(true);
    expect(getBulkEligibleDuplicateGroups(groups)).toEqual([]);
  });

  it("marks records with missing or unverified details as Needs Review, not bulk eligible", () => {
    const missingFinish = buildPotentialDuplicateGroups([
      record("a", { finish: null }),
      record("b", { finish: "normal" }),
    ]);
    expect(missingFinish[0].matchStatus).toBe("needs_review");
    expect(missingFinish[0].missingFields).toContain("Finish");
    expect(getBulkEligibleDuplicateGroups(missingFinish)).toEqual([]);

    const partialCatalog = buildPotentialDuplicateGroups([
      record("a", { card_catalog_id: "cat-1" }),
      record("b", { card_catalog_id: "cat-1" }),
      record("c", { card_catalog_id: null }),
    ]);
    expect(partialCatalog[0].matchStatus).toBe("needs_review");
    expect(partialCatalog[0].suggestedIds.sort()).toEqual(["a", "b"]);
    expect(getBulkEligibleDuplicateGroups(partialCatalog)).toEqual([]);
  });

  it("flags differing set codes as a conflict", () => {
    const conflicts = findMergeConflicts([
      record("a", { set_code: "SWSH" }),
      record("b", { set_code: "BASE" }),
    ]);
    expect(conflicts.some((c) => c.field === "set_code")).toBe(true);
  });
});

describe("duplicate marketplace listing detection", () => {
  it("allows intentional cross-listing on different marketplace connections", () => {
    const findings = findMarketplaceDuplicateListings({
      records: [record("a")],
      listings: [
        listing("l-1", "a", { connection_id: "conn-ebay", provider: "ebay" }),
        listing("l-2", "a", { connection_id: "conn-shopify", provider: "shopify" }),
      ],
    });
    expect(findings).toEqual([]);
  });

  it("flags two active listings for one record on the same connection", () => {
    const findings = findMarketplaceDuplicateListings({
      records: [record("a")],
      listings: [listing("l-1", "a"), listing("l-2", "a")],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].kind).toBe("same_connection_same_item");
    expect(findings[0].severity).toBe("critical");
  });

  it("flags listings that share one external listing ID and ignores ended listings", () => {
    const findings = findMarketplaceDuplicateListings({
      records: [record("a")],
      listings: [
        listing("l-1", "a", { external_listing_id: "gid://shopify/Product/1" }),
        listing("l-2", "a", { external_listing_id: "gid://shopify/Product/1" }),
        listing("l-3", "a", {
          status: "ended",
          external_listing_id: "gid://shopify/Product/1",
        }),
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].kind).toBe("shared_external_listing");
    expect(findings[0].listingIds.sort()).toEqual(["l-1", "l-2"]);
  });

  it("flags the same card listed from two inventory records on one connection", () => {
    const findings = findMarketplaceDuplicateListings({
      records: [record("a"), record("b")],
      listings: [listing("l-1", "a"), listing("l-2", "b")],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].kind).toBe("same_connection_same_card");
    expect(findings[0].severity).toBe("warning");
    expect(findings[0].inventoryItemIds.sort()).toEqual(["a", "b"]);
  });
});

describe("inventory cleanup report", () => {
  it("groups issues into categories and health metrics with affected records", () => {
    const report = buildInventoryCleanupReport({
      records: [
        record("a", {
          quantity: 2,
          acquisition_cost: null,
          location_id: null,
          location: null,
        }),
        record("b", { quantity: 1 }),
        record("c", {
          card_name: "Eevee",
          card_number: "133",
          rarity: null,
          finish: null,
          set_name: "Jungle",
          location_id: "loc-2",
          location: { id: "loc-2", name: "Box B", code: "BOX-B", path: "Box B" },
        }),
      ],
      listings: [
        listing("l-1", "b", { quantity: 5 }),
        listing("l-2", "b", {
          connection_id: "conn-ebay",
          provider: "ebay",
          status: "error",
          quantity: 1,
          last_error: "Missing shipping policy",
        }),
        listing("l-3", "c", {
          connection_id: "conn-ebay",
          provider: "ebay",
          status: "error",
          quantity: 1,
          last_error: "Missing shipping policy",
        }),
      ],
      conflicts: [],
    });

    const byId = Object.fromEntries(
      report.categories.map((category) => [category.id, category.count])
    );
    expect(byId.duplicates).toBe(1);
    expect(byId.unassigned_locations).toBe(1);
    expect(byId.missing_costs).toBe(1);
    expect(byId.missing_details).toBeGreaterThan(0);
    expect(byId.marketplace_conflicts).toBe(2);

    const health = Object.fromEntries(
      report.health.map((metric) => [metric.id, metric.count])
    );
    expect(health.potential_duplicates).toBe(1);
    expect(health.oversell_risks).toBe(1);
    expect(health.marketplace_sync_errors).toBe(2);
    expect(health.unassigned_locations).toBe(1);
    expect(health.missing_acquisition_costs).toBe(1);

    const duplicateReasons = report.affected.duplicates
      .find((row) => row.itemId === "a")
      ?.reasons.join(" ");
    expect(duplicateReasons).toContain("Exact Match duplicate group");
    const marketplaceReasons = report.affected.marketplace_conflicts
      .find((row) => row.itemId === "b")
      ?.reasons.join(" ");
    expect(marketplaceReasons).toContain("Oversell risk");
    expect(marketplaceReasons).toContain("listing error");
    const missingDetailReasons = report.affected.missing_details
      .find((row) => row.itemId === "c")
      ?.reasons.join(" ");
    expect(missingDetailReasons).toContain("Missing rarity");
    expect(missingDetailReasons).toContain("Missing finish");
  });
});
