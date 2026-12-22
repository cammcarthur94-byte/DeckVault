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

export interface SiftRuleSetTemplate {
  key: string;
  name: string;
  description: string;
  workflows: string[];
  rules: SiftRuleTemplate[];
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

export const SIFT_RULE_SET_TEMPLATES: readonly SiftRuleSetTemplate[] = [
  {
    key: "high-value-keep",
    name: "High-Value Keep",
    description:
      "Protect valuable cards first, then review uncertain scans. Verified low-value cards are kept by default.",
    workflows: ["desktop_scan", "marketplace_prep"],
    rules: [
      {
        key: "confidence-review",
        name: "Low Confidence → Review",
        description: "Uncertain scans always need a manual check.",
        priority: 10,
        logic_operator: "AND",
        conditions: [{ field: "confidence", operator: "lt", value: 0.75 }],
        actions: [{ type: "flag_for_review" }],
      },
      {
        key: "valuable-keep",
        name: "Market Value $5 or more → Keep",
        description: "Keep cards with a known market value of $5.00 or more.",
        priority: 20,
        logic_operator: "AND",
        conditions: [{ field: "market_value", operator: "gte", value: 5 }],
        actions: [{ type: "keep" }, { type: "assign_category", value: "Singles" }],
      },
      {
        key: "rare-keep",
        name: "Rare finish → Keep",
        description: "Keep foil and reverse holo cards regardless of price.",
        priority: 30,
        logic_operator: "AND",
        conditions: [{ field: "is_holo_or_reverse", operator: "eq", value: true }],
        actions: [{ type: "keep" }],
      },
    ],
  },
  {
    key: "low-value-bulk",
    name: "Low-Value Bulk",
    description:
      "Review uncertain cards, then move verified low-value cards into Bulk.",
    workflows: ["bulk_intake"],
    rules: [
      {
        key: "confidence-review",
        name: "Low Confidence → Review",
        description: "Never bulk a card that is not clearly identified.",
        priority: 10,
        logic_operator: "AND",
        conditions: [{ field: "confidence", operator: "lt", value: 0.75 }],
        actions: [{ type: "flag_for_review" }],
      },
      {
        key: "valuable-keep",
        name: "Market Value $2 or more → Keep",
        description: "Keep cards above the bulk price threshold.",
        priority: 20,
        logic_operator: "AND",
        conditions: [{ field: "market_value", operator: "gte", value: 2 }],
        actions: [{ type: "keep" }],
      },
      {
        key: "bulk-low",
        name: "Verified low value → Mark as Bulk",
        description: "Move cards with a known value under $0.50 into Bulk.",
        priority: 30,
        logic_operator: "AND",
        conditions: [{ field: "market_value", operator: "lt", value: 0.5 }],
        actions: [{ type: "mark_as_bulk" }, { type: "assign_category", value: "Bulk" }],
      },
    ],
  },
  {
    key: "rare-card-review",
    name: "Rare Card Review",
    description:
      "Route rare-looking cards and uncertain scans to review before sorting.",
    workflows: ["desktop_scan", "mobile_qr"],
    rules: [
      {
        key: "confidence-review",
        name: "Low Confidence → Review",
        description: "Uncertain scans need a manual check.",
        priority: 10,
        logic_operator: "AND",
        conditions: [{ field: "confidence", operator: "lt", value: 0.75 }],
        actions: [{ type: "flag_for_review" }],
      },
      {
        key: "rare-review",
        name: "Rare rarity → Flag for Review",
        description: "Review cards whose rarity says Rare, Holo Rare, or Ultra Rare.",
        priority: 20,
        logic_operator: "OR",
        conditions: [
          { field: "rarity", operator: "contains", value: "rare" },
          { field: "rarity", operator: "contains", value: "holo" },
        ],
        actions: [{ type: "flag_for_review" }],
      },
      {
        key: "valuable-keep",
        name: "Market Value $10 or more → Keep",
        description: "Keep clearly valuable cards.",
        priority: 30,
        logic_operator: "AND",
        conditions: [{ field: "market_value", operator: "gte", value: 10 }],
        actions: [{ type: "keep" }],
      },
    ],
  },
  {
    key: "marketplace-prep",
    name: "Marketplace Listing Preparation",
    description:
      "Keep priced cards for listing, exclude low-value cards, and review uncertain scans.",
    workflows: ["marketplace_prep"],
    rules: [
      {
        key: "confidence-review",
        name: "Low Confidence → Review",
        description: "Uncertain scans need a manual check before listing.",
        priority: 10,
        logic_operator: "AND",
        conditions: [{ field: "confidence", operator: "lt", value: 0.75 }],
        actions: [{ type: "flag_for_review" }],
      },
      {
        key: "priced-keep",
        name: "Market Value $1 to $100 → Keep",
        description: "Keep cards in a normal listing price range.",
        priority: 20,
        logic_operator: "AND",
        conditions: [{ field: "market_value", operator: "between", value: 1, valueTo: 100 }],
        actions: [{ type: "keep" }, { type: "assign_category", value: "Singles" }, { type: "assign_priority", value: "normal" }],
      },
      {
        key: "exclude-bulk",
        name: "Verified low value → Mark as Bulk",
        description: "Do not list cards worth less than $0.25.",
        priority: 30,
        logic_operator: "AND",
        conditions: [{ field: "market_value", operator: "lt", value: 0.25 }],
        actions: [{ type: "mark_as_bulk" }, { type: "exclude_from_listing" }],
      },
    ],
  },
] as const;
