import type {
  SiftAction,
  SiftActionType,
  SiftCatalogOptions,
  SiftCondition,
  SiftConditionField,
  SiftConditionGroup,
  SiftConditionNode,
  SiftOperator,
  SiftRuleDraft,
} from "@/lib/sift/types";
import {
  SIFT_ACTIONS_WITH_VALUE,
  SIFT_FIELD_LABELS,
  SIFT_METADATA_ACTIONS,
  SIFT_TERMINAL_ACTIONS,
} from "@/lib/sift/types";
import { isSiftConditionGroup } from "@/lib/sift/engine";
import { newLocalRuleId, nextPriority } from "@/lib/sift/rule-sets";

export const NUMERIC_FIELDS: readonly SiftConditionField[] = [
  "market_value",
  "confidence",
  "inventory_quantity",
];

export const ENUM_FIELD_FALLBACK: Record<string, string[]> = {
  language: ["en", "ja", "fr", "de", "es", "it", "pt", "ko", "zh"],
  finish: ["normal", "holo", "reverse_holo", "non-foil", "etched"],
  rarity: ["Common", "Uncommon", "Rare", "Holo Rare", "Ultra Rare"],
  condition: [
    "near_mint",
    "lightly_played",
    "moderately_played",
    "heavily_played",
    "damaged",
  ],
};

export function isNumericField(field: SiftConditionField): boolean {
  return NUMERIC_FIELDS.includes(field);
}

export function operatorsForField(
  field: SiftConditionField
): Array<{ value: SiftOperator; label: string }> {
  if (isNumericField(field)) {
    return [
      { value: "gte", label: ">=" },
      { value: "gt", label: ">" },
      { value: "lte", label: "<=" },
      { value: "lt", label: "<" },
      { value: "eq", label: "equals" },
      { value: "neq", label: "not equals" },
      { value: "between", label: "is between" },
    ];
  }
  if (field === "is_holo_or_reverse") {
    return [
      { value: "eq", label: "is" },
      { value: "neq", label: "is not" },
    ];
  }
  return [
    { value: "eq", label: "equals" },
    { value: "neq", label: "not equals" },
    { value: "contains", label: "contains" },
    { value: "in", label: "is any of" },
    { value: "not_in", label: "is none of" },
  ];
}

export const OPERATOR_LABELS: Record<SiftOperator, string> = {
  eq: "=",
  neq: "≠",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  contains: "contains",
  in: "is any of",
  not_in: "is none of",
  between: "between",
};

export function defaultConditionValue(
  field: SiftConditionField
): string | number | boolean {
  if (field === "market_value") return 5;
  if (field === "confidence") return 0.75;
  if (field === "inventory_quantity") return 1;
  if (field === "is_holo_or_reverse") return true;
  return "";
}

export function newConditionForField(field: SiftConditionField): SiftCondition {
  return {
    field,
    operator: isNumericField(field) ? "gte" : field === "is_holo_or_reverse" ? "eq" : "eq",
    value: defaultConditionValue(field),
  };
}

export function newCondition(): SiftCondition {
  return { field: "market_value", operator: "gte", value: 5 };
}

export function newConditionGroup(): SiftConditionGroup {
  return {
    kind: "group",
    logic: "AND",
    conditions: [newConditionForField("finish")],
  };
}

export function createDefaultRuleDraft(): SiftRuleDraft {
  return {
    id: newLocalRuleId(),
    name: "New Rule",
    description: null,
    is_active: true,
    is_template: false,
    priority: 100,
    logic_operator: "AND",
    conditions: [newCondition()],
    actions: [{ type: "keep" }],
  };
}

export function countConditionNodes(nodes: SiftConditionNode[]): number {
  return nodes.reduce(
    (count, node) =>
      count + (isSiftConditionGroup(node) ? 1 + countConditionNodes(node.conditions) : 1),
    0
  );
}

export function collectConditionValues(
  nodes: SiftConditionNode[],
  field: SiftConditionField
): string[] {
  const values: string[] = [];
  for (const node of nodes) {
    if (isSiftConditionGroup(node)) {
      values.push(...collectConditionValues(node.conditions, field));
      continue;
    }
    if (node.field !== field) continue;
    if (node.operator === "neq" || node.operator === "not_in") continue;
    const raw = node.values?.length ? node.values : [node.value];
    for (const v of raw) {
      const str = String(v ?? "").trim();
      if (str) values.push(str);
    }
  }
  return Array.from(new Set(values));
}

