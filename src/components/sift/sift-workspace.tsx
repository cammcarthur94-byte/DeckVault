"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  GripVertical,
  Loader2,
  Pencil,
  Play,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import { SIFT_RULE_TEMPLATES, type SiftRuleTemplate } from "@/lib/sift/templates";
import {
  SIFT_ACTION_LABELS,
  SIFT_FIELD_LABELS,
  type SiftActionType,
  type SiftConflict,
  type SiftEvaluationResult,
  type SiftRuleRecord,
  type SiftSummary,
  type SiftTargetCard,
} from "@/lib/sift/types";
import { RuleEditorDialog } from "@/components/sift/rule-editor-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import { MetricCard } from "@/components/shared/metric-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

interface SessionSummaryOption {
  id: string;
  name: string;
  total_items: number;
}

interface SiftWorkspaceProps {
  initialRules: SiftRuleRecord[];
  initialConflicts: SiftConflict[];
  sessions: SessionSummaryOption[];
  businessName: string;
}

interface EnrichedEvalRow {
  card: SiftTargetCard;
  evaluation: SiftEvaluationResult;
}

export function SiftWorkspace({
  initialRules,
  initialConflicts,
  sessions,
  businessName,
}: SiftWorkspaceProps) {
  const [rules, setRules] = useState<SiftRuleRecord[]>(initialRules);
  const [conflicts, setConflicts] = useState<SiftConflict[]>(initialConflicts);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<SiftRuleRecord | null>(null);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [draggingRuleId, setDraggingRuleId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [selectedSessionId, setSelectedSessionId] = useState<string>(
    sessions[0]?.id ?? ""
  );
  const [evaluating, setEvaluating] = useState(false);
  const [evalRows, setEvalRows] = useState<EnrichedEvalRow[]>([]);
  const [summary, setSummary] = useState<SiftSummary | null>(null);

  const orderedRules = useMemo(
    () =>
      [...rules].sort(
        (a, b) =>
          a.priority - b.priority ||
          String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
      ),
    [rules]
  );
  const activeRulesCount = orderedRules.filter((r) => r.is_active).length;

  const sessionItems = useMemo(
    () =>
      Object.fromEntries(
        sessions.map((s) => [s.id, `${s.name} (${s.total_items} scans)`])
      ),
    [sessions]
  );

  async function refreshRules() {
    const res = await fetch("/api/sift/rules");
    if (res.ok) {
      const json = await res.json();
      setRules(json.rules ?? []);
      setConflicts(json.conflicts ?? []);
    }
  }

  async function handleAddTemplate(template: SiftRuleTemplate) {
    setError(null);
    setBusyMessage(`Adding template "${template.name}"...`);
    try {
      const res = await fetch("/api/sift/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: template.name,
          description: template.description,
          is_active: true,
          is_template: false,
          priority: template.priority,
          logic_operator: template.logic_operator,
          conditions: template.conditions,
          actions: template.actions,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not add template.");
        return;
      }
      await refreshRules();
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleToggleActive(rule: SiftRuleRecord) {
    setError(null);
    const res = await fetch(`/api/sift/rules/${rule.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: !rule.is_active }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "Could not update rule.");
      return;
    }
    await refreshRules();
  }

  async function handleDeleteRule(ruleId: string) {
    setError(null);
    const res = await fetch(`/api/sift/rules/${ruleId}`, { method: "DELETE" });
    if (res.ok) {
      await refreshRules();
    } else {
      const json = await res.json().catch(() => ({}));
      setError(json.error || "Could not delete rule.");
    }
  }

  async function applyRuleOrder(nextOrder: SiftRuleRecord[]) {
    const renumbered = nextOrder.map((rule, index) => ({
      ...rule,
      priority: (index + 1) * 10,
    }));
    const changed = renumbered.filter((rule) => {
      const original = rules.find((r) => r.id === rule.id);
      return original && original.priority !== rule.priority;
    });
    if (changed.length === 0) {
      setDraggingRuleId(null);
      return;
    }
    setReordering(true);
    setError(null);
    try {
      const responses = await Promise.all(
        changed.map((rule) =>
          fetch(`/api/sift/rules/${rule.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ priority: rule.priority }),
          })
        )
      );
      const failed = responses.find((res) => !res.ok);
      if (failed) {
        const json = await failed.json().catch(() => ({}));
        setError(json.error || "Could not reorder rules.");
      }
      await refreshRules();
    } finally {
      setReordering(false);
      setDraggingRuleId(null);
    }
  }

  function handleMoveRule(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= orderedRules.length) return;
    const next = [...orderedRules];
    [next[index], next[target]] = [next[target], next[index]];
    void applyRuleOrder(next);
  }

  function handleDropOnRule(targetRuleId: string) {
    if (!draggingRuleId || draggingRuleId === targetRuleId) {
      setDraggingRuleId(null);
      return;
    }
    const fromIndex = orderedRules.findIndex((r) => r.id === draggingRuleId);
    const toIndex = orderedRules.findIndex((r) => r.id === targetRuleId);
    if (fromIndex < 0 || toIndex < 0) {
      setDraggingRuleId(null);
      return;
    }
    const next = [...orderedRules];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    void applyRuleOrder(next);
  }

  async function handleEvaluateSession() {
    if (!selectedSessionId) return;
    setEvaluating(true);
    setError(null);
    try {
      const res = await fetch("/api/sift/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: selectedSessionId }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to evaluate scanning session.");
        return;
      }
      setEvalRows(json.results ?? []);
      setSummary(json.summary ?? null);
    } finally {
      setEvaluating(false);
    }
  }

  async function handleManualOverride(
    scanItemId: string,
    overrideAction: SiftActionType
  ) {
    setError(null);
    const res = await fetch("/api/sift/evaluate", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scanItemId, overrideAction }),
    });
    if (!res.ok) {
      const json = await res.json();
      setError(json.error || "Failed to save manual override.");
      return;
    }
    await handleEvaluateSession();
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Scan & Sift"
        description={`${businessName} · Organize digital scan results with priority-ordered AND/OR rules and manual override controls.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Scan & Sift" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-9"
              nativeButton={false}
              render={<Link href="/listings/studio" />}
            >
              <Sparkles className="mr-1.5 h-3.5 w-3.5" />
              Listing Studio
            </Button>
            <Button
              size="sm"
              className="h-9"
              onClick={() => {
                setEditingRule(null);
                setEditorOpen(true);
              }}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Create Rule
            </Button>
          </div>
        }
      />

      {/* Top metrics */}
      <section aria-label="Sifting activity metrics" className="grid gap-3 grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Active Rules"
          value={`${activeRulesCount}`}
          subtext={`${orderedRules.length} configured · ${orderedRules.length - activeRulesCount} paused`}
          icon={<Sparkles className="h-4 w-4" />}
          tone="accent"
        />
        <MetricCard
          label="Cards Sifted"
          value={summary ? summary.totalEvaluated.toLocaleString() : "—"}
          subtext={summary ? "Latest evaluation run" : "Run the evaluator to measure"}
          icon={<Play className="h-4 w-4" />}
        />
        <MetricCard
          label="Cards Kept"
          value={summary ? summary.byAction.keep.toLocaleString() : "—"}
          subtext={summary ? "Outcome: Keep" : "Run the evaluator to measure"}
          icon={<CheckCircle2 className="h-4 w-4" />}
          tone={summary && summary.byAction.keep > 0 ? "success" : "default"}
        />
        <MetricCard
          label="Cards Flagged"
          value={summary ? summary.byAction.flag_for_review.toLocaleString() : "—"}
          subtext={
            summary
              ? `${summary.safeguardedCount} safeguarded from bulk`
              : "Run the evaluator to measure"
          }
          icon={<AlertTriangle className="h-4 w-4" />}
          tone={summary && summary.byAction.flag_for_review > 0 ? "warning" : "default"}
        />
      </section>

      <Alert className="[&>svg]:top-3">
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle className="text-xs font-semibold">
          Digital Sifting &amp; Uncertainty Safeguard
        </AlertTitle>
        <AlertDescription className="text-xs">
          Sifting organizes digital scan results into actionable buckets (physical
          card sorting requires compatible sorting hardware). Cards with uncertain
          identity or low recognition confidence are{" "}
          <strong>never automatically marked as bulk or discarded</strong> — they
          are always routed to Manual Review.
        </AlertDescription>
      </Alert>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}

      {conflicts.length > 0 && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Rule Conflicts Detected ({conflicts.length})</AlertTitle>
          <AlertDescription className="space-y-1 text-xs">
            {conflicts.map((c, i) => (
              <p key={i}>
                <strong>{c.ruleAName}</strong> vs <strong>{c.ruleBName}</strong>:{" "}
                {c.reason}
              </p>
            ))}
          </AlertDescription>
        </Alert>
      )}

      {/* Configured Rules */}
      <Card className="shadow-xs">
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <div>
            <CardTitle className="text-sm font-semibold">
              Configured Sift Rules ({orderedRules.length})
            </CardTitle>
            <CardDescription className="text-xs">
              Evaluated top-to-bottom by priority. First matching active rule
              applies. Drag rows or use the arrows to reorder.
            </CardDescription>
          </div>
          {reordering && (
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              Saving order...
            </span>
          )}
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-y bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th className="w-[128px] px-3 py-2 text-left font-medium">
                    Priority
                  </th>
                  <th className="px-3 py-2 text-left font-medium">Rule</th>
                  <th className="px-3 py-2 text-left font-medium">Conditions</th>
                  <th className="px-3 py-2 text-left font-medium">Action</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {orderedRules.length === 0 ? (
                  <TableEmptyRow
                    colSpan={6}
                    title="No sifting rules configured yet"
                    description="Add a template below or click Create Rule."
                  />
                ) : (
                  orderedRules.map((rule, index) => {
                    const primaryAction = rule.actions[0];
                    return (
                      <tr
                        key={rule.id}
                        draggable={!reordering}
                        onDragStart={(e) => {
                          setDraggingRuleId(rule.id);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", rule.id);
                        }}
                        onDragOver={(e) => {
                          if (draggingRuleId) e.preventDefault();
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          handleDropOnRule(rule.id);
                        }}
                        onDragEnd={() => setDraggingRuleId(null)}
                        className={`group transition-colors hover:bg-muted/30 ${
                          draggingRuleId === rule.id ? "opacity-50" : ""
                        }`}
                      >
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1">
                            <span
                              className="cursor-grab text-muted-foreground/70 active:cursor-grabbing"
                              title="Drag to reorder"
                              aria-hidden="true"
                            >
                              <GripVertical className="h-3.5 w-3.5" />
                            </span>
                            <span className="font-mono text-xs">#{rule.priority}</span>
                            <span className="ml-auto inline-flex items-center gap-0.5">
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                disabled={index === 0 || reordering}
                                onClick={() => handleMoveRule(index, -1)}
                                aria-label={`Move ${rule.name} up`}
                                title="Increase priority"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </Button>
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                disabled={index === orderedRules.length - 1 || reordering}
                                onClick={() => handleMoveRule(index, 1)}
                                aria-label={`Move ${rule.name} down`}
                                title="Decrease priority"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </Button>
                            </span>
                          </div>
                        </td>
                        <td className="max-w-[240px] px-3 py-2.5">
                          <p className="truncate text-xs font-medium">{rule.name}</p>
                          {rule.description && (
                            <p className="truncate text-[11px] text-muted-foreground">
                              {rule.description}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-xs">
                          <div className="flex flex-wrap items-center gap-1">
                            {rule.conditions.map((c, idx) => (
                              <span key={idx} className="inline-flex items-center gap-1">
                                {idx > 0 && (
                                  <Badge variant="secondary" className="px-1 text-[10px]">
                                    {rule.logic_operator}
                                  </Badge>
                                )}
                                <Badge variant="outline" className="text-[10px] font-normal">
                                  {SIFT_FIELD_LABELS[c.field] ?? c.field} {c.operator}{" "}
                                  {String(c.value)}
                                </Badge>
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-xs">
                          {primaryAction && (
                            <Badge variant="secondary" className="text-[11px] font-normal">
                              {SIFT_ACTION_LABELS[primaryAction.type]}
                              {primaryAction.value ? `: ${primaryAction.value}` : ""}
                            </Badge>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            onClick={() => handleToggleActive(rule)}
                            className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            aria-pressed={rule.is_active}
                            aria-label={`${rule.is_active ? "Pause" : "Activate"} rule ${rule.name}`}
                          >
                            <StatusBadge status={rule.is_active ? "active" : "paused"} />
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              onClick={() => {
                                setEditingRule(rule);
                                setEditorOpen(true);
                              }}
                              aria-label={`Edit rule ${rule.name}`}
                              title="Edit rule"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              onClick={() => handleDeleteRule(rule.id)}
                              aria-label={`Delete rule ${rule.name}`}
                              title="Delete rule"
                            >
                              <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Collapsible templates */}
      <details className="group rounded-lg border bg-card shadow-xs">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-3 outline-none transition-colors hover:bg-muted/20 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            <div>
              <p className="text-sm font-semibold">Reusable Rule Templates</p>
              <p className="text-[11px] text-muted-foreground">
                One-click starter rules for common TCG shop workflows.
              </p>
            </div>
            <Badge variant="outline" className="ml-1 text-[10px]">
              {SIFT_RULE_TEMPLATES.length}
            </Badge>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-180" />
        </summary>
        <div className="border-t p-3">
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {SIFT_RULE_TEMPLATES.map((tpl) => (
              <div
                key={tpl.key}
                className="flex flex-col justify-between gap-2 rounded-md border p-2.5"
              >
                <div>
                  <p className="text-xs font-semibold">{tpl.name}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {tpl.description}
                  </p>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  className="self-start"
                  disabled={busyMessage !== null}
                  onClick={() => handleAddTemplate(tpl)}
                >
                  <Plus className="mr-1 h-3 w-3" />
                  Add Template
                </Button>
              </div>
            ))}
          </div>
        </div>
      </details>

      {/* Live evaluator */}
      <Card className="shadow-xs">
        <CardHeader className="space-y-2 pb-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-sm font-semibold">
                Live Session Sifting Evaluator
              </CardTitle>
              <CardDescription className="text-xs">
                Run your active rules against a scanning session and override
                individual outcomes if needed.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                items={sessionItems}
                value={selectedSessionId}
                onValueChange={(v) => {
                  if (v) setSelectedSessionId(v);
                }}
              >
                <SelectTrigger className="h-8 w-full text-xs sm:w-60">
                  <SelectValue placeholder="Select scanning session..." />
                </SelectTrigger>
                <SelectContent>
                  {sessions.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name} ({s.total_items} scans)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                size="sm"
                className="h-8 text-xs"
                disabled={!selectedSessionId || evaluating || reordering}
                onClick={handleEvaluateSession}
              >
                {evaluating ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="mr-1.5 h-3.5 w-3.5" />
                )}
                Run Sift Rules
              </Button>
            </div>
          </div>

          {summary && (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
              <Badge variant="secondary" className="font-normal">
                Evaluated: {summary.totalEvaluated}
              </Badge>
              <Badge variant="secondary" className="font-normal">
                Keep: {summary.byAction.keep}
              </Badge>
              <Badge variant="secondary" className="font-normal">
                Bulk: {summary.byAction.mark_as_bulk}
              </Badge>
              <Badge variant="secondary" className="font-normal">
                Flagged: {summary.byAction.flag_for_review}
              </Badge>
              <Badge variant="outline" className="font-normal">
                Safeguarded: {summary.safeguardedCount}
              </Badge>
              <Badge variant="outline" className="font-normal">
                Overridden: {summary.overriddenCount}
              </Badge>
            </div>
          )}
        </CardHeader>

        {evalRows.length > 0 ? (
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-sm">
                <thead className="border-y bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Card</th>
                    <th className="px-3 py-2 text-left font-medium">Market Value</th>
                    <th className="px-3 py-2 text-left font-medium">Matched Rule</th>
                    <th className="px-3 py-2 text-left font-medium">Outcome</th>
                    <th className="px-3 py-2 text-right font-medium">Manual Override</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {evalRows.map(({ card, evaluation }) => (
                    <tr key={card.scanItemId} className="hover:bg-muted/30">
                      <td className="px-3 py-2.5 text-xs">
                        <p className="font-medium">
                          {card.cardName || "Unidentified Card"}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {card.setName || card.gameSlug || "—"}
                          {card.rarity ? ` · ${card.rarity}` : ""}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-xs tabular-nums">
                        {card.marketValue !== null
                          ? `$${card.marketValue.toFixed(2)}`
                          : "Price Unavailable"}
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        <p>{evaluation.matchedRuleName || "Default"}</p>
                        {evaluation.safeguardReason && (
                          <p className="text-[11px] text-amber-700 dark:text-amber-300">
                            {evaluation.safeguardReason}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        <Badge
                          variant={evaluation.safeguardTriggered ? "destructive" : "secondary"}
                          className="text-[11px] font-normal"
                        >
                          {SIFT_ACTION_LABELS[evaluation.outcomeAction]}
                          {evaluation.actionValue ? `: ${evaluation.actionValue}` : ""}
                        </Badge>
                        {evaluation.isOverridden && (
                          <span className="ml-1.5 inline-flex items-center text-[10px] text-muted-foreground">
                            <CheckCircle2 className="mr-0.5 h-3 w-3" />
                            Overridden
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Select
                          items={SIFT_ACTION_LABELS}
                          value={evaluation.outcomeAction}
                          onValueChange={(v) => {
                            if (v)
                              handleManualOverride(card.scanItemId, v as SiftActionType);
                          }}
                        >
                          <SelectTrigger className="ml-auto h-7 w-40 text-xs">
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
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        ) : (
          <CardContent className="pt-0">
            <p className="rounded-md border border-dashed bg-muted/20 px-3 py-6 text-center text-xs text-muted-foreground">
              {sessions.length === 0
                ? "No scanning sessions available yet. Scan cards first, then run Sift rules on the session."
                : "Select a session and run the rules to preview per-card outcomes and apply manual overrides."}
            </p>
          </CardContent>
        )}
      </Card>

      <RuleEditorDialog
        key={editingRule?.id ?? (editorOpen ? "new" : "closed")}
        open={editorOpen}
        onOpenChange={setEditorOpen}
        editingRule={editingRule}
        onSaved={refreshRules}
      />
    </div>
  );
}
