"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Download,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Store,
  XCircle,
} from "lucide-react";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import {
  evaluateListingReadiness,
  type ExistingListingRef,
  type ListingReadinessStatus,
  type ReadinessEvaluation,
  type StudioInventoryItem,
  type StudioMarketplaceConnection,
} from "@/lib/listings/readiness";
import {
  calculateMarketplaceProfit,
  computeSmartListingPrice,
  STUDIO_PRICING_STRATEGY_LABELS,
  type StudioPricingRule,
  type StudioPricingStrategy,
} from "@/lib/listings/pricing";
import {
  BUILTIN_STUDIO_TEMPLATES,
  generateListingFromTemplate,
  type SavedListingTemplate,
} from "@/lib/listings/templates";
import { exportListingsForProvider } from "@/lib/marketplaces/adapters";
import type { MarketplaceProvider } from "@/lib/marketplaces/types";
import { formatCurrencyValue } from "@/lib/pricing/currency";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { TemplateManagerDialog } from "@/components/listings/template-manager-dialog";
import { PageHeader } from "@/components/shared/page-header";
import {
  ClearFiltersButton,
  TableColumnsMenu,
  TablePagination,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
import { useToast } from "@/components/shared/toast-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { StudioPublishItemOutcome } from "@/app/api/listings/studio/publish/route";

interface ListingStudioProps {
  businessName: string;
  baseCurrency: string;
  initialSessionId: string | null;
  initialIds: string | null;
}

type SortKey =
  | "readiness"
  | "card"
  | "set"
  | "market"
  | "price"
  | "quantity"
  | "sku";

const STUDIO_COLUMNS: TableColumnDef[] = [
  { id: "card", label: "Card & Title", locked: true },
  { id: "set", label: "Set" },
  { id: "rarity", label: "Rarity" },
  { id: "finish", label: "Finish" },
  { id: "condition", label: "Condition" },
  { id: "market", label: "Market" },
  { id: "price", label: "Listing Price" },
  { id: "qty", label: "Qty" },
  { id: "sku", label: "SKU" },
  { id: "readiness", label: "Readiness" },
];

const PROVIDER_LABELS: Record<string, string> = {
  ebay: "eBay",
  shopify: "Shopify",
  tcgplayer: "TCGplayer",
  whatnot: "Whatnot",
  mana_pool: "Mana Pool",
  misprint: "Misprint",
  square: "Square",
  wix: "Wix",
  woocommerce: "WooCommerce",
};

const READINESS_ORDER: Record<ListingReadinessStatus, number> = {
  cannot_list: 0,
  needs_review: 1,
  ready: 2,
};

export function ListingStudio({
  businessName,
  baseCurrency,
  initialSessionId,
  initialIds,
}: ListingStudioProps) {
  const { notify } = useToast();

  // Loaded studio data
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [items, setItems] = useState<StudioInventoryItem[]>([]);
  const [connections, setConnections] = useState<StudioMarketplaceConnection[]>(
    []
  );
  const [existingListings, setExistingListings] = useState<ExistingListingRef[]>(
    []
  );
  const [templates, setTemplates] = useState<SavedListingTemplate[]>([
    ...BUILTIN_STUDIO_TEMPLATES,
  ]);
  const [scopeCleared, setScopeCleared] = useState(false);

  // Target marketplaces (cross-listing multi-select)
  const [selectedConnectionIds, setSelectedConnectionIds] = useState<string[]>(
    []
  );

  // Active template & smart pricing controls
  const [activeTemplateId, setActiveTemplateId] = useState<string>(
    BUILTIN_STUDIO_TEMPLATES[0].id
  );
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const [pricingStrategy, setPricingStrategy] =
    useState<StudioPricingStrategy>("match_market");
  const [pricingAdjustment, setPricingAdjustment] = useState("0");
  const [minPriceFloor, setMinPriceFloor] = useState("0.99");
  const [roundToCents, setRoundToCents] = useState<"none" | "99" | "95">("none");

  // Local draft overrides per inventory item (price, qty) before/alongside server save
  const [priceOverrides, setPriceOverrides] = useState<Record<string, number>>(
    {}
  );
  const [qtyOverrides, setQtyOverrides] = useState<Record<string, number>>({});
  const [savingCell, setSavingCell] = useState<string | null>(null);

  // Table selection, filtering & sorting
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [readinessFilter, setReadinessFilter] = useState<
    "all" | ListingReadinessStatus
  >("all");
  const [gameFilter, setGameFilter] = useState<string>("all");
  const [searchText, setSearchText] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("readiness");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [studioPage, setStudioPage] = useState(1);
  const studioPrefs = useTablePrefs("listing-studio", STUDIO_COLUMNS, {
    defaultPageSize: 25,
  });
  const [bulkCondition, setBulkCondition] = useState("near_mint");

  // Batch publishing state
  const [publishing, setPublishing] = useState(false);
  const [publishProgress, setPublishProgress] = useState<{
    total: number;
    completed: number;
    mode: "publish" | "draft";
  } | null>(null);
  const [publishOutcomes, setPublishOutcomes] = useState<
    StudioPublishItemOutcome[]
  >([]);
  const [lastBatchPayloads, setLastBatchPayloads] = useState<
    Array<{
      inventoryItemId: string;
      connectionId: string;
      title: string;
      listingPrice: number;
      quantity: number;
    }>
  >([]);

  const loadStudio = useCallback(
    async (clearScope = false) => {
      setLoading(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams();
        if (!clearScope && !scopeCleared) {
          if (initialSessionId) params.set("sessionId", initialSessionId);
          else if (initialIds) params.set("ids", initialIds);
        }
        const qs = params.toString();
        const res = await fetch(`/api/listings/studio${qs ? `?${qs}` : ""}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok) {
          setLoadError(json.error || "Could not load Listing Studio.");
          return;
        }

        const loadedItems: StudioInventoryItem[] = json.items ?? [];
        const loadedConns: StudioMarketplaceConnection[] =
          json.connections ?? [];
        setItems(loadedItems);
        setConnections(loadedConns);
        setExistingListings(json.existingListings ?? []);
        if (Array.isArray(json.templates) && json.templates.length > 0) {
          setTemplates(json.templates);
        }

        setSelectedConnectionIds((prev) => {
          const valid = prev.filter((id) =>
            loadedConns.some((c) => c.id === id)
          );
          if (valid.length > 0) return valid;
          const firstLive =
            loadedConns.find((c) => c.status === "connected") ?? loadedConns[0];
          return firstLive ? [firstLive.id] : [];
        });
      } catch {
        setLoadError("Network error while loading Listing Studio.");
      } finally {
        setLoading(false);
      }
    },
    [initialIds, initialSessionId, scopeCleared]
  );

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const params = new URLSearchParams();
        if (!scopeCleared) {
          if (initialSessionId) params.set("sessionId", initialSessionId);
          else if (initialIds) params.set("ids", initialIds);
        }
        const qs = params.toString();
        const res = await fetch(`/api/listings/studio${qs ? `?${qs}` : ""}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setLoadError(json.error || "Could not load Listing Studio.");
          return;
        }
        const loadedItems: StudioInventoryItem[] = json.items ?? [];
        const loadedConns: StudioMarketplaceConnection[] =
          json.connections ?? [];
        setItems(loadedItems);
        setConnections(loadedConns);
        setExistingListings(json.existingListings ?? []);
        if (Array.isArray(json.templates) && json.templates.length > 0) {
          setTemplates(json.templates);
        }
        setSelectedConnectionIds((prev) => {
          const valid = prev.filter((id) =>
            loadedConns.some((c) => c.id === id)
          );
          if (valid.length > 0) return valid;
          const firstLive =
            loadedConns.find((c) => c.status === "connected") ?? loadedConns[0];
          return firstLive ? [firstLive.id] : [];
        });
      } catch {
        if (!cancelled) {
          setLoadError("Network error while loading Listing Studio.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [initialIds, initialSessionId, scopeCleared]);

  const activeTemplate = useMemo(
    () =>
      templates.find((t) => t.id === activeTemplateId) ??
      templates[0] ??
      BUILTIN_STUDIO_TEMPLATES[0],
    [templates, activeTemplateId]
  );

  const selectedConnections = useMemo(
    () => connections.filter((c) => selectedConnectionIds.includes(c.id)),
    [connections, selectedConnectionIds]
  );

  const primaryProvider = selectedConnections[0]?.provider ?? "ebay";

  function applyTemplatePreset(tpl: SavedListingTemplate) {
    setActiveTemplateId(tpl.id);
    setPricingStrategy(tpl.pricingStrategy);
    setPricingAdjustment(String(tpl.pricingAdjustment ?? 0));
    setMinPriceFloor(tpl.minPrice !== null ? String(tpl.minPrice) : "");
  }

  // Evaluate readiness, generated title, and net profit for every row
  const evaluatedRows = useMemo(() => {
    return items.map((item) => {
      const overridePrice =
        priceOverrides[item.id] !== undefined ? priceOverrides[item.id] : null;
      const overrideQuantity =
        qtyOverrides[item.id] !== undefined ? qtyOverrides[item.id] : null;

      const generated = generateListingFromTemplate(
        {
          sku: item.sku,
          card_name: item.card_name,
          game_slug: item.game_slug,
          set_name: item.set_name,
          card_number: item.card_number,
          rarity: item.rarity,
          finish: item.finish,
          printing: item.printing,
          language: item.language,
          condition: item.condition,
          scannedImageUrl: item.scanned_image_url ?? item.image_url,
          catalogImageUrl: item.catalog_image_url,
          imageUrl: item.image_url,
        },
        primaryProvider,
        activeTemplate
      );

      const readiness: ReadinessEvaluation = evaluateListingReadiness(item, {
        targetConnections: selectedConnections,
        existingListings,
        overridePrice,
        overrideQuantity,
        generatedTitle: generated.title,
      });

      const effectiveQty =
        overrideQuantity !== null
          ? overrideQuantity
          : readiness.availableQuantity;

      const profit = calculateMarketplaceProfit(
        readiness.effectivePrice,
        primaryProvider,
        item.acquisition_cost
      );

      return {
        item,
        readiness,
        generated,
        effectivePrice: readiness.effectivePrice,
        effectiveQty,
        profit,
      };
    });
  }, [
    items,
    priceOverrides,
    qtyOverrides,
    primaryProvider,
    activeTemplate,
    selectedConnections,
    existingListings,
  ]);

  // Batch summary KPIs
  const summary = useMemo(() => {
    let ready = 0;
    let needsReview = 0;
    let cannotList = 0;
    let grossValue = 0;
    let netProceeds = 0;
    let knownProfit = 0;
    let profitCount = 0;

    for (const r of evaluatedRows) {
      if (r.readiness.status === "ready") ready += 1;
      else if (r.readiness.status === "needs_review") needsReview += 1;
      else cannotList += 1;

      if (r.effectivePrice > 0 && r.effectiveQty > 0) {
        grossValue += r.effectivePrice * r.effectiveQty;
        netProceeds += r.profit.netProceeds * r.effectiveQty;
        if (r.profit.netProfit !== null) {
          knownProfit += r.profit.netProfit * r.effectiveQty;
          profitCount += 1;
        }
      }
    }

    return {
      total: evaluatedRows.length,
      ready,
      needsReview,
      cannotList,
      grossValue,
      netProceeds,
      knownProfit,
      profitCount,
    };
  }, [evaluatedRows]);

  const availableGames = useMemo(
    () =>
      Array.from(new Set(items.map((i) => i.game_slug).filter(Boolean))).sort(),
    [items]
  );

  // Filter & sort rows
  const filteredRows = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const filtered = evaluatedRows.filter((row) => {
      if (readinessFilter !== "all" && row.readiness.status !== readinessFilter) {
        return false;
      }
      if (gameFilter !== "all" && row.item.game_slug !== gameFilter) {
        return false;
      }
      if (q) {
        const hay = [
          row.item.card_name,
          row.item.set_name,
          row.item.card_number,
          row.item.sku,
          row.item.rarity,
          row.item.finish,
          row.generated.title,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortKey) {
        case "readiness":
          return (
            (READINESS_ORDER[a.readiness.status] -
              READINESS_ORDER[b.readiness.status]) *
            dir
          );
        case "card":
          return a.item.card_name.localeCompare(b.item.card_name) * dir;
        case "set":
          return (a.item.set_name || "").localeCompare(b.item.set_name || "") * dir;
        case "market":
          return (
            ((a.item.estimated_market_value ?? -1) -
              (b.item.estimated_market_value ?? -1)) *
            dir
          );
        case "price":
          return (a.effectivePrice - b.effectivePrice) * dir;
        case "quantity":
          return (a.effectiveQty - b.effectiveQty) * dir;
        case "sku":
          return a.item.sku.localeCompare(b.item.sku) * dir;
      }
    });
  }, [evaluatedRows, readinessFilter, gameFilter, searchText, sortKey, sortDir]);

  const studioPageCount = Math.max(
    1,
    Math.ceil(filteredRows.length / studioPrefs.pageSize)
  );
  const studioSafePage = Math.min(studioPage, studioPageCount);
  const studioPagedRows = filteredRows.slice(
    (studioSafePage - 1) * studioPrefs.pageSize,
    studioSafePage * studioPrefs.pageSize
  );
  const studioHiddenColClasses = STUDIO_COLUMNS.map((col, idx) => {
    if (studioPrefs.isVisible(col.id)) return "";
    const n = idx + 2;
    return `[&_th:nth-child(${n})]:hidden [&_td:nth-child(${n})]:hidden`;
  }).join(" ");
  const hasStudioFilters =
    Boolean(searchText.trim()) || gameFilter !== "all" || readinessFilter !== "all";

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "price" || key === "market" ? "desc" : "asc");
    }
  }

  function renderSortIcon(key: SortKey) {
    if (sortKey !== key) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sortDir === "asc" ? (
      <ArrowUp className="h-3 w-3 text-primary" />
    ) : (
      <ArrowDown className="h-3 w-3 text-primary" />
    );
  }

  function toggleConnection(id: string) {
    setSelectedConnectionIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function toggleSelectAllFiltered() {
    const allSelected =
      filteredRows.length > 0 &&
      filteredRows.every((r) => selectedIds.has(r.item.id));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredRows.map((r) => r.item.id)));
    }
  }

  function toggleOne(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Persist inline edit directly to inventory_items
  async function saveInlineField(
    inventoryItemId: string,
    fieldKey: string,
    patch: Record<string, unknown>
  ) {
    setSavingCell(`${inventoryItemId}:${fieldKey}`);
    try {
      const res = await fetch("/api/listings/studio", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inventoryItemId, ...patch }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify({
          variant: "error",
          title: "Could not save edit",
          description: json.error || "Please try again.",
        });
        return;
      }
      setItems((prev) =>
        prev.map((it) =>
          it.id === inventoryItemId ? { ...it, ...json.item } : it
        )
      );
    } catch {
      notify({ variant: "error", title: "Network error while saving edit" });
    } finally {
      setSavingCell((curr) =>
        curr === `${inventoryItemId}:${fieldKey}` ? null : curr
      );
    }
  }

  // Apply smart pricing rule to selected rows (or all visible rows if none selected)
  async function applySmartPricingToBatch() {
    const targets =
      selectedIds.size > 0
        ? evaluatedRows.filter((r) => selectedIds.has(r.item.id))
        : filteredRows;

    if (targets.length === 0) return;

    const rule: StudioPricingRule = {
      strategy: pricingStrategy,
      adjustmentValue: Number(pricingAdjustment) || 0,
      minPrice: minPriceFloor.trim() ? Number(minPriceFloor) : null,
      roundToCents,
    };

    const nextOverrides: Record<string, number> = { ...priceOverrides };
    let updatedCount = 0;
    let skippedReview = 0;

    for (const row of targets) {
      const result = computeSmartListingPrice({
        marketValue: row.item.estimated_market_value,
        acquisitionCost: row.item.acquisition_cost,
        provider: primaryProvider,
        rule,
        hasUncertainFinish: row.readiness.hasUncertainFinish,
      });

      if (result.needsReview || result.price === null) {
        skippedReview += 1;
        continue;
      }

      nextOverrides[row.item.id] = result.price;
      updatedCount += 1;
    }

    setPriceOverrides(nextOverrides);

    notify({
      variant: updatedCount > 0 ? "success" : "info",
      title: `Applied pricing to ${updatedCount} card${updatedCount === 1 ? "" : "s"}`,
      description:
        skippedReview > 0
          ? `${skippedReview} card(s) skipped for manual review (missing market price, cost, or unconfirmed finish).`
          : `Using ${STUDIO_PRICING_STRATEGY_LABELS[pricingStrategy]}.`,
    });

    // Persist updated prices in the background for updated items
    const toPersist = targets.filter(
      (r) =>
        nextOverrides[r.item.id] !== undefined &&
        nextOverrides[r.item.id] !== r.item.listing_price
    );
    for (const row of toPersist.slice(0, 50)) {
      void saveInlineField(row.item.id, "listing_price", {
        listing_price: nextOverrides[row.item.id],
      });
    }
  }

  async function applyBulkConditionToSelected() {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    for (const id of ids) {
      await saveInlineField(id, "condition", { condition: bulkCondition });
    }
    notify({
      variant: "success",
      title: `Updated condition on ${ids.length} card${ids.length === 1 ? "" : "s"}`,
    });
  }

  // Export CSV for any selected CSV-capable marketplace
  function handleExportCsvForConnection(conn: StudioMarketplaceConnection) {
    const targets =
      selectedIds.size > 0
        ? evaluatedRows.filter(
            (r) =>
              selectedIds.has(r.item.id) &&
              r.readiness.status !== "cannot_list"
          )
        : evaluatedRows.filter((r) => r.readiness.status !== "cannot_list");

    if (targets.length === 0) {
      notify({
        variant: "error",
        title: "No listable cards to export",
        description: "Fix blockers on at least one card before exporting.",
      });
      return;
    }

    const exported = exportListingsForProvider(
      conn.provider as MarketplaceProvider,
      targets.map((r) => ({
        sku: r.item.sku,
        title: r.generated.title,
        card_name: r.item.card_name,
        game_slug: r.item.game_slug,
        set_name: r.item.set_name,
        card_number: r.item.card_number,
        rarity: r.item.rarity,
        finish: r.item.finish,
        condition: r.item.condition,
        language: r.item.language,
        quantity: r.effectiveQty,
        listing_price: r.effectivePrice,
        estimated_market_value: r.item.estimated_market_value,
        currency: r.item.currency || baseCurrency,
        description: r.generated.description,
        image_url: r.generated.imageUrls[0] ?? null,
      })),
      { ebayRegion: conn.region }
    );

    const blob = new Blob([exported.csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exported.filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Reliable chunked batch publish with rate-limit backoff & retry support
  async function executeBatchPublish(
    payloads: Array<{
      inventoryItemId: string;
      connectionId: string;
      title: string;
      listingPrice: number;
      quantity: number;
    }>,
    mode: "publish" | "draft"
  ) {
    if (payloads.length === 0) return;
    setPublishing(true);
    setLastBatchPayloads(payloads);
    setPublishOutcomes([]);
    setPublishProgress({ total: payloads.length, completed: 0, mode });

    const chunkSize = 5;
    const accumulated: StudioPublishItemOutcome[] = [];

    for (let i = 0; i < payloads.length; i += chunkSize) {
      const chunk = payloads.slice(i, i + chunkSize);
      let attempt = 0;
      let chunkDone = false;

      while (attempt < 2 && !chunkDone) {
        attempt += 1;
        try {
          const res = await fetch("/api/listings/studio/publish", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ items: chunk, mode }),
          });
          if (res.status === 429 && attempt < 2) {
            await new Promise((r) => setTimeout(r, 1200));
            continue;
          }
          const json = await res.json();
          if (res.ok && Array.isArray(json.results)) {
            accumulated.push(...json.results);
          } else {
            for (const c of chunk) {
              const found = items.find((x) => x.id === c.inventoryItemId);
              const conn = connections.find((x) => x.id === c.connectionId);
              accumulated.push({
                inventoryItemId: c.inventoryItemId,
                connectionId: c.connectionId,
                provider: conn?.provider ?? "unknown",
                cardName: found?.card_name ?? "Card",
                sku: found?.sku ?? "",
                status: "failed",
                error: json.error || "Batch request failed.",
                retryable: true,
              });
            }
          }
          chunkDone = true;
        } catch {
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 900));
            continue;
          }
          for (const c of chunk) {
            const found = items.find((x) => x.id === c.inventoryItemId);
            const conn = connections.find((x) => x.id === c.connectionId);
            accumulated.push({
              inventoryItemId: c.inventoryItemId,
              connectionId: c.connectionId,
              provider: conn?.provider ?? "unknown",
              cardName: found?.card_name ?? "Card",
              sku: found?.sku ?? "",
              status: "failed",
              error: "Network interruption — click Retry Failed to resume.",
              retryable: true,
            });
          }
          chunkDone = true;
        }
      }

      setPublishOutcomes([...accumulated]);
      setPublishProgress({
        total: payloads.length,
        completed: Math.min(payloads.length, i + chunk.length),
        mode,
      });
    }

    setPublishing(false);

    const publishedCount = accumulated.filter(
      (r) => r.status === "published"
    ).length;
    const draftCount = accumulated.filter(
      (r) => r.status === "draft_created"
    ).length;
    const failedCount = accumulated.filter((r) => r.status === "failed").length;

    notify({
      variant: failedCount === 0 ? "success" : "info",
      title:
        mode === "publish"
          ? `Batch complete: ${publishedCount} live, ${draftCount} draft(s)`
          : `Staged ${draftCount} draft listing(s)`,
      description:
        failedCount > 0
          ? `${failedCount} listing(s) need attention — review below or click Retry Failed.`
          : "Inventory quantities and channel states synced.",
    });

    await loadStudio();
  }

  async function handleStartPublish(mode: "publish" | "draft") {
    if (selectedConnections.length === 0) {
      notify({
        variant: "error",
        title: "Select at least one marketplace",
        description: "Choose one or more connected channels above before publishing.",
      });
      return;
    }

    const baseRows =
      selectedIds.size > 0
        ? evaluatedRows.filter((r) => selectedIds.has(r.item.id))
        : evaluatedRows.filter((r) => r.readiness.status === "ready");

    const eligibleRows = baseRows.filter(
      (r) => r.readiness.status !== "cannot_list"
    );

    if (eligibleRows.length === 0) {
      notify({
        variant: "error",
        title: "No eligible cards ready to publish",
        description:
          selectedIds.size > 0
            ? "Fix blockers on the selected cards (price > $0, stock > 0, valid condition)."
            : "Review exceptions or select specific cards to publish.",
      });
      return;
    }

    const payloads: Array<{
      inventoryItemId: string;
      connectionId: string;
      title: string;
      listingPrice: number;
      quantity: number;
    }> = [];

    for (const row of eligibleRows) {
      for (const conn of selectedConnections) {
        const gen = generateListingFromTemplate(
          {
            sku: row.item.sku,
            card_name: row.item.card_name,
            game_slug: row.item.game_slug,
            set_name: row.item.set_name,
            card_number: row.item.card_number,
            rarity: row.item.rarity,
            finish: row.item.finish,
            printing: row.item.printing,
            language: row.item.language,
            condition: row.item.condition,
            scannedImageUrl: row.item.scanned_image_url ?? row.item.image_url,
            catalogImageUrl: row.item.catalog_image_url,
            imageUrl: row.item.image_url,
          },
          conn.provider,
          activeTemplate
        );

        payloads.push({
          inventoryItemId: row.item.id,
          connectionId: conn.id,
          title: gen.title,
          listingPrice: row.effectivePrice,
          quantity: row.effectiveQty,
        });
      }
    }

    await executeBatchPublish(payloads, mode);
  }

  async function handleRetryFailed() {
    const failedKeys = new Set(
      publishOutcomes
        .filter((o) => o.status === "failed")
        .map((o) => `${o.connectionId}:${o.inventoryItemId}`)
    );
    const retryPayloads = lastBatchPayloads.filter((p) =>
      failedKeys.has(`${p.connectionId}:${p.inventoryItemId}`)
    );
    if (retryPayloads.length === 0) return;
    await executeBatchPublish(
      retryPayloads,
      publishProgress?.mode ?? "publish"
    );
  }

  const failedOutcomes = publishOutcomes.filter((o) => o.status === "failed");
  const targetPublishCount =
    selectedIds.size > 0
      ? evaluatedRows.filter(
          (r) =>
            selectedIds.has(r.item.id) && r.readiness.status !== "cannot_list"
        ).length
      : summary.ready;

  const cellInputClass =
    "h-7 w-full rounded border border-transparent bg-transparent px-1.5 text-xs text-foreground transition-colors hover:border-border focus:border-primary focus:bg-background focus:outline-none focus:ring-1 focus:ring-primary/30";
  const cellSelectClass =
    "h-7 w-full rounded border border-transparent bg-transparent px-1 text-xs text-foreground transition-colors hover:border-border focus:border-primary focus:bg-background focus:outline-none focus:ring-1 focus:ring-primary/30 cursor-pointer";
  const currencySymbol =
    formatCurrencyValue(0, baseCurrency).replace(/[0-9.,\s]/g, "") ||
    baseCurrency.toUpperCase();

  return (
    <div className="space-y-4">
      <PageHeader
        title="Listing Studio"
        description={`${businessName} · Exception-based bulk listing: review exceptions, apply pricing templates, select marketplaces, and publish safely.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Listings", href: "/listings" },
          { label: "Listing Studio" },
        ]}
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              className="h-9"
              onClick={() => setTemplateDialogOpen(true)}
            >
              <FileText className="mr-1.5 h-3.5 w-3.5" />
              Templates ({templates.length})
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-9"
              nativeButton={false}
              render={<Link href="/listings" />}
            >
              Manage Active Listings
            </Button>
            <Button
              size="sm"
              className="h-9"
              disabled={
                publishing ||
                targetPublishCount === 0 ||
                selectedConnections.length === 0
              }
              onClick={() => void handleStartPublish("publish")}
            >
              {publishing ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="mr-1.5 h-3.5 w-3.5" />
              )}
              Publish {targetPublishCount} Ready Card
              {targetPublishCount === 1 ? "" : "s"}
              {selectedConnections.length > 1
                ? ` × ${selectedConnections.length} Channels`
                : ""}
            </Button>
          </>
        }
      />

      {/* Scoped Source Banner (when opened from Scanning or Inventory selection) */}
      {(initialSessionId || initialIds) && !scopeCleared && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            <span>
              {initialSessionId
                ? `Loaded cards imported from Scan Session #${initialSessionId.slice(0, 8).toUpperCase()}.`
                : `Loaded ${items.length} selected card(s) from Inventory.`}
            </span>
          </div>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              setScopeCleared(true);
              void loadStudio(true);
            }}
          >
            Show All Available Inventory
          </Button>
        </div>
      )}

      {loadError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Could not load Listing Studio</AlertTitle>
          <AlertDescription className="text-xs">{loadError}</AlertDescription>
        </Alert>
      )}

      {/* Phase 2 & 9: Exception-Based Batch Readiness Summary */}
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
        <button
          type="button"
          onClick={() => setReadinessFilter("all")}
          className={`rounded-xl border p-3.5 text-left transition-all ${
            readinessFilter === "all"
              ? "border-primary bg-primary/5 ring-1 ring-primary/30"
              : "bg-card hover:border-border/80"
          }`}
        >
          <p className="text-[11px] font-medium text-muted-foreground">
            Total Cards
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums">{summary.total}</p>
        </button>

        <button
          type="button"
          onClick={() => setReadinessFilter("ready")}
          className={`rounded-xl border p-3.5 text-left transition-all ${
            readinessFilter === "ready"
              ? "border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/30"
              : "bg-card hover:border-emerald-500/40"
          }`}
        >
          <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            Ready to Publish
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {summary.ready}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setReadinessFilter("needs_review")}
          className={`rounded-xl border p-3.5 text-left transition-all ${
            readinessFilter === "needs_review"
              ? "border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/30"
              : "bg-card hover:border-amber-500/40"
          }`}
        >
          <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
            Needs Review
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {summary.needsReview}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setReadinessFilter("cannot_list")}
          className={`rounded-xl border p-3.5 text-left transition-all ${
            readinessFilter === "cannot_list"
              ? "border-destructive bg-destructive/10 ring-1 ring-destructive/30"
              : "bg-card hover:border-destructive/40"
          }`}
        >
          <p className="text-[11px] font-medium text-destructive">Cannot List</p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-destructive">
            {summary.cannotList}
          </p>
        </button>

        <div className="rounded-xl border bg-card p-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Est. Listing Value
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums">
            {formatCurrencyValue(summary.grossValue, baseCurrency)}
          </p>
          <p className="text-[10px] text-muted-foreground tabular-nums">
            Net: {formatCurrencyValue(summary.netProceeds, baseCurrency)}
          </p>
        </div>

        <div className="rounded-xl border bg-card p-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Est. Net Profit
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {summary.profitCount > 0
              ? formatCurrencyValue(summary.knownProfit, baseCurrency)
              : "—"}
          </p>
          <p className="text-[10px] text-muted-foreground">
            {summary.profitCount > 0
              ? `Across ${summary.profitCount} costed card(s)`
              : "Add Acq. Cost to track profit"}
          </p>
        </div>
      </div>

      {/* Phase 7: Cross-Listing Marketplace Multi-Selector + Phase 4 & 6 Template/Smart Pricing Deck */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Marketplaces Selector */}
        <Card className="lg:col-span-5 shadow-xs">
          <CardHeader className="pb-2.5">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
                <Store className="h-4 w-4 text-primary" />
                Target Marketplaces (Cross-List)
              </CardTitle>
              <Link
                href="/marketplaces"
                className="text-[11px] text-primary hover:underline"
              >
                Manage Connections
              </Link>
            </div>
            <CardDescription className="text-xs">
              Select one or more channels. One authoritative inventory quantity
              is maintained across all listings.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {connections.length === 0 ? (
              <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                No marketplaces connected yet.{" "}
                <Link
                  href="/marketplaces"
                  className="font-medium text-primary underline"
                >
                  Connect a marketplace
                </Link>{" "}
                to publish directly or export channel CSVs.
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {connections.map((conn) => {
                  const active = selectedConnectionIds.includes(conn.id);
                  const isLive = conn.status === "connected";
                  return (
                    <button
                      key={conn.id}
                      type="button"
                      onClick={() => toggleConnection(conn.id)}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-all ${
                        active
                          ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary/30"
                          : "border-border bg-background text-muted-foreground hover:border-border/80 hover:text-foreground"
                      }`}
                    >
                      <MarketplaceIcon
                        provider={conn.provider as MarketplaceProvider}
                        size="sm"
                      />
                      <span className="font-medium">
                        {PROVIDER_LABELS[conn.provider] ?? conn.provider}
                      </span>
                      <Badge
                        variant={isLive ? "secondary" : "outline"}
                        className="text-[9px] px-1 py-0 h-4"
                      >
                        {isLive ? "Live API" : "CSV"}
                      </Badge>
                    </button>
                  );
                })}
              </div>
            )}

            {selectedConnections.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {selectedConnections.map((conn) => (
                  <Button
                    key={`csv-${conn.id}`}
                    type="button"
                    size="xs"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={() => handleExportCsvForConnection(conn)}
                  >
                    <Download className="mr-1 h-3 w-3" />
                    Export {PROVIDER_LABELS[conn.provider] ?? conn.provider} CSV
                  </Button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Template & Smart Pricing Controls */}
        <Card className="lg:col-span-7 shadow-xs">
          <CardHeader className="pb-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
                <Layers className="h-4 w-4 text-primary" />
                Template &amp; Smart Pricing
              </CardTitle>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setTemplateDialogOpen(true)}
              >
                Save / Edit Templates
              </Button>
            </div>
            <CardDescription className="text-xs">
              Apply a saved listing template and calculate prices with
              marketplace fees &amp; minimum floor protection.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-12">
              <div className="sm:col-span-5">
                <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                  Listing Template
                </label>
                <select
                  value={activeTemplateId}
                  onChange={(e) => {
                    const tpl = templates.find((t) => t.id === e.target.value);
                    if (tpl) applyTemplatePreset(tpl);
                  }}
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                >
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                  Pricing Strategy
                </label>
                <select
                  value={pricingStrategy}
                  onChange={(e) =>
                    setPricingStrategy(e.target.value as StudioPricingStrategy)
                  }
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                >
                  {(
                    Object.entries(STUDIO_PRICING_STRATEGY_LABELS) as Array<
                      [StudioPricingStrategy, string]
                    >
                  ).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                  {pricingStrategy.includes("percent") ||
                  pricingStrategy === "profit_margin"
                    ? "Value (%)"
                    : `Value (${currencySymbol})`}
                </label>
                <Input
                  type="number"
                  step="0.01"
                  value={pricingAdjustment}
                  onChange={(e) => setPricingAdjustment(e.target.value)}
                  disabled={pricingStrategy === "match_market"}
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <div className="w-28">
                <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                  Min Price ({currencySymbol})
                </label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={minPriceFloor}
                  onChange={(e) => setMinPriceFloor(e.target.value)}
                  placeholder="0.99"
                  className="h-8 text-xs"
                />
              </div>

              <div className="w-28">
                <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                  Rounding
                </label>
                <select
                  value={roundToCents}
                  onChange={(e) =>
                    setRoundToCents(e.target.value as "none" | "99" | "95")
                  }
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                >
                  <option value="none">Exact</option>
                  <option value="99">End in .99</option>
                  <option value="95">End in .95</option>
                </select>
              </div>

              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-8 text-xs"
                onClick={() => void applySmartPricingToBatch()}
              >
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                Apply Pricing to{" "}
                {selectedIds.size > 0
                  ? `${selectedIds.size} Selected`
                  : `All (${filteredRows.length})`}
              </Button>

              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs ml-auto"
                disabled={
                  publishing ||
                  targetPublishCount === 0 ||
                  selectedConnections.length === 0
                }
                onClick={() => void handleStartPublish("draft")}
              >
                Stage as Drafts
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Phase 8: Batch Publishing Progress & Error Retry Panel */}
      {(publishProgress || publishOutcomes.length > 0) && (
        <Card className="border-primary/30 shadow-xs">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                {publishing ? (
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                ) : failedOutcomes.length === 0 ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-500" />
                )}
                Batch Publish Progress (
                {publishProgress?.completed ?? publishOutcomes.length} /{" "}
                {publishProgress?.total ?? publishOutcomes.length})
              </CardTitle>
              <div className="flex items-center gap-2">
                {failedOutcomes.length > 0 && !publishing && (
                  <Button
                    type="button"
                    size="xs"
                    onClick={() => void handleRetryFailed()}
                  >
                    <RotateCcw className="mr-1 h-3 w-3" />
                    Retry Failed ({failedOutcomes.length})
                  </Button>
                )}
                {!publishing && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setPublishProgress(null);
                      setPublishOutcomes([]);
                    }}
                  >
                    Dismiss
                  </Button>
                )}
              </div>
            </div>
            {publishProgress && (
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-all duration-300"
                  style={{
                    width: `${Math.round(
                      (publishProgress.completed /
                        Math.max(1, publishProgress.total)) *
                        100
                    )}%`,
                  }}
                />
              </div>
            )}
          </CardHeader>
          {publishOutcomes.length > 0 && (
            <CardContent className="pt-1">
              <div className="max-h-48 overflow-y-auto divide-y rounded-md border text-xs">
                {publishOutcomes.map((out, idx) => (
                  <div
                    key={`${out.connectionId}-${out.inventoryItemId}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {out.status === "published" ||
                      out.status === "draft_created" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      ) : out.status === "skipped_duplicate" ? (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
                      )}
                      <span className="font-medium truncate">{out.cardName}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {PROVIDER_LABELS[out.provider] ?? out.provider}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2 text-[11px]">
                      {out.status === "published" && (
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                          Live
                        </span>
                      )}
                      {out.status === "draft_created" && (
                        <span className="text-primary font-medium">
                          Draft Ready
                        </span>
                      )}
                      {out.status === "skipped_duplicate" && (
                        <span className="text-amber-600 dark:text-amber-400">
                          Skipped (already live)
                        </span>
                      )}
                      {out.status === "failed" && (
                        <span className="text-destructive">{out.error}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          )}
        </Card>
      )}

      {/* Phase 3: Spreadsheet-Style Bulk Listing Editor */}
      <Card className="shadow-xs overflow-hidden">
        <CardHeader className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
              <div className="relative flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search card, set, SKU, rarity..."
                  className="h-8 pl-8 text-xs"
                />
              </div>

              <select
                value={gameFilter}
                onChange={(e) => setGameFilter(e.target.value)}
                className="h-8 rounded-md border bg-background px-2 text-xs"
              >
                <option value="all">All Games</option>
                {availableGames.map((slug) => (
                  <option key={slug} value={slug}>
                    {SUPPORTED_GAMES.find((g) => g.slug === slug)?.name ??
                      slug.toUpperCase()}
                  </option>
                ))}
              </select>

              <Button
                type="button"
                size="xs"
                variant="outline"
                className="h-8"
                onClick={() => void loadStudio()}
                aria-label="Refresh inventory"
                title="Refresh inventory"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                />
              </Button>
              <ClearFiltersButton
                show={hasStudioFilters}
                onClick={() => {
                  setReadinessFilter("all");
                  setGameFilter("all");
                  setSearchText("");
                  setStudioPage(1);
                }}
              />
              <TableColumnsMenu columns={STUDIO_COLUMNS} prefs={studioPrefs} />
            </div>

            {selectedIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-primary/5 px-2.5 py-1 text-xs">
                <span className="font-medium">
                  {selectedIds.size} selected
                </span>
                <select
                  value={bulkCondition}
                  onChange={(e) => setBulkCondition(e.target.value)}
                  className="h-6 rounded border bg-background px-1.5 text-[11px]"
                >
                  <option value="near_mint">Near Mint</option>
                  <option value="lightly_played">Lightly Played</option>
                  <option value="moderately_played">Moderately Played</option>
                  <option value="heavily_played">Heavily Played</option>
                  <option value="damaged">Damaged</option>
                </select>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="h-6 text-[11px]"
                  onClick={() => void applyBulkConditionToSelected()}
                >
                  Apply Condition
                </Button>
              </div>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading inventory &amp; marketplace policies...
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-14 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted">
                <Layers className="h-5 w-5 text-muted-foreground/70" />
              </div>
              <p className="text-sm font-medium">No cards match this view</p>
              <p className="max-w-sm text-xs text-muted-foreground">
                {items.length === 0
                  ? "Add cards to inventory first, then return here to list them."
                  : "Change the search, game, or readiness filter to see more cards."}
              </p>
              {items.length === 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-1 h-8 text-xs"
                  nativeButton={false}
                  render={<Link href="/scanning" />}
                >
                  Go to Scanning
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-1 h-8 text-xs"
                  onClick={() => {
                    setReadinessFilter("all");
                    setGameFilter("all");
                    setSearchText("");
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
          ) : (
            <div
              className={`table-scroll max-h-[640px] w-full overflow-y-auto [&_tbody_td]:py-2 ${
                studioPrefs.density === "compact" ? "[&_tbody_td]:!py-1.5" : ""
              } ${studioHiddenColClasses}`}
            >
              <table className="w-full min-w-[1260px] border-collapse text-xs">
                <thead className="sticky top-0 z-10 border-y bg-muted/95 backdrop-blur text-[11px] text-muted-foreground">
                  <tr>
                    <th className="w-10 px-2.5 py-2.5 text-left">
                      <input
                        type="checkbox"
                        checked={
                          filteredRows.length > 0 &&
                          filteredRows.every((r) => selectedIds.has(r.item.id))
                        }
                        onChange={toggleSelectAllFiltered}
                        aria-label="Select all cards"
                      />
                    </th>
                    <th className="w-[260px] px-2 py-2.5 text-left font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort("card")}
                        className="inline-flex items-center gap-1 hover:text-foreground"
                      >
                        Card &amp; Generated Title {renderSortIcon("card")}
                      </button>
                    </th>
                    <th className="w-[140px] px-2 py-2.5 text-left font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort("set")}
                        className="inline-flex items-center gap-1 hover:text-foreground"
                      >
                        Set {renderSortIcon("set")}
                      </button>
                    </th>
                    <th className="w-[115px] px-2 py-2.5 text-left font-medium">
                      Rarity
                    </th>
                    <th className="w-[120px] px-2 py-2.5 text-left font-medium">
                      Finish
                    </th>
                    <th className="w-[125px] px-2 py-2.5 text-left font-medium">
                      Condition
                    </th>
                    <th className="w-[95px] px-2 py-2.5 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort("market")}
                        className="ml-auto inline-flex items-center gap-1 hover:text-foreground"
                      >
                        Market {renderSortIcon("market")}
                      </button>
                    </th>
                    <th className="w-[125px] px-2 py-2.5 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort("price")}
                        className="ml-auto inline-flex items-center gap-1 hover:text-foreground"
                      >
                        Listing Price {renderSortIcon("price")}
                      </button>
                    </th>
                    <th className="w-[70px] px-2 py-2.5 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort("quantity")}
                        className="ml-auto inline-flex items-center gap-1 hover:text-foreground"
                      >
                        Qty {renderSortIcon("quantity")}
                      </button>
                    </th>
                    <th className="w-[115px] px-2 py-2.5 text-left font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort("sku")}
                        className="inline-flex items-center gap-1 hover:text-foreground"
                      >
                        SKU {renderSortIcon("sku")}
                      </button>
                    </th>
                    <th className="w-[180px] px-2 py-2.5 text-left font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort("readiness")}
                        className="inline-flex items-center gap-1 hover:text-foreground"
                      >
                        Readiness {renderSortIcon("readiness")}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {studioPagedRows.map((row) => {
                    const { item, readiness, generated, effectivePrice, effectiveQty, profit } =
                      row;
                    const isSelected = selectedIds.has(item.id);
                    const thumb =
                      item.scanned_image_url ||
                      item.image_url ||
                      item.catalog_image_url;

                    return (
                      <tr
                        key={item.id}
                        className={`transition-colors hover:bg-muted/30 ${
                          isSelected ? "bg-primary/5" : "bg-card"
                        }`}
                      >
                        <td className="px-2.5 py-2 align-middle">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleOne(item.id)}
                            aria-label={`Select ${item.card_name}`}
                          />
                        </td>

                        {/* Card + Auto-generated Title Preview */}
                        <td className="px-2 py-2 align-middle">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="h-10 w-7 shrink-0 overflow-hidden rounded border bg-muted/40">
                              {thumb ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={thumb}
                                  alt={item.card_name}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <span className="flex h-full w-full items-center justify-center text-[9px] text-muted-foreground">
                                  No img
                                </span>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <input
                                key={`${item.id}-name-${item.card_name}`}
                                type="text"
                                defaultValue={item.card_name}
                                onBlur={(e) => {
                                  const next = e.currentTarget.value.trim();
                                  if (next && next !== item.card_name) {
                                    void saveInlineField(item.id, "card_name", {
                                      card_name: next,
                                    });
                                  }
                                }}
                                className={`${cellInputClass} font-medium`}
                              />
                              <p
                                className="truncate px-1.5 text-[10px] text-muted-foreground"
                                title={generated.title}
                              >
                                {generated.title}
                              </p>
                            </div>
                          </div>
                        </td>

                        {/* Set */}
                        <td className="px-1.5 py-2 align-middle">
                          <input
                            key={`${item.id}-set-${item.set_name ?? ""}`}
                            type="text"
                            defaultValue={item.set_name ?? ""}
                            placeholder="Set name"
                            onBlur={(e) => {
                              const next = e.currentTarget.value.trim();
                              if (next !== (item.set_name ?? "")) {
                                void saveInlineField(item.id, "set_name", {
                                  set_name: next || null,
                                });
                              }
                            }}
                            className={cellInputClass}
                          />
                        </td>

                        {/* Rarity */}
                        <td className="px-1.5 py-2 align-middle">
                          <input
                            key={`${item.id}-rarity-${item.rarity ?? ""}`}
                            type="text"
                            defaultValue={item.rarity ?? ""}
                            placeholder="Rarity"
                            onBlur={(e) => {
                              const next = e.currentTarget.value.trim();
                              if (next !== (item.rarity ?? "")) {
                                void saveInlineField(item.id, "rarity", {
                                  rarity: next || null,
                                });
                              }
                            }}
                            className={cellInputClass}
                          />
                        </td>

                        {/* Finish */}
                        <td className="px-1.5 py-2 align-middle">
                          <select
                            value={item.finish || ""}
                            disabled={savingCell === `${item.id}:finish`}
                            onChange={(e) => {
                              const next = e.target.value;
                              if (next !== (item.finish || "")) {
                                void saveInlineField(item.id, "finish", {
                                  finish: next || null,
                                });
                              }
                            }}
                            className={`${cellSelectClass} ${
                              readiness.hasUncertainFinish
                                ? "border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-300"
                                : ""
                            }`}
                          >
                            <option value="">Unconfirmed</option>
                            <option value="normal">Non-Foil</option>
                            <option value="holofoil">Holofoil</option>
                            <option value="reverseHolofoil">Reverse Holo</option>
                            <option value="foil">Foil</option>
                            <option value="etched">Etched Foil</option>
                            {item.finish &&
                              ![
                                "normal",
                                "holofoil",
                                "reverseHolofoil",
                                "foil",
                                "etched",
                                "unknown",
                              ].includes(item.finish) && (
                                <option value={item.finish}>{item.finish}</option>
                              )}
                          </select>
                        </td>

                        {/* Condition */}
                        <td className="px-1.5 py-2 align-middle">
                          <select
                            value={item.condition}
                            disabled={savingCell === `${item.id}:condition`}
                            onChange={(e) => {
                              const next = e.target.value;
                              if (next !== item.condition) {
                                void saveInlineField(item.id, "condition", {
                                  condition: next,
                                });
                              }
                            }}
                            className={cellSelectClass}
                          >
                            <option value="near_mint">Near Mint</option>
                            <option value="lightly_played">Lightly Played</option>
                            <option value="moderately_played">
                              Moderately Played
                            </option>
                            <option value="heavily_played">Heavily Played</option>
                            <option value="damaged">Damaged</option>
                          </select>
                        </td>

                        {/* Market Price */}
                        <td className="px-2 py-2 align-middle text-right tabular-nums">
                          {item.estimated_market_value !== null ? (
                            <span className="font-medium">
                              {formatCurrencyValue(
                                Number(item.estimated_market_value),
                                item.currency || baseCurrency
                              )}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>

                        {/* Listing Price + Est. Net Profit */}
                        <td className="px-1.5 py-2 align-middle text-right tabular-nums">
                          <div className="relative flex items-center">
                            <span className="pointer-events-none absolute left-1.5 text-[10px] text-muted-foreground">
                              {currencySymbol}
                            </span>
                            <input
                              key={`${item.id}-price-${effectivePrice}`}
                              type="text"
                              inputMode="decimal"
                              defaultValue={
                                effectivePrice > 0
                                  ? effectivePrice.toFixed(2)
                                  : ""
                              }
                              placeholder="0.00"
                              onBlur={(e) => {
                                const raw = e.currentTarget.value
                                  .replace(/[$,\s]/g, "")
                                  .trim();
                                const num = Number(raw);
                                if (Number.isFinite(num) && num >= 0) {
                                  const rounded = Number(num.toFixed(2));
                                  setPriceOverrides((prev) => ({
                                    ...prev,
                                    [item.id]: rounded,
                                  }));
                                  if (rounded !== item.listing_price) {
                                    void saveInlineField(
                                      item.id,
                                      "listing_price",
                                      { listing_price: rounded }
                                    );
                                  }
                                }
                              }}
                              className={`${cellInputClass} pl-7 text-right font-mono font-semibold`}
                            />
                          </div>
                          {effectivePrice > 0 && (
                            <p className="px-1 text-[10px] text-muted-foreground">
                              {profit.netProfit !== null
                                ? `Profit: ${profit.netProfit >= 0 ? "+" : ""}${formatCurrencyValue(
                                    profit.netProfit,
                                    item.currency || baseCurrency
                                  )}`
                                : `Net: ${formatCurrencyValue(
                                    profit.netProceeds,
                                    item.currency || baseCurrency
                                  )}`}
                            </p>
                          )}
                        </td>

                        {/* Quantity */}
                        <td className="px-1.5 py-2 align-middle text-right tabular-nums">
                          <input
                            key={`${item.id}-qty-${effectiveQty}`}
                            type="number"
                            min={1}
                            max={Math.max(1, readiness.availableQuantity)}
                            defaultValue={effectiveQty}
                            onBlur={(e) => {
                              const num = Number.parseInt(
                                e.currentTarget.value,
                                10
                              );
                              if (Number.isFinite(num) && num >= 1) {
                                setQtyOverrides((prev) => ({
                                  ...prev,
                                  [item.id]: num,
                                }));
                              }
                            }}
                            className={`${cellInputClass} text-right font-mono`}
                          />
                          <p className="px-1 text-[9px] text-muted-foreground">
                            of {readiness.availableQuantity}
                          </p>
                        </td>

                        {/* SKU */}
                        <td className="px-1.5 py-2 align-middle">
                          <input
                            key={`${item.id}-sku-${item.sku}`}
                            type="text"
                            defaultValue={item.sku}
                            onBlur={(e) => {
                              const next = e.currentTarget.value.trim();
                              if (next && next !== item.sku) {
                                void saveInlineField(item.id, "sku", {
                                  sku: next,
                                });
                              }
                            }}
                            className={`${cellInputClass} font-mono text-[11px]`}
                          />
                        </td>

                        {/* Readiness Status + Issues */}
                        <td className="px-2 py-2 align-middle">
                          {readiness.status === "ready" ? (
                            <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px]">
                              <CheckCircle2 className="mr-1 h-3 w-3" />
                              Ready
                            </Badge>
                          ) : readiness.status === "needs_review" ? (
                            <div className="space-y-0.5">
                              <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 text-[10px]">
                                <AlertTriangle className="mr-1 h-3 w-3" />
                                Needs Review
                              </Badge>
                              <p
                                className="line-clamp-2 text-[10px] text-amber-700/90 dark:text-amber-300/90"
                                title={readiness.warnings
                                  .map((w) => w.message)
                                  .join(" • ")}
                              >
                                {readiness.warnings[0]?.message}
                              </p>
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              <Badge
                                variant="destructive"
                                className="text-[10px]"
                              >
                                <XCircle className="mr-1 h-3 w-3" />
                                Cannot List
                              </Badge>
                              <p
                                className="line-clamp-2 text-[10px] text-destructive"
                                title={readiness.blockers
                                  .map((b) => b.message)
                                  .join(" • ")}
                              >
                                {readiness.blockers[0]?.message}
                              </p>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {filteredRows.length > 0 && (
            <TablePagination
              page={studioSafePage}
              pageCount={studioPageCount}
              pageSize={studioPrefs.pageSize}
              total={filteredRows.length}
              onPageChange={setStudioPage}
              onPageSizeChange={(size) => {
                studioPrefs.setPageSize(size);
                setStudioPage(1);
              }}
            />
          )}
        </CardContent>
      </Card>

      <TemplateManagerDialog
        open={templateDialogOpen}
        onOpenChange={setTemplateDialogOpen}
        templates={templates}
        onTemplatesChange={setTemplates}
        onSelectTemplate={applyTemplatePreset}
      />
    </div>
  );
}