export function rarityOptionsForNodes(
  nodes: SiftConditionNode[],
  options: SiftCatalogOptions
): string[] {
  const games = collectConditionValues(nodes, "game");
  if (games.length === 0) return options.rarities;
  const out = new Set<string>();
  for (const game of games) {
    for (const r of options.raritiesByGame[game] ?? []) out.add(r);
  }
  if (out.size === 0) return options.rarities;
  // Keep any rarity currently used by this rule so legacy values remain visible.
  for (const rarity of collectConditionValues(nodes, "rarity")) out.add(rarity);
  return Array.from(out).sort((a, b) => a.localeCompare(b));
}

export function validateConditionNode(node: SiftConditionNode): string[] {
  if (isSiftConditionGroup(node)) {
    if (node.conditions.length === 0) return ["Condition group needs at least one condition."];
    return node.conditions.flatMap(validateConditionNode);
  }
  const errors: string[] = [];
  const label = SIFT_FIELD_LABELS[node.field] ?? node.field;
  const allowed = operatorsForField(node.field).map((o) => o.value);
  if (!allowed.includes(node.operator)) {
    errors.push(`${label}: operator "${node.operator}" is not valid for this field.`);
    return errors;
  }

  if (isNumericField(node.field)) {
    if (node.operator === "between") {
      const min = Number(node.value);
      const max = Number(node.valueTo);
      if (String(node.value).trim() === "" || Number.isNaN(min)) {
        errors.push(`${label}: enter a valid minimum value.`);
      }
      if (node.valueTo === undefined || String(node.valueTo).trim() === "" || Number.isNaN(max)) {
        errors.push(`${label}: enter a valid maximum value.`);
      }
      if (!Number.isNaN(min) && !Number.isNaN(max) && min > max) {
        errors.push(`${label}: minimum must be less than or equal to maximum.`);
      }
    } else {
      const num = Number(node.value);
      if (String(node.value).trim() === "" || Number.isNaN(num)) {
        errors.push(`${label}: enter a valid number.`);
      } else if (node.field === "confidence" && (num < 0 || num > 1)) {
        errors.push(`${label}: confidence must be between 0 and 1.`);
      } else if (node.field === "market_value" && num < 0) {
        errors.push(`${label}: market value cannot be negative.`);
      }
    }
    return errors;
  }

  if (node.field === "is_holo_or_reverse") {
    const v = node.value;
    if (typeof v !== "boolean" && v !== "true" && v !== "false") {
      errors.push(`${label}: choose yes or no.`);
    }
    return errors;
  }

  if (node.operator === "in" || node.operator === "not_in") {
    const values = (node.values ?? []).map((v) => String(v).trim()).filter(Boolean);
    if (values.length === 0) {
      errors.push(`${label}: add at least one value.`);
    }
    return errors;
  }

  if (String(node.value ?? "").trim() === "") {
    errors.push(`${label}: enter a value.`);
  }
  return errors;
}

export function validateRuleDraft(rule: SiftRuleDraft): string[] {
  const errors: string[] = [];
  if (!rule.name || rule.name.trim().length < 2) {
    errors.push("Rule name must have at least 2 characters.");
  }
  if (rule.conditions.length === 0) {
    errors.push("Add at least one condition.");
  }
  for (const node of rule.conditions) {
    errors.push(...validateConditionNode(node));
  }
  if (rule.actions.length === 0) {
    errors.push("Choose an outcome or add a metadata action.");
  }
  const terminalCount = rule.actions.filter((a) => SIFT_TERMINAL_ACTIONS.includes(a.type)).length;
  if (terminalCount > 1) {
    errors.push("A rule can have only one terminal outcome.");
  }
  const metadataTypes = new Set<SiftActionType>();
  for (const action of rule.actions) {
    if (SIFT_ACTIONS_WITH_VALUE.includes(action.type)) {
      if (!action.value || action.value.trim().length === 0) {
        errors.push(`${action.type.replace(/_/g, " ")} needs a value.`);
      }
    }
    if (SIFT_METADATA_ACTIONS.includes(action.type)) {
      if (metadataTypes.has(action.type)) {
        errors.push(`Only one "${action.type.replace(/_/g, " ")}" action is allowed per rule.`);
      }
      metadataTypes.add(action.type);
    }
  }
  return errors;
}

