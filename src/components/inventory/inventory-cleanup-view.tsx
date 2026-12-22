"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  MapPin,
  Pencil,
  RefreshCw,
  Save,
  Store,
} from "lucide-react";
import type {
  CleanupAffectedItem,
  CleanupCategoryId,
  InventoryCleanupReport,
} from "@/lib/inventory/cleanup";
import type { ConsolidatedMarketplaceIssue } from "@/lib/marketplaces/diagnostics";
import type { MarketplaceDuplicateFinding } from "@/lib/inventory/marketplace-duplicates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const CATEGORY_IDS: CleanupCategoryId[] = [
  "duplicates",
  "marketplace_duplicates",
  "missing_details",
  "unassigned_locations",
  "marketplace_conflicts",
  "missing_costs",
];

const ROOT_CAUSE_GROUPS: Array<{
  id: string;
  label: string;
  description: string;
  categories: CleanupCategoryId[];
}> = [
  {
    id: "listing_conflicts",
    label: "Listing & Duplicate Conflicts",
    description: "Duplicate records, duplicate live listings, sync errors, and oversell risks.",
    categories: ["duplicates", "marketplace_duplicates", "marketplace_conflicts"],
  },
  {
    id: "card_data",
    label: "Incomplete Card Data",
    description: "Missing identifiers or card attributes needed for reliable publishing.",
    categories: ["missing_details"],
  },
  {
    id: "storage_cost",
    label: "Storage & Cost Gaps",
    description: "Stock without a location or acquisition cost.",
    categories: ["unassigned_locations", "missing_costs"],
  },
];

function isCategoryId(value: string | null | undefined): value is CleanupCategoryId {
  return Boolean(value) && CATEGORY_IDS.includes(value as CleanupCategoryId);
}

