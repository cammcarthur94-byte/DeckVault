"use client";

import { useId, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  GripVertical,
  Plus,
  Trash2,
} from "lucide-react";
import type {
  SiftAction,
  SiftActionType,
  SiftCatalogOptions,
  SiftConditionNode,
  SiftRuleDraft,
} from "@/lib/sift/types";
import {
  SIFT_ACTIONS_WITH_VALUE,
  SIFT_ACTION_LABELS,
  SIFT_METADATA_ACTIONS,
} from "@/lib/sift/types";
import {
  actionsWithTerminal,
  createDefaultRuleDraft,
  describeRuleActions,
  describeRuleConditions,
  metadataActionsOf,
  newCondition,
  newConditionGroup,
  rarityOptionsForNodes,
  terminalActionOf,
  validateRuleDraft,
} from "@/lib/sift/builder";
import { ConditionBuilder } from "@/components/sift/condition-builder";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface RuleCardProps {
  rule: SiftRuleDraft;
  index: number;
  total: number;
  expanded: boolean;
  busy?: boolean;
  dragging?: boolean;
  onToggle: () => void;
  onChange: (next: SiftRuleDraft) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onMove: (direction: -1 | 1) => void;
  onDragStart: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: () => void;
  onDragEnd: () => void;
  options: SiftCatalogOptions;
}

const TERMINAL_ITEMS: Record<string, string> = {
  none: "No terminal outcome (metadata only)",
  keep: "Keep",
  flag_for_review: "Flag for Review",
  mark_as_bulk: "Mark as Bulk",
};

const METADATA_ITEMS: Record<string, string> = Object.fromEntries(
  SIFT_METADATA_ACTIONS.map((a) => [a, SIFT_ACTION_LABELS[a]])
);

const VALUE_PLACEHOLDERS: Record<string, string> = {
  assign_location: "Pick or type a location...",
  assign_category: "Pick or type a category...",
  assign_priority: "e.g. high, normal, low",
  exclude_from_listing: "",
};

