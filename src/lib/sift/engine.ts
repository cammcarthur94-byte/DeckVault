import type {
  SiftAction,
  SiftActionType,
  SiftCondition,
  SiftConditionGroup,
  SiftConditionNode,
  SiftConflict,
  SiftEvaluationResult,
  SiftMatchedRule,
  SiftRuleDraft,
  SiftRuleRecord,
  SiftSummary,
  SiftTargetCard,
} from "@/lib/sift/types";
import {
  SIFT_DESTRUCTIVE_ACTIONS,
  SIFT_METADATA_ACTIONS,
  SIFT_PRICE_REVIEW_LABEL,
  SIFT_TERMINAL_ACTIONS,
} from "@/lib/sift/types";

export const UNCERTAIN_CONFIDENCE_FLOOR = 0.7;

const DESTRUCTIVE_OR_BULK_ACTIONS = new Set<SiftActionType>(
  SIFT_DESTRUCTIVE_ACTIONS
);
const TERMINAL_ACTIONS = new Set<SiftActionType>(SIFT_TERMINAL_ACTIONS);
const METADATA_ACTIONS = new Set<SiftActionType>(SIFT_METADATA_ACTIONS);

export function isTerminalAction(type: SiftActionType): boolean {
  return TERMINAL_ACTIONS.has(type);
}

export function isMetadataAction(type: SiftActionType): boolean {
  return METADATA_ACTIONS.has(type);
}

export function isDestructiveAction(type: SiftActionType): boolean {
  return DESTRUCTIVE_OR_BULK_ACTIONS.has(type);
}

export function isSiftConditionGroup(
  node: SiftConditionNode
): node is SiftConditionGroup {
  return (
    !!node &&
    typeof node === "object" &&
    (node as SiftConditionGroup).kind === "group" &&
    Array.isArray((node as SiftConditionGroup).conditions)
  );
}

export function flattenConditionNodes(
  nodes: SiftConditionNode[]
): SiftCondition[] {
  const out: SiftCondition[] = [];
  for (const node of nodes) {
    if (isSiftConditionGroup(node)) {
      out.push(...flattenConditionNodes(node.conditions));
    } else {
      out.push(node);
    }
  }
  return out;
}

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

/** True when a card is missing fields that rules rely on for a safe decision. */
export function isCardDataIncomplete(card: SiftTargetCard): boolean {
  return (
    card.marketValue === null ||
    !card.rarity ||
    !card.finish ||
    !card.gameSlug ||
    !card.setName
  );
}

function numericValues(condition: SiftCondition): number[] {
  const raw: Array<string | number> = condition.values?.length
    ? condition.values
    : Array.isArray(condition.value)
      ? (condition.value as Array<string | number>)
      : [condition.value as string | number];
  return raw.map((v) => Number(v)).filter((n) => !Number.isNaN(n));
}

function compareNumber(
  actual: number,
  operator: SiftCondition["operator"],
  condition: SiftCondition
): boolean {
  if (operator === "between") {
    const min = Number(condition.value);
    const max = Number(condition.valueTo);
    if (Number.isNaN(min) || Number.isNaN(max)) return false;
    const low = Math.min(min, max);
    const high = Math.max(min, max);
    return actual >= low && actual <= high;
  }
  if (operator === "in" || operator === "not_in") {
    const list = numericValues(condition);
    if (list.length === 0) return false;
    const found = list.includes(actual);
    return operator === "in" ? found : !found;
  }
  const target = Number(condition.value);
  if (Number.isNaN(target)) return false;
  switch (operator) {
    case "eq":
      return actual === target;
    case "neq":
      return actual !== target;
    case "gt":
      return actual > target;
    case "gte":
      return actual >= target;
    case "lt":
      return actual < target;
    case "lte":
      return actual <= target;
    default:
      return false;
  }
}

function stringValues(condition: SiftCondition): string[] {
  if (condition.values?.length) {
    return condition.values.map((v) => normalizeStr(v));
  }
  if (typeof condition.value === "boolean") {
    return [String(condition.value)];
  }
  return [normalizeStr(condition.value)];
}

