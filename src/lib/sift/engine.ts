import type {
  SiftActionType,
  SiftCondition,
  SiftConflict,
  SiftEvaluationResult,
  SiftRuleRecord,
  SiftSummary,
  SiftTargetCard,
} from "@/lib/sift/types";

export const UNCERTAIN_CONFIDENCE_FLOOR = 0.7;

const DESTRUCTIVE_OR_BULK_ACTIONS = new Set<SiftActionType>([
  "mark_as_bulk",
  "exclude_from_listing",
]);

function normalizeStr(val: unknown): string {
  return String(val ?? "")
    .trim()
    .toLowerCase();
}

function isHoloOrReverse(finish: string | null | undefined): boolean {
  const f = normalizeStr(finish);
  if (
    !f ||
    f.includes("non-foil") ||
    f.includes("nonfoil") ||
    f.includes("non-holo") ||
    f === "normal" ||
    f === "standard"
  ) {
    return false;
  }
  return (
    f.includes("holo") ||
    f.includes("foil") ||
    f.includes("reverse") ||
    f.includes("etched")
  );
}

export function isCardUncertain(card: SiftTargetCard): boolean {
  if (card.status === "needs_review" || card.status === "failed") return true;
  if (!card.matchedCatalogId) return true;
  if (
    card.confidenceScore !== null &&
    card.confidenceScore < UNCERTAIN_CONFIDENCE_FLOOR
  ) {
    return true;
  }
  return false;
}

export function evaluateCondition(
  card: SiftTargetCard,
  condition: SiftCondition
): boolean {
  const { field, operator, value } = condition;

  if (field === "market_value") {
    if (card.marketValue === null || Number.isNaN(card.marketValue)) {
      return false;
    }
    const target = Number(value);
    if (Number.isNaN(target)) return false;
    switch (operator) {
      case "eq":
        return card.marketValue === target;
      case "neq":
        return card.marketValue !== target;
      case "gt":
        return card.marketValue > target;
      case "gte":
        return card.marketValue >= target;
      case "lt":
        return card.marketValue < target;
      case "lte":
        return card.marketValue <= target;
      default:
        return false;
    }
  }

  if (field === "confidence") {
    if (card.confidenceScore === null || Number.isNaN(card.confidenceScore)) {
      // Missing confidence counts as low confidence (< threshold)
      return operator === "lt" || operator === "lte";
    }
    const target = Number(value);
    if (Number.isNaN(target)) return false;
    switch (operator) {
      case "eq":
        return card.confidenceScore === target;
      case "neq":
        return card.confidenceScore !== target;
      case "gt":
        return card.confidenceScore > target;
      case "gte":
        return card.confidenceScore >= target;
      case "lt":
        return card.confidenceScore < target;
      case "lte":
        return card.confidenceScore <= target;
      default:
        return false;
    }
  }

  if (field === "is_holo_or_reverse") {
    const actual = isHoloOrReverse(card.finish);
    const expected =
      typeof value === "boolean"
        ? value
        : normalizeStr(value) === "true" || normalizeStr(value) === "yes";
    return operator === "neq" ? actual !== expected : actual === expected;
  }

  const fieldMap: Record<
    Exclude<SiftCondition["field"], "market_value" | "confidence" | "is_holo_or_reverse">,
    string | null | undefined
  > = {
    game: card.gameSlug,
    rarity: card.rarity,
    set: card.setName,
    language: card.language,
    finish: card.finish,
    condition: card.condition,
    edition: card.edition,
  };

  const actualStr = normalizeStr(fieldMap[field]);
  const expectedStr = normalizeStr(value);
  if (!actualStr && operator !== "neq") return false;

  switch (operator) {
    case "eq":
      return actualStr === expectedStr;
    case "neq":
      return actualStr !== expectedStr;
    case "contains":
      return actualStr.includes(expectedStr);
    default:
      return false;
  }
}

export function evaluateRuleMatches(
  card: SiftTargetCard,
  rule: SiftRuleRecord
): boolean {
  if (!rule.is_active || rule.conditions.length === 0) return false;
  if (rule.logic_operator === "OR") {
    return rule.conditions.some((c) => evaluateCondition(card, c));
  }
  return rule.conditions.every((c) => evaluateCondition(card, c));
}