function formatMoney(value: number | null, currency?: string | null): string {
  if (value === null) return "—";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: (currency || "USD").toUpperCase(),
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${(currency || "USD").toUpperCase()} ${value.toFixed(2)}`;
  }
}

interface LocationOption {
  id: string;
  code: string;
  path: string;
  name: string;
}

interface InventoryCleanupViewProps {
  report: InventoryCleanupReport;
  initialCategory?: string | null;
}

function InlineCostEditor({
  row,
  onSave,
}: {
  row: CleanupAffectedItem;
  onSave: (value: number) => Promise<boolean>;
}) {
  const [value, setValue] = useState(
    row.acquisitionCost !== null ? String(row.acquisitionCost) : ""
  );
  const [saving, setSaving] = useState(false);
  const parsed = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(parsed) && parsed >= 0;
  const unchanged =
    row.acquisitionCost !== null &&
    valid &&
    Math.abs(parsed - row.acquisitionCost) < 0.0001;

  return (
    <form
      className="flex items-center gap-1"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid || unchanged || saving) return;
        setSaving(true);
        try {
          const ok = await onSave(parsed);
          if (!ok) setValue(row.acquisitionCost !== null ? String(row.acquisitionCost) : "");
        } finally {
          setSaving(false);
        }
      }}
    >
      <span className="text-[11px] text-muted-foreground">$</span>
      <Input
        type="number"
        min={0}
        step="0.01"
        inputMode="decimal"
        value={value}
        placeholder="Missing"
        onChange={(e) => setValue(e.target.value)}
        aria-label={`Acquisition cost for ${row.cardName}`}
        className="h-7 w-20 text-xs tabular-nums"
      />
      <Button
        type="submit"
        size="xs"
        variant="outline"
        className="h-7 px-2"
        disabled={!valid || unchanged || saving}
      >
        {saving ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : (
          <Save className="h-3 w-3" />
        )}
        <span className="sr-only">Save cost</span>
      </Button>
    </form>
  );
}

function InlineLocationSelect({
  row,
  locations,
  onSave,
}: {
  row: CleanupAffectedItem;
  locations: LocationOption[];
  onSave: (locationId: string | null) => Promise<boolean>;
}) {
  const [value, setValue] = useState(row.locationId ?? "");
  const [saving, setSaving] = useState(false);

  return (
    <div className="flex items-center gap-1">
      <select
        value={value}
        disabled={saving || locations.length === 0}
        aria-label={`Storage location for ${row.cardName}`}
        onChange={async (e) => {
          const next = e.target.value;
          const previous = value;
          setValue(next);
          setSaving(true);
          try {
            const ok = await onSave(next || null);
            if (!ok) setValue(previous);
          } finally {
            setSaving(false);
          }
        }}
        className="h-7 max-w-[170px] rounded-md border bg-background px-2 text-xs disabled:opacity-50"
      >
        <option value="">
          {locations.length === 0 ? "Loading locations..." : "Unassigned"}
        </option>
        {locations.map((loc) => (
          <option key={loc.id} value={loc.id}>
            {loc.code} — {loc.path || loc.name}
          </option>
        ))}
      </select>
      {saving && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
    </div>
  );
}

export function InventoryCleanupView({
  report,
  initialCategory,
}: InventoryCleanupViewProps) {
  const router = useRouter();
  const initial: CleanupCategoryId = isCategoryId(initialCategory)
    ? initialCategory
    : report.categories.find((category) => category.count > 0)?.id ??
      "duplicates";
  const [activeCategory, setActiveCategory] =
    useState<CleanupCategoryId>(initial);
  const [fixingIssueId, setFixingIssueId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkLocation, setBulkLocation] = useState("");
  const [bulkCost, setBulkCost] = useState("");
  const [bulkBusy, setBulkBusy] = useState<"location" | "cost" | null>(null);
  const [detailRow, setDetailRow] = useState<CleanupAffectedItem | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [duplicateChoices, setDuplicateChoices] = useState<Record<string, string>>(
    {}
  );
  const [duplicateDialog, setDuplicateDialog] =
    useState<MarketplaceDuplicateFinding | null>(null);
  const [duplicateBusy, setDuplicateBusy] = useState(false);
  const [detailForm, setDetailForm] = useState({
    cardName: "",
    setName: "",
    cardNumber: "",
    rarity: "",
    finish: "",
    language: "",
  });

  useEffect(() => {
    let cancelled = false;
    fetch("/api/locations")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!cancelled && Array.isArray(json?.locations)) {
          setLocations(json.locations as LocationOption[]);
        }
      })
      .catch(() => {
        // Location pickers stay disabled if loading fails.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function selectCategory(id: CleanupCategoryId) {
    if (id === activeCategory) return;
    setActiveCategory(id);
    setSelectedIds(new Set());
    setBulkLocation("");
    setBulkCost("");
  }

  async function runQuickFix(issue: ConsolidatedMarketplaceIssue) {
    if (!issue.connectionId || !issue.fixAction) return;
    setFixingIssueId(issue.id);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/marketplaces/${issue.connectionId}/diagnostics`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: issue.fixAction }),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          tone: "error",
          text: json.error || `Could not complete ${issue.fixLabel}.`,
        });
      } else {
        setNotice({
          tone: "success",
          text: `${issue.fixLabel} completed for ${issue.accountLabel}. Refreshing cleanup report...`,
        });
        router.refresh();
      }
    } catch {
      setNotice({
        tone: "error",
        text: "Network error running marketplace repair action.",
      });
    } finally {
      setFixingIssueId(null);
    }
  }

  function clearItemSelection(itemId: string) {
    setSelectedIds((prev) => {
      if (!prev.has(itemId)) return prev;
      const next = new Set(prev);
      next.delete(itemId);
      return next;
    });
  }

  async function saveCost(row: CleanupAffectedItem, value: number): Promise<boolean> {
    setNotice(null);
    try {
      const res = await fetch(`/api/inventory/${row.itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acquisition_cost: value }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          tone: "error",
          text: json.error || `Could not update cost for ${row.cardName}.`,
        });
        return false;
      }
      clearItemSelection(row.itemId);
      setNotice({
        tone: "success",
        text: `Updated acquisition cost for ${row.cardName}. Refreshing cleanup report...`,
      });
      router.refresh();
      return true;
    } catch {
      setNotice({
        tone: "error",
        text: "Network error while saving acquisition cost.",
      });
      return false;
    }
  }

  async function saveLocation(
    row: CleanupAffectedItem,
    locationId: string | null
  ): Promise<boolean> {
    setNotice(null);
    try {
      const res = await fetch(`/api/inventory/${row.itemId}/locations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "consolidate",
          toLocationId: locationId,
          notes: locationId
            ? "Assigned storage location from Inventory Cleanup"
            : "Cleared storage location from Inventory Cleanup",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          tone: "error",
          text: json.error || `Could not update location for ${row.cardName}.`,
        });
        return false;
      }
      const label =
        locations.find((loc) => loc.id === locationId)?.code ?? "Unassigned";
      clearItemSelection(row.itemId);
      setNotice({
        tone: "success",
        text: `Assigned ${row.cardName} to ${label}. Refreshing cleanup report...`,
      });
      router.refresh();
      return true;
    } catch {
      setNotice({
        tone: "error",
        text: "Network error while assigning storage location.",
      });
      return false;
    }
  }

  async function applyBulk(
    action: "location" | "cost"
  ) {
    const itemIds = selectedRows.map((row) => row.itemId);
    if (itemIds.length === 0) return;
    if (action === "location" && !bulkLocation) {
      setNotice({ tone: "error", text: "Choose a storage location first." });
      return;
    }
    const parsedCost = Number(bulkCost);
    if (
      action === "cost" &&
      (bulkCost.trim() === "" || !Number.isFinite(parsedCost) || parsedCost < 0)
    ) {
      setNotice({ tone: "error", text: "Enter a valid acquisition cost." });
      return;
    }
    const label =
      action === "location"
        ? `Assign ${locations.find((l) => l.id === bulkLocation)?.code ?? "location"} to ${itemIds.length} item${itemIds.length === 1 ? "" : "s"}?`
        : `Set acquisition cost to ${formatMoney(parsedCost, "USD")} for ${itemIds.length} item${itemIds.length === 1 ? "" : "s"}?`;
    if (typeof window !== "undefined" && !window.confirm(label)) return;

    setBulkBusy(action);
    setNotice(null);
    try {
      const body =
        action === "location"
          ? { itemIds, targetLocationId: bulkLocation }
          : { itemIds, acquisitionCost: parsedCost };
      const res = await fetch("/api/inventory/bulk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          tone: "error",
          text: json.error || "Bulk update failed.",
        });
        return;
      }
      setNotice({
        tone: "success",
        text:
          action === "location"
            ? `Assigned location to ${itemIds.length} item${itemIds.length === 1 ? "" : "s"}. Refreshing cleanup report...`
            : `Updated cost for ${itemIds.length} item${itemIds.length === 1 ? "" : "s"}. Refreshing cleanup report...`,
      });
      setSelectedIds(new Set());
      setBulkLocation("");
      setBulkCost("");
      router.refresh();
    } catch {
      setNotice({
        tone: "error",
        text: "Network error while applying bulk update.",
      });
    } finally {
      setBulkBusy(null);
    }
  }

  function keepChoiceFor(finding: MarketplaceDuplicateFinding): string {
    return (
      duplicateChoices[finding.key] ||
      finding.suggestedKeepListingId ||
      finding.listings.find((l) => (l.status || "").toLowerCase() === "active")
        ?.id ||
      finding.listings[0]?.id ||
      ""
    );
  }

  function canResolveFinding(finding: MarketplaceDuplicateFinding): boolean {
    const itemIds = new Set(finding.listings.map((l) => l.inventoryItemId));
    const connectionIds = new Set(finding.listings.map((l) => l.connectionId));
    return (
      finding.listings.length >= 2 && itemIds.size === 1 && connectionIds.size === 1
    );
  }

  async function resolveDuplicateFinding(finding: MarketplaceDuplicateFinding) {
    const keepListingId = keepChoiceFor(finding);
    const archiveListingIds = finding.listings
      .map((listing) => listing.id)
      .filter((id) => id !== keepListingId);
    if (!keepListingId || archiveListingIds.length === 0) {
      setNotice({
        tone: "error",
        text: "Choose one listing to keep and at least one unwanted listing to archive.",
      });
      return;
    }
    setDuplicateBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/inventory/duplicate-listings/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: finding.connectionId,
          inventoryItemId: finding.listings[0]?.inventoryItemId,
          keepListingId,
          archiveListingIds,
          confirm: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.ok === false) {
        setNotice({
          tone: "error",
          text:
            json.error ||
            "Could not resolve duplicate listings. Nothing was changed unless the marketplace confirmed it.",
        });
        return;
      }
      const syncErrors: string[] = Array.isArray(json.sync?.errors)
        ? json.sync.errors
        : [];
      setNotice({
        tone: "success",
        text:
          syncErrors.length > 0
            ? `Duplicate listing archived on the marketplace and kept listing queued for sync, but sync reported: ${syncErrors[0]}`
            : "Duplicate listing archived on the marketplace and kept listing synchronized from shared inventory. Physical stock was not changed. Refreshing cleanup report...",
      });
      setDuplicateDialog(null);
      router.refresh();
    } catch {
      setNotice({
        tone: "error",
        text: "Network error while resolving duplicate listings.",
      });
    } finally {
      setDuplicateBusy(false);
    }
  }

  function openDetailEditor(row: CleanupAffectedItem) {
    setDetailRow(row);
    setDetailForm({
      cardName: row.cardName ?? "",
      setName: row.setName ?? "",
      cardNumber: row.cardNumber ?? "",
      rarity: row.rarity ?? "",
      finish: row.finish ?? "",
      language: row.language ?? "",
    });
  }

  async function saveDetails(e: React.FormEvent) {
    e.preventDefault();
    if (!detailRow) return;
    const cardName = detailForm.cardName.trim();
    if (!cardName) {
      setNotice({ tone: "error", text: "Card name is required." });
      return;
    }
    setDetailBusy(true);
    setNotice(null);
    try {
      const body: Record<string, string> = { card_name: cardName };
      if (detailForm.setName.trim()) body.set_name = detailForm.setName.trim();
      if (detailForm.cardNumber.trim())
        body.card_number = detailForm.cardNumber.trim();
      if (detailForm.rarity.trim()) body.rarity = detailForm.rarity.trim();
      if (detailForm.finish.trim()) body.finish = detailForm.finish.trim();
      if (detailForm.language.trim())
        body.language = detailForm.language.trim();
      const res = await fetch(`/api/inventory/${detailRow.itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          tone: "error",
          text: json.error || "Could not update card details.",
        });
        return;
      }
      setNotice({
        tone: "success",
        text: `Updated card details for ${cardName}. Refreshing cleanup report...`,
      });
      setDetailRow(null);
      router.refresh();
    } catch {
      setNotice({
        tone: "error",
        text: "Network error while saving card details.",
      });
    } finally {
      setDetailBusy(false);
    }
  }

  const activeSummary = useMemo(
    () =>
      report.categories.find((category) => category.id === activeCategory) ??
      report.categories[0],
    [report.categories, activeCategory]
  );
  const rows = report.affected[activeCategory] ?? [];
  const totalIssues = report.categories.reduce(
    (sum, category) => sum + category.count,
    0
  );
  // One inventory item can appear in several categories. Count the item once
  // for the headline while still showing the categorized finding total.
  const uniqueAffectedItemCount = new Set(
    Object.values(report.affected)
      .flat()
      .map((row) => row.itemId)
  ).size;
  const selectedRows = rows.filter((row) => selectedIds.has(row.itemId));
  const allRowsSelected =
    rows.length > 0 && rows.every((row) => selectedIds.has(row.itemId));

  function toggleRow(itemId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }

  function toggleAllRows() {
    setSelectedIds((prev) => {
      if (rows.length > 0 && rows.every((row) => prev.has(row.itemId))) {
        return new Set();
      }
      return new Set(rows.map((row) => row.itemId));
    });
  }

  return (
    <div className="space-y-3 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 -ml-2 text-xs"
            nativeButton={false}
            render={<Link href="/inventory" />}
          >
            <ArrowLeft className="mr-1 h-3.5 w-3.5" />
            Back to Inventory
          </Button>
          <div className="flex flex-wrap items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-xs shadow-xs">
            <span className="font-semibold">Inventory Health:</span>
            {uniqueAffectedItemCount === 0 ? (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                All caught up
              </span>
            ) : (
              <span className="font-medium text-amber-700 dark:text-amber-300">
                {uniqueAffectedItemCount.toLocaleString()} item
                {uniqueAffectedItemCount === 1 ? "" : "s"} need attention
              </span>
            )}
            <span className="text-muted-foreground tabular-nums">
              · {totalIssues.toLocaleString()} finding
              {totalIssues === 1 ? "" : "s"}
            </span>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Nothing is changed automatically.
        </p>
      </div>

      {totalIssues === 0 ? (
        <Card className="shadow-xs">
          <CardContent className="p-10 text-center">
            <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600" />
            <p className="mt-2.5 text-sm font-semibold">Inventory is clean</p>
            <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
              No duplicate groups, duplicate marketplace listings, missing
              details, unassigned locations, marketplace conflicts, or missing
              costs were found.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-4"
              nativeButton={false}
              render={<Link href="/inventory" />}
            >
              Return to Inventory
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <div
            role="navigation"
            aria-label="Cleanup issues grouped by root cause"
            className="grid gap-2.5 md:grid-cols-3"
          >
            {ROOT_CAUSE_GROUPS.map((group) => {
              const categories = group.categories
                .map((id) => report.categories.find((category) => category.id === id))
                .filter((category): category is NonNullable<typeof category> => Boolean(category));
              const groupTotal = categories.reduce((sum, category) => sum + category.count, 0);
              return (
                <Card key={group.id} className="shadow-xs gap-2 py-3">
                  <CardHeader className="px-3 pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold">{group.label}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">{group.description}</p>
                      </div>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                          groupTotal > 0
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : "bg-muted text-muted-foreground"
                        )}
                      >
                        {groupTotal.toLocaleString()}
                      </span>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-1 px-3 pt-0">
                    {categories.map((category) => {
                      const active = category.id === activeCategory;
                      return (
                        <button
                          key={category.id}
                          type="button"
                          aria-pressed={active}
                          aria-label={`${category.label} (${category.count})`}
                          onClick={() => selectCategory(category.id)}
                          className={cn(
                            "flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors",
                            active
                              ? "border-primary/50 bg-primary/5 font-semibold text-foreground"
                              : "border-transparent text-muted-foreground hover:border-border hover:bg-muted/40 hover:text-foreground"
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-1.5 truncate">
                            {category.count > 0 && (
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                            )}
                            {category.label}
                          </span>
                          <span
                            className={cn(
                              "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
                              category.count > 0
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                : "bg-muted text-muted-foreground"
                            )}
                          >
                            {category.count.toLocaleString()}
                          </span>
                        </button>
                      );
                    })}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {notice && (
            <div
              role="status"
              className={cn(
                "rounded-lg border px-3 py-2 text-xs",
                notice.tone === "success"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-destructive/40 bg-destructive/10 text-destructive"
              )}
            >
              {notice.text}
            </div>
          )}

          {activeSummary && (
            <Card className="shadow-xs">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 px-3.5 py-3">
                <div>
                  <h2 className="text-sm font-semibold">{activeSummary.label}</h2>
                  <p className="text-xs text-muted-foreground">
                    {activeSummary.description}{" "}
                    {activeSummary.count.toLocaleString()} {activeSummary.unit}
                    {activeSummary.count === 1 ? "" : "s"}.
                  </p>
                </div>
                {activeCategory === "duplicates" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    nativeButton={false}
                    render={<Link href="/inventory/duplicates" />}
                  >
                    <Copy className="mr-1.5 h-3.5 w-3.5" />
                    Review Duplicates
                    <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                  </Button>
                )}
                {activeCategory === "marketplace_conflicts" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    nativeButton={false}
                    render={<Link href="/listings" />}
                  >
                    <Store className="mr-1.5 h-3.5 w-3.5" />
                    Open Listings
                    <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-3 px-3.5 pb-3.5 pt-0">
                {activeCategory === "marketplace_conflicts" &&
                  report.consolidatedMarketplaceIssues.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-foreground">
                          Grouped Root Causes (
                          {report.consolidatedMarketplaceIssues.length})
                        </p>
                        <span className="text-[11px] text-muted-foreground">
                          Consolidated by marketplace account and cause.
                        </span>
                      </div>
                      <div className="divide-y rounded-lg border bg-background">
                        {report.consolidatedMarketplaceIssues.map((issue) => (
                          <div
                            key={issue.id}
                            className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5"
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge
                                  variant={
                                    issue.severity === "critical"
                                      ? "destructive"
                                      : "outline"
                                  }
                                  className="h-4.5 px-1.5 text-[10px]"
                                >
                                  {issue.marketplace}
                                </Badge>
                                <span className="text-xs font-semibold">
                                  {issue.title}
                                </span>
                                <Badge
                                  variant="secondary"
                                  className="h-4.5 px-1.5 text-[10px] tabular-nums"
                                >
                                  {issue.affectedCount} card
                                  {issue.affectedCount === 1 ? "" : "s"}
                                </Badge>
                              </div>
                              <p className="text-[11px] leading-snug text-muted-foreground">
                                <span className="font-medium text-foreground">
                                  {issue.accountLabel}
                                </span>
                                {" · "}
                                {issue.problemDescription}{" "}
                                <span className="text-foreground">
                                  {issue.recommendedResolution}
                                </span>
                              </p>
                              {issue.affectedCards.length > 0 && (
                                <p className="truncate text-[11px] text-muted-foreground">
                                  Affected:{" "}
                                  {issue.affectedCards
                                    .slice(0, 4)
                                    .map((c) => c.cardName)
                                    .join(", ")}
                                  {issue.affectedCards.length > 4
                                    ? ` +${issue.affectedCards.length - 4} more`
                                    : ""}
                                </p>
                              )}
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                              {issue.connectionId && issue.fixAction ? (
                                <Button
                                  type="button"
                                  size="xs"
                                  disabled={fixingIssueId !== null}
                                  onClick={() => void runQuickFix(issue)}
                                >
                                  {fixingIssueId === issue.id ? (
                                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                                  ) : (
                                    <RefreshCw className="mr-1 h-3 w-3" />
                                  )}
                                  {issue.fixLabel}
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  size="xs"
                                  nativeButton={false}
                                  render={<Link href={issue.href} />}
                                >
                                  {issue.fixLabel}
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                nativeButton={false}
                                render={<Link href="/marketplaces" />}
                              >
                                Marketplaces
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                {activeCategory === "marketplace_duplicates" && (
                  <div className="space-y-3">
                    {report.duplicateFindings.length === 0 ? (
                      <div className="rounded-lg border border-dashed p-8 text-center text-xs text-muted-foreground">
                        No duplicate marketplace listings were found.
                      </div>
                    ) : (
                      report.duplicateFindings.map((finding) => {
                        const keepId = keepChoiceFor(finding);
                        const resolvable = canResolveFinding(finding);
                        return (
                          <div
                            key={finding.key}
                            className="rounded-lg border bg-background p-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge
                                    variant={
                                      finding.severity === "critical"
                                        ? "destructive"
                                        : "outline"
                                    }
                                    className="h-4.5 px-1.5 text-[10px] uppercase"
                                  >
                                    {finding.provider || "Marketplace"}
                                  </Badge>
                                  <span className="text-xs font-semibold">
                                    {finding.cardLabel || finding.title}
                                  </span>
                                  <Badge
                                    variant="secondary"
                                    className="h-4.5 px-1.5 text-[10px]"
                                  >
                                    {finding.listings.length} listings
                                  </Badge>
                                </div>
                                <p className="text-[11px] text-muted-foreground">
                                  {finding.accountLabel || "Connected account"} ·{" "}
                                  {finding.detail}
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                  Pick one listing to keep. The others are archived after confirmation; physical inventory quantities are never changed.
                                </p>
                              </div>
                              {resolvable ? (
                                <Button
                                  type="button"
                                  size="xs"
                                  onClick={() => setDuplicateDialog(finding)}
                                >
                                  <Archive className="mr-1 h-3 w-3" />
                                  Review & Resolve
                                </Button>
                              ) : (
                                <span className="text-[11px] text-muted-foreground">
                                  Review these listings manually in Listings.
                                </span>
                              )}
                            </div>

                            <div className="mt-3 grid gap-2 md:grid-cols-2">
                              {finding.listings.map((listing) => {
                                const selected = keepId === listing.id;
                                return (
                                  <label
                                    key={listing.id}
                                    className={cn(
                                      "block cursor-pointer rounded-md border p-2.5 text-xs transition-colors",
                                      selected
                                        ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                                        : "hover:bg-muted/30"
                                    )}
                                  >
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="flex items-start gap-2">
                                        <input
                                          type="radio"
                                          name={`keep-listing-${finding.key}`}
                                          checked={selected}
                                          onChange={() =>
                                            setDuplicateChoices((prev) => ({
                                              ...prev,
                                              [finding.key]: listing.id,
                                            }))
                                          }
                                          aria-label={`Keep listing ${listing.sku || listing.id}`}
                                          className="mt-0.5 h-3.5 w-3.5 cursor-pointer accent-primary"
                                        />
                                        <div>
                                          <p className="font-medium text-foreground">
                                            {selected
                                              ? "Keep this listing"
                                              : "Archive this unwanted listing"}
                                          </p>
                                          <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                                            {listing.title}
                                          </p>
                                        </div>
                                      </div>
                                      <Badge
                                        variant={
                                          (listing.status || "").toLowerCase() ===
                                          "active"
                                            ? "secondary"
                                            : "outline"
                                        }
                                        className="h-4.5 shrink-0 px-1.5 text-[10px] capitalize"
                                      >
                                        {listing.status || "unknown"}
                                      </Badge>
                                    </div>
                                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                                      <div>
                                        <dt className="text-muted-foreground">SKU</dt>
                                        <dd className="truncate font-mono">
                                          {listing.sku || "—"}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt className="text-muted-foreground">Price</dt>
                                        <dd className="tabular-nums">
                                          {formatMoney(
                                            listing.price,
                                            listing.currency
                                          )}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt className="text-muted-foreground">
                                          Quantity
                                        </dt>
                                        <dd className="tabular-nums">
                                          {listing.quantity}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt className="text-muted-foreground">
                                          Last synced
                                        </dt>
                                        <dd>
                                          {listing.lastSyncedAt
                                            ? new Date(
                                                listing.lastSyncedAt
                                              ).toLocaleString()
                                            : "—"}
                                        </dd>
                                      </div>
                                      <div className="col-span-2">
                                        <dt className="text-muted-foreground">
                                          Marketplace product ID
                                        </dt>
                                        <dd className="truncate font-mono">
                                          {listing.productId || "—"}
                                        </dd>
                                      </div>
                                      <div className="col-span-2">
                                        <dt className="text-muted-foreground">
                                          Marketplace variant ID
                                        </dt>
                                        <dd className="truncate font-mono">
                                          {listing.variantId || "—"}
                                        </dd>
                                      </div>
                                      {listing.offerId && (
                                        <div className="col-span-2">
                                          <dt className="text-muted-foreground">
                                            Offer ID
                                          </dt>
                                          <dd className="truncate font-mono">
                                            {listing.offerId}
                                          </dd>
                                        </div>
                                      )}
                                    </dl>
                                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-[10px] text-muted-foreground">
                                        Shared available stock is split across
                                        active listings.
                                      </span>
                                      {listing.externalUrl && (
                                        <a
                                          href={listing.externalUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          onClick={(e) => e.stopPropagation()}
                                          className="inline-flex items-center gap-1 text-[11px] font-medium text-primary underline-offset-2 hover:underline"
                                        >
                                          View on marketplace
                                          <ExternalLink className="h-3 w-3" />
                                        </a>
                                      )}
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {activeCategory !== "marketplace_duplicates" &&
                  (rows.length === 0 ? (
                  <div className="rounded-lg border border-dashed p-8 text-center text-xs text-muted-foreground">
                    Nothing to clean up in this category.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border">
                    <table className="w-full min-w-[820px] text-xs">
                      <thead className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                        <tr>
                          <th className="w-9 px-3 py-2 text-left">
                            <input
                              type="checkbox"
                              checked={allRowsSelected}
                              onChange={toggleAllRows}
                              aria-label="Select all items in this cleanup category"
                              className="h-3.5 w-3.5 cursor-pointer accent-primary"
                            />
                          </th>
                          <th className="px-3 py-2 text-left font-medium">Card</th>
                          <th className="px-3 py-2 text-left font-medium">Set</th>
                          <th className="w-14 px-3 py-2 text-left font-medium">
                            Qty
                          </th>
                          <th className="px-3 py-2 text-left font-medium">
                            Location
                          </th>
                          <th className="px-3 py-2 text-left font-medium">Cost</th>
                          <th className="px-3 py-2 text-right font-medium">
                            Action
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {rows.map((row) => (
                          <tr
                            key={row.itemId}
                            className="align-middle hover:bg-muted/20"
                          >
                            <td className="px-3 py-2.5">
                              <input
                                type="checkbox"
                                checked={selectedIds.has(row.itemId)}
                                onChange={() => toggleRow(row.itemId)}
                                aria-label={`Select ${row.cardName}`}
                                className="h-3.5 w-3.5 cursor-pointer accent-primary"
                              />
                            </td>
                            <td className="max-w-[320px] px-3 py-2.5">
                              <p className="truncate font-medium text-foreground">
                                {row.cardName}
                              </p>
                              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                                <span className="font-mono">{row.sku}</span>
                                {row.reasons.map((reason) => (
                                  <span
                                    key={reason}
                                    className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300"
                                    title={reason}
                                  >
                                    <AlertTriangle className="h-3 w-3 shrink-0" />
                                    <span className="truncate">{reason}</span>
                                  </span>
                                ))}
                              </p>
                            </td>
                            <td className="max-w-[180px] px-3 py-2.5">
                              <p className="truncate text-xs">
                                {row.setName || "—"}
                              </p>
                              {row.cardNumber && (
                                <p className="text-[11px] text-muted-foreground">
                                  #{row.cardNumber}
                                </p>
                              )}
                            </td>
                            <td className="px-3 py-2.5 tabular-nums">
                              {row.quantity}
                            </td>
                            <td className="px-3 py-2.5">
                              {activeCategory === "unassigned_locations" ||
                              !row.locationId ? (
                                <InlineLocationSelect
                                  key={`${row.itemId}:${row.locationId ?? "none"}`}
                                  row={row}
                                  locations={locations}
                                  onSave={(locationId) =>
                                    saveLocation(row, locationId)
                                  }
                                />
                              ) : (
                                <span className="inline-flex items-center gap-1 text-muted-foreground">
                                  <MapPin className="h-3 w-3" />
                                  {row.location}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              {activeCategory === "missing_costs" ||
                              row.acquisitionCost === null ? (
                                <InlineCostEditor
                                  key={`${row.itemId}:${row.acquisitionCost ?? "none"}`}
                                  row={row}
                                  onSave={(value) => saveCost(row, value)}
                                />
                              ) : (
                                <span className="tabular-nums">
                                  {formatMoney(row.acquisitionCost, row.currency)}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <div className="flex items-center justify-end gap-1">
                                {activeCategory === "missing_details" && (
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="outline"
                                    className="h-7"
                                    onClick={() => openDetailEditor(row)}
                                  >
                                    <Pencil className="mr-1 h-3 w-3" />
                                    Edit Details
                                  </Button>
                                )}
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  className="h-7"
                                  nativeButton={false}
                                  render={
                                    <Link
                                      href={`/inventory?q=${encodeURIComponent(row.sku)}`}
                                    />
                                  }
                                >
                                  Open
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {selectedRows.length > 0 && (
            <div className="sticky bottom-3 z-30 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background/95 px-3.5 py-2 text-xs shadow-lg backdrop-blur">
              <span className="font-medium tabular-nums">
                {selectedRows.length} item{selectedRows.length === 1 ? "" : "s"} selected
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={bulkLocation}
                  onChange={(e) => setBulkLocation(e.target.value)}
                  aria-label="Bulk assign storage location"
                  disabled={bulkBusy !== null || selectedRows.length === 0}
                  className="h-8 max-w-[190px] rounded-md border bg-background px-2 text-xs disabled:opacity-50"
                >
                  <option value="">Assign Location...</option>
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.code} — {loc.path || loc.name}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="h-8"
                  disabled={bulkBusy !== null || !bulkLocation}
                  onClick={() => void applyBulk("location")}
                >
                  {bulkBusy === "location" ? (
                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  ) : (
                    <MapPin className="mr-1 h-3 w-3" />
                  )}
                  Assign Location
                </Button>
                <div className="flex items-center gap-1">
                  <span className="text-[11px] text-muted-foreground">$</span>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    inputMode="decimal"
                    value={bulkCost}
                    onChange={(e) => setBulkCost(e.target.value)}
                    placeholder="Cost"
                    aria-label="Bulk acquisition cost"
                    disabled={bulkBusy !== null}
                    className="h-8 w-20 text-xs tabular-nums"
                  />
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="h-8"
                  disabled={bulkBusy !== null || !bulkCost.trim()}
                  onClick={() => void applyBulk("cost")}
                >
                  {bulkBusy === "cost" ? (
                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  ) : (
                    <Save className="mr-1 h-3 w-3" />
                  )}
                  Set Cost
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="h-8"
                  onClick={() => setSelectedIds(new Set())}
                >
                  Clear
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <Dialog
        open={Boolean(duplicateDialog)}
        onOpenChange={(open) => {
          if (!open && !duplicateBusy) setDuplicateDialog(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Confirm Duplicate Listing Resolution</DialogTitle>
            <DialogDescription className="text-xs">
              DeckLedger will archive the unwanted listing on the marketplace
              first, then update its local record and synchronize the kept
              listing. Physical inventory quantity will not change.
            </DialogDescription>
          </DialogHeader>
          {duplicateDialog && (
            <div className="space-y-2 text-xs">
              <div className="rounded-md border bg-muted/30 p-2.5">
                <p className="font-semibold">Keep</p>
                <p className="mt-1">
                  {duplicateDialog.listings.find(
                    (l) => l.id === keepChoiceFor(duplicateDialog)
                  )?.title || "Selected listing"}
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  {duplicateDialog.listings.find(
                    (l) => l.id === keepChoiceFor(duplicateDialog)
                  )?.productId || "—"}
                </p>
              </div>
              <div className="rounded-md border border-destructive/30 bg-destructive/5 p-2.5">
                <p className="font-semibold text-destructive">
                  Archive on marketplace
                </p>
                {duplicateDialog.listings
                  .filter((l) => l.id !== keepChoiceFor(duplicateDialog))
                  .map((listing) => (
                    <div key={listing.id} className="mt-1.5">
                      <p>{listing.title}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        {listing.productId || listing.offerId || listing.id}
                      </p>
                    </div>
                  ))}
              </div>
              <p className="text-[11px] text-muted-foreground">
                The unwanted listing is never deleted automatically. Nothing is
                marked ended unless the marketplace confirms the archive or
                withdrawal.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={duplicateBusy}
              onClick={() => setDuplicateDialog(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={duplicateBusy}
              onClick={() => {
                if (duplicateDialog) void resolveDuplicateFinding(duplicateDialog);
              }}
            >
              {duplicateBusy && (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              )}
              Confirm Archive & Sync
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(detailRow)}
        onOpenChange={(open) => {
          if (!open && !detailBusy) setDetailRow(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Card Details</DialogTitle>
            <DialogDescription className="text-xs">
              Correct missing card information for {detailRow?.sku}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveDetails} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium" htmlFor="cleanup-card-name">
                Card name
              </label>
              <Input
                id="cleanup-card-name"
                required
                value={detailForm.cardName}
                onChange={(e) =>
                  setDetailForm((prev) => ({
                    ...prev,
                    cardName: e.target.value,
                  }))
                }
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="cleanup-set-name">
                  Set
                </label>
                <Input
                  id="cleanup-set-name"
                  value={detailForm.setName}
                  onChange={(e) =>
                    setDetailForm((prev) => ({
                      ...prev,
                      setName: e.target.value,
                    }))
                  }
                />
              </div>
              <div className="space-y-1">
                <label
                  className="text-xs font-medium"
                  htmlFor="cleanup-card-number"
                >
                  Card number
                </label>
                <Input
                  id="cleanup-card-number"
                  value={detailForm.cardNumber}
                  onChange={(e) =>
                    setDetailForm((prev) => ({
                      ...prev,
                      cardNumber: e.target.value,
                    }))
                  }
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="cleanup-rarity">
                  Rarity
                </label>
                <Input
                  id="cleanup-rarity"
                  value={detailForm.rarity}
                  onChange={(e) =>
                    setDetailForm((prev) => ({
                      ...prev,
                      rarity: e.target.value,
                    }))
                  }
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="cleanup-finish">
                  Finish
                </label>
                <Input
                  id="cleanup-finish"
                  value={detailForm.finish}
                  onChange={(e) =>
                    setDetailForm((prev) => ({
                      ...prev,
                      finish: e.target.value,
                    }))
                  }
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="cleanup-language">
                  Language
                </label>
                <Input
                  id="cleanup-language"
                  value={detailForm.language}
                  onChange={(e) =>
                    setDetailForm((prev) => ({
                      ...prev,
                      language: e.target.value,
                    }))
                  }
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={detailBusy}
                onClick={() => setDetailRow(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={detailBusy}>
                {detailBusy && (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                )}
                Save Details
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
