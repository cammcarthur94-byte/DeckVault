import { isCardUncertain } from "@/lib/sift/engine";
import type { SiftEvaluationResult, SiftTargetCard } from "@/lib/sift/types";

export interface SiftBinRow {
  card: SiftTargetCard;
  evaluation: SiftEvaluationResult;
}

export interface SiftBinRule {
  id: string;
  name: string;
  description?: string | null;
  priority: number;
}

export interface SiftBin {
  id: string;
  ruleId: string | null;
  name: string;
  description: string | null;
  priority: number | null;
  rows: SiftBinRow[];
}

export const SIFT_UNMATCHED_BIN_ID = "__unmatched__";
export const SIFT_UNMATCHED_BIN_NAME = "No Rule Matched";

export type SiftBinAction =
  | "add_to_inventory_and_list"
  | "add_to_inventory"
  | "add_to_bulk"
  | "remove";

export const SIFT_BIN_ACTION_LABELS: Record<SiftBinAction, string> = {
  add_to_inventory_and_list: "Add to Inventory and List",
  add_to_inventory: "Add to Inventory",
  add_to_bulk: "Add to Bulk",
  remove: "Remove",
};

/**
 * Confirmation text for "Add to Inventory and List". Names the marketplaces
 * and warns when connected marketplaces will get live listings.
 */
export function buildBinListConfirmation(
  cardCount: number,
  marketplaces: Array<{ label: string; csvOnly?: boolean }>
): string {
  const cardLabel = `${cardCount} card${cardCount === 1 ? "" : "s"}`;
  const names = marketplaces.map((m) => m.label).join(", ");
  const live = marketplaces.filter((m) => !m.csvOnly);
  const csv = marketplaces.filter((m) => m.csvOnly);
  const parts = [
    `Add ${cardLabel} to inventory and list on ${names}?`,
  ];
  if (live.length > 0) {
    parts.push(
      `This creates live listings on ${live.map((m) => m.label).join(", ")}.`
    );
  }
  if (csv.length > 0) {
    parts.push(
      `Listings on ${csv.map((m) => m.label).join(", ")} are saved as drafts.`
    );
  }
  return parts.join(" ");
}

export const SIFT_BIN_ACTIONS: readonly SiftBinAction[] = [
  "add_to_inventory_and_list",
  "add_to_inventory",
  "add_to_bulk",
  "remove",
];

/**
 * One bin per rule. Each card goes to the bin of the rule that decided its
 * outcome. Cards with no matched rule go to the "No Rule Matched" bin.
 */
export function buildSiftBins(
  rules: SiftBinRule[],
  rows: SiftBinRow[]
): SiftBin[] {
  const sortedRules = [...rules].sort(
    (a, b) => a.priority - b.priority || a.name.localeCompare(b.name)
  );
  const bins: SiftBin[] = sortedRules.map((rule) => ({
    id: rule.id,
    ruleId: rule.id,
    name: rule.name,
    description: rule.description ?? null,
    priority: rule.priority,
    rows: [],
  }));
  const byRuleId = new Map(bins.map((bin) => [bin.id, bin]));
  const unmatched: SiftBinRow[] = [];

  for (const row of rows) {
    const ruleId = row.evaluation.matchedRuleId;
    const bin = ruleId ? byRuleId.get(ruleId) : undefined;
    if (bin) bin.rows.push(row);
    else unmatched.push(row);
  }

  if (unmatched.length > 0) {
    bins.push({
      id: SIFT_UNMATCHED_BIN_ID,
      ruleId: null,
      name: SIFT_UNMATCHED_BIN_NAME,
      description: null,
      priority: null,
      rows: unmatched,
    });
  }

  return bins;
}

/**
 * Cards in a bin that a bin action can change. Uncertain cards and cards
 * already added to inventory stay review-only.
 */
export function isBinActionEligible(row: SiftBinRow): boolean {
  const { card, evaluation } = row;
  if (card.status === "added_to_inventory") return false;
  if (isCardUncertain(card)) return false;
  // Cards sent to Needs Price Review or blocked by a safeguard stay review-only.
  if (evaluation.safeguardTriggered || evaluation.priceReview) return false;
  return card.status === "matched";
}
