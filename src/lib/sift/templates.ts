import type { SiftAction, SiftCondition } from "@/lib/sift/types";

export interface SiftRuleTemplate {
  key: string;
  name: string;
  description: string;
  priority: number;
  logic_operator: "AND" | "OR";
  conditions: SiftCondition[];
  actions: SiftAction[];
}

export const SIFT_RULE_TEMPLATES: readonly SiftRuleTemplate[] = [
  {
    key: "low-confidence-review",
    name: "Low Recognition Confidence → Require Review",
    description:
      "Always route uncertain or low-confidence scans to manual review before organizing.",
    priority: 10,
    logic_operator: "AND",
    conditions: [{ field: "confidence", operator: "lt", value: 0.75 }],
    actions: [{ type: "flag_for_review" }],
  },
  {
    key: "high-value-keep",
    name: "Market Value >= $5 → Keep",
    description:
      "Keep cards with a verified market value of $5.00 or higher for individual listing.",
    priority: 20,
    logic_operator: "AND",
    conditions: [{ field: "market_value", operator: "gte", value: 5 }],
    actions: [{ type: "keep" }],
  },
  {
    key: "ultra-rare-priority",
    name: "Ultra Rare → High Priority",
    description:
      "Flag Ultra Rare cards as High Priority for fast review and listing.",
    priority: 30,
    logic_operator: "AND",
    conditions: [{ field: "rarity", operator: "contains", value: "ultra rare" }],
    actions: [{ type: "assign_priority", value: "high" }],
  },
  {
    key: "reverse-holo-keep",
    name: "Reverse Holo → Keep",
    description:
      "Keep Reverse Holo finishes rather than grouping them into standard bulk.",
    priority: 40,
    logic_operator: "AND",
    conditions: [{ field: "finish", operator: "contains", value: "reverse" }],
    actions: [{ type: "keep" }],
  },
  {
    key: "low-value-bulk",
    name: "Market Value < $0.25 → Mark as Bulk",
    description:
      "Digitally organize verified low-value cards under $0.25 into bulk storage.",
    priority: 50,
    logic_operator: "AND",
    conditions: [{ field: "market_value", operator: "lt", value: 0.25 }],
    actions: [{ type: "mark_as_bulk" }],
  },
] as const;
