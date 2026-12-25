"use client";

import { useId, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import type {
  SiftCatalogOptions,
  SiftCondition,
  SiftConditionField,
  SiftConditionNode,
  SiftOperator,
} from "@/lib/sift/types";
import { SIFT_FIELD_LABELS } from "@/lib/sift/types";
import { isSiftConditionGroup } from "@/lib/sift/engine";
import {
  ENUM_FIELD_FALLBACK,
  isNumericField,
  newConditionForField,
  newConditionGroup,
  operatorsForField,
} from "@/lib/sift/builder";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface ConditionBuilderProps {
  conditions: SiftConditionNode[];
  logic: "AND" | "OR";
  onChange: (next: SiftConditionNode[]) => void;
  options: SiftCatalogOptions;
  rarityOptions: string[];
  depth?: number;
}

function suggestionValuesForField(
  field: SiftConditionField,
  options: SiftCatalogOptions,
  rarityOptions: string[]
): string[] {
  switch (field) {
    case "game":
      return options.games.map((g) => g.value);
    case "set":
      return options.sets;
    case "rarity":
      return rarityOptions.length > 0 ? rarityOptions : ENUM_FIELD_FALLBACK.rarity;
    case "finish":
      return options.finishes.length > 0 ? options.finishes : ENUM_FIELD_FALLBACK.finish;
    case "language":
      return options.languages.map((l) => l.value);
    case "condition":
      return options.conditions.map((c) => c.value);
    case "edition":
      return options.editions;
    case "card_name":
      return options.cardNames;
    default:
      return [];
  }
}

function labelForValue(
  field: SiftConditionField,
  value: string,
  options: SiftCatalogOptions
): string {
  if (field === "game") {
    return options.games.find((g) => g.value === value)?.label ?? value;
  }
  if (field === "language") {
    return options.languages.find((l) => l.value === value)?.label ?? value;
  }
  if (field === "condition") {
    return options.conditions.find((c) => c.value === value)?.label ?? value;
  }
  return value;
}

const SELECT_FIELDS: SiftConditionField[] = [
  "game",
  "rarity",
  "finish",
  "language",
  "condition",
];

function MultiValueInput({
  values,
  suggestions,
  onChange,
  label,
}: {
  values: string[];
  suggestions: string[];
  onChange: (next: string[]) => void;
  label: string;
}) {
  const [text, setText] = useState("");
  const listId = useId();

  function addValue(raw: string) {
    const v = raw.trim();
    if (!v) return;
    if (!values.includes(v)) onChange([...values, v]);
    setText("");
  }

  return (
    <div className="flex min-h-9 flex-wrap items-center gap-1 rounded-lg border border-input bg-background px-1.5 py-1 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
      {values.map((v) => (
        <span
          key={v}
          className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary"
        >
          {v}
          <button
            type="button"
            aria-label={`Remove ${v}`}
            onClick={() => onChange(values.filter((x) => x !== v))}
            className="rounded p-0.5 hover:bg-primary/20"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <input
        aria-label={label}
        value={text}
        list={listId}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            addValue(text);
          }
          if (e.key === "Backspace" && text === "" && values.length > 0) {
            onChange(values.slice(0, -1));
          }
        }}
        onBlur={() => {
          if (text.trim()) addValue(text);
        }}
        placeholder={values.length === 0 ? "Type or pick values..." : "Add value..."}
        className="min-w-[90px] flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
      />
      <datalist id={listId}>
        {suggestions
          .filter((s) => !values.includes(s))
          .map((s) => (
            <option key={s} value={s} />
          ))}
      </datalist>
      {text.trim() && (
        <button
          type="button"
          aria-label="Add value"
          onClick={() => addValue(text)}
          className="rounded p-0.5 text-muted-foreground hover:text-foreground"
        >
          <Plus className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

function ConditionLeaf({
  condition,
  onChange,
  onRemove,
  options,
  rarityOptions,
}: {
  condition: SiftCondition;
  onChange: (next: SiftCondition) => void;
  onRemove: () => void;
  options: SiftCatalogOptions;
  rarityOptions: string[];
}) {
  const listId = useId();
  const operators = operatorsForField(condition.field);
  const operatorItems = Object.fromEntries(operators.map((o) => [o.value, o.label]));
  const fieldItems = SIFT_FIELD_LABELS;
  const suggestions = suggestionValuesForField(
    condition.field,
    options,
    rarityOptions
  );
  const numeric = isNumericField(condition.field);
  const isHolo = condition.field === "is_holo_or_reverse";
  const isMulti = condition.operator === "in" || condition.operator === "not_in";
  const useSelect =
    !numeric &&
    !isHolo &&
    !isMulti &&
    condition.operator !== "contains" &&
    SELECT_FIELDS.includes(condition.field) &&
    suggestions.length > 0;

  function handleFieldChange(field: SiftConditionField) {
    onChange(newConditionForField(field));
  }

  function handleOperatorChange(operator: SiftOperator) {
    const previousOperator = condition.operator;
    const patch: Partial<SiftCondition> = { operator };
    if (operator === "between") {
      const current = Number(condition.value);
      patch.value = Number.isNaN(current) ? 0 : current;
      patch.valueTo = Number.isNaN(current) ? 1 : current + 1;
      patch.values = undefined;
    } else if (operator === "in" || operator === "not_in") {
      const existing =
        typeof condition.value === "string" || typeof condition.value === "number"
          ? String(condition.value).trim()
          : "";
      patch.values = condition.values?.length
        ? condition.values
        : existing
          ? [existing]
          : [];
      patch.value = "";
      patch.valueTo = undefined;
    } else {
      patch.values = undefined;
      patch.valueTo = undefined;
      if (previousOperator === "in" || previousOperator === "not_in") {
        patch.value = condition.values?.[0] ?? "";
      } else if (previousOperator === "between") {
        patch.value = Number(condition.value) || 0;
      }
      if (isHolo && typeof patch.value === "string" && patch.value === "") {
        patch.value = true;
      }
      if (numeric && patch.value === "") {
        patch.value = 0;
      }
    }
    onChange({ ...condition, ...patch });
  }

  function renderValue() {
    if (numeric) {
      if (condition.operator === "between") {
        return (
          <div className="flex items-center gap-1.5">
            <Input
              type="number"
              step={condition.field === "confidence" ? "0.01" : "0.01"}
              className="h-8 text-xs"
              aria-label={`${SIFT_FIELD_LABELS[condition.field]} minimum`}
              value={String(condition.value)}
              onChange={(e) => onChange({ ...condition, value: e.target.value })}
            />
            <span className="text-[11px] text-muted-foreground">to</span>
            <Input
              type="number"
              step={condition.field === "confidence" ? "0.01" : "0.01"}
              className="h-8 text-xs"
              aria-label={`${SIFT_FIELD_LABELS[condition.field]} maximum`}
              value={condition.valueTo === undefined ? "" : String(condition.valueTo)}
              onChange={(e) =>
                onChange({
                  ...condition,
                  valueTo: e.target.value === "" ? undefined : Number(e.target.value),
                })
              }
            />
          </div>
        );
      }
      return (
        <Input
          type="number"
          step={
            condition.field === "inventory_quantity"
              ? "1"
              : "0.01"
          }
          min={condition.field === "confidence" ? 0 : undefined}
          max={condition.field === "confidence" ? 1 : undefined}
          className="h-8 text-xs"
          aria-label={SIFT_FIELD_LABELS[condition.field]}
          placeholder={condition.field === "confidence" ? "0.75" : "5.00"}
          value={String(condition.value)}
          onChange={(e) => onChange({ ...condition, value: e.target.value })}
        />
      );
    }

    if (isHolo) {
      const boolValue = String(condition.value) === "true";
      const items = { true: "Yes (holo, foil, reverse, etched)", false: "No (normal / non-foil)" };
      return (
        <Select
          items={items}
          value={boolValue ? "true" : "false"}
          onValueChange={(v) => {
            if (v) onChange({ ...condition, value: v === "true" });
          }}
        >
          <SelectTrigger className="h-8 w-full text-xs" aria-label="Holo or reverse value">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(items).map(([k, label]) => (
              <SelectItem key={k} value={k}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    }

    if (isMulti) {
      return (
        <MultiValueInput
          label={`${SIFT_FIELD_LABELS[condition.field]} values`}
          values={(condition.values ?? []).map(String)}
          suggestions={suggestions}
          onChange={(values) => onChange({ ...condition, values })}
        />
      );
    }

    if (useSelect) {
      const current = String(condition.value ?? "");
      const optionMap: Record<string, string> = {};
      for (const s of suggestions) optionMap[s] = labelForValue(condition.field, s, options);
      if (current && !optionMap[current]) {
        optionMap[current] = `${labelForValue(condition.field, current, options)} (custom)`;
      }
      return (
        <Select
          items={optionMap}
          value={current || undefined}
          onValueChange={(v) => {
            if (v !== null && v !== undefined) {
              onChange({ ...condition, value: v });
            }
          }}
        >
          <SelectTrigger
            className="h-8 w-full text-xs"
            aria-label={`${SIFT_FIELD_LABELS[condition.field]} value`}
          >
            <SelectValue placeholder="Select value..." />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(optionMap).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    }

    return (
      <>
        <Input
          className="h-8 text-xs"
          list={suggestions.length > 0 ? listId : undefined}
          aria-label={`${SIFT_FIELD_LABELS[condition.field]} value`}
          placeholder={
            condition.field === "card_name"
              ? "e.g. Pikachu"
              : condition.field === "set"
                ? "Select or type a set..."
                : "Value..."
          }
          value={String(condition.value ?? "")}
          onChange={(e) => onChange({ ...condition, value: e.target.value })}
        />
        {suggestions.length > 0 && (
          <datalist id={listId}>
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        )}
      </>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-12 sm:items-start">
      <div className="sm:col-span-4">
        <Select
          items={fieldItems}
          value={condition.field}
          onValueChange={(v) => {
            if (v) handleFieldChange(v as SiftConditionField);
          }}
        >
          <SelectTrigger
            className="h-8 w-full text-xs"
            aria-label="Condition field"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(SIFT_FIELD_LABELS).map(([k, label]) => (
              <SelectItem key={k} value={k}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="sm:col-span-3">
        <Select
          items={operatorItems}
          value={condition.operator}
          onValueChange={(v) => {
            if (v) handleOperatorChange(v as SiftOperator);
          }}
        >
          <SelectTrigger
            className="h-8 w-full text-xs"
            aria-label="Condition operator"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {operators.map((op) => (
              <SelectItem key={op.value} value={op.value}>
                {op.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="sm:col-span-4">{renderValue()}</div>
      <div className="flex justify-end sm:col-span-1">
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          onClick={onRemove}
          aria-label="Remove condition"
          title="Remove condition"
        >
          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
        </Button>
      </div>
    </div>
  );
}

export function ConditionBuilder({
  conditions,
  logic,
  onChange,
  options,
  rarityOptions,
  depth = 0,
}: ConditionBuilderProps) {
  function updateNodeAt(index: number, next: SiftConditionNode) {
    onChange(conditions.map((node, i) => (i === index ? next : node)));
  }

  return (
    <div className={depth > 0 ? "space-y-2" : "space-y-2"}>
      {conditions.length === 0 && (
        <p className="rounded-md border border-dashed px-2.5 py-2 text-[11px] text-muted-foreground">
          No conditions here yet. Add a condition or a nested group.
        </p>
      )}
      {conditions.map((node, index) => (
        <div key={index} className="space-y-1.5">
          {index > 0 && (
            <div className="flex items-center gap-2" aria-hidden="true">
              <span className="h-px flex-1 bg-border" />
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                {logic}
              </span>
              <span className="h-px flex-1 bg-border" />
            </div>
          )}

          {isSiftConditionGroup(node) ? (
            <div className="space-y-2 rounded-xl border border-dashed bg-muted/20 p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Group
                  </span>
                  <Select
                    items={{ AND: "Match ALL", OR: "Match ANY" }}
                    value={node.logic}
                    onValueChange={(v) => {
                      if (v === "AND" || v === "OR") {
                        updateNodeAt(index, { ...node, logic: v });
                      }
                    }}
                  >
                    <SelectTrigger
                      className="h-7 w-32 text-xs"
                      aria-label="Group logic"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="AND">Match ALL</SelectItem>
                      <SelectItem value="OR">Match ANY</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      updateNodeAt(index, {
                        ...node,
                        conditions: [...node.conditions, newConditionForField("rarity")],
                      })
                    }
                  >
                    <Plus className="mr-1 h-3 w-3" /> Condition
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={depth >= 2}
                    title={depth >= 2 ? "Maximum group depth is 3 levels" : undefined}
                    onClick={() =>
                      updateNodeAt(index, {
                        ...node,
                        conditions: [...node.conditions, newConditionGroup()],
                      })
                    }
                  >
                    <Plus className="mr-1 h-3 w-3" /> Group
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Remove condition group"
                    title="Remove group"
                    onClick={() => onChange(conditions.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </div>
              </div>
              <ConditionBuilder
                conditions={node.conditions}
                logic={node.logic}
                options={options}
                rarityOptions={rarityOptions}
                depth={depth + 1}
                onChange={(next) => updateNodeAt(index, { ...node, conditions: next })}
              />
            </div>
          ) : (
            <ConditionLeaf
              condition={node}
              options={options}
              rarityOptions={rarityOptions}
              onChange={(next) => updateNodeAt(index, next)}
              onRemove={() =>
                onChange(conditions.filter((_, i) => i !== index))
              }
            />
          )}
        </div>
      ))}
    </div>
  );
}