function MetadataActionRow({
  action,
  options,
  onChange,
  onRemove,
}: {
  action: SiftAction;
  options: SiftCatalogOptions;
  onChange: (next: SiftAction) => void;
  onRemove: () => void;
}) {
  const listId = useId();
  const needsValue = SIFT_ACTIONS_WITH_VALUE.includes(action.type);
  const suggestions =
    action.type === "assign_location"
      ? options.locations.map((l) => l.value)
      : action.type === "assign_category"
        ? options.categories
        : action.type === "assign_priority"
          ? ["high", "normal", "low"]
          : [];

  return (
    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-12 sm:items-center">
      <div className="sm:col-span-4">
        <Select
          items={METADATA_ITEMS}
          value={action.type}
          onValueChange={(v) => {
            if (v) {
              onChange({ type: v as SiftActionType, value: null });
            }
          }}
        >
          <SelectTrigger className="h-8 w-full text-xs" aria-label="Metadata action type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SIFT_METADATA_ACTIONS.map((type) => (
              <SelectItem key={type} value={type}>
                {SIFT_ACTION_LABELS[type]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="sm:col-span-7">
        {needsValue ? (
          <>
            <Input
              className="h-8 text-xs"
              list={suggestions.length > 0 ? listId : undefined}
              aria-label={`${SIFT_ACTION_LABELS[action.type]} value`}
              placeholder={VALUE_PLACEHOLDERS[action.type] ?? "Value..."}
              value={action.value ?? ""}
              onChange={(e) => onChange({ ...action, value: e.target.value })}
            />
            {suggestions.length > 0 && (
              <datalist id={listId}>
                {suggestions.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            )}
          </>
        ) : (
          <p className="px-1 text-[11px] text-muted-foreground">
            No value needed. Uncertain cards stay protected from this action.
          </p>
        )}
      </div>
      <div className="flex justify-end sm:col-span-1">
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          onClick={onRemove}
          aria-label="Remove metadata action"
          title="Remove action"
        >
          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
        </Button>
      </div>
    </div>
  );
}

export function RuleCard({
  rule,
  index,
  total,
  expanded,
  busy,
  dragging,
  onToggle,
  onChange,
  onDuplicate,
  onDelete,
  onMove,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  options,
}: RuleCardProps) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const errors = validateRuleDraft(rule);
  const rarityOptions = rarityOptionsForNodes(rule.conditions, options);
  const terminal = terminalActionOf(rule.actions);
  const metadata = metadataActionsOf(rule.actions);

  function setTerminal(type: SiftActionType | "") {
    onChange({ ...rule, actions: actionsWithTerminal(rule.actions, type) });
  }

  function updateMetadata(nextMeta: SiftAction[]) {
    onChange({
      ...rule,
      actions: terminal ? [{ ...terminal }, ...nextMeta] : nextMeta,
    });
  }

  function addMetadataAction() {
    const used = new Set(metadata.map((a) => a.type));
    const nextType =
      SIFT_METADATA_ACTIONS.find((t) => !used.has(t)) ?? "assign_location";
    updateMetadata([...metadata, { type: nextType, value: null }]);
  }

  return (
    <article
      aria-label={`Rule ${index + 1}: ${rule.name || "Untitled rule"}`}
      onDragOver={onDragOver}
      onDrop={(e) => {
        e.preventDefault();
        onDrop();
      }}
      className={`rounded-2xl border border-border/60 bg-card shadow-xs transition-all duration-200 ease-out hover:border-primary/25 hover:shadow-sm ${
        dragging ? "opacity-50 ring-2 ring-primary/40" : ""
      } ${!rule.is_active ? "bg-muted/20" : ""} ${
        errors.length > 0 ? "border-amber-500/60" : ""
      }`}
    >
      <div className="flex items-start gap-2 p-2.5 sm:items-center sm:px-3">
        <span
          draggable={!busy}
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", rule.id ?? String(index));
            onDragStart();
          }}
          onDragEnd={onDragEnd}
          role="button"
          tabIndex={-1}
          aria-label={`Drag rule ${rule.name || "Untitled"} to reorder`}
          title="Drag to reorder"
          className="mt-0.5 inline-flex cursor-grab items-center text-muted-foreground/70 active:cursor-grabbing sm:mt-0"
        >
          <GripVertical className="h-4 w-4" />
        </span>

        <span
          className="mt-0.5 inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md bg-muted px-1.5 font-mono text-[11px] font-semibold text-muted-foreground sm:mt-0"
          title={`Priority ${index + 1} (rules run in this order)`}
        >
          #{index + 1}
        </span>

        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={`${expanded ? "Collapse" : "Expand"} rule ${rule.name || "Untitled"}`}
          className="min-w-0 flex-1 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex items-center gap-1.5">
            {expanded ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
            )}
            <span
              className={`truncate text-sm font-medium ${
                !rule.is_active ? "text-muted-foreground line-through" : ""
              }`}
            >
              {rule.name || "Untitled rule"}
            </span>
            {errors.length > 0 && (
              <AlertTriangle
                className="h-3.5 w-3.5 shrink-0 text-amber-600"
                aria-label="Rule has validation issues"
              />
            )}
            {!rule.is_active && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                Disabled
              </span>
            )}
          </span>
          {!expanded && (
            <span className="mt-0.5 block truncate pl-5 text-[11px] text-muted-foreground">
              IF {describeRuleConditions(rule)} → THEN {describeRuleActions(rule)}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          <Switch
            checked={rule.is_active}
            onCheckedChange={(checked) => onChange({ ...rule, is_active: checked })}
            aria-label={`Enable rule ${rule.name || "Untitled"}`}
            className="mr-1"
          />
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={index === 0 || busy}
            onClick={() => onMove(-1)}
            aria-label={`Move ${rule.name || "rule"} up`}
            title="Move up (higher priority)"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={index === total - 1 || busy}
            onClick={() => onMove(1)}
            aria-label={`Move ${rule.name || "rule"} down`}
            title="Move down (lower priority)"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={busy}
            onClick={onDuplicate}
            aria-label={`Duplicate rule ${rule.name || "Untitled"}`}
            title="Duplicate rule"
          >
            <Copy className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={busy}
            onClick={() => setConfirmingDelete(true)}
            aria-label={`Delete rule ${rule.name || "Untitled"}`}
            title="Delete rule"
          >
            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
          </Button>
        </div>
      </div>

      {confirmingDelete && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-destructive/5 px-3 py-2 text-xs">
          <span>Delete &ldquo;{rule.name || "Untitled rule"}&rdquo;? It is removed when you save changes.</span>
          <span className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setConfirmingDelete(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="xs"
              variant="destructive"
              onClick={() => {
                setConfirmingDelete(false);
                onDelete();
              }}
            >
              Delete Rule
            </Button>
          </span>
        </div>
      )}

      {expanded && (
        <div className="space-y-3 border-t p-2.5 sm:p-3">
          <div className="grid gap-2 sm:grid-cols-12">
            <div className="space-y-1 sm:col-span-7">
              <Label htmlFor={`rule-name-${rule.id ?? index}`} className="text-[11px]">
                Rule Name
              </Label>
              <Input
                id={`rule-name-${rule.id ?? index}`}
                className="h-8 text-xs"
                placeholder="e.g. Keep Valuable Cards"
                value={rule.name}
                onChange={(e) => onChange({ ...rule, name: e.target.value })}
              />
            </div>
            <div className="space-y-1 sm:col-span-5">
              <Label htmlFor={`rule-desc-${rule.id ?? index}`} className="text-[11px]">
                Description (optional)
              </Label>
              <Input
                id={`rule-desc-${rule.id ?? index}`}
                className="h-8 text-xs"
                placeholder="Explain when this rule should apply..."
                value={rule.description ?? ""}
                onChange={(e) =>
                  onChange({ ...rule, description: e.target.value || null })
                }
              />
            </div>
          </div>

          {/* Conditions */}
          <div className="space-y-2 rounded-md border p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold">IF</span>
                <Select
                  items={{ AND: "Match ALL conditions", OR: "Match ANY condition" }}
                  value={rule.logic_operator}
                  onValueChange={(v) => {
                    if (v === "AND" || v === "OR") {
                      onChange({ ...rule, logic_operator: v });
                    }
                  }}
                >
                  <SelectTrigger
                    className="h-7 w-44 text-xs"
                    aria-label={`Logic for rule ${rule.name || "Untitled"}`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="AND">Match ALL conditions</SelectItem>
                    <SelectItem value="OR">Match ANY condition</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    onChange({
                      ...rule,
                      conditions: [...rule.conditions, newCondition()],
                    })
                  }
                >
                  <Plus className="mr-1 h-3 w-3" /> Add Condition
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    onChange({
                      ...rule,
                      conditions: [...rule.conditions, newConditionGroup()],
                    })
                  }
                >
                  <Plus className="mr-1 h-3 w-3" /> Add Group
                </Button>
              </div>
            </div>

            <ConditionBuilder
              conditions={rule.conditions}
              logic={rule.logic_operator}
              options={options}
              rarityOptions={rarityOptions}
              onChange={(conditions: SiftConditionNode[]) =>
                onChange({ ...rule, conditions })
              }
            />
            <p className="text-[10px] text-muted-foreground">
              Values come from your card catalog. Missing market prices never
              match value conditions.
            </p>
          </div>

          {/* Actions */}
          <div className="space-y-2 rounded-md border p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold">THEN</span>
              <span className="text-[10px] text-muted-foreground">
                Terminal outcome decides Keep / Review / Bulk. Metadata actions
                add labels and accumulate from matching rules.
              </span>
            </div>

            <div className="grid gap-2 sm:grid-cols-12 sm:items-center">
              <div className="sm:col-span-4">
                <Label className="text-[11px]">Terminal Outcome</Label>
                <Select
                  items={TERMINAL_ITEMS}
                  value={terminal?.type ?? "none"}
                  onValueChange={(v) => {
                    if (v) setTerminal(v === "none" ? "" : (v as SiftActionType));
                  }}
                >
                  <SelectTrigger
                    className="mt-1 h-8 w-full text-xs"
                    aria-label="Terminal outcome"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(TERMINAL_ITEMS).map(([k, label]) => (
                      <SelectItem key={k} value={k}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-8 sm:pt-4">
                <p className="text-[11px] text-muted-foreground">
                  {terminal?.type === "mark_as_bulk"
                    ? "Bulk is blocked for uncertain or low-confidence cards."
                    : terminal
                      ? `First matching rule with this outcome wins. ${SIFT_ACTION_LABELS[terminal.type]}.`
                      : "No terminal outcome: the first action below acts as the outcome for backward compatibility."}
                </p>
              </div>
            </div>

            <div className="space-y-1.5 rounded-md bg-muted/20 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-muted-foreground">
                  Metadata Actions (optional, accumulate from matching rules)
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={addMetadataAction}
                  disabled={metadata.length >= 4}
                >
                  <Plus className="mr-1 h-3 w-3" /> Add Action
                </Button>
              </div>
              {metadata.length === 0 ? (
                <p className="px-1 text-[11px] text-muted-foreground">
                  No metadata actions. Add one to assign a location, category,
                  priority, or exclude from listing.
                </p>
              ) : (
                metadata.map((action, idx) => (
                  <MetadataActionRow
                    key={`${action.type}-${idx}`}
                    action={action}
                    options={options}
                    onChange={(next) =>
                      updateMetadata(
                        metadata.map((a, i) => (i === idx ? next : a))
                      )
                    }
                    onRemove={() =>
                      updateMetadata(metadata.filter((_, i) => i !== idx))
                    }
                  />
                ))
              )}
            </div>
          </div>

          {errors.length > 0 && (
            <div
              role="alert"
              className="space-y-0.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-200"
            >
              {errors.map((err, i) => (
                <p key={i}>{err}</p>
              ))}
            </div>
          )}

          <p className="text-[10px] text-muted-foreground">
            Priority is #{index + 1}, set by rule order. Use the drag handle or
            arrow buttons to reorder. Save Changes stores order, conditions, and
            actions together.
          </p>
        </div>
      )}
    </article>
  );
}

/** Used by the "Add Rule" toolbar action. */
export function createBlankRule(): SiftRuleDraft {
  return createDefaultRuleDraft();
}