export function evaluateCondition(
  card: SiftTargetCard,
  condition: SiftCondition
): boolean {
  const { field, operator } = condition;

  if (field === "market_value") {
    // Missing market prices are never treated as zero.
    if (card.marketValue === null || Number.isNaN(card.marketValue)) {
      return false;
    }
    return compareNumber(card.marketValue, operator, condition);
  }

  if (field === "inventory_quantity") {
    const qty = card.inventoryQuantity;
    if (qty === null || qty === undefined || Number.isNaN(qty)) return false;
    return compareNumber(qty, operator, condition);
  }

  if (field === "confidence") {
    if (card.confidenceScore === null || Number.isNaN(card.confidenceScore)) {
      // Existing behavior: missing confidence counts as low confidence.
      return operator === "lt" || operator === "lte";
    }
    return compareNumber(card.confidenceScore, operator, condition);
  }

  if (field === "is_holo_or_reverse") {
    const actual = isHoloOrReverse(card.finish);
    const expected =
      typeof condition.value === "boolean"
        ? condition.value
        : normalizeStr(condition.value) === "true" ||
          normalizeStr(condition.value) === "yes";
    if (operator === "neq" || operator === "not_in") return actual !== expected;
    return actual === expected;
  }

  const fieldMap: Record<
    Exclude<
      SiftCondition["field"],
      | "market_value"
      | "confidence"
      | "is_holo_or_reverse"
      | "inventory_quantity"
    >,
    string | null | undefined
  > = {
    card_name: card.cardName,
    game: card.gameSlug,
    rarity: card.rarity,
    set: card.setName,
    language: card.language,
    finish: card.finish,
    condition: card.condition,
    edition: card.edition,
  };

  const actualStr = normalizeStr(fieldMap[field]);
  if (!actualStr) return false;

  if (operator === "in" || operator === "not_in") {
    const list = stringValues(condition).filter((v) => v.length > 0);
    if (list.length === 0) return false;
    const found = list.includes(actualStr);
    return operator === "in" ? found : !found;
  }

  const expectedStr = normalizeStr(condition.value);

  switch (operator) {
    case "eq":
      return actualStr === expectedStr;
    case "neq":
      return actualStr !== expectedStr;
    case "contains":
      return expectedStr.length > 0 && actualStr.includes(expectedStr);
    default:
      return false;
  }
}

export function evaluateConditionNode(
  card: SiftTargetCard,
  node: SiftConditionNode
): boolean {
  if (isSiftConditionGroup(node)) {
    if (node.conditions.length === 0) return false;
    if (node.logic === "OR") {
      return node.conditions.some((child) => evaluateConditionNode(card, child));
    }
    return node.conditions.every((child) => evaluateConditionNode(card, child));
  }
  return evaluateCondition(card, node);
}

/** True when a rule compares the card's market value. */
export function ruleUsesMarketValue(
  rule: Pick<SiftRuleDraft, "conditions">
): boolean {
  return flattenConditionNodes(rule.conditions ?? []).some(
    (condition) => condition.field === "market_value"
  );
}

export function evaluateRuleMatches(
  card: SiftTargetCard,
  rule: Pick<SiftRuleDraft, "is_active" | "conditions" | "logic_operator">
): boolean {
  if (!rule.is_active || rule.conditions.length === 0) return false;
  if (rule.logic_operator === "OR") {
    return rule.conditions.some((node) => evaluateConditionNode(card, node));
  }
  return rule.conditions.every((node) => evaluateConditionNode(card, node));
}

function orderedActiveRules<T extends SiftRuleDraft>(rules: T[]): T[] {
  return [...rules]
    .filter((r) => r.is_active)
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        String(a.id ?? "").localeCompare(String(b.id ?? ""))
    );
}

function collectMetadataActions(
  matchedRules: SiftMatchedRule[]
): SiftAction[] {
  const accumulated: SiftAction[] = [];
  const seenTypes = new Set<SiftActionType>();
  for (const match of matchedRules) {
    for (const action of match.actions) {
      if (!isMetadataAction(action.type)) continue;
      if (seenTypes.has(action.type)) continue;
      seenTypes.add(action.type);
      accumulated.push(action);
    }
  }
  return accumulated;
}

