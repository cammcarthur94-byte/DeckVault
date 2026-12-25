"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  History,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import {
  REPRICING_STRATEGY_LABELS,
  type RepricingMode,
  type RepricingRecommendation,
  type RepricingRuleRecord,
} from "@/lib/repricing/engine";
import { PageHeader } from "@/components/shared/page-header";
import {
  ClearFiltersButton,
  SortableHeader,
  TableColumnsMenu,
  TablePagination,
  useSortableRows,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/shared/confirmation-dialog";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
import {
  RuleBuilderDialog,
  type ConnectionOption,
} from "@/components/repricing/rule-builder-dialog";
import {
  MarketplacePricingRules,
  type RuleBuilderPrefill,
} from "@/components/repricing/marketplace-pricing-rules";
import {
  repricingStrategySummary,
  type MarketplacePricingSummary,
} from "@/lib/repricing/marketplace-pricing";
import { LARGE_DROP_WARNING_LABEL } from "@/lib/pricing/effective-price";

interface PreviewListing {
  listingId: string;
  inventoryItemId: string;
  connectionId: string;
  provider: string;
  accountLabel: string | null;
  status: string;
  sku: string;
  title: string;
  listingPrice: number;
  currency: string;
  quantity: number;
  cardName: string;
  finish: string | null;
  condition: string | null;
  language: string | null;
}

interface AuditLogRow {
  id: string;
  inventory_item_id: string;
  listing_id: string | null;
  connection_id: string | null;
  provider: string | null;
  rule_id: string | null;
  strategy: string | null;
  currency: string | null;
  previous_price: number | string | null;
  proposed_price: number | string | null;
  applied_price: number | string | null;
  market_price_snapshot: number | string | null;
  market_price_source: string | null;
  estimated_fees: number | string | null;
  estimated_profit: number | string | null;
  estimated_margin_pct: number | string | null;
  status: string;
  block_reason: string | null;
  large_drop_warning?: boolean | null;
  approval_status: string | null;
  api_result: Record<string, unknown> | null;
  note: string | null;
  created_at: string;
  rule?: { name?: string | null; strategy?: string | null; mode?: string | null } | Array<{ name?: string | null }> | null;
  inventory_item?:
    | { sku?: string | null; card_name?: string | null }
    | Array<{ sku?: string | null; card_name?: string | null }>
    | null;
}

interface SettingsState {
  auto_repricing_paused: boolean;
  default_mode: RepricingMode;
  default_min_profit_margin: number;
  default_max_percent_change: number;
  default_stale_price_hours: number;
  default_auto_approval_threshold_pct: number | null;
  default_seller_shipping_cost: number;
  default_min_confidence: number;
  default_frequency_minutes: number;
}

interface PreviewData {
  recommendations: RepricingRecommendation[];
  listings: PreviewListing[];
  logs: AuditLogRow[];
  rules: RepricingRuleRecord[];
  settings: SettingsState;
  metrics: {
    activeRules: number;
    listingsMonitored: number;
    pendingApprovals: number;
    priceChangesToday: number;
    blockedBySafeguards: number;
  };
}

type TabKey = "pricing" | "repricing" | "history" | "settings";

const DEFAULT_SETTINGS: SettingsState = {
  auto_repricing_paused: false,
  default_mode: "manual",
  default_min_profit_margin: 15,
  default_max_percent_change: 20,
  default_stale_price_hours: 48,
  default_auto_approval_threshold_pct: null,
  default_seller_shipping_cost: 0,
  default_min_confidence: 80,
  default_frequency_minutes: 60,
};

function firstRel<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function money(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  return Number.isFinite(n) ? `$${n.toFixed(2)}` : "—";
}

const PENDING_COLUMNS: TableColumnDef[] = [
  { id: "listing", label: "Listing", locked: true },
  { id: "rule", label: "Rule / strategy" },
  { id: "current", label: "Current" },
  { id: "proposed", label: "Proposed" },
  { id: "fees", label: "Fees / profit" },
  { id: "marketplace", label: "Marketplace" },
];

const REC_COLUMNS: TableColumnDef[] = [
  { id: "card", label: "Card / listing", locked: true },
  { id: "marketplace", label: "Marketplace" },
  { id: "rule", label: "Rule" },
  { id: "market", label: "Market ref" },
  { id: "cost", label: "Cost basis" },
  { id: "current", label: "Current" },
  { id: "proposed", label: "Proposed" },
  { id: "fees", label: "Fees / profit" },
  { id: "status", label: "Status" },
];

const RULE_COLUMNS: TableColumnDef[] = [
  { id: "rule", label: "Rule", locked: true },
  { id: "strategy", label: "Strategy" },
  { id: "conditions", label: "Conditions" },
  { id: "safeguards", label: "Mode / safeguards" },
  { id: "priority", label: "Priority" },
  { id: "active", label: "Active" },
];

const LOG_COLUMNS: TableColumnDef[] = [
  { id: "when", label: "When / listing", locked: true },
  { id: "rule", label: "Rule / marketplace" },
  { id: "prices", label: "Previous → new" },
  { id: "market", label: "Market ref" },
  { id: "fees", label: "Fees / profit" },
  { id: "approval", label: "Approval / API result" },
  { id: "status", label: "Status" },
  { id: "restore", label: "Restore" },
];

const PENDING_SORT: Record<
  string,
  (row: AuditLogRow) => string | number | null | undefined
> = {
  listing: (row) => firstRel(row.inventory_item)?.card_name ?? "",
  rule: (row) => firstRel(row.rule)?.name ?? "",
  current: (row) => Number(row.previous_price ?? 0),
  proposed: (row) => Number(row.proposed_price ?? 0),
  fees: (row) => Number(row.estimated_fees ?? 0),
  marketplace: (row) => row.provider ?? "",
};

const REC_SORT: Record<
  string,
  (row: RepricingRecommendation) => string | number | null | undefined
> = {
  card: (row) => row.cardName || row.sku || "",
  marketplace: (row) => row.provider ?? "",
  rule: (row) => row.ruleName ?? "",
  market: (row) => row.marketValue,
  cost: (row) => row.costBasis ?? null,
  current: (row) => row.previousPrice,
  proposed: (row) => row.proposedPrice,
  fees: (row) => row.estimatedFees ?? null,
  status: (row) => row.status,
};

const RULE_SORT: Record<
  string,
  (row: RepricingRuleRecord) => string | number | null | undefined
> = {
  rule: (row) => row.name,
  strategy: (row) => row.strategy,
  conditions: (row) => conditionSummary(row),
  safeguards: (row) => row.mode,
  priority: (row) => row.priority ?? 100,
  active: (row) => (row.is_active ? 1 : 0),
};

const LOG_SORT: Record<string, (row: AuditLogRow) => string | number | null | undefined> = {
  when: (row) => new Date(row.created_at).getTime(),
  rule: (row) => firstRel(row.rule)?.name ?? "",
  prices: (row) => Number(row.applied_price ?? row.proposed_price ?? 0),
  market: (row) => Number(row.market_price_snapshot ?? 0),
  fees: (row) => Number(row.estimated_fees ?? 0),
  approval: (row) => row.approval_status ?? "",
  status: (row) => row.status,
  restore: (row) => Number(row.previous_price ?? 0),
};

function pct(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value.toFixed(1)}%`;
}

function statusLabel(status: string): string {
  switch (status) {
    case "pending_approval":
      return "Pending approval";
    case "ready_auto_apply":
      return "Ready (auto)";
    case "blocked_safeguard":
      return "Blocked";
    case "applied":
      return "Applied";
    case "rejected":
      return "Rejected";
    case "failed":
      return "Failed";
    case "unchanged":
      return "Unchanged";
    default:
      return status.replace(/_/g, " ");
  }
}

function StatusPill({ status }: { status: string }) {
  const variant =
    status === "applied" || status === "ready_auto_apply"
      ? "default"
      : status === "blocked_safeguard" || status === "failed"
        ? "destructive"
        : status === "rejected" || status === "unchanged"
          ? "secondary"
          : "outline";
  return (
    <Badge variant={variant} className="text-[10px]">
      {statusLabel(status)}
    </Badge>
  );
}

function MetricCard({
  label,
  value,
  hint,
  icon,
  tone,
}: {
  label: string;
  value: number | string;
  hint?: string;
  icon: React.ReactNode;
  tone?: "danger" | "warning";
}) {
  return (
    <Card className="shadow-xs">
      <CardContent className="flex items-start justify-between gap-2 p-3">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {label}
          </p>
          <p
            className={`mt-1 text-2xl font-semibold tabular-nums ${
              tone === "danger"
                ? "text-destructive"
                : tone === "warning"
                  ? "text-amber-600 dark:text-amber-400"
                  : ""
            }`}
          >
            {value}
          </p>
          {hint && <p className="mt-0.5 text-[10px] text-muted-foreground">{hint}</p>}
        </div>
        <div className="rounded-md bg-muted p-1.5 text-muted-foreground">{icon}</div>
      </CardContent>
    </Card>
  );
}

function conditionSummary(rule: RepricingRuleRecord): string {
  const parts: string[] = [];
  if (rule.game_slug) parts.push(`Game: ${rule.game_slug}`);
  if (rule.marketplace) parts.push(`Market: ${rule.marketplace}`);
  if (rule.connection_id) parts.push("Specific account");
  if (rule.set_name) parts.push(`Set: ${rule.set_name}`);
  if (rule.rarity) parts.push(`Rarity: ${rule.rarity}`);
  if (rule.finish) parts.push(`Finish: ${rule.finish}`);
  if (rule.condition) parts.push(`Condition: ${rule.condition}`);
  if (rule.language) parts.push(`Language: ${rule.language}`);
  if (rule.listing_status) parts.push(`Listing: ${rule.listing_status}`);
  if (rule.min_quantity !== null && rule.min_quantity !== undefined)
    parts.push(`Qty ≥ ${rule.min_quantity}`);
  if (rule.max_quantity !== null && rule.max_quantity !== undefined)
    parts.push(`Qty ≤ ${rule.max_quantity}`);
  if (rule.min_age_days !== null && rule.min_age_days !== undefined)
    parts.push(`Age ≥ ${rule.min_age_days}d`);
  if (rule.max_age_days !== null && rule.max_age_days !== undefined)
    parts.push(`Age ≤ ${rule.max_age_days}d`);
  if (rule.min_market_value !== null && rule.min_market_value !== undefined)
    parts.push(`MV ≥ $${rule.min_market_value}`);
  if (rule.max_market_value !== null && rule.max_market_value !== undefined)
    parts.push(`MV ≤ $${rule.max_market_value}`);
  if (rule.price_source) parts.push(`Source: ${rule.price_source}`);
  return parts.length > 0 ? parts.join(" · ") : "All inventory";
}

function strategySummary(rule: RepricingRuleRecord): string {
  return repricingStrategySummary(rule);
}

export function RepricingWorkspace({
  initialRules,
  businessName,
  connections,
  marketplacePricing = [],
}: {
  initialRules: RepricingRuleRecord[];
  businessName: string;
  connections: ConnectionOption[];
  marketplacePricing?: MarketplacePricingSummary[];
}) {
  const [rules, setRules] = useState<RepricingRuleRecord[]>(initialRules);
  const [data, setData] = useState<PreviewData | null>(null);
  const [settings, setSettings] = useState<SettingsState>(DEFAULT_SETTINGS);
  const [tab, setTab] = useState<TabKey>("pricing");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RepricingRuleRecord | null>(null);
  const [builderPrefill, setBuilderPrefill] = useState<RuleBuilderPrefill | null>(null);
  const [selectedListingIds, setSelectedListingIds] = useState<Set<string>>(new Set());
  const [bulkRuleId, setBulkRuleId] = useState("auto");
  const [includeManualPrices, setIncludeManualPrices] = useState(false);
  const [ruleSearch, setRuleSearch] = useState("");
  const [historyFilter, setHistoryFilter] = useState("all");
  const [historySearch, setHistorySearch] = useState("");
  const [pendingSearch, setPendingSearch] = useState("");
  const [recSearch, setRecSearch] = useState("");
  const [recStatusFilter, setRecStatusFilter] = useState("all");
  const [pendingPage, setPendingPage] = useState(1);
  const [recPage, setRecPage] = useState(1);
  const [rulePage, setRulePage] = useState(1);
  const [logPage, setLogPage] = useState(1);
  const pendingPrefs = useTablePrefs("repricing-pending", PENDING_COLUMNS, { defaultPageSize: 10 });
  const recPrefs = useTablePrefs("repricing-recommendations", REC_COLUMNS, { defaultPageSize: 25 });
  const rulePrefs = useTablePrefs("repricing-rules", RULE_COLUMNS, { defaultPageSize: 25 });
  const logPrefs = useTablePrefs("repricing-history", LOG_COLUMNS, { defaultPageSize: 25 });
  const [confirmState, setConfirmState] = useState<
    | { kind: "restore"; log: AuditLogRow }
    | { kind: "delete-rule"; rule: RepricingRuleRecord }
    | null
  >(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/repricing/evaluate", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "Could not load repricing data.");
        return;
      }
      const next = json as PreviewData;
      setData(next);
      setRules(next.rules ?? []);
      setSettings(next.settings ?? DEFAULT_SETTINGS);
      setError(null);
    } catch {
      setError("Could not load repricing data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/repricing/evaluate", { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, json: await res.json().catch(() => ({})) }))
      .then(({ ok, json }) => {
        if (cancelled) return;
        if (!ok) {
          setError(typeof json.error === "string" ? json.error : "Could not load repricing data.");
          return;
        }
        const next = json as PreviewData;
        setData(next);
        setRules(next.rules ?? []);
        setSettings(next.settings ?? DEFAULT_SETTINGS);
        setError(null);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load repricing data.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const recommendations = useMemo(() => data?.recommendations ?? [], [data]);
  const listings = useMemo(() => data?.listings ?? [], [data]);
  const logs = useMemo(() => data?.logs ?? [], [data]);
  const pendingLogs = useMemo(
    () => logs.filter((l) => l.status === "pending_approval"),
    [logs]
  );
  const activeRules = useMemo(() => rules.filter((r) => r.is_active), [rules]);
  const filteredRules = useMemo(() => {
    const q = ruleSearch.trim().toLowerCase();
    if (!q) return rules;
    return rules.filter((r) =>
      `${r.name} ${r.strategy} ${r.marketplace ?? ""} ${conditionSummary(r)}`
        .toLowerCase()
        .includes(q)
    );
  }, [rules, ruleSearch]);
  const filteredLogs = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return logs.filter((l) => {
      if (historyFilter !== "all" && l.status !== historyFilter) return false;
      if (!q) return true;
      const item = firstRel(l.inventory_item);
      const rule = firstRel(l.rule);
      return `${item?.card_name ?? ""} ${item?.sku ?? ""} ${rule?.name ?? ""} ${l.provider ?? ""} ${l.note ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [logs, historyFilter, historySearch]);

  const filteredPending = useMemo(() => {
    const q = pendingSearch.trim().toLowerCase();
    if (!q) return pendingLogs;
    return pendingLogs.filter((log) => {
      const item = firstRel(log.inventory_item);
      const rule = firstRel(log.rule);
      return `${item?.card_name ?? ""} ${item?.sku ?? ""} ${rule?.name ?? ""} ${log.provider ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [pendingLogs, pendingSearch]);

  const filteredRecs = useMemo(() => {
    const q = recSearch.trim().toLowerCase();
    return recommendations.filter((rec) => {
      if (recStatusFilter !== "all" && rec.status !== recStatusFilter) return false;
      if (!q) return true;
      return `${rec.cardName ?? ""} ${rec.sku ?? ""} ${rec.ruleName ?? ""} ${rec.provider ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [recommendations, recSearch, recStatusFilter]);

  const pendingSort = useSortableRows(filteredPending, PENDING_SORT, {
    key: "listing",
    direction: "asc",
  });
  const recSort = useSortableRows(filteredRecs, REC_SORT, {
    key: "card",
    direction: "asc",
  });
  const ruleSort = useSortableRows(filteredRules, RULE_SORT, {
    key: "priority",
    direction: "asc",
  });
  const logSort = useSortableRows(filteredLogs, LOG_SORT, {
    key: "when",
    direction: "desc",
  });

  const pendingTotalPages = Math.max(1, Math.ceil(pendingSort.sortedRows.length / pendingPrefs.pageSize));
  const pendingSafePage = Math.min(pendingPage, pendingTotalPages);
  const pagedPending = pendingSort.sortedRows.slice(
    (pendingSafePage - 1) * pendingPrefs.pageSize,
    pendingSafePage * pendingPrefs.pageSize
  );
  const recTotalPages = Math.max(1, Math.ceil(recSort.sortedRows.length / recPrefs.pageSize));
  const recSafePage = Math.min(recPage, recTotalPages);
  const pagedRecs = recSort.sortedRows.slice(
    (recSafePage - 1) * recPrefs.pageSize,
    recSafePage * recPrefs.pageSize
  );
  const ruleTotalPages = Math.max(1, Math.ceil(ruleSort.sortedRows.length / rulePrefs.pageSize));
  const ruleSafePage = Math.min(rulePage, ruleTotalPages);
  const pagedRules = ruleSort.sortedRows.slice(
    (ruleSafePage - 1) * rulePrefs.pageSize,
    ruleSafePage * rulePrefs.pageSize
  );
  const logTotalPages = Math.max(1, Math.ceil(logSort.sortedRows.length / logPrefs.pageSize));
  const logSafePage = Math.min(logPage, logTotalPages);
  const pagedLogs = logSort.sortedRows.slice(
    (logSafePage - 1) * logPrefs.pageSize,
    logSafePage * logPrefs.pageSize
  );

  const selectableRecommendations = useMemo(
    () => recommendations.filter((r) => Boolean(r.listingId)),
    [recommendations]
  );
  const allSelected =
    selectableRecommendations.length > 0 &&
    selectableRecommendations.every((r) => selectedListingIds.has(r.listingId as string));

  const blockedReasons = useMemo(() => {
    const counts = new Map<string, number>();
    for (const rec of recommendations) {
      if (rec.status !== "blocked_safeguard" || !rec.blockReason) continue;
      const key = rec.blockReason.replace(/\$[\d.,]+/g, "$X").replace(/\([^)]*\)/g, "(…)");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [recommendations]);

  function flash(message: string) {
    setInfo(message);
    setError(null);
  }

  async function runPass(action: "run" | "propose") {
    setBusy(action);
    setInfo(null);
    setError(null);
    try {
      const body: Record<string, unknown> = { action };
      if (includeManualPrices) body.includeManualPrices = true;
      if (action === "propose") {
        if (selectedListingIds.size === 0) {
          setError("Select at least one listing to queue for approval.");
          setBusy(null);
          return;
        }
        body.listingIds = Array.from(selectedListingIds);
        if (bulkRuleId !== "auto") body.ruleId = bulkRuleId;
      }
      const res = await fetch("/api/repricing/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "Repricing run failed.");
        return;
      }
      await refresh();
      setSelectedListingIds(new Set());
      flash(
        action === "propose"
          ? `Queued ${json.queuedApproval ?? 0} proposal(s) for manual approval; ${json.blockedCount ?? 0} blocked by safeguards.`
          : `Run complete: ${json.queuedApproval ?? 0} queued for approval, ${json.blockedCount ?? 0} blocked. Approve each proposal before any price is pushed.`
      );
    } catch {
      setError("Repricing run failed.");
    } finally {
      setBusy(null);
    }
  }

  async function decideLog(logId: string, decision: "applied" | "rejected") {
    setBusy(`log-${logId}`);
    setInfo(null);
    setError(null);
    try {
      const res = await fetch("/api/repricing/evaluate", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logId, decision }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "Could not update proposal.");
        await refresh();
        return;
      }
      await refresh();
      flash(
        decision === "applied"
          ? "Approved and pushed to the marketplace. Local listing record synced."
          : "Proposal rejected."
      );
    } catch {
      setError("Could not update proposal.");
    } finally {
      setBusy(null);
    }
  }

  async function approveAllPending() {
    if (pendingLogs.length === 0) return;
    setBusy("approve-all");
    setInfo(null);
    setError(null);
    let ok = 0;
    let failed = 0;
    let firstError: string | null = null;
    for (const log of pendingLogs) {
      try {
        const res = await fetch("/api/repricing/evaluate", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ logId: log.id, decision: "applied" }),
        });
        if (res.ok) ok += 1;
        else {
          failed += 1;
          const json = await res.json().catch(() => ({}));
          if (!firstError && typeof json.error === "string") firstError = json.error;
        }
      } catch {
        failed += 1;
      }
    }
    await refresh();
    if (failed > 0) {
      setError(`${ok} approved, ${failed} failed.${firstError ? ` First error: ${firstError}` : ""}`);
    } else {
      flash(`Approved and pushed ${ok} price change(s).`);
    }
    setBusy(null);
  }

  async function restoreLog(log: AuditLogRow, confirmed = false) {
    if (!confirmed) {
      setConfirmState({ kind: "restore", log });
      return;
    }
    setBusy(`restore-${log.id}`);
    setInfo(null);
    setError(null);
    try {
      const res = await fetch(`/api/repricing/logs/${log.id}/restore`, { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "Restore failed.");
        return;
      }
      await refresh();
      flash(`Restored previous price ${money(log.previous_price)} and synced the listing.`);
    } catch {
      setError("Restore failed.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleRule(rule: RepricingRuleRecord, active: boolean) {
    setBusy(`rule-${rule.id}`);
    setError(null);
    try {
      const res = await fetch(`/api/repricing/rules/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: active }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "Could not update rule.");
        return;
      }
      await refresh();
      flash(`Rule “${rule.name}” ${active ? "activated" : "paused"}.`);
    } finally {
      setBusy(null);
    }
  }

  async function deleteRule(rule: RepricingRuleRecord, confirmed = false) {
    if (!confirmed) {
      setConfirmState({ kind: "delete-rule", rule });
      return;
    }
    setBusy(`rule-${rule.id}`);
    setError(null);
    try {
      const res = await fetch(`/api/repricing/rules/${rule.id}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "Could not delete rule.");
        return;
      }
      await refresh();
      flash(`Rule “${rule.name}” deleted.`);
    } finally {
      setBusy(null);
    }
  }

  async function toggleEmergencyPause() {
    const next = !settings.auto_repricing_paused;
    setBusy("pause");
    setError(null);
    try {
      const res = await fetch("/api/repricing/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ auto_repricing_paused: next }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "Could not update emergency pause.");
        return;
      }
      await refresh();
      flash(next ? "Emergency pause enabled. Automatic repricing is disabled." : "Emergency pause lifted.");
    } finally {
      setBusy(null);
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy("settings");
    setError(null);
    try {
      const res = await fetch("/api/repricing/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "Could not save settings.");
        return;
      }
      await refresh();
      flash("Repricing settings saved.");
    } finally {
      setBusy(null);
    }
  }

  function toggleSelected(listingId: string) {
    setSelectedListingIds((current) => {
      const next = new Set(current);
      if (next.has(listingId)) next.delete(listingId);
      else next.add(listingId);
      return next;
    });
  }

  const tabs: Array<{ key: TabKey; label: string; icon: React.ReactNode; count?: number }> = [
    { key: "pricing", label: "Price Rules", icon: <SlidersHorizontal className="h-3.5 w-3.5" />, count: rules.length },
    { key: "repricing", label: "Repricing", icon: <TrendingUp className="h-3.5 w-3.5" />, count: pendingLogs.length },
    { key: "history", label: "History", icon: <History className="h-3.5 w-3.5" />, count: logs.length },
    { key: "settings", label: "Settings", icon: <Settings className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Price Rules"
        description={`Pricing rules for each connected marketplace in ${businessName}. Set price floors, strategies, and safeguards. Check estimated fees, cost basis, and profit margins before you price. Repricing runs from the Repricing section.`}
        actions={
          <div className="flex flex-wrap gap-2">
          <Button
            variant={settings.auto_repricing_paused ? "default" : "outline"}
            size="sm"
            disabled={busy === "pause"}
            onClick={toggleEmergencyPause}
            className={settings.auto_repricing_paused ? "" : "text-destructive"}
          >
            {busy === "pause" ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : settings.auto_repricing_paused ? (
              <Play className="mr-1.5 h-3.5 w-3.5" />
            ) : (
              <Pause className="mr-1.5 h-3.5 w-3.5" />
            )}
            {settings.auto_repricing_paused ? "Resume automatic repricing" : "Emergency pause"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy === "run"} onClick={() => runPass("run")}>
            {busy === "run" ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="mr-1.5 h-3.5 w-3.5" />
            )}
            Run repricing pass
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setEditingRule(null);
              setBuilderOpen(true);
            }}
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" /> New rule
          </Button>
          </div>
        }
      />

      {settings.auto_repricing_paused && (
        <Alert className="border-amber-500/40 bg-amber-500/5">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          <AlertTitle className="text-xs">Emergency pause is active</AlertTitle>
          <AlertDescription className="text-xs">
            Automatic repricing is disabled for this business. Manual proposals can
            still be reviewed and approved one by one.
          </AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="text-xs">Price Rules needs attention</AlertTitle>
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {info && !error && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">
          {info}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">
        <MetricCard label="Active rules" value={data?.metrics.activeRules ?? activeRules.length} icon={<SlidersHorizontal className="h-4 w-4" />} />
        <MetricCard label="Listings monitored" value={data?.metrics.listingsMonitored ?? 0} icon={<TrendingUp className="h-4 w-4" />} hint="Active and draft listings" />
        <MetricCard label="Pending approvals" value={data?.metrics.pendingApprovals ?? pendingLogs.length} icon={<Clock className="h-4 w-4" />} tone={(data?.metrics.pendingApprovals ?? 0) > 0 ? "warning" : undefined} />
        <MetricCard label="Price changes today" value={data?.metrics.priceChangesToday ?? 0} icon={<Check className="h-4 w-4" />} />
        <MetricCard label="Blocked by safeguards" value={data?.metrics.blockedBySafeguards ?? 0} icon={<ShieldAlert className="h-4 w-4" />} tone={(data?.metrics.blockedBySafeguards ?? 0) > 0 ? "danger" : undefined} />
        <MetricCard label="Default mode" value={settings.default_mode === "manual" ? "Manual" : "Auto"} icon={<Settings className="h-4 w-4" />} hint="New rules start manual" />
      </div>

      <div className="flex gap-1 overflow-x-auto rounded-lg border bg-muted/30 p-1">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === t.key
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.icon}
            {t.label}
            {typeof t.count === "number" && (
              <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums">
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {loading && !data ? (
        <div className="flex items-center justify-center py-16 text-xs text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading price rules...
        </div>
      ) : tab === "repricing" ? (
        <div className="space-y-4">
          <Card className="shadow-xs">
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm">Pending approvals ({pendingLogs.length})</CardTitle>
                  <CardDescription className="text-[11px]">
                    Approving pushes the proposed price to the exact connected marketplace listing, then syncs local records.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-40 sm:w-48">
                    <Input
                      className="h-8 text-xs"
                      placeholder="Search approvals..."
                      value={pendingSearch}
                      onChange={(e) => {
                        setPendingSearch(e.target.value);
                        setPendingPage(1);
                      }}
                      aria-label="Search pending approvals"
                    />
                  </div>
                  <ClearFiltersButton
                    onClick={() => {
                      setPendingSearch("");
                      setPendingPage(1);
                    }}
                    show={pendingSearch.trim() !== ""}
                  />
                  <TableColumnsMenu columns={PENDING_COLUMNS} prefs={pendingPrefs} />
                  {pendingLogs.length > 0 && (
                    <Button size="xs" disabled={busy === "approve-all"} onClick={approveAllPending}>
                      {busy === "approve-all" ? (
                        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                      ) : (
                        <Check className="mr-1 h-3 w-3" />
                      )}
                      Approve all &amp; publish
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="table-scroll max-h-[70vh] overflow-y-auto">
                <table className="w-full min-w-[980px] text-xs">
                  <thead className="sticky top-0 z-20 border-y bg-muted/95 text-muted-foreground backdrop-blur">
                    <tr>
                      <SortableHeader label="Listing" columnKey="listing" sortKey={pendingSort.sortKey} sortDirection={pendingSort.sortDirection} onSort={pendingSort.toggleSort} />
                      {pendingPrefs.isVisible("rule") && <SortableHeader label="Rule / strategy" columnKey="rule" sortKey={pendingSort.sortKey} sortDirection={pendingSort.sortDirection} onSort={pendingSort.toggleSort} />}
                      {pendingPrefs.isVisible("current") && <SortableHeader label="Current" columnKey="current" sortKey={pendingSort.sortKey} sortDirection={pendingSort.sortDirection} onSort={pendingSort.toggleSort} align="right" />}
                      {pendingPrefs.isVisible("proposed") && <SortableHeader label="Proposed" columnKey="proposed" sortKey={pendingSort.sortKey} sortDirection={pendingSort.sortDirection} onSort={pendingSort.toggleSort} align="right" />}
                      {pendingPrefs.isVisible("fees") && <SortableHeader label="Fees / profit" columnKey="fees" sortKey={pendingSort.sortKey} sortDirection={pendingSort.sortDirection} onSort={pendingSort.toggleSort} align="right" />}
                      {pendingPrefs.isVisible("marketplace") && <SortableHeader label="Marketplace" columnKey="marketplace" sortKey={pendingSort.sortKey} sortDirection={pendingSort.sortDirection} onSort={pendingSort.toggleSort} />}
                      <th className="bg-muted/40 px-3 py-2 text-right font-medium">Decision</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {pagedPending.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                          {pendingLogs.length === 0
                            ? "No pending approvals. Run a repricing pass or queue selected listings below."
                            : "No pending approvals match your search."}
                        </td>
                      </tr>
                    ) : (
                      pagedPending.map((log) => {
                        const rule = firstRel(log.rule);
                        const item = firstRel(log.inventory_item);
                        const cell = pendingPrefs.density === "compact" ? "px-3 py-1.5" : "px-3 py-2.5";
                        return (
                          <tr key={log.id} className="table-row-hover hover:bg-muted/30">
                            <td className={cell}>
                              <p className="font-medium break-words">{item?.card_name || "Listing"}</p>
                              <p className="font-mono text-[10px] text-muted-foreground break-all">{item?.sku || log.inventory_item_id.slice(0, 8)} · {new Date(log.created_at).toLocaleString()}</p>
                            </td>
                            {pendingPrefs.isVisible("rule") && (
                              <td className={cell}>
                                <p>{rule?.name || "Rule"}</p>
                                <p className="text-[10px] text-muted-foreground">{log.strategy ? REPRICING_STRATEGY_LABELS[log.strategy as keyof typeof REPRICING_STRATEGY_LABELS] ?? log.strategy : ""}</p>
                              </td>
                            )}
                            {pendingPrefs.isVisible("current") && <td className={`${cell} text-right tabular-nums`}>{money(log.previous_price)}</td>}
                            {pendingPrefs.isVisible("proposed") && (
                              <td className={`${cell} text-right font-medium tabular-nums`}>
                                {money(log.proposed_price)}
                                {log.large_drop_warning && (
                                  <Badge variant="destructive" className="mt-1 block w-fit text-[10px]">
                                    {LARGE_DROP_WARNING_LABEL}
                                  </Badge>
                                )}
                              </td>
                            )}
                            {pendingPrefs.isVisible("fees") && (
                              <td className={`${cell} text-right tabular-nums`}>
                                {money(log.estimated_fees)}
                                <span className="block text-[10px] text-muted-foreground">
                                  Profit {money(log.estimated_profit)}
                                </span>
                              </td>
                            )}
                            {pendingPrefs.isVisible("marketplace") && <td className={`${cell} capitalize`}>{log.provider || "—"}</td>}
                            <td className={`${cell} text-right`}>
                              <div className="inline-flex gap-1">
                                <Button size="xs" disabled={busy !== null} onClick={() => decideLog(log.id, "applied")}>
                                  {busy === `log-${log.id}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Check className="mr-1 h-3 w-3" />}
                                  Approve
                                </Button>
                                <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => decideLog(log.id, "rejected")}>
                                  <X className="mr-1 h-3 w-3" /> Reject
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
              <TablePagination
                page={pendingSafePage}
                pageCount={pendingTotalPages}
                pageSize={pendingPrefs.pageSize}
                total={pendingSort.sortedRows.length}
                onPageChange={setPendingPage}
                onPageSizeChange={pendingPrefs.setPageSize}
              />
            </CardContent>
          </Card>

          <Card className="shadow-xs">
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <CardTitle className="text-sm">Live recommendations ({recommendations.length})</CardTitle>
                  <CardDescription className="text-[11px]">
                    Current preview across {listings.length} active/draft listing(s). Prices use exact-variant market references only.
                  </CardDescription>
                  <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5"
                      checked={includeManualPrices}
                      onChange={(event) => setIncludeManualPrices(event.target.checked)}
                    />
                    Include manually priced cards
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="h-8 w-40 text-xs sm:w-48"
                    placeholder="Search listings..."
                    value={recSearch}
                    onChange={(e) => {
                      setRecSearch(e.target.value);
                      setRecPage(1);
                    }}
                    aria-label="Search recommendations"
                  />
                  <div className="w-40">
                    <Select value={recStatusFilter} onValueChange={(v) => { if (v) { setRecStatusFilter(v); setRecPage(1); } }}>
                      <SelectTrigger className="h-8 w-full text-xs" aria-label="Filter recommendations by status">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All statuses</SelectItem>
                        <SelectItem value="pending_approval">Pending approval</SelectItem>
                        <SelectItem value="ready_auto_apply">Ready (auto)</SelectItem>
                        <SelectItem value="blocked_safeguard">Blocked</SelectItem>
                        <SelectItem value="unchanged">Unchanged</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <ClearFiltersButton
                    onClick={() => {
                      setRecSearch("");
                      setRecStatusFilter("all");
                      setRecPage(1);
                    }}
                    show={recSearch.trim() !== "" || recStatusFilter !== "all"}
                  />
                  <TableColumnsMenu columns={REC_COLUMNS} prefs={recPrefs} />
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {selectedListingIds.size > 0 && (
                <div className="flex flex-wrap items-center gap-2 border-y bg-primary/5 px-3 py-2">
                  <span className="text-xs font-medium">{selectedListingIds.size} selected</span>
                  <div className="w-64">
                    <Select value={bulkRuleId} onValueChange={(v) => v && setBulkRuleId(v)}>
                      <SelectTrigger className="h-7 w-full text-[11px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">Use each listing&apos;s matching active rule</SelectItem>
                        {activeRules.map((r) => (
                          <SelectItem key={r.id} value={r.id}>
                            {r.name} · {REPRICING_STRATEGY_LABELS[r.strategy] ?? r.strategy}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button size="xs" disabled={busy !== null} onClick={() => runPass("propose")}>
                    {busy === "propose" ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Play className="mr-1 h-3 w-3" />}
                    Preview &amp; queue for approval
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => setSelectedListingIds(new Set())}>
                    Clear selection
                  </Button>
                </div>
              )}
              <div className="table-scroll max-h-[70vh] overflow-y-auto">
                <table className="w-full min-w-[1100px] text-xs">
                  <thead className="sticky top-0 z-20 border-y bg-muted/95 text-muted-foreground backdrop-blur">
                    <tr>
                      <th className="w-8 bg-muted/40 px-3 py-2 text-left">
                        <input
                          type="checkbox"
                          aria-label="Select all recommendations"
                          checked={allSelected}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedListingIds(new Set(selectableRecommendations.map((r) => r.listingId as string)));
                            } else {
                              setSelectedListingIds(new Set());
                            }
                          }}
                        />
                      </th>
                      <SortableHeader label="Card / listing" columnKey="card" sortKey={recSort.sortKey} sortDirection={recSort.sortDirection} onSort={recSort.toggleSort} />
                      {recPrefs.isVisible("marketplace") && <SortableHeader label="Marketplace" columnKey="marketplace" sortKey={recSort.sortKey} sortDirection={recSort.sortDirection} onSort={recSort.toggleSort} />}
                      {recPrefs.isVisible("rule") && <SortableHeader label="Rule" columnKey="rule" sortKey={recSort.sortKey} sortDirection={recSort.sortDirection} onSort={recSort.toggleSort} />}
                      {recPrefs.isVisible("market") && <SortableHeader label="Market ref" columnKey="market" sortKey={recSort.sortKey} sortDirection={recSort.sortDirection} onSort={recSort.toggleSort} align="right" />}
                      {recPrefs.isVisible("cost") && <SortableHeader label="Cost basis" columnKey="cost" sortKey={recSort.sortKey} sortDirection={recSort.sortDirection} onSort={recSort.toggleSort} align="right" />}
                      {recPrefs.isVisible("current") && <SortableHeader label="Current" columnKey="current" sortKey={recSort.sortKey} sortDirection={recSort.sortDirection} onSort={recSort.toggleSort} align="right" />}
                      {recPrefs.isVisible("proposed") && <SortableHeader label="Proposed" columnKey="proposed" sortKey={recSort.sortKey} sortDirection={recSort.sortDirection} onSort={recSort.toggleSort} align="right" />}
                      {recPrefs.isVisible("fees") && <SortableHeader label="Fees / profit" columnKey="fees" sortKey={recSort.sortKey} sortDirection={recSort.sortDirection} onSort={recSort.toggleSort} align="right" />}
                      {recPrefs.isVisible("status") && <SortableHeader label="Status" columnKey="status" sortKey={recSort.sortKey} sortDirection={recSort.sortDirection} onSort={recSort.toggleSort} />}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {pagedRecs.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-3 py-8 text-center text-muted-foreground">
                          {recommendations.length === 0
                            ? "No active or draft marketplace listings with available inventory to evaluate yet."
                            : "No recommendations match your filters."}
                        </td>
                      </tr>
                    ) : (
                      pagedRecs.map((rec) => {
                        const cell = recPrefs.density === "compact" ? "px-3 py-1.5" : "px-3 py-2.5";
                        return (
                        <tr key={`${rec.listingId ?? rec.inventoryItemId}-${rec.ruleId ?? "none"}`} className="table-row-hover align-top hover:bg-muted/30">
                          <td className={`${cell} align-top`}>
                            <input
                              type="checkbox"
                              aria-label={`Select ${rec.cardName || rec.sku}`}
                              disabled={!rec.listingId}
                              checked={rec.listingId ? selectedListingIds.has(rec.listingId) : false}
                              onChange={() => rec.listingId && toggleSelected(rec.listingId)}
                            />
                          </td>
                          <td className={`${cell} align-top`}>
                            <p className="font-medium break-words">{rec.cardName || rec.sku}</p>
                            <p className="font-mono text-[10px] text-muted-foreground break-all">{rec.sku}</p>
                          </td>
                          {recPrefs.isVisible("marketplace") && (
                            <td className={`${cell} align-top capitalize`}>
                              {rec.provider || "—"}
                              {rec.connectionId && (
                                <span className="block text-[10px] text-muted-foreground">
                                  {connections.find((c) => c.id === rec.connectionId)?.label ?? "Connected account"}
                                </span>
                              )}
                            </td>
                          )}
                          {recPrefs.isVisible("rule") && (
                            <td className={`${cell} align-top`}>
                              <p>{rec.ruleName || "No matching rule"}</p>
                              {rec.strategy && (
                                <p className="text-[10px] text-muted-foreground">
                                  {REPRICING_STRATEGY_LABELS[rec.strategy] ?? rec.strategy}
                                </p>
                              )}
                            </td>
                          )}
                          {recPrefs.isVisible("market") && (
                            <td className={`${cell} text-right align-top tabular-nums`}>
                              {money(rec.marketValue)}
                              {rec.marketPriceSource && (
                                <span className="block text-[10px] text-muted-foreground">{rec.marketPriceSource}</span>
                              )}
                            </td>
                          )}
                          {recPrefs.isVisible("cost") && <td className={`${cell} text-right align-top tabular-nums`}>{money(rec.costBasis ?? null)}</td>}
                          {recPrefs.isVisible("current") && <td className={`${cell} text-right align-top tabular-nums`}>{money(rec.previousPrice)}</td>}
                          {recPrefs.isVisible("proposed") && (
                            <td className={`${cell} text-right align-top font-medium tabular-nums`}>
                              {money(rec.proposedPrice)}
                              {rec.previousPrice !== null && rec.previousPrice > 0 && rec.proposedPrice !== null && (
                                <span className="block text-[10px] font-normal text-muted-foreground">
                                  {(((rec.proposedPrice - rec.previousPrice) / rec.previousPrice) * 100).toFixed(1)}%
                                </span>
                              )}
                            </td>
                          )}
                          {recPrefs.isVisible("fees") && (
                            <td className={`${cell} text-right align-top tabular-nums`}>
                              {rec.feeStatus === "unavailable"
                                ? "Unavailable"
                                : rec.estimatedFees !== null && rec.estimatedFees !== undefined
                                  ? money(rec.estimatedFees)
                                  : "—"}
                              <span className={`block text-[10px] ${(rec.estimatedProfit ?? 0) < 0 ? "text-destructive" : "text-muted-foreground"}`}>
                                {rec.estimatedProfit !== null && rec.estimatedProfit !== undefined
                                  ? `Profit ${money(rec.estimatedProfit)} (${pct(rec.estimatedMarginPct)})`
                                  : "Profit —"}
                              </span>
                            </td>
                          )}
                          {recPrefs.isVisible("status") && (
                            <td className={`max-w-[280px] ${cell} align-top`}>
                              <StatusPill status={rec.status} />
                              {rec.blockReason && (
                                <p className="mt-1 text-[10px] leading-snug text-muted-foreground">{rec.blockReason}</p>
                              )}
                              {rec.approvalReason && (
                                <p className="mt-1 text-[10px] leading-snug text-amber-600 dark:text-amber-400">{rec.approvalReason}</p>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <TablePagination
                page={recSafePage}
                pageCount={recTotalPages}
                pageSize={recPrefs.pageSize}
                total={recSort.sortedRows.length}
                onPageChange={setRecPage}
                onPageSizeChange={recPrefs.setPageSize}
              />
            </CardContent>
          </Card>

          {blockedReasons.length > 0 && (
            <Card className="shadow-xs">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Blocked repricing actions ({data?.metrics.blockedBySafeguards ?? 0})</CardTitle>
                <CardDescription className="text-[11px]">Top safeguard reasons in the current preview.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {blockedReasons.map(([reason, count]) => (
                  <div key={reason} className="flex items-start justify-between gap-3 rounded-md border px-2.5 py-1.5 text-[11px]">
                    <span className="text-muted-foreground">{reason}</span>
                    <span className="shrink-0 font-medium tabular-nums">{count}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      ) : tab === "pricing" ? (
        <div className="space-y-4">
        <MarketplacePricingRules
          summaries={marketplacePricing}
          busy={busy !== null}
          onOpenRule={(rule, prefill) => {
            setEditingRule(rule);
            setBuilderPrefill(prefill);
            setBuilderOpen(true);
          }}
        />
        <Card className="shadow-xs">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm">All price rules ({rules.length})</CardTitle>
                <CardDescription className="text-[11px]">
                  Rules run by priority; the first active matching rule applies to a listing. Lower priority numbers run first.
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="h-8 w-44 text-xs sm:w-48"
                  placeholder="Search rules..."
                  value={ruleSearch}
                  onChange={(e) => {
                    setRuleSearch(e.target.value);
                    setRulePage(1);
                  }}
                  aria-label="Search price rules"
                />
                <ClearFiltersButton
                  onClick={() => {
                    setRuleSearch("");
                    setRulePage(1);
                  }}
                  show={ruleSearch.trim() !== ""}
                />
                <TableColumnsMenu columns={RULE_COLUMNS} prefs={rulePrefs} />
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingRule(null);
                    setBuilderPrefill(null);
                    setBuilderOpen(true);
                  }}
                >
                  <Plus className="mr-1.5 h-3.5 w-3.5" /> New rule
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="table-scroll max-h-[70vh] overflow-y-auto">
              <table className="w-full min-w-[980px] text-xs">
                <thead className="sticky top-0 z-20 border-y bg-muted/95 text-muted-foreground backdrop-blur">
                  <tr>
                    <SortableHeader label="Rule" columnKey="rule" sortKey={ruleSort.sortKey} sortDirection={ruleSort.sortDirection} onSort={ruleSort.toggleSort} />
                    {rulePrefs.isVisible("strategy") && <SortableHeader label="Strategy" columnKey="strategy" sortKey={ruleSort.sortKey} sortDirection={ruleSort.sortDirection} onSort={ruleSort.toggleSort} />}
                    {rulePrefs.isVisible("conditions") && <SortableHeader label="Conditions" columnKey="conditions" sortKey={ruleSort.sortKey} sortDirection={ruleSort.sortDirection} onSort={ruleSort.toggleSort} />}
                    {rulePrefs.isVisible("safeguards") && <SortableHeader label="Mode / safeguards" columnKey="safeguards" sortKey={ruleSort.sortKey} sortDirection={ruleSort.sortDirection} onSort={ruleSort.toggleSort} />}
                    {rulePrefs.isVisible("priority") && <SortableHeader label="Priority" columnKey="priority" sortKey={ruleSort.sortKey} sortDirection={ruleSort.sortDirection} onSort={ruleSort.toggleSort} align="center" />}
                    {rulePrefs.isVisible("active") && <SortableHeader label="Active" columnKey="active" sortKey={ruleSort.sortKey} sortDirection={ruleSort.sortDirection} onSort={ruleSort.toggleSort} align="center" />}
                    <th className="bg-muted/40 px-3 py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {pagedRules.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                        {rules.length === 0
                          ? "No price rules yet. Set one for a marketplace above, or create one with the guided four-step builder."
                          : "No rules match your search."}
                      </td>
                    </tr>
                  ) : (
                    pagedRules.map((rule) => {
                      const cell = rulePrefs.density === "compact" ? "px-3 py-1.5" : "px-3 py-2.5";
                      return (
                      <tr key={rule.id} className={`table-row-hover align-top hover:bg-muted/30 ${!rule.is_active ? "opacity-60" : ""}`}>
                        <td className={`${cell} align-top`}>
                          <p className="font-medium break-words">{rule.name}</p>
                          <p className="text-[10px] text-muted-foreground">
                            {rule.marketplace ? rule.marketplace.toUpperCase() : "All marketplaces"}
                            {rule.game_slug ? ` · ${rule.game_slug}` : " · All games"}
                          </p>
                        </td>
                        {rulePrefs.isVisible("strategy") && (
                          <td className={`max-w-[220px] ${cell} align-top`}>
                            <p className="font-medium">{REPRICING_STRATEGY_LABELS[rule.strategy] ?? rule.strategy}</p>
                            <p className="text-[10px] text-muted-foreground">{strategySummary(rule)}</p>
                          </td>
                        )}
                        {rulePrefs.isVisible("conditions") && (
                          <td className={`max-w-[280px] ${cell} align-top text-[10px] text-muted-foreground`}>
                            {conditionSummary(rule)}
                          </td>
                        )}
                        {rulePrefs.isVisible("safeguards") && (
                          <td className={`${cell} align-top`}>
                            <Badge variant={rule.mode === "automatic" ? "default" : "secondary"} className="text-[10px]">
                              {rule.mode === "automatic" ? "Automatic" : "Manual approval"}
                            </Badge>
                            <p className="mt-1 text-[10px] text-muted-foreground">
                              Floor {money(rule.min_price)} · Ceiling {money(rule.max_price)} · Min profit {rule.min_profit_margin ?? "—"}% · Swing {rule.max_percent_change}% · Stale {rule.stale_price_hours}h{rule.min_confidence !== null && rule.min_confidence !== undefined ? ` · Confidence ${rule.min_confidence}%` : ""}
                            </p>
                          </td>
                        )}
                        {rulePrefs.isVisible("priority") && <td className={`${cell} text-center align-top tabular-nums`}>{rule.priority ?? 100}</td>}
                        {rulePrefs.isVisible("active") && (
                          <td className={`${cell} text-center align-top`}>
                            <Switch
                              checked={rule.is_active}
                              disabled={busy !== null}
                              onCheckedChange={(v) => toggleRule(rule, v)}
                              aria-label={`Activate ${rule.name}`}
                            />
                          </td>
                        )}
                        <td className={`${cell} text-right align-top`}>
                          <div className="inline-flex gap-1">
                            <Button
                              size="icon-sm"
                              variant="outline"
                              aria-label={`Edit ${rule.name}`}
                              onClick={() => {
                                setEditingRule(rule);
                                setBuilderPrefill(null);
                                setBuilderOpen(true);
                              }}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="outline"
                              aria-label={`Delete ${rule.name}`}
                              disabled={busy !== null}
                              onClick={() => deleteRule(rule)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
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
            <TablePagination
              page={ruleSafePage}
              pageCount={ruleTotalPages}
              pageSize={rulePrefs.pageSize}
              total={ruleSort.sortedRows.length}
              onPageChange={setRulePage}
              onPageSizeChange={rulePrefs.setPageSize}
            />
          </CardContent>
        </Card>
        </div>
      ) : tab === "history" ? (
        <Card className="shadow-xs">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm">Repricing audit history ({filteredLogs.length})</CardTitle>
                <CardDescription className="text-[11px]">
                  Every proposal, block, approval, marketplace API result, and manual restore is recorded here.
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="h-8 w-40 text-xs sm:w-48"
                  placeholder="Search history..."
                  value={historySearch}
                  onChange={(e) => {
                    setHistorySearch(e.target.value);
                    setLogPage(1);
                  }}
                  aria-label="Search repricing history"
                />
                <div className="w-44">
                  <Select value={historyFilter} onValueChange={(v) => { if (v) { setHistoryFilter(v); setLogPage(1); } }}>
                    <SelectTrigger className="h-8 w-full text-xs" aria-label="Filter history by status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All statuses</SelectItem>
                      <SelectItem value="applied">Applied</SelectItem>
                      <SelectItem value="pending_approval">Pending approval</SelectItem>
                      <SelectItem value="rejected">Rejected</SelectItem>
                      <SelectItem value="blocked_safeguard">Blocked</SelectItem>
                      <SelectItem value="failed">Failed</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <ClearFiltersButton
                  onClick={() => {
                    setHistorySearch("");
                    setHistoryFilter("all");
                    setLogPage(1);
                  }}
                  show={historySearch.trim() !== "" || historyFilter !== "all"}
                />
                <TableColumnsMenu columns={LOG_COLUMNS} prefs={logPrefs} />
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="table-scroll max-h-[70vh] overflow-y-auto">
              <table className="w-full min-w-[1100px] text-xs">
                <thead className="sticky top-0 z-20 border-y bg-muted/95 text-muted-foreground backdrop-blur">
                  <tr>
                    <SortableHeader label="When / listing" columnKey="when" sortKey={logSort.sortKey} sortDirection={logSort.sortDirection} onSort={logSort.toggleSort} />
                    {logPrefs.isVisible("rule") && <SortableHeader label="Rule / marketplace" columnKey="rule" sortKey={logSort.sortKey} sortDirection={logSort.sortDirection} onSort={logSort.toggleSort} />}
                    {logPrefs.isVisible("prices") && <SortableHeader label="Previous → new" columnKey="prices" sortKey={logSort.sortKey} sortDirection={logSort.sortDirection} onSort={logSort.toggleSort} align="right" />}
                    {logPrefs.isVisible("market") && <SortableHeader label="Market ref" columnKey="market" sortKey={logSort.sortKey} sortDirection={logSort.sortDirection} onSort={logSort.toggleSort} align="right" />}
                    {logPrefs.isVisible("fees") && <SortableHeader label="Fees / profit" columnKey="fees" sortKey={logSort.sortKey} sortDirection={logSort.sortDirection} onSort={logSort.toggleSort} align="right" />}
                    {logPrefs.isVisible("approval") && <SortableHeader label="Approval / API result" columnKey="approval" sortKey={logSort.sortKey} sortDirection={logSort.sortDirection} onSort={logSort.toggleSort} />}
                    {logPrefs.isVisible("status") && <SortableHeader label="Status" columnKey="status" sortKey={logSort.sortKey} sortDirection={logSort.sortDirection} onSort={logSort.toggleSort} />}
                    {logPrefs.isVisible("restore") && <SortableHeader label="Restore" columnKey="restore" sortKey={logSort.sortKey} sortDirection={logSort.sortDirection} onSort={logSort.toggleSort} align="right" />}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {pagedLogs.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">
                        {logs.length === 0
                          ? "No repricing history yet."
                          : "No repricing history entries match your filters."}
                      </td>
                    </tr>
                  ) : (
                    pagedLogs.map((log) => {
                      const rule = firstRel(log.rule);
                      const item = firstRel(log.inventory_item);
                      const api = log.api_result ?? {};
                      const canRestore =
                        log.previous_price !== null &&
                        log.previous_price !== undefined &&
                        Boolean(log.listing_id) &&
                        !["blocked_safeguard", "pending_approval"].includes(log.status);
                      const cell = logPrefs.density === "compact" ? "px-3 py-1.5" : "px-3 py-2.5";
                      return (
                        <tr key={log.id} className="table-row-hover align-top hover:bg-muted/30">
                          <td className={`${cell} align-top`}>
                            <p className="font-medium break-words">{item?.card_name || "Inventory item"}</p>
                            <p className="font-mono text-[10px] text-muted-foreground break-all">
                              {item?.sku || ""} · {new Date(log.created_at).toLocaleString()}
                            </p>
                          </td>
                          {logPrefs.isVisible("rule") && (
                            <td className={`${cell} align-top`}>
                              <p>{rule?.name || "—"}</p>
                              <p className="text-[10px] capitalize text-muted-foreground">
                                {log.provider || "—"} · {log.strategy ? REPRICING_STRATEGY_LABELS[log.strategy as keyof typeof REPRICING_STRATEGY_LABELS] ?? log.strategy : "—"}
                              </p>
                            </td>
                          )}
                          {logPrefs.isVisible("prices") && (
                            <td className={`${cell} whitespace-nowrap text-right align-top tabular-nums`}>
                              {money(log.previous_price)} → <span className="font-medium">{money(log.applied_price ?? log.proposed_price)}</span>
                            </td>
                          )}
                          {logPrefs.isVisible("market") && (
                            <td className={`${cell} text-right align-top tabular-nums`}>
                              {money(log.market_price_snapshot)}
                              {log.market_price_source && (
                                <span className="block text-[10px] text-muted-foreground">{log.market_price_source}</span>
                              )}
                            </td>
                          )}
                          {logPrefs.isVisible("fees") && (
                            <td className={`${cell} text-right align-top tabular-nums`}>
                              {money(log.estimated_fees)}
                              <span className="block text-[10px] text-muted-foreground">
                                Profit {money(log.estimated_profit)} ({pct(log.estimated_margin_pct === null ? null : Number(log.estimated_margin_pct))})
                              </span>
                            </td>
                          )}
                          {logPrefs.isVisible("approval") && (
                            <td className={`max-w-[230px] ${cell} align-top text-[10px] text-muted-foreground`}>
                              <span className="block capitalize">{String(log.approval_status ?? "—").replace(/_/g, " ")}</span>
                              {api && Object.keys(api).length > 0 && (
                                <span className={`mt-0.5 block ${api.ok === false ? "text-destructive" : ""}`}>
                                  API: {api.ok === true ? `success${api.status ? ` (${api.status})` : ""}` : String(api.error ?? api.state ?? "recorded")}
                                </span>
                              )}
                              {log.note && <span className="mt-0.5 block">{log.note}</span>}
                            </td>
                          )}
                          {logPrefs.isVisible("status") && (
                            <td className={`max-w-[230px] ${cell} align-top`}>
                              <StatusPill status={log.status} />
                              {log.block_reason && (
                                <p className="mt-1 text-[10px] leading-snug text-muted-foreground">{log.block_reason}</p>
                              )}
                            </td>
                          )}
                          {logPrefs.isVisible("restore") && (
                          <td className={`${cell} text-right align-top`}>
                            {canRestore ? (
                              <Button
                                size="xs"
                                variant="outline"
                                disabled={busy !== null}
                                onClick={() => restoreLog(log)}
                              >
                                {busy === `restore-${log.id}` ? (
                                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                                ) : (
                                  <RotateCcw className="mr-1 h-3 w-3" />
                                )}
                                Restore
                              </Button>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={logSafePage}
              pageCount={logTotalPages}
              pageSize={logPrefs.pageSize}
              total={logSort.sortedRows.length}
              onPageChange={setLogPage}
              onPageSizeChange={logPrefs.setPageSize}
            />
          </CardContent>
        </Card>
      ) : (
        <Card className="shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Repricing settings</CardTitle>
            <CardDescription className="text-[11px]">
              Default safeguards applied to new rules and every evaluation. Existing rules keep their own configured limits.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveSettings} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2.5">
                <div>
                  <p className="text-xs font-medium">Emergency pause</p>
                  <p className="text-[10px] text-muted-foreground">
                    Immediately blocks all automatic repricing for {businessName}. Manual approvals remain available.
                  </p>
                </div>
                <Switch
                  checked={settings.auto_repricing_paused}
                  onCheckedChange={(v) => setSettings({ ...settings, auto_repricing_paused: v })}
                  aria-label="Emergency pause"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <Label className="text-xs">Default mode for new rules</Label>
                  <Select
                    value={settings.default_mode}
                    onValueChange={(v) =>
                      v && setSettings({ ...settings, default_mode: v as RepricingMode })
                    }
                  >
                    <SelectTrigger className="h-8 w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="manual">Manual approval (recommended)</SelectItem>
                      <SelectItem value="automatic">Automatic with safeguards</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Default minimum profit margin (%)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={95}
                    step={0.1}
                    className="h-8 text-xs"
                    value={settings.default_min_profit_margin}
                    onChange={(e) => setSettings({ ...settings, default_min_profit_margin: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Default max price change per pass (%)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={200}
                    step={0.1}
                    className="h-8 text-xs"
                    value={settings.default_max_percent_change}
                    onChange={(e) => setSettings({ ...settings, default_max_percent_change: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Default max market data age (hours)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={720}
                    className="h-8 text-xs"
                    value={settings.default_stale_price_hours}
                    onChange={(e) => setSettings({ ...settings, default_stale_price_hours: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Default auto-approval threshold (%)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={200}
                    step={0.1}
                    className="h-8 text-xs"
                    placeholder="No extra threshold"
                    value={settings.default_auto_approval_threshold_pct ?? ""}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        default_auto_approval_threshold_pct:
                          e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Default seller-paid shipping ($)</Label>
                  <Input
                    type="number"
                    min={0}
                    step={0.01}
                    className="h-8 text-xs"
                    value={settings.default_seller_shipping_cost}
                    onChange={(e) => setSettings({ ...settings, default_seller_shipping_cost: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Default minimum confidence (%)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    className="h-8 text-xs"
                    value={settings.default_min_confidence}
                    onChange={(e) => setSettings({ ...settings, default_min_confidence: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Default repricing frequency (minutes)</Label>
                  <Input
                    type="number"
                    min={5}
                    max={10080}
                    className="h-8 text-xs"
                    value={settings.default_frequency_minutes}
                    onChange={(e) => setSettings({ ...settings, default_frequency_minutes: Number(e.target.value) })}
                  />
                </div>
              </div>

              <div className="rounded-md border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
                Safeguards always enforced: verified catalog identity, exact set/finish/
                condition/language market match, freshness, price floor/ceiling,
                fee-aware minimum profit, maximum swing, duplicate listing protection,
                and listing-ID verification. Inventory quantities are never changed by
                repricing.
              </div>

              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={busy === "settings"}>
                  {busy === "settings" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Save settings
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {builderOpen && (
        <RuleBuilderDialog
          open={builderOpen}
          onOpenChange={setBuilderOpen}
          connections={connections}
          initialRule={editingRule}
          prefill={builderPrefill}
          marketplacePricing={marketplacePricing}
          onSaved={async (message) => {
            await refresh();
            flash(message);
          }}
        />
      )}
      <ConfirmationDialog
        open={confirmState !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setConfirmState(null);
        }}
        title={
          confirmState?.kind === "delete-rule"
            ? "Delete rule?"
            : "Restore previous price?"
        }
        description={
          confirmState?.kind === "delete-rule"
            ? `Delete rule “${confirmState.rule.name}”? Existing audit history is kept.`
            : confirmState?.kind === "restore"
              ? `Restore ${money(confirmState.log.previous_price)} on the connected marketplace? Current safeguards still apply.`
              : "Current safeguards still apply."
        }
        confirmLabel={
          confirmState?.kind === "delete-rule" ? "Delete rule" : "Restore price"
        }
        destructive={confirmState?.kind === "delete-rule"}
        onConfirm={() => {
          const pending = confirmState;
          setConfirmState(null);
          if (pending?.kind === "delete-rule") void deleteRule(pending.rule, true);
          else if (pending?.kind === "restore") void restoreLog(pending.log, true);
        }}
      />
    </div>
  );
}
