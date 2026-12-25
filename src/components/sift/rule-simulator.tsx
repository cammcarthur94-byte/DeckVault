"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Loader2,
  ShieldAlert,
} from "lucide-react";
import type {
  SiftCatalogOptions,
  SiftRuleDraft,
  SiftSimulationResponse,
  SiftTargetCard,
} from "@/lib/sift/types";
import { SIFT_ACTION_LABELS } from "@/lib/sift/types";
import { isCardDataIncomplete, isCardUncertain } from "@/lib/sift/engine";
import { normalizeRuleForSave } from "@/lib/sift/builder";
import { formatCurrencyValue } from "@/lib/pricing/currency";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface SessionOption {
  id: string;
  name: string;
  total_items: number;
}

interface RuleSimulatorProps {
  rules: SiftRuleDraft[];
  ruleSetName: string;
  ruleSetEnabled: boolean;
  hasErrors: boolean;
  sessions: SessionOption[];
  options: SiftCatalogOptions;
  runSignal: number;
  currency?: string;
}

const SCOPE_ITEMS: Record<string, string> = {
  session: "Selected scan batch",
  all: "All scanned cards",
  sample: "Sample card",
};

function outcomeLabel(type: string): string {
  return SIFT_ACTION_LABELS[type as keyof typeof SIFT_ACTION_LABELS] ?? type;
}