export function evaluateCardAgainstRules(
  card: SiftTargetCard,
  rules: SiftRuleRecord[],
  existingOverride?: SiftActionType | null
): SiftEvaluationResult {
  const activeRules = orderedActiveRules(rules);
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
      matchedRules: [],
      accumulatedActions: [],
      safeguardTriggered: false,
      safeguardReason: null,
      isOverridden: true,
      overrideAction: existingOverride,
    };
  }

  // Price safeguard: a card without a usable price must never be judged as
  // $0.00 bulk by value-based rules. Route it to Needs Price Review instead.
  const priceMissing =
    card.marketValue === null ||
    card.marketValue === undefined ||
    Number.isNaN(card.marketValue) ||
    card.marketValue <= 0;
  if (priceMissing && activeRules.some(ruleUsesMarketValue)) {
    return {
      scanItemId: card.scanItemId,
      matchedRuleId: null,
      matchedRuleName: SIFT_PRICE_REVIEW_LABEL,
      outcomeAction: "flag_for_review",
      actionValue: null,
      allActions: [{ type: "flag_for_review" }],
      matchedRules: [],
      accumulatedActions: [],
      safeguardTriggered: true,
      safeguardReason:
        "Price unavailable — sent to Needs Price Review instead of bulk.",
      isOverridden: false,
      overrideAction: null,
      priceReview: true,
    };
  }

  const matching = activeRules.filter(
    (rule) => rule.actions.length > 0 && evaluateRuleMatches(card, rule)
  );
  const matchedRules: SiftMatchedRule[] = matching.map((rule) => ({
    ruleId: rule.id,
    ruleName: rule.name,
    priority: rule.priority,
    actions: rule.actions,
  }));

  if (matching.length === 0) {
    // No rule matched: uncertain cards always default to Flag for Review;
    // verified cards default to Keep.
    return {
      scanItemId: card.scanItemId,
      matchedRuleId: null,
      matchedRuleName: null,
      outcomeAction: uncertain ? "flag_for_review" : "keep",
      actionValue: null,
      allActions: [{ type: uncertain ? "flag_for_review" : "keep" }],
      matchedRules: [],
      accumulatedActions: [],
      safeguardTriggered: uncertain,
      safeguardReason: uncertain
        ? "Uncertain scan automatically routed to Manual Review."
        : null,
      isOverridden: false,
      overrideAction: null,
    };
  }

  const firstRule = matching[0];
  const primaryAction = firstRule.actions[0];
  const terminalAction = firstRule.actions.find((a) =>
    isTerminalAction(a.type)
  );

  // Outcome: the first matching rule determines the outcome. When that rule
  // defines a terminal action, it wins; otherwise the legacy first action is
  // preserved so older metadata-only rules keep their behavior.
  const outcome = terminalAction ?? primaryAction;

  const accumulatedActions = collectMetadataActions(matchedRules);

  // Critical Safeguard: Uncertain cards must never be automatically bulked,
  // excluded, or discarded by any matching rule.
  const destructive = matching
    .flatMap((rule) => rule.actions)
    .find((action) => DESTRUCTIVE_OR_BULK_ACTIONS.has(action.type));
  if (uncertain && destructive) {
    return {
      scanItemId: card.scanItemId,
      matchedRuleId: firstRule.id,
      matchedRuleName: firstRule.name,
      outcomeAction: "flag_for_review",
      actionValue: null,
      allActions: [{ type: "flag_for_review" }],
      matchedRules,
      accumulatedActions: [],
      safeguardTriggered: true,
      safeguardReason: `Blocked "${destructive.type}" because card identity or confidence is uncertain.`,
      isOverridden: false,
      overrideAction: null,
    };
  }

  const allActions: SiftAction[] = [outcome];
  for (const action of accumulatedActions) {
    if (action.type === outcome.type) continue;
    allActions.push(action);
  }

  return {
    scanItemId: card.scanItemId,
    matchedRuleId: firstRule.id,
    matchedRuleName: firstRule.name,
    outcomeAction: outcome.type,
    actionValue: outcome.value ?? null,
    allActions,
    matchedRules,
    accumulatedActions,
    safeguardTriggered: false,
    safeguardReason: null,
    isOverridden: false,
    overrideAction: null,
  };
}

function conditionSignatureNode(node: SiftConditionNode): string {
  if (isSiftConditionGroup(node)) {
    const parts = node.conditions.map(conditionSignatureNode).sort();
    return `G(${node.logic}:${parts.join("|")})`;
  }
  const valueKey = Array.isArray(node.value)
    ? node.value.map((v) => normalizeStr(v)).join(",")
    : normalizeStr(node.value);
  const extraValues = node.values?.length
    ? `=[${node.values.map((v) => normalizeStr(v)).sort().join(",")}]`
    : "";
  const upper =
    node.valueTo !== undefined && node.valueTo !== null
      ? `..${normalizeStr(node.valueTo)}`
      : "";
  return `${node.field}:${node.operator}:${valueKey}${extraValues}${upper}`;
}

