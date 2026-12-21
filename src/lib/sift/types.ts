export type SiftConditionField =
  | "market_value"
  | "game"
  | "rarity"
  | "set"
  | "language"
  | "finish"
  | "is_holo_or_reverse"
  | "condition"
  | "edition"
  | "confidence";

export type SiftOperator =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains";

export interface SiftCondition {
  field: SiftConditionField;
  operator: SiftOperator;
  value: string | number | boolean;
}

export type SiftActionType =
  | "keep"
  | "flag_for_review"
  | "mark_as_bulk"
  | "assign_location"
  | "assign_category"
  | "exclude_from_listing"
  | "assign_priority";

export interface SiftAction {
  type: SiftActionType;
  value?: string | null;
}

export interface SiftRuleRecord {
  id: string;
  business_id?: string;
  name: string;
  description: string | null;
  is_active: boolean;
  is_template: boolean;
  priority: number;
  logic_operator: "AND" | "OR";
  conditions: SiftCondition[];
  actions: SiftAction[];
  created_at?: string;
  updated_at?: string;
}

export interface SiftTargetCard {
  scanItemId: string;
  status: string;
  matchedCatalogId: string | null;
  cardName: string | null;
  gameSlug: string | null;
  setName: string | null;
  rarity: string | null;
  language: string | null;
  finish: string | null;
  condition: string | null;
  edition: string | null;
  marketValue: number | null;
  confidenceScore: number | null;
}

export interface SiftEvaluationResult {
  scanItemId: string;
  matchedRuleId: string | null;
  matchedRuleName: string | null;
  outcomeAction: SiftActionType;
  actionValue: string | null;
  allActions: SiftAction[];
  safeguardTriggered: boolean;
  safeguardReason: string | null;
  isOverridden: boolean;
  overrideAction: SiftActionType | null;
}

export interface SiftConflict {
  ruleAId: string;
  ruleAName: string;
  ruleBId: string;
  ruleBName: string;
  reason: string;
}

export interface SiftSummary {
  totalEvaluated: number;
  byAction: Record<SiftActionType, number>;
  safeguardedCount: number;
  overriddenCount: number;
  unmatchedCount: number;
}

export const SIFT_ACTION_LABELS: Record<SiftActionType, string> = {
  keep: "Keep",
  flag_for_review: "Flag for Review",
  mark_as_bulk: "Mark as Bulk",
  assign_location: "Assign Location",
  assign_category: "Assign Category",
  exclude_from_listing: "Exclude from Listing",
  assign_priority: "Assign Priority",
};

export const SIFT_FIELD_LABELS: Record<SiftConditionField, string> = {
  market_value: "Market Value ($)",
  game: "Card Game",
  rarity: "Card Rarity",
  set: "Card Set",
  language: "Card Language",
  finish: "Card Finish",
  is_holo_or_reverse: "Holo / Reverse Holo",
  condition: "Card Condition",
  edition: "Edition",
  confidence: "Recognition Confidence (0-1)",
};
