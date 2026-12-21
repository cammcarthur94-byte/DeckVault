"use client";

import { useState } from "react";
import { Eye, Loader2, Plus, ShieldAlert, Trash2 } from "lucide-react";
import {
  SIFT_ACTION_LABELS,
  SIFT_FIELD_LABELS,
  type SiftActionType,
  type SiftCondition,
  type SiftConditionField,
  type SiftOperator,
  type SiftRuleRecord,
  type SiftTargetCard,
} from "@/lib/sift/types";
import {
  evaluateRuleMatches,
  isCardUncertain,
} from "@/lib/sift/engine";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface RuleEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingRule: SiftRuleRecord | null;
  onSaved: () => void;
}

const OPERATORS: Array<{ value: SiftOperator; label: string }> = [
  { value: "gte", label: ">=" },
  { value: "gt", label: ">" },
  { value: "lte", label: "<=" },
  { value: "lt", label: "<" },
  { value: "eq", label: "equals" },
  { value: "neq", label: "not equals" },
  { value: "contains", label: "contains" },
];

const ACTIONS_WITH_VALUE = new Set<SiftActionType>([
  "assign_location",
  "assign_category",
  "assign_priority",
]);

const DESTRUCTIVE_ACTIONS = new Set<SiftActionType>([
  "mark_as_bulk",
  "exclude_from_listing",
]);

const LOGIC_ITEMS: Record<"AND" | "OR", string> = {
  AND: "Match ALL (AND)",
  OR: "Match ANY (OR)",
};

const OPERATOR_ITEMS: Record<string, string> = Object.fromEntries(
  OPERATORS.map((op) => [op.value, op.label])
);

