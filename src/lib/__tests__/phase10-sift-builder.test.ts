import { describe, expect, it } from "vitest";
import {
  detectRuleConflicts,
  evaluateCardAgainstRules,
  evaluateRuleMatches,
  isCardUncertain,
} from "@/lib/sift/engine";
import {
  normalizeRuleSets,
  rulesForSet,
} from "@/lib/sift/rule-sets";
import { buildSiftCatalogOptions } from "@/lib/sift/catalog";
import {
  SIFT_RULE_SET_TEMPLATES,
  SIFT_RULE_TEMPLATES,
} from "@/lib/sift/templates";
import {
  describeRuleConditions,
  normalizeRuleForSave,
  validateRuleDraft,
} from "@/lib/sift/builder";
import type {
  SiftConditionNode,
  SiftRuleDraft,
  SiftRuleRecord,
  SiftTargetCard,
} from "@/lib/sift/types";

function makeCard(overrides: Partial<SiftTargetCard> = {}): SiftTargetCard {
  return {
    scanItemId: "scan-1",
    status: "matched",
    matchedCatalogId: "cat-1",
    cardName: "Pikachu VMAX",
    gameSlug: "pokemon",
    setName: "Vivid Voltage",
    rarity: "Rare Holo",
    language: "en",
    finish: "holo",
    condition: "near_mint",
    edition: null,
    marketValue: 12.5,
    confidenceScore: 0.94,
    inventoryQuantity: 2,
    ...overrides,
  };
}

function makeRule(
  overrides: Partial<SiftRuleRecord> = {}
): SiftRuleRecord {
  return {
    id: "rule-1",
    name: "Test Rule",
    description: null,
    is_active: true,
    is_template: false,
    priority: 10,
    logic_operator: "AND",
    conditions: [{ field: "market_value", operator: "gte", value: 5 }],
    actions: [{ type: "keep" }],
    ...overrides,
  };
}

