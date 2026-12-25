import { describe, expect, it } from "vitest";
import {
  SIFT_UNMATCHED_BIN_ID,
  buildBinListConfirmation,
  buildSiftBins,
  isBinActionEligible,
  type SiftBinRow,
} from "@/lib/sift/bins";
import type { SiftEvaluationResult, SiftTargetCard } from "@/lib/sift/types";

function makeRow(
  overrides: Partial<SiftTargetCard> = {},
  evaluation: Partial<SiftEvaluationResult> = {}
): SiftBinRow {
  return {
    card: {
      scanItemId: "scan-1",
      status: "matched",
      matchedCatalogId: "cat-1",
      cardName: "Pikachu VMAX",
      gameSlug: "pokemon",
      setName: "Vivid Voltage",
      rarity: "Ultra Rare",
      language: "en",
      finish: "holo",
      condition: "near_mint",
      edition: null,
      marketValue: 12.5,
      confidenceScore: 0.94,
      ...overrides,
    },
    evaluation: {
      scanItemId: "scan-1",
      matchedRuleId: "rule-a",
      matchedRuleName: "Rule A",
      outcomeAction: "keep",
      actionValue: null,
      allActions: [{ type: "keep" }],
      safeguardTriggered: false,
      safeguardReason: null,
      isOverridden: false,
      overrideAction: null,
      ...evaluation,
    },
  };
}

describe("Sift rule bins", () => {
  it("places cards into one bin per rule and keeps unmatched cards separate", () => {
    const rules = [
      { id: "rule-b", name: "Second Rule", priority: 20 },
      { id: "rule-a", name: "First Rule", priority: 10 },
      { id: "rule-empty", name: "Empty Rule", priority: 30 },
    ];
    const bins = buildSiftBins(rules, [
      makeRow({ scanItemId: "s1" }, { matchedRuleId: "rule-a" }),
      makeRow({ scanItemId: "s2" }, { matchedRuleId: "rule-b" }),
      makeRow({ scanItemId: "s3" }, { matchedRuleId: "rule-a" }),
      makeRow(
        { scanItemId: "s4" },
        { matchedRuleId: null, matchedRuleName: "Needs Price Review" }
      ),
    ]);

    expect(bins.map((bin) => bin.id)).toEqual([
      "rule-a",
      "rule-b",
      "rule-empty",
      SIFT_UNMATCHED_BIN_ID,
    ]);
    expect(bins[0].rows.map((row) => row.card.scanItemId)).toEqual(["s1", "s3"]);
    expect(bins[1].rows).toHaveLength(1);
    expect(bins[2].rows).toHaveLength(0);
    expect(bins[3].rows.map((row) => row.card.scanItemId)).toEqual(["s4"]);
  });

  it("omits the unmatched bin when every card matched a rule", () => {
    const bins = buildSiftBins(
      [{ id: "rule-a", name: "Rule A", priority: 10 }],
      [makeRow()]
    );
    expect(bins.map((bin) => bin.id)).toEqual(["rule-a"]);
  });

  it("marks uncertain and already-imported cards as not eligible for bin actions", () => {
    expect(isBinActionEligible(makeRow())).toBe(true);
    expect(
      isBinActionEligible(
        makeRow({ status: "added_to_inventory" as SiftTargetCard["status"] })
      )
    ).toBe(false);
    expect(
      isBinActionEligible(
        makeRow({
          status: "needs_review",
          confidenceScore: 0.4,
          matchedCatalogId: null,
        })
      )
    ).toBe(false);
    expect(
      isBinActionEligible(makeRow({ confidenceScore: 0.5 }))
    ).toBe(false);
    expect(
      isBinActionEligible(
        makeRow(
          { marketValue: null },
          {
            matchedRuleId: null,
            matchedRuleName: "Needs Price Review",
            outcomeAction: "flag_for_review",
            safeguardTriggered: true,
            safeguardReason:
              "Price unavailable — sent to Needs Price Review instead of bulk.",
            priceReview: true,
          }
        )
      )
    ).toBe(false);
    expect(
      isBinActionEligible(makeRow({}, { safeguardTriggered: true }))
    ).toBe(false);
  });

  it("warns about live listings in the Add to Inventory and List confirmation", () => {
    const text = buildBinListConfirmation(4, [
      { label: "eBay · shop" },
      { label: "Cardmarket · CSV export", csvOnly: true },
    ]);
    expect(text).toContain("Add 4 cards to inventory and list on eBay · shop, Cardmarket · CSV export?");
    expect(text).toContain("This creates live listings on eBay · shop.");
    expect(text).toContain("Listings on Cardmarket · CSV export are saved as drafts.");
  });

  it("does not warn about live listings when only CSV marketplaces are selected", () => {
    const text = buildBinListConfirmation(1, [
      { label: "Cardmarket · CSV export", csvOnly: true },
    ]);
    expect(text).toBe(
      "Add 1 card to inventory and list on Cardmarket · CSV export? Listings on Cardmarket · CSV export are saved as drafts."
    );
    expect(text).not.toContain("live");
  });
});