export function evaluateCardAgainstRules(
  card: SiftTargetCard,
  rules: SiftRuleRecord[],
  existingOverride?: SiftActionType | null
): SiftEvaluationResult {
  const orderedRules = [...rules]
    .filter((r) => r.is_active)
    .sort((a, b) => a.priority - b.priority);

  const uncertain = isCardUncertain(card);

  // If operator manually overrode the sift result, honor it
  if (existingOverride) {
    return {
      scanItemId: card.scanItemId,
      matchedRuleId: null,
      matchedRuleName: "Manual Override",
      outcomeAction: existingOverride,
      actionValue: null,
      allActions: [{ type: existingOverride }],
      safeguardTriggered: false,
      safeguardReason: null,
      isOverridden: true,
      overrideAction: existingOverride,
    };
  }

  for (const rule of orderedRules) {
    if (!evaluateRuleMatches(card, rule)) continue;
    const primaryAction = rule.actions[0];
    if (!primaryAction) continue;

    // Critical Safeguard: Uncertain cards must never be automatically bulked or discarded
    if (uncertain && DESTRUCTIVE_OR_BULK_ACTIONS.has(primaryAction.type)) {
      return {
        scanItemId: card.scanItemId,
        matchedRuleId: rule.id,
        matchedRuleName: rule.name,
        outcomeAction: "flag_for_review",
        actionValue: null,
        allActions: [{ type: "flag_for_review" }],
        safeguardTriggered: true,
        safeguardReason: `Blocked "${primaryAction.type}" because card identity or confidence is uncertain.`,
        isOverridden: false,
        overrideAction: null,
      };
    }

    return {
      scanItemId: card.scanItemId,
      matchedRuleId: rule.id,
      matchedRuleName: rule.name,
      outcomeAction: primaryAction.type,
      actionValue: primaryAction.value ?? null,
      allActions: rule.actions,
      safeguardTriggered: false,
      safeguardReason: null,
      isOverridden: false,
      overrideAction: null,
    };
  }

  // No rule matched: uncertain cards always default to Flag for Review; verified cards default to Keep
  return {
    scanItemId: card.scanItemId,
    matchedRuleId: null,
    matchedRuleName: null,
    outcomeAction: uncertain ? "flag_for_review" : "keep",
    actionValue: null,
    allActions: [{ type: uncertain ? "flag_for_review" : "keep" }],
    safeguardTriggered: uncertain,
    safeguardReason: uncertain
      ? "Uncertain scan automatically routed to Manual Review."
      : null,
    isOverridden: false,
    overrideAction: null,
  };
}

function conditionSignature(rule: SiftRuleRecord): string {
  const parts = [...rule.conditions]
    .map(
      (c) =>
        `${c.field}:${c.operator}:${normalizeStr(c.value)}`
    )
    .sort();
  return `${rule.logic_operator}|${parts.join("&")}`;
}

function actionsContradict(a: SiftActionType, b: SiftActionType): boolean {
  const pairs: Array<[SiftActionType, SiftActionType]> = [
    ["keep", "mark_as_bulk"],
    ["keep", "exclude_from_listing"],
    ["assign_priority", "mark_as_bulk"],
  ];
  return pairs.some(
    ([x, y]) => (a === x && b === y) || (a === y && b === x)
  );
}

export function detectRuleConflicts(rules: SiftRuleRecord[]): SiftConflict[] {
  const active = rules.filter((r) => r.is_active);
  const conflicts: SiftConflict[] = [];

  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i];
      const b = active[j];
      const actA = a.actions[0]?.type;
      const actB = b.actions[0]?.type;
      if (!actA || !actB) continue;

      const sameSig = conditionSignature(a) === conditionSignature(b);
      const samePriority = a.priority === b.priority;

      if (sameSig && actionsContradict(actA, actB)) {
        conflicts.push({
          ruleAId: a.id,
          ruleAName: a.name,
          ruleBId: b.id,
          ruleBName: b.name,
          reason: `Identical conditions trigger contradictory actions ("${actA}" vs "${actB}").`,
        });
      } else if (samePriority && actionsContradict(actA, actB)) {
        conflicts.push({
          ruleAId: a.id,
          ruleAName: a.name,
          ruleBId: b.id,
          ruleBName: b.name,
          reason: `Same priority (${a.priority}) with contradictory actions ("${actA}" vs "${actB}"). Set distinct priorities.`,
        });
      }
    }
  }

  return conflicts;
}

export function summarizeSiftResults(
  results: SiftEvaluationResult[]
): SiftSummary {
  const byAction: Record<SiftActionType, number> = {
    keep: 0,
    flag_for_review: 0,
    mark_as_bulk: 0,
    assign_location: 0,
    assign_category: 0,
    exclude_from_listing: 0,
    assign_priority: 0,
  };

  let safeguardedCount = 0;
  let overriddenCount = 0;
  let unmatchedCount = 0;

  for (const r of results) {
    byAction[r.outcomeAction] = (byAction[r.outcomeAction] ?? 0) + 1;
    if (r.safeguardTriggered) safeguardedCount += 1;
    if (r.isOverridden) overriddenCount += 1;
    if (!r.matchedRuleId && !r.isOverridden) unmatchedCount += 1;
  }

  return {
    totalEvaluated: results.length,
    byAction,
    safeguardedCount,
    overriddenCount,
    unmatchedCount,
  };
}