export function RuleEditorDialog({
  open,
  onOpenChange,
  editingRule,
  onSaved,
}: RuleEditorDialogProps) {
  const [name, setName] = useState(editingRule?.name ?? "");
  const [description, setDescription] = useState(editingRule?.description ?? "");
  const [priority, setPriority] = useState(String(editingRule?.priority ?? 50));
  const [logic, setLogic] = useState<"AND" | "OR">(
    editingRule?.logic_operator ?? "AND"
  );
  const [conditions, setConditions] = useState<SiftCondition[]>(
    editingRule?.conditions?.length
      ? editingRule.conditions
      : [{ field: "market_value", operator: "gte", value: 5 }]
  );
  const [actionType, setActionType] = useState<SiftActionType>(
    editingRule?.actions?.[0]?.type ?? "keep"
  );
  const [actionValue, setActionValue] = useState(
    editingRule?.actions?.[0]?.value ?? ""
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sampleValue, setSampleValue] = useState("10");
  const [sampleConfidence, setSampleConfidence] = useState("0.9");
  const [sampleRarity, setSampleRarity] = useState("Rare Holo");
  const [sampleFinish, setSampleFinish] = useState("Holo");

  function addCondition() {
    setConditions((prev) => [
      ...prev,
      { field: "rarity", operator: "contains", value: "" },
    ]);
  }

  function removeCondition(idx: number) {
    setConditions((prev) => prev.filter((_, i) => i !== idx));
  }

  function updateCondition(idx: number, patch: Partial<SiftCondition>) {
    setConditions((prev) =>
      prev.map((c, i) => (i === idx ? { ...c, ...patch } : c))
    );
  }

  function normalizeConditions(): SiftCondition[] {
    return conditions.map((c) => {
      if (c.field === "market_value" || c.field === "confidence") {
        return { ...c, value: Number(c.value) };
      }
      if (c.field === "is_holo_or_reverse") {
        return {
          ...c,
          value: String(c.value).toLowerCase() === "true",
        };
      }
      return { ...c, value: String(c.value).trim() };
    });
  }

  const previewRule: SiftRuleRecord = {
    id: "preview",
    name: name.trim() || "Untitled rule",
    description: description.trim() || null,
    is_active: true,
    is_template: false,
    priority: Math.max(1, Number(priority) || 50),
    logic_operator: logic,
    conditions: normalizeConditions(),
    actions: [
      {
        type: actionType,
        value: ACTIONS_WITH_VALUE.has(actionType)
          ? actionValue.trim() || null
          : null,
      },
    ],
  };
  const sampleCard: SiftTargetCard = {
    scanItemId: "preview",
    status: "matched",
    matchedCatalogId: "preview-catalog",
    cardName: "Sample Card",
    gameSlug: null,
    setName: null,
    rarity: sampleRarity.trim() || null,
    language: null,
    finish: sampleFinish.trim() || null,
    condition: null,
    edition: null,
    marketValue: sampleValue.trim() === "" ? null : Number(sampleValue),
    confidenceScore:
      sampleConfidence.trim() === "" ? null : Number(sampleConfidence),
  };
  const previewMatches = evaluateRuleMatches(sampleCard, previewRule);
  const previewUncertain = isCardUncertain(sampleCard);
  const previewSafeguard =
    previewMatches && previewUncertain && DESTRUCTIVE_ACTIONS.has(actionType);
  const previewOutcome: SiftActionType = previewMatches
    ? previewSafeguard
      ? "flag_for_review"
      : actionType
    : previewUncertain
      ? "flag_for_review"
      : "keep";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);

    const payload = {
      name: previewRule.name,
      description: previewRule.description,
      is_active: editingRule?.is_active ?? true,
      priority: previewRule.priority,
      logic_operator: previewRule.logic_operator,
      conditions: previewRule.conditions,
      actions: previewRule.actions,
    };

    try {
      const url = editingRule
        ? `/api/sift/rules/${editingRule.id}`
        : "/api/sift/rules";
      const method = editingRule ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not save rule.");
        return;
      }
      onSaved();
      onOpenChange(false);
    } catch {
      setError("Network error while saving rule.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editingRule ? "Edit Sift Rule" : "Create Sift Rule"}
          </DialogTitle>
          <DialogDescription>
            Rules execute in ascending priority order (lower number runs first).
            Uncertain scans are always protected from automatic bulk assignment.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-12">
            <div className="sm:col-span-8 space-y-1.5">
              <Label htmlFor="rule-name">Rule Name</Label>
              <Input
                id="rule-name"
                required
                placeholder="e.g. High-Value Foil Keep"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="sm:col-span-4 space-y-1.5">
              <Label htmlFor="rule-priority">Priority (1 = highest)</Label>
              <Input
                id="rule-priority"
                type="number"
                min={1}
                max={9999}
                required
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rule-desc">Description (optional)</Label>
            <Input
              id="rule-desc"
              placeholder="Explain when this rule should apply..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          {/* Conditions */}
          <div className="space-y-2.5 rounded-md border p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold">IF Conditions</span>
                <Select
                  items={LOGIC_ITEMS}
                  value={logic}
                  onValueChange={(v) => {
                    if (v === "AND" || v === "OR") setLogic(v);
                  }}
                >
                  <SelectTrigger className="h-7 w-36 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="AND">Match ALL (AND)</SelectItem>
                    <SelectItem value="OR">Match ANY (OR)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={addCondition}
              >
                <Plus className="mr-1 h-3 w-3" /> Add Condition
              </Button>
            </div>

            <div className="space-y-2">
              {conditions.map((cond, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-12 items-center">
                  <div className="sm:col-span-4">
                    <Select
                      items={SIFT_FIELD_LABELS}
                      value={cond.field}
                      onValueChange={(v) => {
                        if (v)
                          updateCondition(idx, {
                            field: v as SiftConditionField,
                          });
                      }}
                    >
                      <SelectTrigger className="h-8 text-xs w-full">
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
                      items={OPERATOR_ITEMS}
                      value={cond.operator}
                      onValueChange={(v) => {
                        if (v)
                          updateCondition(idx, {
                            operator: v as SiftOperator,
                          });
                      }}
                    >
                      <SelectTrigger className="h-8 text-xs w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {OPERATORS.map((op) => (
                          <SelectItem key={op.value} value={op.value}>
                            {op.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="sm:col-span-4">
                    <Input
                      className="h-8 text-xs"
                      required
                      placeholder={
                        cond.field === "market_value"
                          ? "e.g. 5.00"
                          : cond.field === "confidence"
                            ? "e.g. 0.75"
                            : cond.field === "is_holo_or_reverse"
                              ? "true or false"
                              : "Value..."
                      }
                      value={String(cond.value)}
                      onChange={(e) =>
                        updateCondition(idx, { value: e.target.value })
                      }
                    />
                  </div>

                  <div className="sm:col-span-1 flex justify-end">
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      disabled={conditions.length <= 1}
                      onClick={() => removeCondition(idx)}
                      aria-label="Remove condition"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Action */}
          <div className="grid gap-3 sm:grid-cols-12 rounded-md border p-3">
            <div className="sm:col-span-6 space-y-1.5">
              <Label className="text-xs">THEN Outcome Action</Label>
              <Select
                items={SIFT_ACTION_LABELS}
                value={actionType}
                onValueChange={(v) => {
                  if (v) setActionType(v as SiftActionType);
                }}
              >
                <SelectTrigger className="h-8 text-xs w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(SIFT_ACTION_LABELS).map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {ACTIONS_WITH_VALUE.has(actionType) && (
              <div className="sm:col-span-6 space-y-1.5">
                <Label className="text-xs">Target Value</Label>
                <Input
                  className="h-8 text-xs"
                  placeholder={
                    actionType === "assign_priority"
                      ? "e.g. high, medium"
                      : actionType === "assign_location"
                        ? "e.g. Shelf A / Box 1"
                        : "e.g. Singles, Graded"
                  }
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                />
              </div>
            )}
          </div>

          {/* Live preview + quick test */}
          <div className="space-y-2.5 rounded-md border bg-muted/20 p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <Eye className="h-3.5 w-3.5 text-primary" />
              Rule Preview &amp; Quick Test
            </div>
            <p className="text-[11px] text-muted-foreground">
              IF{" "}
              {previewRule.conditions.map((c) => {
                const valueLabel = String(c.value);
                return `(${SIFT_FIELD_LABELS[c.field] ?? c.field} ${c.operator} ${valueLabel})`;
              }).join(` ${logic} `) || "(no conditions)"}{" "}
              THEN <strong>{SIFT_ACTION_LABELS[actionType]}</strong>
              {ACTIONS_WITH_VALUE.has(actionType) && actionValue.trim()
                ? `: ${actionValue.trim()}`
                : ""}
              .
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="space-y-1">
                <Label htmlFor="sample-value" className="text-[10px]">
                  Sample value ($)
                </Label>
                <Input
                  id="sample-value"
                  type="number"
                  step="0.01"
                  className="h-7 text-xs"
                  value={sampleValue}
                  onChange={(e) => setSampleValue(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="sample-confidence" className="text-[10px]">
                  Sample confidence (0-1)
                </Label>
                <Input
                  id="sample-confidence"
                  type="number"
                  min={0}
                  max={1}
                  step="0.01"
                  className="h-7 text-xs"
                  value={sampleConfidence}
                  onChange={(e) => setSampleConfidence(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="sample-rarity" className="text-[10px]">
                  Sample rarity
                </Label>
                <Input
                  id="sample-rarity"
                  className="h-7 text-xs"
                  value={sampleRarity}
                  onChange={(e) => setSampleRarity(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="sample-finish" className="text-[10px]">
                  Sample finish
                </Label>
                <Input
                  id="sample-finish"
                  className="h-7 text-xs"
                  value={sampleFinish}
                  onChange={(e) => setSampleFinish(e.target.value)}
                />
              </div>
            </div>
            <div className="rounded-md border bg-background px-2.5 py-2 text-[11px]">
              {previewMatches ? (
                <p>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                    Sample matches.
                  </span>{" "}
                  Outcome: <strong>{SIFT_ACTION_LABELS[previewOutcome]}</strong>
                  {ACTIONS_WITH_VALUE.has(previewOutcome) && actionValue.trim()
                    ? `: ${actionValue.trim()}`
                    : ""}
                  .
                  {previewSafeguard && (
                    <span className="text-amber-700 dark:text-amber-300">
                      {" "}
                      Safeguard blocks bulk/exclude because confidence is below 0.70 or identity is uncertain.
                    </span>
                  )}
                </p>
              ) : (
                <p className="text-muted-foreground">
                  Sample does not match. Default outcome for this sample:{" "}
                  <strong>{SIFT_ACTION_LABELS[previewOutcome]}</strong>.
                </p>
              )}
              <p className="mt-1 text-[10px] text-muted-foreground">
                Quick test uses value, confidence, rarity, and finish. Blank fields
                or other card fields are treated as unavailable. A full evaluation
                runs against real scan results below.
              </p>
            </div>
            {DESTRUCTIVE_ACTIONS.has(actionType) && (
              <p className="flex items-start gap-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Uncertain or low-confidence cards will always be routed to Flag for
                Review instead of {SIFT_ACTION_LABELS[actionType]}.
              </p>
            )}
          </div>

          {error && (
            <p className="text-xs font-medium text-destructive" role="alert">{error}</p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !name.trim()}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {editingRule ? "Save Changes" : "Create Rule"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