function conditionSignature(rule: Pick<SiftRuleDraft, "conditions" | "logic_operator">): string {
  const parts = rule.conditions.map(conditionSignatureNode);
  return `${rule.logic_operator}|${parts.join("&")}`;
}

function actionsContradict(a: SiftActionType, b: SiftActionType): boolean {
  const pairs: Array<[SiftActionType, SiftActionType]> = [
    ["keep", "mark_as_bulk"],
    ["keep", "exclude_from_listing"],
    ["assign_priority", "mark_as_bulk"],
    ["flag_for_review", "mark_as_bulk"],
  ];
  return pairs.some(
    ([x, y]) => (a === x && b === y) || (a === y && b === x)
  );
}

function primaryOutcome(rule: Pick<SiftRuleDraft, "actions">): SiftActionType | null {
  if (rule.actions.length === 0) return null;
  const terminal = rule.actions.find((a) => isTerminalAction(a.type));
  return (terminal ?? rule.actions[0]).type;
}

function metadataConflicts(a: SiftRuleDraft, b: SiftRuleDraft): string | null {
  for (const actA of a.actions) {
    if (!isMetadataAction(actA.type)) continue;
    for (const actB of b.actions) {
      if (actA.type !== actB.type) continue;
      const valA = normalizeStr(actA.value ?? "");
      const valB = normalizeStr(actB.value ?? "");
      if (valA !== valB) {
        return `Identical conditions assign different values to "${actA.type}" ("${actA.value ?? "none"}" vs "${actB.value ?? "none"}").`;
      }
    }
  }
  return null;
}

export function detectRuleConflicts(rules: SiftRuleDraft[]): SiftConflict[] {
  const active = rules
    .filter((r) => r.is_active)
    .sort((a, b) => a.priority - b.priority);
  const conflicts: SiftConflict[] = [];
  const seen = new Set<string>();

  function add(a: SiftRuleDraft, b: SiftRuleDraft, reason: string, severity: "error" | "warning" = "error") {
    const key = `${a.id ?? a.name}::${b.id ?? b.name}::${reason.split(":")[0]}`;
    if (seen.has(key)) return;
    seen.add(key);
    conflicts.push({
      ruleAId: a.id ?? a.name,
      ruleAName: a.name,
      ruleBId: b.id ?? b.name,
      ruleBName: b.name,
      reason,
      severity,
    });
  }

  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i];
      const b = active[j];
      const actA = primaryOutcome(a);
      const actB = primaryOutcome(b);
      if (!actA || !actB) continue;

      const sameSig =
        conditionSignature(a) === conditionSignature(b) &&
        a.conditions.length > 0 &&
        b.conditions.length > 0;

      if (sameSig) {
        if (actionsContradict(actA, actB)) {
          add(
            a,
            b,
            `Identical conditions trigger contradictory actions ("${actA}" vs "${actB}").`
          );
          continue;
        }
        if (actA !== actB && (isTerminalAction(actA) || isTerminalAction(actB))) {
          add(
            a,
            b,
            `Priority conflict: "${b.name}" may be unreachable because "${a.name}" matches the same cards first with a different outcome ("${actA}" vs "${actB}").`
          );
          continue;
        }
        const metaReason = metadataConflicts(a, b);
        if (metaReason) {
          add(a, b, metaReason);
          continue;
        }
        if (a.priority === b.priority) {
          add(
            a,
            b,
            `Same priority (${a.priority}) for identical conditions. Order decides which rule runs first.`,
            "warning"
          );
        }
        continue;
      }

      if (a.priority === b.priority && actionsContradict(actA, actB)) {
        add(
          a,
          b,
          `Same priority (${a.priority}) with contradictory actions ("${actA}" vs "${actB}"). Set distinct priorities.`
        );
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
  let needsPriceReviewCount = 0;

  for (const r of results) {
    byAction[r.outcomeAction] = (byAction[r.outcomeAction] ?? 0) + 1;
    if (r.safeguardTriggered) safeguardedCount += 1;
    if (r.isOverridden) overriddenCount += 1;
    if (!r.matchedRuleId && !r.isOverridden) unmatchedCount += 1;
    if (r.priceReview) needsPriceReviewCount += 1;
  }

  return {
    totalEvaluated: results.length,
    byAction,
    safeguardedCount,
    overriddenCount,
    unmatchedCount,
    needsPriceReviewCount,
  };
}
