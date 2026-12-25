"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Loader2, RefreshCw } from "lucide-react";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import {
  REPRICING_STRATEGIES,
  REPRICING_STRATEGY_LABELS,
  type RepricingRecommendation,
  type RepricingRuleRecord,
  type RepricingStrategy,
} from "@/lib/repricing/engine";
import type { MarketplacePricingSummary } from "@/lib/repricing/marketplace-pricing";
import type { RuleBuilderPrefill } from "@/components/repricing/marketplace-pricing-rules";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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

export interface ConnectionOption {
  id: string;
  provider: string;
  label: string;
  status: string;
}

interface RuleDraftForm {
  name: string;
  is_active: boolean;
  mode: "manual" | "automatic";
  strategy: RepricingStrategy;
  priority: string;
  marketplace: string;
  connection_id: string;
  adjustment_value: string;
  min_price: string;
  max_price: string;
  min_profit_margin: string;
  max_percent_change: string;
  stale_price_hours: string;
  game_slug: string;
  set_name: string;
  rarity: string;
  finish: string;
  condition: string;
  language: string;
  min_market_value: string;
  max_market_value: string;
  min_quantity: string;
  max_quantity: string;
  min_age_days: string;
  max_age_days: string;
  listing_status: string;
  price_source: string;
  fixed_price: string;
  target_margin_pct: string;
  inventory_threshold: string;
  inventory_discount_pct: string;
  age_step_days: string;
  age_markdown_pct: string;
  min_confidence: string;
  auto_approval_threshold_pct: string;
  frequency_minutes: string;
}

const DEFAULT_FORM: RuleDraftForm = {
  name: "",
  is_active: true,
  mode: "manual",
  strategy: "match_market",
  priority: "100",
  marketplace: "all",
  connection_id: "all",
  adjustment_value: "0",
  min_price: "",
  max_price: "",
  min_profit_margin: "15",
  max_percent_change: "20",
  stale_price_hours: "48",
  game_slug: "all",
  set_name: "",
  rarity: "",
  finish: "",
  condition: "any",
  language: "",
  min_market_value: "",
  max_market_value: "",
  min_quantity: "",
  max_quantity: "",
  min_age_days: "",
  max_age_days: "",
  listing_status: "any",
  price_source: "",
  fixed_price: "",
  target_margin_pct: "20",
  inventory_threshold: "5",
  inventory_discount_pct: "5",
  age_step_days: "30",
  age_markdown_pct: "5",
  min_confidence: "80",
  auto_approval_threshold_pct: "",
  frequency_minutes: "60",
};

function str(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value);
}

function formFromRule(
  rule: RepricingRuleRecord | null,
  prefill?: RuleBuilderPrefill | null
): RuleDraftForm {
  if (!rule) {
    return {
      ...DEFAULT_FORM,
      marketplace: prefill?.marketplace || DEFAULT_FORM.marketplace,
      connection_id: prefill?.connection_id || DEFAULT_FORM.connection_id,
    };
  }
  return {
    name: rule.name ?? "",
    is_active: Boolean(rule.is_active),
    mode: rule.mode === "automatic" ? "automatic" : "manual",
    strategy: rule.strategy,
    priority: str(rule.priority ?? 100),
    marketplace: rule.marketplace || "all",
    connection_id: rule.connection_id || "all",
    adjustment_value: str(rule.adjustment_value ?? 0),
    min_price: str(rule.min_price),
    max_price: str(rule.max_price),
    min_profit_margin: str(rule.min_profit_margin),
    max_percent_change: str(rule.max_percent_change ?? 20),
    stale_price_hours: str(rule.stale_price_hours ?? 48),
    game_slug: rule.game_slug || "all",
    set_name: str(rule.set_name),
    rarity: str(rule.rarity),
    finish: str(rule.finish),
    condition: rule.condition || "any",
    language: str(rule.language),
    min_market_value: str(rule.min_market_value),
    max_market_value: str(rule.max_market_value),
    min_quantity: str(rule.min_quantity),
    max_quantity: str(rule.max_quantity),
    min_age_days: str(rule.min_age_days),
    max_age_days: str(rule.max_age_days),
    listing_status: rule.listing_status || "any",
    price_source: str(rule.price_source),
    fixed_price: str(rule.fixed_price),
    target_margin_pct: str(rule.target_margin_pct ?? 20),
    inventory_threshold: str(rule.inventory_threshold ?? 5),
    inventory_discount_pct: str(rule.inventory_discount_pct ?? 5),
    age_step_days: str(rule.age_step_days ?? 30),
    age_markdown_pct: str(rule.age_markdown_pct ?? 5),
    min_confidence: str(rule.min_confidence ?? 80),
    auto_approval_threshold_pct: str(rule.auto_approval_threshold_pct),
    frequency_minutes: str(rule.frequency_minutes ?? 60),
  };
}

