import { describe, expect, it } from "vitest";
import {
  detectRuleConflicts,
  evaluateCardAgainstRules,
  summarizeSiftResults,
} from "@/lib/sift/engine";
import type { SiftRuleRecord, SiftTargetCard } from "@/lib/sift/types";

function makeCard(overrides: Partial<SiftTargetCard> = {}): SiftTargetCard {
  return {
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
  };
}

function makeRule(overrides: Partial<SiftRuleRecord> = {}): SiftRuleRecord {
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

describe("Phase 3: Scan & Sift Rule Engine", () => {
  it("evaluates priority-ordered rules (keep >= $5, bulk < $0.25, ultra rare priority, reverse holo keep)", () => {
    const rules: SiftRuleRecord[] = [
      makeRule({
        id: "r1",
        name: "Keep >= $5",
        priority: 10,
        conditions: [{ field: "market_value", operator: "gte", value: 5 }],
        actions: [{ type: "keep" }],
      }),
      makeRule({
        id: "r2",
        name: "Ultra Rare Priority",
        priority: 20,
        conditions: [{ field: "rarity", operator: "contains", value: "ultra rare" }],
        actions: [{ type: "assign_priority", value: "high" }],
      }),
      makeRule({
        id: "r3",
        name: "Reverse Holo Keep",
        priority: 30,
        conditions: [{ field: "finish", operator: "contains", value: "reverse" }],
        actions: [{ type: "keep" }],
      }),
      makeRule({
        id: "r4",
        name: "Bulk < $0.25",
        priority: 40,
        conditions: [{ field: "market_value", operator: "lt", value: 0.25 }],
        actions: [{ type: "mark_as_bulk" }],
      }),
    ];

    expect(
      evaluateCardAgainstRules(makeCard({ marketValue: 10 }), rules).outcomeAction
    ).toBe("keep");

    const lowPriceUltra = evaluateCardAgainstRules(
      makeCard({ marketValue: 2.5, rarity: "Ultra Rare" }),
      rules
    );
    expect(lowPriceUltra.outcomeAction).toBe("assign_priority");
    expect(lowPriceUltra.actionValue).toBe("high");

    expect(
      evaluateCardAgainstRules(
        makeCard({ marketValue: 0.15, rarity: "Common", finish: "reverse_holo" }),
        rules
      ).outcomeAction
    ).toBe("keep");

    expect(
      evaluateCardAgainstRules(
        makeCard({ marketValue: 0.1, rarity: "Common", finish: "non-foil" }),
        rules
      ).outcomeAction
    ).toBe("mark_as_bulk");
  });

  it("supports multi-condition AND and OR logic accurately", () => {
    const andRule = makeRule({
      logic_operator: "AND",
      conditions: [
        { field: "game", operator: "eq", value: "pokemon" },
        { field: "is_holo_or_reverse", operator: "eq", value: true },
      ],
      actions: [{ type: "keep" }],
    });

    expect(
      evaluateCardAgainstRules(makeCard({ finish: "non-foil" }), [andRule])
        .matchedRuleId
    ).toBeNull();
    expect(
      evaluateCardAgainstRules(makeCard({ finish: "reverse_holo" }), [andRule])
        .matchedRuleId
    ).toBe("rule-1");

    const orRule = makeRule({
      logic_operator: "OR",
      conditions: [
        { field: "game", operator: "eq", value: "mtg" },
        { field: "market_value", operator: "gte", value: 10 },
      ],
      actions: [{ type: "assign_priority", value: "high" }],
    });

    expect(
      evaluateCardAgainstRules(
        makeCard({ gameSlug: "pokemon", marketValue: 15 }),
        [orRule]
      ).outcomeAction
    ).toBe("assign_priority");
  });

  it("NEVER automatically marks uncertain or low-confidence cards as bulk", () => {
    const bulkRule = makeRule({
      id: "r-bulk",
      name: "Bulk < $0.25",
      conditions: [{ field: "market_value", operator: "lt", value: 0.25 }],
      actions: [{ type: "mark_as_bulk" }],
    });

    const uncertainCard = makeCard({
      status: "needs_review",
      marketValue: 0.05,
      confidenceScore: 0.55,
    });

    const res = evaluateCardAgainstRules(uncertainCard, [bulkRule]);
    expect(res.outcomeAction).toBe("flag_for_review");
    expect(res.safeguardTriggered).toBe(true);
    expect(res.safeguardReason).toContain("Blocked");
  });

  it("respects manual overrides over automated rules", () => {
    const bulkRule = makeRule({
      conditions: [{ field: "market_value", operator: "lt", value: 0.25 }],
      actions: [{ type: "mark_as_bulk" }],
    });

    const res = evaluateCardAgainstRules(
      makeCard({ marketValue: 0.1 }),
      [bulkRule],
      "keep"
    );
    expect(res.outcomeAction).toBe("keep");
    expect(res.isOverridden).toBe(true);
  });

  it("detects contradictory rules with identical conditions or identical priorities", () => {
    const ruleA = makeRule({
      id: "a",
      name: "Keep High",
      priority: 10,
      conditions: [{ field: "market_value", operator: "gte", value: 5 }],
      actions: [{ type: "keep" }],
    });
    const ruleB = makeRule({
      id: "b",
      name: "Bulk High",
      priority: 20,
      conditions: [{ field: "market_value", operator: "gte", value: 5 }],
      actions: [{ type: "mark_as_bulk" }],
    });

    const conflicts = detectRuleConflicts([ruleA, ruleB]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].reason).toContain("Identical conditions");
  });

  it("computes live sifting summary counts accurately", () => {
    const summary = summarizeSiftResults([
      {
        scanItemId: "1",
        matchedRuleId: "r1",
        matchedRuleName: "Keep",
        outcomeAction: "keep",
        actionValue: null,
        allActions: [{ type: "keep" }],
        safeguardTriggered: false,
        safeguardReason: null,
        isOverridden: false,
        overrideAction: null,
      },
      {
        scanItemId: "2",
        matchedRuleId: "r2",
        matchedRuleName: "Bulk",
        outcomeAction: "flag_for_review",
        actionValue: null,
        allActions: [{ type: "flag_for_review" }],
        safeguardTriggered: true,
        safeguardReason: "Uncertain",
        isOverridden: false,
        overrideAction: null,
      },
    ]);

    expect(summary.totalEvaluated).toBe(2);
    expect(summary.byAction.keep).toBe(1);
    expect(summary.byAction.flag_for_review).toBe(1);
    expect(summary.safeguardedCount).toBe(1);
  });
});
