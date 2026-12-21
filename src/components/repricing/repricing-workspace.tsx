"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import {
  REPRICING_STRATEGY_LABELS,
  type RepricingMode,
  type RepricingRecommendation,
  type RepricingRuleRecord,
  type RepricingStrategy,
  type RepricingTargetItem,
} from "@/lib/repricing/engine";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { StatusBadge } from "@/components/shared/status-badge";
import { PageHeader } from "@/components/shared/page-header";

interface PreviewRow {
  item: RepricingTargetItem;
  recommendation: RepricingRecommendation;
}

interface AuditLogRow {
  id: string;
  previous_price: number | null;
  proposed_price: number | null;
  applied_price: number | null;
  market_price_snapshot: number | null;
  status: "pending_approval" | "applied" | "rejected" | "blocked_safeguard";
  block_reason: string | null;
  created_at: string;
  inventory_item: { sku: string; card_name: string } | null;
}

interface RepricingWorkspaceProps {
  initialRules: RepricingRuleRecord[];
  businessName: string;
}

export function RepricingWorkspace({
  initialRules,
  businessName,
}: RepricingWorkspaceProps) {
  const [rules, setRules] = useState<RepricingRuleRecord[]>(initialRules);
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([]);
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Rule form (default mode = manual!)
  const [form, setForm] = useState({
    name: "",
    mode: "manual" as RepricingMode,
    strategy: "match_market" as RepricingStrategy,
    adjustment_value: "0",
    min_price: "",
    max_price: "",
    min_profit_margin: "",
    max_percent_change: "20",
    stale_price_hours: "48",
    game_slug: "all",
    marketplace: "all",
  });

  async function refreshAll() {
    const [rulesRes, evalRes] = await Promise.all([
      fetch("/api/repricing/rules"),
      fetch("/api/repricing/evaluate"),
    ]);
    if (rulesRes.ok) {
      const j = await rulesRes.json();
      setRules(j.rules ?? []);
    }
    if (evalRes.ok) {
      const j = await evalRes.json();
      setPreviewRows(j.recommendations ?? []);
      setLogs(j.logs ?? []);
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetch("/api/repricing/evaluate")
      .then((res) => res.json().then((j) => ({ ok: res.ok, j })))
      .then(({ ok, j }) => {
        if (cancelled || !ok) return;
        setPreviewRows(j.recommendations ?? []);
        setLogs(j.logs ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleCreateRule(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/repricing/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          is_active: true,
          mode: form.mode,
          strategy: form.strategy,
          adjustment_value: Number(form.adjustment_value) || 0,
          min_price: form.min_price ? Number(form.min_price) : null,
          max_price: form.max_price ? Number(form.max_price) : null,
          min_profit_margin: form.min_profit_margin
            ? Number(form.min_profit_margin)
            : null,
          max_percent_change: Number(form.max_percent_change) || 20,
          stale_price_hours: Number(form.stale_price_hours) || 48,
          game_slug: form.game_slug === "all" ? null : form.game_slug,
          marketplace: form.marketplace === "all" ? null : form.marketplace,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to create repricing rule.");
        return;
      }
      setCreateOpen(false);
      setForm((prev) => ({ ...prev, name: "" }));
      setInfo(`Created repricing rule "${json.rule.name}".`);
      await refreshAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteRule(ruleId: string) {
    const res = await fetch(`/api/repricing/rules/${ruleId}`, {
      method: "DELETE",
    });
    if (res.ok) await refreshAll();
  }

  async function handleRunRepricing() {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/repricing/evaluate", { method: "POST" });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Repricing pass failed.");
        return;
      }
      setInfo(
        `Repricing run complete: ${json.autoApplied} auto-applied, ${json.queuedApproval} queued for manual approval, ${json.blockedCount} blocked by safeguards.`
      );
      await refreshAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleApproval(
    logId: string,
    decision: "applied" | "rejected"
  ) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/repricing/evaluate", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logId, decision }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Approval action failed.");
        return;
      }
      await refreshAll();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Market Pricing & Repricing"
        description={`${businessName} · Verified market price monitoring, manual-approval default, automatic safeguards, and full audit logs.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Repricing" },
        ]}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-9"
              disabled={busy || rules.length === 0}
              onClick={handleRunRepricing}
            >
              {busy ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="mr-1.5 h-3.5 w-3.5" />
              )}
              Run Repricing Pass
            </Button>
            <Button size="sm" className="h-9" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              New Repricing Rule
            </Button>
          </div>
        }
      />

      <Alert>
        <ShieldCheck className="h-4 w-4" />
        <AlertTitle>Repricing Safeguards Active</AlertTitle>
        <AlertDescription className="text-xs">
          Manual approval is enabled by default. Even in opt-in Automatic Mode,
          prices are <strong>never</strong> changed when card identity is
          unverified, market data is missing or outdated, listing mapping is
          ambiguous, or a floor/ceiling/profit-margin/max-delta guardrail is
          violated.
        </AlertDescription>
      </Alert>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {info && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{info}</AlertDescription>
        </Alert>
      )}

      {/* Repricing Rules */}
      <Card className="shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            Repricing Rules ({rules.length})
          </CardTitle>
          <CardDescription className="text-xs">
            Configure market-relative pricing strategies with strict safety
            bounds.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-y bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Rule</th>
                  <th className="px-3 py-2 text-left font-medium">Mode</th>
                  <th className="px-3 py-2 text-left font-medium">Strategy</th>
                  <th className="px-3 py-2 text-left font-medium">
                    Safeguards
                  </th>
                  <th className="px-3 py-2 text-left font-medium">Scope</th>
                  <th className="px-3 py-2 text-right font-medium">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rules.length === 0 ? (
                  <TableEmptyRow
                    colSpan={6}
                    title="No repricing rules configured yet"
                    description="Create a rule above to start evaluating prices."
                  />
                ) : (
                  rules.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2.5 font-medium">{r.name}</td>
                      <td className="px-3 py-2.5">
                        <Badge
                          variant={
                            r.mode === "automatic" ? "default" : "secondary"
                          }
                          className="capitalize text-[10px]"
                        >
                          {r.mode}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5">
                        {REPRICING_STRATEGY_LABELS[r.strategy]}
                        {r.strategy !== "match_market"
                          ? ` (${r.adjustment_value})`
                          : ""}
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground">
                        Floor: {r.min_price !== null ? `$${r.min_price}` : "—"} ·
                        Ceiling:{" "}
                        {r.max_price !== null ? `$${r.max_price}` : "—"} · Max
                        Δ: {r.max_percent_change}% · Stale: {r.stale_price_hours}h
                      </td>
                      <td className="px-3 py-2.5 uppercase text-[10px]">
                        {r.game_slug || "All games"} /{" "}
                        {r.marketplace || "All channels"}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          onClick={() => handleDeleteRule(r.id)}
                          aria-label="Delete rule"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Live Pricing Comparison & Preview */}
      <Card className="shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            Live Pricing Dashboard &amp; Preview ({previewRows.length})
          </CardTitle>
          <CardDescription className="text-xs">
            Compares your current listing price against verified market
            snapshots. Missing data displays Price Unavailable.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-y bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Card / SKU</th>
                  <th className="px-3 py-2 text-right font-medium">
                    Current List
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    Market Estimate
                  </th>
                  <th className="px-3 py-2 text-right font-medium">Diff</th>
                  <th className="px-3 py-2 text-right font-medium">
                    Suggested
                  </th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {previewRows.length === 0 ? (
                  <TableEmptyRow
                    colSpan={6}
                    title="No active inventory records to evaluate"
                    description="Add stock to inventory to preview pricing recommendations."
                  />
                ) : (
                  previewRows.map(({ item, recommendation }) => (
                    <tr key={item.inventoryItemId}>
                      <td className="px-3 py-2.5">
                        <p className="font-medium">{item.cardName}</p>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          {item.sku} · {item.gameSlug.toUpperCase()}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {item.currentListingPrice !== null
                          ? `$${item.currentListingPrice.toFixed(2)}`
                          : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {item.marketValue !== null ? (
                          <div>
                            <p>${item.marketValue.toFixed(2)}</p>
                            {item.priceSource && (
                              <p className="text-[10px] text-muted-foreground">
                                {item.priceSource}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">
                            Price Unavailable
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {recommendation.priceDiff !== null
                          ? `${recommendation.priceDiff >= 0 ? "+" : ""}$${recommendation.priceDiff.toFixed(2)} (${recommendation.percentDiff}%)`
                          : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                        {recommendation.proposedPrice !== null
                          ? `$${recommendation.proposedPrice.toFixed(2)}`
                          : "—"}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={recommendation.status} />
                        {recommendation.blockReason && (
                          <p className="mt-0.5 text-[10px] text-muted-foreground max-w-[260px]">
                            {recommendation.blockReason}
                          </p>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Pending Approvals & Audit Log */}
      <Card className="shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            Approval Queue &amp; Repricing Audit Log ({logs.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-y bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Card</th>
                  <th className="px-3 py-2 text-right font-medium">Previous</th>
                  <th className="px-3 py-2 text-right font-medium">Proposed</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {logs.length === 0 ? (
                  <TableEmptyRow
                    colSpan={5}
                    title="No repricing audit entries yet"
                    description="Click Run Repricing Pass above to generate proposals."
                  />
                ) : (
                  logs.map((log) => (
                    <tr key={log.id}>
                      <td className="px-3 py-2.5">
                        <p className="font-medium">
                          {log.inventory_item?.card_name || "Inventory Item"}
                        </p>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          {log.inventory_item?.sku || ""} ·{" "}
                          {new Date(log.created_at).toLocaleString()}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {log.previous_price !== null
                          ? `$${Number(log.previous_price).toFixed(2)}`
                          : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                        {log.proposed_price !== null
                          ? `$${Number(log.proposed_price).toFixed(2)}`
                          : "—"}
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge
                          variant={
                            log.status === "applied"
                              ? "default"
                              : log.status === "blocked_safeguard"
                                ? "destructive"
                                : "secondary"
                          }
                          className="text-[10px]"
                        >
                          {log.status.replace(/_/g, " ")}
                        </Badge>
                        {log.block_reason && (
                          <p className="text-[10px] text-muted-foreground">
                            {log.block_reason}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {log.status === "pending_approval" ? (
                          <div className="inline-flex gap-1">
                            <Button
                              size="xs"
                              disabled={busy}
                              onClick={() => handleApproval(log.id, "applied")}
                            >
                              <Check className="mr-1 h-3 w-3" />
                              Approve
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleApproval(log.id, "rejected")}
                            >
                              <X className="mr-1 h-3 w-3" />
                              Reject
                            </Button>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Create Repricing Rule Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Repricing Rule</DialogTitle>
            <DialogDescription>
              Manual approval is the default. Automatic mode enforces all price
              floors, ceilings, profit margins, and freshness guards.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateRule} className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Rule Name</Label>
                <Input
                  required
                  className="h-8 text-xs"
                  placeholder="e.g. Match Market +5%"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Execution Mode</Label>
                <Select
                  value={form.mode}
                  onValueChange={(v) => {
                    if (v === "manual" || v === "automatic")
                      setForm({ ...form, mode: v });
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="manual">
                      Manual Approval (Default)
                    </SelectItem>
                    <SelectItem value="automatic">
                      Automatic (With Safeguards)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Pricing Strategy</Label>
                <Select
                  value={form.strategy}
                  onValueChange={(v) => {
                    if (v)
                      setForm({ ...form, strategy: v as RepricingStrategy });
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(REPRICING_STRATEGY_LABELS).map(
                      ([k, label]) => (
                        <SelectItem key={k} value={k}>
                          {label}
                        </SelectItem>
                      )
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Adjustment (% or $)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  disabled={form.strategy === "match_market"}
                  className="h-8 text-xs"
                  value={form.adjustment_value}
                  onChange={(e) =>
                    setForm({ ...form, adjustment_value: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Price Floor ($)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  className="h-8 text-xs"
                  value={form.min_price}
                  onChange={(e) =>
                    setForm({ ...form, min_price: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Price Ceiling ($)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  className="h-8 text-xs"
                  value={form.max_price}
                  onChange={(e) =>
                    setForm({ ...form, max_price: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Min Profit (%)</Label>
                <Input
                  type="number"
                  step="1"
                  min={0}
                  className="h-8 text-xs"
                  value={form.min_profit_margin}
                  onChange={(e) =>
                    setForm({ ...form, min_profit_margin: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Max Swing (%)</Label>
                <Input
                  type="number"
                  min={1}
                  max={200}
                  className="h-8 text-xs"
                  value={form.max_percent_change}
                  onChange={(e) =>
                    setForm({ ...form, max_percent_change: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Stale Limit (hrs)</Label>
                <Input
                  type="number"
                  min={1}
                  max={720}
                  className="h-8 text-xs"
                  value={form.stale_price_hours}
                  onChange={(e) =>
                    setForm({ ...form, stale_price_hours: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Game Scope</Label>
                <Select
                  value={form.game_slug}
                  onValueChange={(v) => {
                    if (v) setForm({ ...form, game_slug: v });
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Games</SelectItem>
                    {SUPPORTED_GAMES.map((g) => (
                      <SelectItem key={g.slug} value={g.slug}>
                        {g.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !form.name.trim()}>
                {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Save Rule
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
