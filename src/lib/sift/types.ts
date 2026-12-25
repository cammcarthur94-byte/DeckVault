export type SiftConditionField =
  | "market_value"
  | "card_name"
  | "game"
  | "rarity"
  | "set"
  | "language"
  | "finish"
  | "is_holo_or_reverse"
  | "condition"
  | "edition"
  | "confidence"
  | "inventory_quantity";

export type SiftOperator =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "in"
  | "not_in"
  | "between";

export interface SiftCondition {
  field: SiftConditionField;
  operator: SiftOperator;
  value: string | number | boolean;
  /** Extra values used by `in` / `not_in` operators. */
  values?: Array<string | number>;
  /** Upper bound used by the `between` operator (inclusive). */
  valueTo?: number;
}

export interface SiftConditionGroup {
  kind: "group";
  logic: "AND" | "OR";
  conditions: SiftConditionNode[];
}

export type SiftConditionNode = SiftCondition | SiftConditionGroup;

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

export interface SiftRuleDraft {
  id?: string;
  name: string;
  description: string | null;
  is_active: boolean;
  is_template: boolean;
  priority: number;
  logic_operator: "AND" | "OR";
  conditions: SiftConditionNode[];
  actions: SiftAction[];
}

export interface SiftRuleRecord extends SiftRuleDraft {
  id: string;
  business_id?: string;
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
  inventoryQuantity?: number | null;
}

export interface SiftMatchedRule {
  ruleId: string;
  ruleName: string;
  priority: number;
  actions: SiftAction[];
}

export interface SiftEvaluationResult {
  scanItemId: string;
  matchedRuleId: string | null;
  matchedRuleName: string | null;
  outcomeAction: SiftActionType;
  actionValue: string | null;
  allActions: SiftAction[];
  /** Every active rule whose conditions matched this card, in priority order. */
  matchedRules?: SiftMatchedRule[];
  /** Metadata actions collected from all matching rules (first match wins per action type). */
  accumulatedActions?: SiftAction[];
  safeguardTriggered: boolean;
  safeguardReason: string | null;
  isOverridden: boolean;
  overrideAction: SiftActionType | null;
  /** True when the card was routed to the Needs Price Review bucket. */
  priceReview?: boolean;
}

export const SIFT_PRICE_REVIEW_LABEL = "Needs Price Review";

export interface SiftConflict {
  ruleAId: string;
  ruleAName: string;
  ruleBId: string;
  ruleBName: string;
  reason: string;
  severity?: "error" | "warning";
}

export interface SiftSummary {
  totalEvaluated: number;
  byAction: Record<SiftActionType, number>;
  safeguardedCount: number;
  overriddenCount: number;
  unmatchedCount: number;
  needsPriceReviewCount: number;
}

export interface SiftRuleSetVersion {
  id: string;
  createdAt: string;
  label: string;
  rules: SiftRuleDraft[];
}

export interface SiftRuleSet {
  id: string;
  name: string;
  description: string;
  isEnabled: boolean;
  isTemplate: boolean;
  assignedWorkflows: string[];
  ruleIds: string[];
  versions: SiftRuleSetVersion[];
}

export interface SiftRuleSetManifest {
  activeSetId: string;
  sets: SiftRuleSet[];
}

export interface SiftOption {
  value: string;
  label: string;
}

export interface SiftMarketplaceOption extends SiftOption {
  /** True for CSV-only connections that save drafts and do not publish live. */
  csvOnly?: boolean;
}

export interface SiftCatalogOptions {
  games: SiftOption[];
  sets: string[];
  rarities: string[];
  raritiesByGame: Record<string, string[]>;
  finishes: string[];
  languages: SiftOption[];
  conditions: SiftOption[];
  editions: string[];
  cardNames: string[];
  locations: SiftOption[];
  categories: string[];
  /** Active marketplace connections that can receive listings. */
  marketplaces?: SiftMarketplaceOption[];
}

export interface SiftSimulationSample {
  status?: string;
  cardName?: string | null;
  gameSlug?: string | null;
  setName?: string | null;
  rarity?: string | null;
  language?: string | null;
  finish?: string | null;
  condition?: string | null;
  edition?: string | null;
  marketValue?: number | null;
  confidenceScore?: number | null;
  inventoryQuantity?: number | null;
}

export interface SiftSimulationRuleStat {
  ruleId: string;
  ruleName: string;
  priority: number;
  matchedCount: number;
  isActive: boolean;
  outcome: string;
}

export interface SiftSimulationResponse {
  scope: string;
  sourceLabel: string;
  totalCards: number;
  truncated: boolean;
  summary: SiftSummary;
  uncertainCount: number;
  missingPriceCount: number;
  missingDataCount: number;
  conflicts: SiftConflict[];
  perRule: SiftSimulationRuleStat[];
  results: Array<{
    card: SiftTargetCard;
    evaluation: SiftEvaluationResult;
  }>;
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

export const SIFT_TERMINAL_ACTIONS: readonly SiftActionType[] = [
  "keep",
  "flag_for_review",
  "mark_as_bulk",
];

export const SIFT_METADATA_ACTIONS: readonly SiftActionType[] = [
  "assign_location",
  "assign_category",
  "exclude_from_listing",
  "assign_priority",
];

export const SIFT_DESTRUCTIVE_ACTIONS: readonly SiftActionType[] = [
  "mark_as_bulk",
  "exclude_from_listing",
];

export const SIFT_ACTIONS_WITH_VALUE: readonly SiftActionType[] = [
  "assign_location",
  "assign_category",
  "assign_priority",
];

export const SIFT_FIELD_LABELS: Record<SiftConditionField, string> = {
  market_value: "Market Value ($)",
  card_name: "Card Name",
  game: "Card Game",
  rarity: "Card Rarity",
  set: "Card Set",
  language: "Card Language",
  finish: "Card Finish",
  is_holo_or_reverse: "Holo / Reverse Holo",
  condition: "Card Condition",
  edition: "Edition",
  confidence: "Recognition Confidence (0-1)",
  inventory_quantity: "Inventory Quantity",
};

export const SIFT_WORKFLOW_OPTIONS: readonly SiftOption[] = [
  { value: "desktop_scan", label: "Desktop Scan Batch" },
  { value: "mobile_qr", label: "Mobile QR Scanning" },
  { value: "bulk_intake", label: "Bulk Intake" },
  { value: "marketplace_prep", label: "Marketplace Listing Preparation" },
];