function num(value: string): number | null {
  if (value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function nullableStr(value: string): string | null {
  const v = value.trim();
  return v ? v : null;
}

function fmtMoney(value: number | null): string {
  if (value === null) return "—";
  return `$${value.toFixed(2)}`;
}

function buildPayload(form: RuleDraftForm) {
  return {
    name: form.name.trim().length >= 2 ? form.name.trim() : "Draft Rule",
    is_active: form.is_active,
    mode: form.mode,
    strategy: form.strategy,
    priority: num(form.priority) ?? 100,
    marketplace: form.marketplace === "all" ? null : form.marketplace,
    connection_id: form.connection_id === "all" ? null : form.connection_id,
    adjustment_value: num(form.adjustment_value) ?? 0,
    min_price: num(form.min_price),
    max_price: num(form.max_price),
    min_profit_margin: num(form.min_profit_margin),
    max_percent_change: num(form.max_percent_change) ?? 20,
    stale_price_hours: num(form.stale_price_hours) ?? 48,
    game_slug: form.game_slug === "all" ? null : form.game_slug,
    set_name: nullableStr(form.set_name),
    rarity: nullableStr(form.rarity),
    finish: nullableStr(form.finish),
    condition: form.condition === "any" ? null : form.condition,
    language: nullableStr(form.language),
    min_market_value: num(form.min_market_value),
    max_market_value: num(form.max_market_value),
    min_quantity: num(form.min_quantity),
    max_quantity: num(form.max_quantity),
    min_age_days: num(form.min_age_days),
    max_age_days: num(form.max_age_days),
    listing_status: form.listing_status === "any" ? null : form.listing_status,
    price_source: nullableStr(form.price_source),
    fixed_price: num(form.fixed_price),
    target_margin_pct: num(form.target_margin_pct),
    inventory_threshold: num(form.inventory_threshold),
    inventory_discount_pct: num(form.inventory_discount_pct),
    age_step_days: num(form.age_step_days),
    age_markdown_pct: num(form.age_markdown_pct),
    min_confidence: num(form.min_confidence),
    auto_approval_threshold_pct: num(form.auto_approval_threshold_pct),
    frequency_minutes: num(form.frequency_minutes) ?? 60,
  };
}

const STEPS = [
  { id: 1, title: "Rule Details", hint: "Name, mode, accounts" },
  { id: 2, title: "Select Inventory", hint: "Filters and conditions" },
  { id: 3, title: "Pricing Strategy", hint: "Formula and safeguards" },
  { id: 4, title: "Automation & Review", hint: "Schedule and preview" },
];

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      {children}
      {hint && <p className="text-[10px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function TextInput({
  value,
  onChange,
  placeholder,
  type = "text",
  min,
  max,
  step,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  return (
    <Input
      type={type}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      className="h-8 text-xs"
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function SelectInput({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger className="h-8 w-full text-xs">
        <SelectValue>
          {options.find((o) => o.value === value)?.label ?? value}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function RuleBuilderDialog({
  open,
  onOpenChange,
  connections,
  initialRule,
  prefill = null,
  marketplacePricing = [],
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connections: ConnectionOption[];
  initialRule: RepricingRuleRecord | null;
  prefill?: RuleBuilderPrefill | null;
  marketplacePricing?: MarketplacePricingSummary[];
  onSaved: (message: string) => void | Promise<void>;
}) {
  const [step, setStep] = useState(1);
  const [form, setForm] = useState<RuleDraftForm>(() => formFromRule(initialRule, prefill));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    recommendations: RepricingRecommendation[];
    metrics: { listingsMonitored: number; blockedBySafeguards: number };
  } | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const requestSeq = useRef(0);

  const payload = useMemo(() => buildPayload(form), [form]);
  const payloadKey = JSON.stringify(payload);

  useEffect(() => {
    if (!open) return;
    const seq = ++requestSeq.current;
    const timer = setTimeout(async () => {
      setPreviewLoading(true);
      try {
        const res = await fetch("/api/repricing/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payloadKey,
        });
        const json = await res.json().catch(() => ({}));
        if (seq !== requestSeq.current) return;
        if (!res.ok) {
          setPreview(null);
          setPreviewError(
            typeof json.error === "string" ? json.error : "Unable to preview this rule."
          );
          return;
        }
        setPreviewError(null);
        setPreview({
          recommendations: json.recommendations ?? [],
          metrics: json.metrics ?? { listingsMonitored: 0, blockedBySafeguards: 0 },
        });
      } catch {
        if (seq !== requestSeq.current) return;
        setPreview(null);
        setPreviewError("Preview request failed.");
      } finally {
        if (seq === requestSeq.current) setPreviewLoading(false);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [open, payloadKey, refreshNonce]);

  const providers = Array.from(new Set(connections.map((c) => c.provider))).sort();
  const filteredConnections = connections.filter(
    (c) => form.marketplace === "all" || c.provider === form.marketplace
  );
  const ruleFeeSummaries = marketplacePricing.filter((s) =>
    form.connection_id !== "all"
      ? s.connectionId === form.connection_id
      : form.marketplace !== "all"
        ? s.provider === form.marketplace
        : true
  );
  const set = <K extends keyof RuleDraftForm>(key: K, value: RuleDraftForm[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const affected = preview
    ? preview.recommendations.filter((r) => r.ruleId === "draft-rule" && r.status !== "unchanged")
    : [];
  const proposedCount = affected.filter((r) => r.proposedPrice !== null).length;
  const readyCount = affected.filter((r) => r.status === "pending_approval" || r.status === "ready_auto_apply").length;
  const blockedCount = affected.filter((r) => r.status === "blocked_safeguard").length;

  async function handleSave() {
    if (form.name.trim().length < 2) {
      setError("Rule name must be at least 2 characters.");
      setStep(1);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        initialRule ? `/api/repricing/rules/${initialRule.id}` : "/api/repricing/rules",
        {
          method: initialRule ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "Could not save rule.");
        return;
      }
      await onSaved(initialRule ? "Rule updated." : "Rule created.");
      onOpenChange(false);
    } catch {
      setError("Could not save rule.");
    } finally {
      setSaving(false);
    }
  }

  const isTargetProfit = form.strategy === "target_profit";
  const isFixedPrice = form.strategy === "fixed_price";
  const isInventory = form.strategy === "inventory_based";
  const isAge = form.strategy === "age_based";
  const isPercent = form.strategy === "percent_above" || form.strategy === "percent_below";
  const isFixedDelta = form.strategy === "fixed_above" || form.strategy === "fixed_below";
  const adjustmentDisabled =
    isTargetProfit || isFixedPrice || isInventory || isAge || form.strategy === "match_market";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            {initialRule ? "Edit Pricing Rule" : "New Pricing Rule"}
          </DialogTitle>
          <DialogDescription>
            Four guided steps. Manual approval is the default; automatic rules
            still obey every safeguard.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {STEPS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStep(s.id)}
              className={`rounded-md border px-2.5 py-2 text-left transition-colors ${
                step === s.id
                  ? "border-primary bg-primary/5"
                  : s.id < step
                    ? "border-border bg-muted/40"
                    : "border-border"
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-medium">
                {s.id < step ? (
                  <Check className="h-3.5 w-3.5 text-primary" />
                ) : (
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-muted text-[10px]">
                    {s.id}
                  </span>
                )}
                {s.title}
              </div>
              <p className="mt-0.5 hidden text-[10px] text-muted-foreground sm:block">
                {s.hint}
              </p>
            </button>
          ))}
        </div>

        <div className="min-h-[300px] space-y-4">
          {step === 1 && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Rule name">
                  <TextInput
                    value={form.name}
                    onChange={(v) => set("name", v)}
                    placeholder="e.g. Discount Excess Pokémon Inventory"
                  />
                </Field>
                <Field label="Execution mode" hint="Manual approval is recommended until listing sync and card data are fully reliable.">
                  <SelectInput
                    value={form.mode}
                    onChange={(v) => set("mode", v as "manual" | "automatic")}
                    options={[
                      { value: "manual", label: "Manual approval (default)" },
                      { value: "automatic", label: "Automatic with safeguards" },
                    ]}
                  />
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Marketplace">
                  <SelectInput
                    value={form.marketplace}
                    onChange={(v) => {
                      set("marketplace", v);
                      set("connection_id", "all");
                    }}
                    options={[
                      { value: "all", label: "All marketplaces" },
                      ...providers.map((p) => ({
                        value: p,
                        label: p === "ebay" ? "eBay" : p === "shopify" ? "Shopify" : p,
                      })),
                    ]}
                  />
                </Field>
                <Field label="Connected selling account">
                  <SelectInput
                    value={form.connection_id}
                    onChange={(v) => set("connection_id", v)}
                    options={[
                      { value: "all", label: "Any connected account" },
                      ...filteredConnections.map((c) => ({
                        value: c.id,
                        label: `${c.provider} · ${c.label}${c.status !== "connected" ? ` (${c.status})` : ""}`,
                      })),
                    ]}
                  />
                </Field>
                <Field label="Rule priority" hint="Lower numbers run first when multiple rules match.">
                  <TextInput
                    type="number"
                    min={1}
                    max={10000}
                    value={form.priority}
                    onChange={(v) => set("priority", v)}
                  />
                </Field>
              </div>
              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <div>
                  <p className="text-xs font-medium">Rule active after saving</p>
                  <p className="text-[10px] text-muted-foreground">
                    Inactive rules are kept but ignored by preview and runs.
                  </p>
                </div>
                <Switch
                  checked={form.is_active}
                  onCheckedChange={(v) => set("is_active", v)}
                  aria-label="Rule active after saving"
                />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Leave a condition blank to match everything. Filters compare exact
                variant fields; repricing never compares across sets, conditions,
                finishes, languages, or versions.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Trading-card game">
                  <SelectInput
                    value={form.game_slug}
                    onChange={(v) => set("game_slug", v)}
                    options={[
                      { value: "all", label: "All games" },
                      ...SUPPORTED_GAMES.map((g) => ({ value: g.slug, label: g.name })),
                    ]}
                  />
                </Field>
                <Field label="Set (exact)">
                  <TextInput
                    value={form.set_name}
                    onChange={(v) => set("set_name", v)}
                    placeholder="e.g. Evolving Skies"
                  />
                </Field>
                <Field label="Rarity (exact)">
                  <TextInput
                    value={form.rarity}
                    onChange={(v) => set("rarity", v)}
                    placeholder="e.g. Secret Rare"
                  />
                </Field>
                <Field label="Finish (exact)" hint="Examples: non-foil, holofoil, reverse holofoil.">
                  <TextInput
                    value={form.finish}
                    onChange={(v) => set("finish", v)}
                    placeholder="Any finish"
                  />
                </Field>
                <Field label="Condition">
                  <SelectInput
                    value={form.condition}
                    onChange={(v) => set("condition", v)}
                    options={[
                      { value: "any", label: "Any condition" },
                      { value: "near_mint", label: "Near Mint" },
                      { value: "lightly_played", label: "Lightly Played" },
                      { value: "moderately_played", label: "Moderately Played" },
                      { value: "heavily_played", label: "Heavily Played" },
                      { value: "damaged", label: "Damaged" },
                    ]}
                  />
                </Field>
                <Field label="Language (exact)">
                  <TextInput
                    value={form.language}
                    onChange={(v) => set("language", v)}
                    placeholder="e.g. en"
                  />
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label="Min market value ($)">
                  <TextInput
                    type="number"
                    step={0.01}
                    min={0}
                    value={form.min_market_value}
                    onChange={(v) => set("min_market_value", v)}
                  />
                </Field>
                <Field label="Max market value ($)">
                  <TextInput
                    type="number"
                    step={0.01}
                    min={0}
                    value={form.max_market_value}
                    onChange={(v) => set("max_market_value", v)}
                  />
                </Field>
                <Field label="Min quantity">
                  <TextInput
                    type="number"
                    min={0}
                    value={form.min_quantity}
                    onChange={(v) => set("min_quantity", v)}
                  />
                </Field>
                <Field label="Max quantity">
                  <TextInput
                    type="number"
                    min={0}
                    value={form.max_quantity}
                    onChange={(v) => set("max_quantity", v)}
                  />
                </Field>
                <Field label="Min inventory age (days)">
                  <TextInput
                    type="number"
                    min={0}
                    value={form.min_age_days}
                    onChange={(v) => set("min_age_days", v)}
                  />
                </Field>
                <Field label="Max inventory age (days)">
                  <TextInput
                    type="number"
                    min={0}
                    value={form.max_age_days}
                    onChange={(v) => set("max_age_days", v)}
                  />
                </Field>
                <Field label="Listing status">
                  <SelectInput
                    value={form.listing_status}
                    onChange={(v) => set("listing_status", v)}
                    options={[
                      { value: "any", label: "Active or draft" },
                      { value: "active", label: "Active only" },
                      { value: "draft", label: "Draft only" },
                    ]}
                  />
                </Field>
                <Field label="Market price source (exact)" hint="Optional, e.g. a specific provider name.">
                  <TextInput
                    value={form.price_source}
                    onChange={(v) => set("price_source", v)}
                    placeholder="Any source"
                  />
                </Field>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Pricing strategy">
                  <SelectInput
                    value={form.strategy}
                    onChange={(v) => set("strategy", v as RepricingStrategy)}
                    options={REPRICING_STRATEGIES.map((s) => ({
                      value: s,
                      label: REPRICING_STRATEGY_LABELS[s],
                    }))}
                  />
                </Field>
                {isPercent && (
                  <Field label="Percentage adjustment (%)">
                    <TextInput
                      type="number"
                      step={0.01}
                      min={0}
                      max={1000}
                      value={form.adjustment_value}
                      onChange={(v) => set("adjustment_value", v)}
                    />
                  </Field>
                )}
                {isFixedDelta && (
                  <Field label="Dollar adjustment ($)">
                    <TextInput
                      type="number"
                      step={0.01}
                      min={0}
                      value={form.adjustment_value}
                      onChange={(v) => set("adjustment_value", v)}
                    />
                  </Field>
                )}
                {isTargetProfit && (
                  <>
                    <Field label="Target profit margin after fees (%)">
                      <TextInput
                        type="number"
                        step={0.1}
                        min={0.1}
                        max={94.9}
                        value={form.target_margin_pct}
                        onChange={(v) => set("target_margin_pct", v)}
                      />
                    </Field>
                    <Field label="Fixed price override / adjustment">
                      <TextInput value={form.adjustment_value} onChange={() => {}} disabled />
                    </Field>
                  </>
                )}
                {isFixedPrice && (
                  <Field label="Fixed selling price ($)">
                    <TextInput
                      type="number"
                      step={0.01}
                      min={0.01}
                      value={form.fixed_price}
                      onChange={(v) => set("fixed_price", v)}
                    />
                  </Field>
                )}
                {isInventory && (
                  <>
                    <Field label="Quantity threshold" hint="Discount applies when stock is greater than this number.">
                      <TextInput
                        type="number"
                        min={0}
                        value={form.inventory_threshold}
                        onChange={(v) => set("inventory_threshold", v)}
                      />
                    </Field>
                    <Field label="Excess-stock discount (%)">
                      <TextInput
                        type="number"
                        step={0.1}
                        min={0}
                        max={95}
                        value={form.inventory_discount_pct}
                        onChange={(v) => set("inventory_discount_pct", v)}
                      />
                    </Field>
                  </>
                )}
                {isAge && (
                  <>
                    <Field label="Markdown step (days)">
                      <TextInput
                        type="number"
                        min={1}
                        value={form.age_step_days}
                        onChange={(v) => set("age_step_days", v)}
                      />
                    </Field>
                    <Field label="Markdown per step (%)">
                      <TextInput
                        type="number"
                        step={0.1}
                        min={0}
                        max={95}
                        value={form.age_markdown_pct}
                        onChange={(v) => set("age_markdown_pct", v)}
                      />
                    </Field>
                    <Field label="Maximum total markdown (%)" hint="Cap for age-based reductions.">
                      <TextInput
                        type="number"
                        step={0.1}
                        min={0}
                        max={95}
                        value={form.adjustment_value}
                        onChange={(v) => set("adjustment_value", v)}
                      />
                    </Field>
                  </>
                )}
                {form.strategy === "lowest_competitor" && (
                  <Field label="Beat lowest competitor by (%)" hint="Requires reliable competitor data; repricing blocks when unavailable.">
                    <TextInput
                      type="number"
                      step={0.1}
                      min={0}
                      max={95}
                      value={form.adjustment_value}
                      onChange={(v) => set("adjustment_value", v)}
                    />
                  </Field>
                )}
                {form.strategy === "competitive_average" && (
                  <Field label="Adjustment vs competitor average (%)" hint="Requires reliable comparable listing data; repricing blocks when unavailable.">
                    <TextInput
                      type="number"
                      step={0.1}
                      min={-95}
                      max={1000}
                      value={form.adjustment_value}
                      onChange={(v) => set("adjustment_value", v)}
                    />
                  </Field>
                )}
                {form.strategy === "match_market" && (
                  <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                    Matches the exact-variant market reference price with no
                    adjustment. Floors, ceilings, fees, and profit guards still apply.
                  </div>
                )}
                {adjustmentDisabled && !isTargetProfit && !isFixedPrice && !isInventory && !isAge && form.strategy !== "match_market" && (
                  <Field label="Adjustment (%)">
                    <TextInput
                      type="number"
                      step={0.1}
                      min={-95}
                      value={form.adjustment_value}
                      onChange={(v) => set("adjustment_value", v)}
                    />
                  </Field>
                )}
              </div>

              {ruleFeeSummaries.length > 0 && (
                <div className="rounded-md border bg-muted/30 px-3 py-2 text-[11px]">
                  <p className="font-medium">Estimated fees and cost basis</p>
                  <div className="mt-1 space-y-1">
                    {ruleFeeSummaries.map((s) => (
                      <p key={s.connectionId} className="leading-snug text-muted-foreground">
                        <span className="font-medium text-foreground">
                          {s.providerName}
                          {s.label ? ` · ${s.label}` : ""}:
                        </span>{" "}
                        {s.feeStatus === "estimated" && s.estimatedFees !== null
                          ? `${fmtMoney(s.estimatedFees)} est. fees${
                              s.effectiveFeeRatePct !== null
                                ? ` (${s.effectiveFeeRatePct.toFixed(1)}%)`
                                : ""
                            } at ${fmtMoney(s.referencePrice)} market ref`
                          : `Fee estimate unavailable${s.feeUnavailableReason ? ` (${s.feeUnavailableReason})` : ""}`}
                        {s.feeRateSummary ? ` · ${s.feeRateSummary}` : ""}
                        {s.costBasis !== null
                          ? ` · Cost basis ${fmtMoney(s.costBasis)}`
                          : " · No cost basis yet"}
                        {s.estimatedProfit !== null
                          ? ` · Profit ${fmtMoney(s.estimatedProfit)}${
                              s.estimatedMarginPct !== null
                                ? ` (${s.estimatedMarginPct.toFixed(1)}% margin)`
                                : ""
                            }`
                          : ""}
                      </p>
                    ))}
                  </div>
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    Market-based strategies use the Estimated Market price as the reference.
                    Target margin uses cost basis plus fees. The price floor still applies to every strategy.
                  </p>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-4">
                <Field label="Price floor ($)" hint="Never price below this.">
                  <TextInput
                    type="number"
                    step={0.01}
                    min={0}
                    value={form.min_price}
                    onChange={(v) => set("min_price", v)}
                  />
                </Field>
                <Field label="Price ceiling ($)">
                  <TextInput
                    type="number"
                    step={0.01}
                    min={0}
                    value={form.max_price}
                    onChange={(v) => set("max_price", v)}
                  />
                </Field>
                <Field label="Minimum profit margin after fees (%)">
                  <TextInput
                    type="number"
                    step={0.1}
                    min={0}
                    max={95}
                    value={form.min_profit_margin}
                    onChange={(v) => set("min_profit_margin", v)}
                  />
                </Field>
                <Field label="Max price movement per pass (%)">
                  <TextInput
                    type="number"
                    step={0.1}
                    min={1}
                    max={200}
                    value={form.max_percent_change}
                    onChange={(v) => set("max_percent_change", v)}
                  />
                </Field>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label="Repricing frequency (minutes)" hint="Used by scheduled runners; manual runs are always available.">
                  <TextInput
                    type="number"
                    min={5}
                    max={10080}
                    value={form.frequency_minutes}
                    onChange={(v) => set("frequency_minutes", v)}
                  />
                </Field>
                <Field label="Max market data age (hours)">
                  <TextInput
                    type="number"
                    min={1}
                    max={720}
                    value={form.stale_price_hours}
                    onChange={(v) => set("stale_price_hours", v)}
                  />
                </Field>
                <Field label="Auto-approval limit (%)" hint="Automatic rules queue for approval above this swing.">
                  <TextInput
                    type="number"
                    step={0.1}
                    min={0}
                    max={200}
                    value={form.auto_approval_threshold_pct}
                    onChange={(v) => set("auto_approval_threshold_pct", v)}
                    placeholder="No extra limit"
                  />
                </Field>
                <Field label="Minimum identification confidence (%)">
                  <TextInput
                    type="number"
                    min={0}
                    max={100}
                    value={form.min_confidence}
                    onChange={(v) => set("min_confidence", v)}
                  />
                </Field>
              </div>

              <div className="rounded-lg border">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                  <div>
                    <p className="text-xs font-medium">Live preview affected listings</p>
                    <p className="text-[10px] text-muted-foreground">
                      {previewLoading
                        ? "Calculating against current listings and fee schedules..."
                        : preview
                          ? `${preview.metrics.listingsMonitored} listings scanned · ${proposedCount} with proposed price · ${readyCount} ready / queued · ${blockedCount} blocked (excl. unchanged)`
                          : "Preview unavailable"}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setRefreshNonce((n) => n + 1)}
                  >
                    <RefreshCw className="mr-1 h-3 w-3" /> Refresh
                  </Button>
                </div>
                {previewError && (
                  <p className="px-3 py-3 text-xs text-destructive">{previewError}</p>
                )}
                {!previewError && preview && affected.length === 0 && (
                  <p className="px-3 py-4 text-xs text-muted-foreground">
                    No currently listed inventory matches these conditions. Broaden the
                    inventory filters or check that active/draft listings exist.
                  </p>
                )}
                {!previewError && affected.length > 0 && (
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full text-[11px]">
                      <thead className="sticky top-0 border-b bg-muted/60 text-muted-foreground">
                        <tr>
                          <th className="px-2 py-1.5 text-left font-medium">Card / listing</th>
                          <th className="px-2 py-1.5 text-left font-medium">Market</th>
                          <th className="px-2 py-1.5 text-right font-medium">Current</th>
                          <th className="px-2 py-1.5 text-right font-medium">Proposed</th>
                          <th className="px-2 py-1.5 text-right font-medium">Fees</th>
                          <th className="px-2 py-1.5 text-right font-medium">Est. profit</th>
                          <th className="px-2 py-1.5 text-left font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {affected.slice(0, 25).map((rec) => (
                          <tr key={rec.listingId ?? rec.inventoryItemId}>
                            <td className="px-2 py-1.5">
                              <p className="font-medium">{rec.cardName || rec.sku}</p>
                              <p className="font-mono text-[10px] text-muted-foreground">{rec.sku}</p>
                            </td>
                            <td className="px-2 py-1.5 capitalize">{rec.provider || "—"}</td>
                            <td className="px-2 py-1.5 text-right tabular-nums">
                              {rec.previousPrice !== null ? `$${rec.previousPrice.toFixed(2)}` : "—"}
                            </td>
                            <td className="px-2 py-1.5 text-right font-medium tabular-nums">
                              {rec.proposedPrice !== null ? `$${rec.proposedPrice.toFixed(2)}` : "—"}
                            </td>
                            <td className="px-2 py-1.5 text-right tabular-nums">
                              {rec.estimatedFees !== null && rec.estimatedFees !== undefined
                                ? `$${rec.estimatedFees.toFixed(2)}`
                                : rec.feeStatus === "unavailable"
                                  ? "Unavailable"
                                  : "—"}
                            </td>
                            <td className={`px-2 py-1.5 text-right tabular-nums ${(rec.estimatedProfit ?? 0) < 0 ? "text-destructive" : ""}`}>
                              {rec.estimatedProfit !== null && rec.estimatedProfit !== undefined ? (
                                <>
                                  ${rec.estimatedProfit.toFixed(2)}
                                  {rec.estimatedMarginPct !== null && rec.estimatedMarginPct !== undefined && (
                                    <span className="ml-1 text-[10px] text-muted-foreground">
                                      ({rec.estimatedMarginPct.toFixed(1)}%)
                                    </span>
                                  )}
                                </>
                              ) : rec.feeStatus === "unavailable" ? (
                                "Unavailable"
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="max-w-[220px] px-2 py-1.5">
                              <Badge
                                variant={
                                  rec.status === "blocked_safeguard"
                                    ? "destructive"
                                    : rec.status === "unchanged"
                                      ? "secondary"
                                      : "default"
                                }
                                className="text-[9px]"
                              >
                                {rec.status === "pending_approval"
                                  ? "Pending approval"
                                  : rec.status === "ready_auto_apply"
                                    ? "Ready (auto)"
                                    : rec.status.replace(/_/g, " ")}
                              </Badge>
                              {rec.blockReason && (
                                <p className="mt-0.5 text-[10px] text-muted-foreground">
                                  {rec.blockReason}
                                </p>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {affected.length > 25 && (
                      <p className="border-t px-3 py-1.5 text-[10px] text-muted-foreground">
                        Showing first 25 of {affected.length} affected listings.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {form.mode === "automatic" && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-400">
                  Automatic mode will push approved/auto prices to the connected
                  marketplace. It stays blocked while card identity, exact-variant
                  market data, fee schedules, listing IDs, or safeguards fail.
                </div>
              )}
            </div>
          )}
        </div>

        {error && <p className="text-xs text-destructive">{error}</p>}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={step === 1}
              onClick={() => setStep((s) => Math.max(1, s - 1))}
            >
              <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Back
            </Button>
            {step < 4 && (
              <Button
                type="button"
                size="sm"
                onClick={() => setStep((s) => Math.min(4, s + 1))}
              >
                Next <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saving || form.name.trim().length < 2}
              onClick={handleSave}
            >
              {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {initialRule ? "Save Changes" : form.is_active ? "Save & Activate Rule" : "Save Inactive Rule"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