export function normalizeConditionForSave(condition: SiftCondition): SiftCondition {
  const numeric = isNumericField(condition.field);
  const base: SiftCondition = {
    field: condition.field,
    operator: condition.operator,
    value: condition.value,
  };
  if (numeric) {
    base.value = Number(condition.value);
    if (condition.operator === "between" && condition.valueTo !== undefined) {
      base.valueTo = Number(condition.valueTo);
    }
    return base;
  }
  if (condition.field === "is_holo_or_reverse") {
    base.value =
      typeof condition.value === "boolean"
        ? condition.value
        : String(condition.value).toLowerCase() === "true";
    return base;
  }
  if (condition.operator === "in" || condition.operator === "not_in") {
    base.value = "";
    base.values = (condition.values ?? [])
      .map((v) => String(v).trim())
      .filter(Boolean);
    return base;
  }
  base.value = String(condition.value).trim();
  return base;
}

export function normalizeNodeForSave(node: SiftConditionNode): SiftConditionNode {
  if (isSiftConditionGroup(node)) {
    return {
      kind: "group",
      logic: node.logic,
      conditions: node.conditions.map(normalizeNodeForSave),
    };
  }
  return normalizeConditionForSave(node);
}

export function normalizeRuleForSave(rule: SiftRuleDraft): SiftRuleDraft {
  return {
    ...rule,
    name: rule.name.trim(),
    description: rule.description?.trim() ? rule.description.trim() : null,
    is_template: rule.is_template ?? false,
    logic_operator: rule.logic_operator,
    conditions: rule.conditions.map(normalizeNodeForSave),
    actions: rule.actions.map((action) => ({
      type: action.type,
      value: SIFT_ACTIONS_WITH_VALUE.includes(action.type)
        ? action.value?.trim() || null
        : null,
    })),
  };
}

export function terminalActionOf(actions: SiftAction[]): SiftAction | null {
  return actions.find((a) => SIFT_TERMINAL_ACTIONS.includes(a.type)) ?? null;
}

export function metadataActionsOf(actions: SiftAction[]): SiftAction[] {
  return actions.filter((a) => SIFT_METADATA_ACTIONS.includes(a.type));
}

export function describeConditionValue(condition: SiftCondition): string {
  if (condition.operator === "between") {
    return `${condition.value} and ${condition.valueTo ?? "?"}`;
  }
  if (condition.operator === "in" || condition.operator === "not_in") {
    const values = (condition.values ?? []).map(String).filter(Boolean);
    return values.length > 0 ? values.join(", ") : "(no values)";
  }
  if (condition.field === "is_holo_or_reverse") {
    return String(condition.value) === "true" ? "yes" : "no";
  }
  return String(condition.value) || "(empty)";
}

export function describeConditionNode(node: SiftConditionNode): string {
  if (isSiftConditionGroup(node)) {
    const inner = node.conditions.map(describeConditionNode).join(` ${node.logic} `);
    return `(${inner})`;
  }
  return `${SIFT_FIELD_LABELS[node.field] ?? node.field} ${OPERATOR_LABELS[node.operator]} ${describeConditionValue(node)}`;
}

export function describeRuleConditions(rule: Pick<SiftRuleDraft, "conditions" | "logic_operator">): string {
  if (rule.conditions.length === 0) return "No conditions";
  return rule.conditions
    .map(describeConditionNode)
    .join(` ${rule.logic_operator} `);
}

export function describeRuleActions(rule: Pick<SiftRuleDraft, "actions">): string {
  if (rule.actions.length === 0) return "No actions";
  return rule.actions
    .map((a) => `${a.type.replace(/_/g, " ")}${a.value ? `: ${a.value}` : ""}`)
    .join(" · ");
}

export function actionsWithTerminal(
  current: SiftAction[],
  terminalType: SiftActionType | ""
): SiftAction[] {
  const metadata = metadataActionsOf(current);
  return terminalType ? [{ type: terminalType, value: null }, ...metadata] : metadata;
}

export function withSequentialPriorities<T extends { priority: number }>(rules: T[]): T[] {
  return rules.map((rule, index) => ({ ...rule, priority: nextPriority(index) }));
}