export function RuleSimulator({
  rules,
  ruleSetName,
  ruleSetEnabled,
  hasErrors,
  sessions,
  options,
  runSignal,
  currency = "USD",
}: RuleSimulatorProps) {
  const [scope, setScope] = useState<"session" | "all" | "sample">(
    sessions.length > 0 ? "session" : "all"
  );
  const [sessionId, setSessionId] = useState(sessions[0]?.id ?? "");
  const [sample, setSample] = useState({
    cardName: "Pikachu",
    gameSlug: "pokemon",
    setName: "",
    rarity: "",
    finish: "",
    condition: "near_mint",
    marketValue: "10",
    confidenceScore: "0.9",
  });
  const [result, setResult] = useState<SiftSimulationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedCardId, setExpandedCardId] = useState<string | null>(null);
  const lastSignal = useRef(runSignal);
  const cardListId = useId();

  const sessionItems = Object.fromEntries(
    sessions.map((s) => [s.id, `${s.name} (${s.total_items} scans)`])
  );

  const runSimulation = useCallback(async () => {
    if (hasErrors) {
      setError("Fix rule validation errors before testing.");
      setResult(null);
      return;
    }
    if (rules.length === 0) {
      setResult(null);
      setError(null);
      return;
    }
    if (scope === "session" && !sessionId) {
      setError("Select a scan session to test.");
      setResult(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const payloadRules = rules.map((rule, index) => ({
        ...normalizeRuleForSave(rule),
        id: rule.id,
        priority: (index + 1) * 10,
      }));
      const res = await fetch("/api/sift/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rules: payloadRules,
          scope,
          sessionId: scope === "session" ? sessionId : undefined,
          sample:
            scope === "sample"
              ? {
                  status: "matched",
                  cardName: sample.cardName || null,
                  gameSlug: sample.gameSlug || null,
                  setName: sample.setName || null,
                  rarity: sample.rarity || null,
                  finish: sample.finish || null,
                  condition: sample.condition || null,
                  marketValue:
                    sample.marketValue.trim() === ""
                      ? null
                      : Number(sample.marketValue),
                  confidenceScore:
                    sample.confidenceScore.trim() === ""
                      ? null
                      : Number(sample.confidenceScore),
                }
              : undefined,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        setError(json?.error || "Could not run the rule test.");
        setResult(null);
        return;
      }
      setResult(json as SiftSimulationResponse);
    } catch {
      setError("Network error while testing rules.");
      setResult(null);
    } finally {
      setLoading(false);
    }
  }, [hasErrors, rules, scope, sessionId, sample]);

  useEffect(() => {
    const manual = runSignal !== lastSignal.current;
    lastSignal.current = runSignal;
    const timer = setTimeout(
      () => {
        void runSimulation();
      },
      manual ? 60 : 650
    );
    return () => clearTimeout(timer);
  }, [runSimulation, runSignal]);

  const conflictedRuleIds = new Set<string>();
  for (const c of result?.conflicts ?? []) {
    conflictedRuleIds.add(c.ruleAId);
    conflictedRuleIds.add(c.ruleBId);
  }

  const summaryCards: Array<{ label: string; value: string; tone?: string }> = result
    ? [
        { label: "Total cards", value: result.totalCards.toLocaleString() },
        { label: "Keep", value: result.summary.byAction.keep.toLocaleString() },
        {
          label: "Bulk",
          value: result.summary.byAction.mark_as_bulk.toLocaleString(),
        },
        {
          label: "Needs Review",
          value: result.summary.byAction.flag_for_review.toLocaleString(),
        },
        { label: "Unmatched", value: result.summary.unmatchedCount.toLocaleString() },
        { label: "Conflicts", value: result.conflicts.length.toLocaleString() },
        {
          label: "Safeguarded",
          value: result.summary.safeguardedCount.toLocaleString(),
        },
        { label: "Uncertain", value: result.uncertainCount.toLocaleString() },
        {
          label: "No price",
          value: result.missingPriceCount.toLocaleString(),
        },
        { label: "Missing data", value: result.missingDataCount.toLocaleString() },
      ]
    : [];

  function cardMissingData(card: SiftTargetCard): boolean {
    return isCardDataIncomplete(card);
  }

  return (
    <aside
      aria-label="Rule testing sidebar"
      className="space-y-3 rounded-2xl border border-border/60 bg-card p-4 shadow-xs lg:sticky lg:top-32 lg:max-h-[calc(100vh-9rem)] lg:overflow-y-auto"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <FlaskConical className="h-4 w-4 text-primary" />
            Live Rule Test
          </h3>
          <p className="text-[11px] text-muted-foreground">
            {ruleSetName}
            {ruleSetEnabled ? "" : " · set disabled"} · preview only
          </p>
        </div>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={loading || hasErrors || rules.length === 0}
          onClick={() => void runSimulation()}
        >
          {loading ? (
            <Loader2 className="mr-1 h-3 w-3 animate-spin" />
          ) : (
            <FlaskConical className="mr-1 h-3 w-3" />
          )}
          Test
        </Button>
      </div>

      <p className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-2 py-1.5 text-[10px] text-amber-800 dark:text-amber-200">
        <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
        Testing never changes inventory or scan records. Uncertain cards and
        unknown prices never become bulk or $0.
      </p>

      <div className="space-y-2">
        <div className="space-y-1">
          <Label className="text-[11px]">Test Against</Label>
          <Select
            items={SCOPE_ITEMS}
            value={scope}
            onValueChange={(v) => {
              if (v === "session" || v === "all" || v === "sample") setScope(v);
            }}
          >
            <SelectTrigger className="h-8 w-full text-xs" aria-label="Test scope">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(SCOPE_ITEMS).map(([k, label]) => (
                <SelectItem key={k} value={k}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {scope === "session" && (
          <div className="space-y-1">
            <Label className="text-[11px]">Scan Session</Label>
            {sessions.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                No scan sessions yet.
              </p>
            ) : (
              <Select
                items={sessionItems}
                value={sessionId}
                onValueChange={(v) => {
                  if (v) setSessionId(v);
                }}
              >
                <SelectTrigger className="h-8 w-full text-xs" aria-label="Simulation session">
                  <SelectValue placeholder="Select session..." />
                </SelectTrigger>
                <SelectContent>
                  {sessions.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name} ({s.total_items} scans)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        )}

        {scope === "sample" && (
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border p-2">
            <div className="col-span-2 space-y-1">
              <Label htmlFor={`${cardListId}-name`} className="text-[10px]">
                Card name
              </Label>
              <Input
                id={`${cardListId}-name`}
                className="h-7 text-xs"
                value={sample.cardName}
                list={`${cardListId}-names`}
                onChange={(e) => setSample({ ...sample, cardName: e.target.value })}
              />
              <datalist id={`${cardListId}-names`}>
                {options.cardNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${cardListId}-price`} className="text-[10px]">
                Market value ({currency})
              </Label>
              <Input
                id={`${cardListId}-price`}
                type="number"
                step="0.01"
                className="h-7 text-xs"
                value={sample.marketValue}
                placeholder="Blank = unknown"
                onChange={(e) =>
                  setSample({ ...sample, marketValue: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${cardListId}-confidence`} className="text-[10px]">
                Confidence (0-1)
              </Label>
              <Input
                id={`${cardListId}-confidence`}
                type="number"
                min={0}
                max={1}
                step="0.01"
                className="h-7 text-xs"
                value={sample.confidenceScore}
                onChange={(e) =>
                  setSample({ ...sample, confidenceScore: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${cardListId}-game`} className="text-[10px]">
                Game
              </Label>
              <Input
                id={`${cardListId}-game`}
                className="h-7 text-xs"
                list={`${cardListId}-games`}
                value={sample.gameSlug}
                onChange={(e) => setSample({ ...sample, gameSlug: e.target.value })}
              />
              <datalist id={`${cardListId}-games`}>
                {options.games.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </datalist>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${cardListId}-rarity`} className="text-[10px]">
                Rarity
              </Label>
              <Input
                id={`${cardListId}-rarity`}
                className="h-7 text-xs"
                list={`${cardListId}-rarities`}
                value={sample.rarity}
                onChange={(e) => setSample({ ...sample, rarity: e.target.value })}
              />
              <datalist id={`${cardListId}-rarities`}>
                {options.rarities.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${cardListId}-finish`} className="text-[10px]">
                Finish
              </Label>
              <Input
                id={`${cardListId}-finish`}
                className="h-7 text-xs"
                list={`${cardListId}-finishes`}
                value={sample.finish}
                onChange={(e) => setSample({ ...sample, finish: e.target.value })}
              />
              <datalist id={`${cardListId}-finishes`}>
                {options.finishes.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${cardListId}-set`} className="text-[10px]">
                Set
              </Label>
              <Input
                id={`${cardListId}-set`}
                className="h-7 text-xs"
                list={`${cardListId}-sets`}
                value={sample.setName}
                onChange={(e) => setSample({ ...sample, setName: e.target.value })}
              />
              <datalist id={`${cardListId}-sets`}>
                {options.sets.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
          </div>
        )}
      </div>

      {hasErrors && (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] break-words text-amber-800 dark:text-amber-200">
          Fix rule errors in the cards on the left to test the rule set.
        </p>
      )}

      {error && (
        <p className="rounded-xl border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] break-words text-destructive">
          {error}
        </p>
      )}

      {loading && !result && (
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> Running rules...
        </p>
      )}

      {result && (
        <>
          <div className="space-y-1">
            <p className="text-[11px] font-medium text-muted-foreground">
              {result.sourceLabel}
              {result.truncated ? " (first 1,000 cards)" : ""}
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {summaryCards.map((card) => (
                <div
                  key={card.label}
                  className="rounded-xl border bg-muted/20 px-2 py-1.5"
                >
                  <p className="text-[10px] leading-tight text-muted-foreground">
                    {card.label}
                  </p>
                  <p className="text-sm font-semibold tabular-nums">
                    {card.value}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {result.conflicts.length > 0 && (
            <div className="space-y-1 rounded-xl border border-destructive/40 bg-destructive/5 p-2">
              <p className="flex items-center gap-1 text-[11px] font-semibold text-destructive">
                <AlertTriangle className="h-3 w-3" />
                Rule conflicts ({result.conflicts.length})
              </p>
              {result.conflicts.map((c, i) => (
                <p key={i} className="text-[10px] leading-snug text-destructive/90">
                  <strong>{c.ruleAName}</strong> vs <strong>{c.ruleBName}</strong>:{" "}
                  {c.reason}
                </p>
              ))}
            </div>
          )}

          <div className="space-y-1">
            <p className="text-[11px] font-semibold">Rule Execution Preview</p>
            <div className="space-y-1">
              {result.perRule.map((stat) => (
                <div
                  key={stat.ruleId}
                  className={`flex items-center justify-between gap-2 rounded border px-2 py-1 text-[11px] ${
                    !stat.isActive ? "opacity-50" : ""
                  } ${
                    conflictedRuleIds.has(stat.ruleId)
                      ? "border-destructive/40 bg-destructive/5"
                      : ""
                  }`}
                >
                  <span className="min-w-0 truncate">
                    <span className="font-mono text-[10px] text-muted-foreground">
                      #{stat.priority}
                    </span>{" "}
                    {stat.ruleName}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {stat.isActive ? `${stat.matchedCount} match` : "Off"}
                  </span>
                </div>
              ))}
            </div>
            <p className="text-[10px] text-muted-foreground">
              Match counts show cards whose conditions fit each rule. Earlier
              rules can claim cards before later rules run.
            </p>
          </div>

          <div className="space-y-1">
            <p className="text-[11px] font-semibold">
              Card Outcomes ({result.results.length})
            </p>
            <div className="max-h-80 space-y-1 overflow-y-auto pr-1">
              {result.results.slice(0, 120).map(({ card, evaluation }) => {
                const open = expandedCardId === card.scanItemId;
                const uncertain = isCardUncertain(card);
                return (
                  <div
                    key={card.scanItemId}
                    className="rounded border bg-background"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedCardId(open ? null : card.scanItemId)
                      }
                      aria-expanded={open}
                      className="flex w-full items-start justify-between gap-2 px-2 py-1.5 text-left outline-none hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex min-w-0 items-start gap-1">
                        {open ? (
                          <ChevronDown className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronRight className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground" />
                        )}
                        <span className="min-w-0">
                          <span className="block truncate text-[11px] font-medium">
                            {card.cardName || "Unidentified card"}
                          </span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {card.marketValue !== null
                              ? formatCurrencyValue(card.marketValue, currency)
                              : "Price unavailable"}
                            {card.setName ? ` · ${card.setName}` : ""}
                            {card.rarity ? ` · ${card.rarity}` : ""}
                          </span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {evaluation.isOverridden
                              ? "Manual override"
                              : evaluation.matchedRuleName
                                ? `Rule: ${evaluation.matchedRuleName}`
                                : "Default outcome (no rule matched)"}
                          </span>
                        </span>
                      </span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          evaluation.safeguardTriggered
                            ? "bg-amber-500/15 text-amber-800 dark:text-amber-200"
                            : "bg-secondary text-secondary-foreground"
                        }`}
                      >
                        {outcomeLabel(evaluation.outcomeAction)}
                      </span>
                    </button>
                    {open && (
                      <div className="space-y-1 border-t bg-muted/20 px-2 py-1.5 text-[10px]">
                        {evaluation.safeguardReason && (
                          <p className="text-amber-800 dark:text-amber-200">
                            Safeguard: {evaluation.safeguardReason}
                          </p>
                        )}
                        {uncertain && !evaluation.safeguardReason && (
                          <p className="text-amber-800 dark:text-amber-200">
                            Uncertain identification routes to manual review.
                          </p>
                        )}
                        {cardMissingData(card) && (
                          <p className="text-amber-800 dark:text-amber-200">
                            Incomplete card data
                            {card.marketValue === null ? " · price unavailable" : ""}
                            {!card.rarity ? " · rarity missing" : ""}
                            {!card.finish ? " · finish missing" : ""}.
                          </p>
                        )}
                        {(evaluation.matchedRules ?? []).length > 0 ? (
                          <div className="space-y-0.5">
                            {evaluation.matchedRules!.map((m) => (
                              <div
                                key={m.ruleId}
                                className="flex flex-wrap items-center gap-1"
                              >
                                <span className="font-mono text-muted-foreground">
                                  #{m.priority}
                                </span>
                                <span className="font-medium">{m.ruleName}</span>
                                <span className="text-muted-foreground">
                                  {m.actions
                                    .map(
                                      (a) =>
                                        `${outcomeLabel(a.type)}${a.value ? `: ${a.value}` : ""}`
                                    )
                                    .join(", ")}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-muted-foreground">
                            No rule matched this card.
                          </p>
                        )}
                        {(evaluation.accumulatedActions ?? []).length > 0 && (
                          <p className="text-muted-foreground">
                            Metadata:{" "}
                            {evaluation
                              .accumulatedActions!.map(
                                (a) =>
                                  `${outcomeLabel(a.type)}${a.value ? `: ${a.value}` : ""}`
                              )
                              .join(" · ")}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              {result.results.length > 120 && (
                <p className="text-[10px] text-muted-foreground">
                  Showing first 120 of {result.results.length} cards. Pick a scan
                  batch or sample card to narrow the test.
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