describe("Phase 10: full-page sifting rule builder", () => {
  it("evaluates nested AND/OR groups, multiple values, ranges, and new fields", () => {
    const conditions: SiftConditionNode[] = [
      { field: "game", operator: "eq", value: "pokemon" },
      {
        kind: "group",
        logic: "OR",
        conditions: [
          {
            field: "finish",
            operator: "in",
            value: "",
            values: ["holo", "reverse_holo"],
          },
          {
            field: "rarity",
            operator: "in",
            value: "",
            values: ["Rare", "Ultra Rare"],
          },
        ],
      },
      { field: "market_value", operator: "between", value: 5, valueTo: 50 },
      { field: "card_name", operator: "contains", value: "pikachu" },
      { field: "inventory_quantity", operator: "gte", value: 1 },
    ];
    const rule = makeRule({ conditions, actions: [{ type: "keep" }] });

    expect(evaluateRuleMatches(makeCard(), rule)).toBe(true);
    // Group OR branch two: rarity matches even when finish is normal.
    expect(
      evaluateRuleMatches(
        makeCard({ finish: "normal", rarity: "Ultra Rare" }),
        rule
      )
    ).toBe(true);
    expect(evaluateRuleMatches(makeCard({ gameSlug: "mtg" }), rule)).toBe(false);
    expect(
      evaluateRuleMatches(
        makeCard({ finish: "normal", rarity: "Common" }),
        rule
      )
    ).toBe(false);
    // Outside range
    expect(evaluateRuleMatches(makeCard({ marketValue: 60 }), rule)).toBe(false);
    // Missing market price never treated as 0
    expect(evaluateRuleMatches(makeCard({ marketValue: null }), rule)).toBe(false);
    expect(
      evaluateRuleMatches(makeCard({ inventoryQuantity: null }), rule)
    ).toBe(false);
  });

  it("supports not_in operator and missing string fields never match", () => {
    const rule = makeRule({
      conditions: [
        { field: "rarity", operator: "not_in", value: "", values: ["Common", "Uncommon"] },
      ],
      actions: [{ type: "flag_for_review" }],
    });
    expect(evaluateRuleMatches(makeCard({ rarity: "Rare Holo" }), rule)).toBe(true);
    expect(evaluateRuleMatches(makeCard({ rarity: "Common" }), rule)).toBe(false);
    expect(evaluateRuleMatches(makeCard({ rarity: null }), rule)).toBe(false);
  });

  it("ignores disabled rules and keeps first-match terminal behavior deterministic", () => {
    const disabledBulk = makeRule({
      id: "bulk-off",
      priority: 5,
      is_active: false,
      actions: [{ type: "mark_as_bulk" }],
    });
    const review = makeRule({
      id: "review",
      name: "Review first",
      priority: 10,
      actions: [{ type: "flag_for_review" }],
    });
    const keep = makeRule({
      id: "keep",
      name: "Keep second",
      priority: 20,
      actions: [{ type: "keep" }],
    });

    const result = evaluateCardAgainstRules(makeCard(), [
      disabledBulk,
      keep,
      review,
    ]);
    expect(result.outcomeAction).toBe("flag_for_review");
    expect(result.matchedRuleId).toBe("review");
    expect(result.matchedRules?.map((r) => r.ruleId)).toEqual(["review", "keep"]);
  });

  it("accumulates metadata actions across matching rules with first-match values", () => {
    const rules = [
      makeRule({
        id: "r1",
        priority: 10,
        actions: [
          { type: "keep" },
          { type: "assign_category", value: "Singles" },
          { type: "assign_location", value: "Box A" },
        ],
      }),
      makeRule({
        id: "r2",
        priority: 20,
        actions: [
          { type: "assign_category", value: "Bulk" },
          { type: "assign_priority", value: "high" },
        ],
      }),
    ];

    const result = evaluateCardAgainstRules(makeCard(), rules);
    expect(result.outcomeAction).toBe("keep");
    expect(result.accumulatedActions).toEqual([
      { type: "assign_category", value: "Singles" },
      { type: "assign_location", value: "Box A" },
      { type: "assign_priority", value: "high" },
    ]);
    expect(result.allActions).toEqual([
      { type: "keep" },
      { type: "assign_category", value: "Singles" },
      { type: "assign_location", value: "Box A" },
      { type: "assign_priority", value: "high" },
    ]);
  });

  it("protects uncertain cards from bulk or exclude actions in any matching rule", () => {
    const rules = [
      makeRule({
        id: "meta",
        priority: 10,
        conditions: [{ field: "market_value", operator: "lt", value: 1 }],
        actions: [{ type: "assign_category", value: "Singles" }],
      }),
      makeRule({
        id: "bulk",
        priority: 20,
        conditions: [{ field: "market_value", operator: "lt", value: 1 }],
        actions: [{ type: "mark_as_bulk" }, { type: "exclude_from_listing" }],
      }),
    ];
    const uncertain = makeCard({
      status: "needs_review",
      confidenceScore: 0.4,
      marketValue: 0.1,
    });
    expect(isCardUncertain(uncertain)).toBe(true);

    const result = evaluateCardAgainstRules(uncertain, rules);
    expect(result.outcomeAction).toBe("flag_for_review");
    expect(result.safeguardTriggered).toBe(true);
    expect(result.matchedRules).toHaveLength(2);
    expect(result.accumulatedActions).toEqual([]);
  });

  it("detects contradictory, unreachable, and conflicting metadata rules", () => {
    const keep = makeRule({
      id: "a",
      name: "Keep High",
      priority: 10,
      actions: [{ type: "keep" }],
    });
    const bulkSame = makeRule({
      id: "b",
      name: "Bulk High",
      priority: 20,
      actions: [{ type: "mark_as_bulk" }],
    });
    const contradictory = detectRuleConflicts([keep, bulkSame]);
    expect(contradictory).toHaveLength(1);
    expect(contradictory[0].reason).toContain("Identical conditions");

    const reviewSame = makeRule({
      id: "c",
      name: "Review High",
      priority: 20,
      actions: [{ type: "flag_for_review" }],
    });
    const unreachable = detectRuleConflicts([keep, reviewSame]);
    expect(unreachable).toHaveLength(1);
    expect(unreachable[0].reason).toContain("unreachable");

    const locA = makeRule({
      id: "d",
      name: "Box A",
      priority: 10,
      actions: [{ type: "assign_location", value: "Box A" }],
    });
    const locB = makeRule({
      id: "e",
      name: "Box B",
      priority: 20,
      actions: [{ type: "assign_location", value: "Box B" }],
    });
    const metaConflict = detectRuleConflicts([locA, locB]);
    expect(metaConflict).toHaveLength(1);
    expect(metaConflict[0].reason).toContain("different values");
  });

  it("normalizes rule sets and preserves legacy and orphaned rules", () => {
    const versions = Array.from({ length: 5 }, (_, i) => ({
      id: `v${i}`,
      createdAt: "2026-12-22T00:00:00Z",
      label: `Version ${i}`,
      rules: [],
    }));
    const manifest = normalizeRuleSets(
      {
        activeSetId: "s1",
        sets: [
          {
            id: "s1",
            name: "Set A",
            isEnabled: false,
            ruleIds: ["r1", "r2", "r1"],
            versions,
          },
        ],
      },
      ["r1", "r2", "legacy-rule"]
    );
    expect(manifest.activeSetId).toBe("s1");
    expect(manifest.sets).toHaveLength(1);
    expect(manifest.sets[0].isEnabled).toBe(false);
    expect(manifest.sets[0].ruleIds).toEqual(["r1", "r2", "legacy-rule"]);
    expect(manifest.sets[0].versions).toHaveLength(3);

    const empty = normalizeRuleSets(null, ["legacy-rule"]);
    expect(empty.sets).toHaveLength(1);
    expect(empty.sets[0].ruleIds).toEqual(["legacy-rule"]);
    expect(rulesForSet(
      [
        makeRule({ id: "legacy-rule", priority: 999 }),
        makeRule({ id: "other", priority: 1 }),
      ],
      empty.sets[0]
    ).map((r) => r.id)).toEqual(["legacy-rule"]);
  });

  it("builds catalog options from real catalog values", () => {
    const options = buildSiftCatalogOptions({
      marketplaces: [{ id: "conn-1", label: "eBay · seller" }],
      games: [{ slug: "pokemon", name: "Pokémon" }],
      cards: [
        {
          game_slug: "pokemon",
          set_name: "Chaos Rising",
          rarity: "Holo Rare",
          finish: "holofoil",
          language: "en",
          edition: null,
          card_name: "Mega Greninja ex",
        },
        {
          game_slug: "pokemon",
          set_name: "151",
          rarity: "Common",
          finish: "non-foil",
          language: "ja",
          edition: "1st Edition",
          card_name: "Pikachu",
        },
      ],
      locations: [{ id: "l1", name: "Box A", code: "A001", path: "Box A" }],
    });
    expect(options.sets).toEqual(["151", "Chaos Rising"]);
    expect(options.raritiesByGame.pokemon).toEqual(["Common", "Holo Rare"]);
    expect(options.finishes).toEqual(["holofoil", "non-foil"]);
    expect(options.games).toEqual([{ value: "pokemon", label: "Pokémon" }]);
    expect(options.locations[0].value).toBe("Box A");
    expect(options.categories).toContain("Singles");
    expect(options.marketplaces).toEqual([
      { value: "conn-1", label: "eBay · seller" },
    ]);
  });

  it("validates conditions and actions with inline messages", () => {
    const invalid = makeRule({
      name: "A",
      conditions: [
        { field: "market_value", operator: "between", value: 10, valueTo: 5 },
        { field: "rarity", operator: "in", value: "", values: [] },
      ],
      actions: [{ type: "assign_location", value: "" }],
    });
    const errors = validateRuleDraft(invalid);
    expect(errors.length).toBeGreaterThan(2);
    expect(errors.some((e) => e.includes("minimum"))).toBe(true);
    expect(errors.some((e) => e.includes("at least one value"))).toBe(true);
    expect(errors.some((e) => e.includes("needs a value"))).toBe(true);

    const valid = makeRule({
      name: "Valid Rule",
      conditions: [
        { field: "confidence", operator: "gte", value: "0.8" },
      ],
      actions: [{ type: "keep" }],
    });
    expect(validateRuleDraft(valid)).toEqual([]);
    const normalized = normalizeRuleForSave(valid);
    expect(normalized.conditions[0]).toEqual({
      field: "confidence",
      operator: "gte",
      value: 0.8,
    });
    expect(describeRuleConditions(valid)).toContain("Recognition Confidence");
  });

  it("ships reusable rule set templates covering the recommended workflows", () => {
    const names = SIFT_RULE_SET_TEMPLATES.map((t) => t.name);
    expect(names).toContain("High-Value Keep");
    expect(names).toContain("Low-Value Bulk");
    expect(names).toContain("Rare Card Review");
    expect(names).toContain("Marketplace Listing Preparation");
    for (const tpl of SIFT_RULE_SET_TEMPLATES) {
      expect(tpl.rules.length).toBeGreaterThan(0);
      const asRecords: SiftRuleDraft[] = tpl.rules.map((r, i) => ({
        ...r,
        id: `tpl-${tpl.key}-${i}`,
        is_active: true,
        is_template: false,
      }));
      const high = evaluateCardAgainstRules(
        makeCard({ marketValue: 25, rarity: "Holo Rare" }),
        asRecords as SiftRuleRecord[]
      );
      expect(high.matchedRules?.length ?? 0).toBeGreaterThan(0);
    }
    expect(SIFT_RULE_TEMPLATES.length).toBeGreaterThanOrEqual(5);
  });
});
