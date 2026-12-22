"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  Info,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Store,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { PageHeader } from "@/components/shared/page-header";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { ListingCardImage } from "@/components/listings/listing-card-image";
import {
  asProvider,
  formatConditionLabel,
  getProviderDisplayName,
} from "@/components/listings/listing-types";
import { useToast } from "@/components/shared/toast-provider";
import {
  buildPublishPayloads,
  buildRetryPayloads,
  createProviderLabel,
  getActiveListingConnectionIds,
  getAvailableQuantity,
  isItemAlreadyListed,
  resolveCreateItemImageUrls,
  summarizePublishOutcomes,
  suggestCreateListingPrice,
  type CreateListingPayload,
} from "@/lib/listings/create-workflow";
import {
  calculateMarketplaceProfit,
  computeSmartListingPrice,
  STUDIO_PRICING_STRATEGY_LABELS,
} from "@/lib/listings/pricing";
import {
  toStudioPricingRule,
  type SavedSmartPricingDefaults,
} from "@/lib/listings/pricing-defaults";
import type {
  ExistingListingRef,
  StudioInventoryItem,
  StudioMarketplaceConnection,
} from "@/lib/listings/readiness";
import type { SavedListingTemplate } from "@/lib/listings/templates";
import type { StudioPublishItemOutcome } from "@/app/api/listings/studio/publish/route";
import { formatCurrencyAmount } from "@/lib/marketplaces/fee-schedules";
import { cn } from "@/lib/utils";

interface CreateListingsWorkspaceProps {
  businessName: string;
  baseCurrency: string;
  presetConnectionId?: string;
  presetInventoryItemId?: string;
}

interface CurrencyTotals {
  currency: string;
  value: number;
  fees: number;
  profit: number;
  costedCount: number;
  totalCount: number;
}

const CHUNK_SIZE = 10;

function isSelectableConnection(conn: StudioMarketplaceConnection): boolean {
  return conn.status === "connected" || conn.status === "csv_only";
}

function connectionStatusLabel(status: string): string {
  if (status === "connected") return "Connected";
  if (status === "csv_only") return "CSV export only";
  return "Not connected";
}

function gameLabel(slug: string): string {
  return slug
    .split("-")
    .map((part) =>
      part.length <= 3 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)
    )
    .join(" ");
}

export function CreateListingsWorkspace({
  businessName,
  baseCurrency,
  presetConnectionId,
  presetInventoryItemId,
}: CreateListingsWorkspaceProps) {
  const { notify } = useToast();

  const [items, setItems] = useState<StudioInventoryItem[]>([]);
  const [connections, setConnections] = useState<StudioMarketplaceConnection[]>(
    []
  );
  const [existingListings, setExistingListings] = useState<
    ExistingListingRef[]
  >([]);
  const [templates, setTemplates] = useState<SavedListingTemplate[]>([]);
  const [smartDefaults, setSmartDefaults] = useState<SavedSmartPricingDefaults>(
    {
      strategy: "match_market",
      adjustmentValue: 0,
      minPrice: 0.99,
      roundToCents: "none",
    }
  );

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [gameFilter, setGameFilter] = useState("all");
  const [inStockOnly, setInStockOnly] = useState(true);
  const [unlistedOnly, setUnlistedOnly] = useState(false);

  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(
    new Set()
  );
  const [selectedConnectionIds, setSelectedConnectionIds] = useState<string[]>(
    []
  );
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [templateId, setTemplateId] = useState("auto");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showAllSelected, setShowAllSelected] = useState(false);

  const [submitting, setSubmitting] = useState<"publish" | "draft" | null>(
    null
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [reviewAttempted, setReviewAttempted] = useState(false);
  const [outcomes, setOutcomes] = useState<StudioPublishItemOutcome[]>([]);
  const [lastPayloads, setLastPayloads] = useState<CreateListingPayload[]>([]);
  const [lastMode, setLastMode] = useState<"publish" | "draft">("publish");

  useEffect(() => {
    let active = true;

    async function loadInitial() {
      try {
        const [studioRes, pricingRes] = await Promise.all([
          fetch("/api/listings/studio"),
          fetch("/api/listings/pricing-settings"),
        ]);
        const studioJson = await studioRes.json().catch(() => ({}));
        if (!studioRes.ok) {
          throw new Error(studioJson.error || "Could not load inventory.");
        }
        const pricingJson = pricingRes.ok
          ? await pricingRes.json().catch(() => ({}))
          : {};

        if (!active) return;
        const loadedItems: StudioInventoryItem[] = Array.isArray(
          studioJson.items
        )
          ? studioJson.items
          : [];
        const loadedConnections: StudioMarketplaceConnection[] =
          Array.isArray(studioJson.connections)
            ? studioJson.connections
            : [];
        setItems(loadedItems);
        setConnections(loadedConnections);
        setExistingListings(
          Array.isArray(studioJson.existingListings)
            ? studioJson.existingListings
            : []
        );
        setTemplates(
          Array.isArray(studioJson.templates) ? studioJson.templates : []
        );
        const selectableConnections = loadedConnections.filter(
          isSelectableConnection
        );
        const presetConnection = presetConnectionId
          ? selectableConnections.find((conn) => conn.id === presetConnectionId)
          : null;
        setSelectedConnectionIds(
          presetConnection
            ? [presetConnection.id]
            : selectableConnections.map((conn) => conn.id)
        );
        if (
          presetInventoryItemId &&
          loadedItems.some((item) => item.id === presetInventoryItemId)
        ) {
          setSelectedItemIds(new Set([presetInventoryItemId]));
          const presetItem = loadedItems.find(
            (item) => item.id === presetInventoryItemId
          );
          if (presetItem && getAvailableQuantity(presetItem) <= 0) {
            setInStockOnly(false);
          }
        }
        setSmartDefaults({
          strategy:
            pricingJson.defaults?.strategy ?? "match_market",
          adjustmentValue: Number(pricingJson.defaults?.adjustmentValue ?? 0),
          minPrice:
            pricingJson.defaults?.minPrice === null ||
            pricingJson.defaults?.minPrice === undefined
              ? 0.99
              : Number(pricingJson.defaults.minPrice),
          roundToCents:
            pricingJson.defaults?.roundToCents === "99" ||
            pricingJson.defaults?.roundToCents === "95"
              ? pricingJson.defaults.roundToCents
              : "none",
        });
      } catch (error) {
        if (!active) return;
        setLoadError(
          error instanceof Error
            ? error.message
            : "Could not load create listing workspace."
        );
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadInitial();
    return () => {
      active = false;
    };
    // Presets only seed the initial selection from the marketplace link.
  }, [presetConnectionId, presetInventoryItemId]);

  async function refreshStudio() {
    try {
      const res = await fetch("/api/listings/studio");
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return;
      setItems(Array.isArray(json.items) ? json.items : []);
      setConnections(
        Array.isArray(json.connections) ? json.connections : []
      );
      setExistingListings(
        Array.isArray(json.existingListings) ? json.existingListings : []
      );
      setTemplates(Array.isArray(json.templates) ? json.templates : []);
    } catch {
      // Keep current data if refresh fails; outcomes remain visible.
    }
  }

  const selectedConnections = useMemo(
    () =>
      connections.filter((conn) => selectedConnectionIds.includes(conn.id)),
    [connections, selectedConnectionIds]
  );

  const primaryProvider = selectedConnections[0]?.provider ?? "ebay";

  const selectedItems = useMemo(
    () => items.filter((item) => selectedItemIds.has(item.id)),
    [items, selectedItemIds]
  );

  const visibleSelectedItems = showAllSelected
    ? selectedItems
    : selectedItems.slice(0, 4);
  const selectedListExpandable = selectedItems.length > 4;

  const games = useMemo(
    () =>
      Array.from(new Set(items.map((item) => item.game_slug))).sort((a, b) =>
        a.localeCompare(b)
      ),
    [items]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (inStockOnly && getAvailableQuantity(item) <= 0) return false;
      if (
        unlistedOnly &&
        (item.listing_status !== "unlisted" ||
          isItemAlreadyListed(item.id, existingListings))
      ) {
        return false;
      }
      if (gameFilter !== "all" && item.game_slug !== gameFilter) return false;
      if (q) {
        const haystack = [
          item.card_name,
          item.set_name ?? "",
          item.card_number ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [items, search, gameFilter, inStockOnly, unlistedOnly, existingListings]);

  const eligibleFilteredItems = useMemo(
    () => filteredItems.filter((item) => getAvailableQuantity(item) > 0),
    [filteredItems]
  );

  const allEligibleSelected =
    eligibleFilteredItems.length > 0 &&
    eligibleFilteredItems.every((item) => selectedItemIds.has(item.id));

  function getSuggestedPrice(
    item: StudioInventoryItem,
    provider: string = primaryProvider
  ): number {
    return suggestCreateListingPrice({
      item,
      provider,
      defaults: smartDefaults,
    });
  }

  function priceForItem(item: StudioInventoryItem): number {
    const raw = prices[item.id];
    if (raw !== undefined) {
      const parsed = Number(raw);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
    return getSuggestedPrice(item);
  }

  const buildResult = useMemo(() => {
    const priceFor = (item: StudioInventoryItem) => {
      const raw = prices[item.id];
      if (raw !== undefined) {
        const parsed = Number(raw);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
      }
      return suggestCreateListingPrice({
        item,
        provider: primaryProvider,
        defaults: smartDefaults,
      });
    };

    return buildPublishPayloads({
      items: selectedItems,
      connections: selectedConnections,
      existingListings,
      getPrice: priceFor,
      templates,
      templateId,
    });
  }, [
    selectedItems,
    selectedConnections,
    existingListings,
    prices,
    primaryProvider,
    smartDefaults,
    templates,
    templateId,
  ]);

  const totalsByCurrency = useMemo<CurrencyTotals[]>(() => {
    const map = new Map<string, CurrencyTotals>();
    const connectionById = new Map(
      connections.map((conn) => [conn.id, conn] as const)
    );
    const itemById = new Map(items.map((item) => [item.id, item] as const));

    for (const payload of buildResult.payloads) {
      const item = itemById.get(payload.inventoryItemId);
      const conn = connectionById.get(payload.connectionId);
      if (!item || !conn) continue;
      const currency = (item.currency || baseCurrency || "USD").toUpperCase();
      const entry =
        map.get(currency) ??
        {
          currency,
          value: 0,
          fees: 0,
          profit: 0,
          costedCount: 0,
          totalCount: 0,
        };
      const breakdown = calculateMarketplaceProfit(
        payload.listingPrice,
        conn.provider,
        item.acquisition_cost
      );
      const qty = payload.quantity;
      entry.value += payload.listingPrice * qty;
      entry.fees += breakdown.estimatedFees * qty;
      entry.totalCount += 1;
      if (breakdown.netProfit !== null) {
        entry.profit += breakdown.netProfit * qty;
        entry.costedCount += 1;
      }
      map.set(currency, entry);
    }

    return Array.from(map.values()).sort((a, b) =>
      a.currency.localeCompare(b.currency)
    );
  }, [buildResult.payloads, connections, items, baseCurrency]);

  const displayTotals: CurrencyTotals[] =
    totalsByCurrency.length > 0
      ? totalsByCurrency
      : [
          {
            currency: (baseCurrency || "USD").toUpperCase(),
            value: 0,
            fees: 0,
            profit: 0,
            costedCount: 0,
            totalCount: 0,
          },
        ];

  function toggleItem(id: string) {
    setFormError(null);
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllEligible() {
    setFormError(null);
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      for (const item of eligibleFilteredItems) next.add(item.id);
      return next;
    });
  }

  function clearSelection() {
    setFormError(null);
    setShowAllSelected(false);
    setSelectedItemIds(new Set());
  }

  function toggleConnection(id: string) {
    setFormError(null);
    setSelectedConnectionIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function removeSelectedItem(id: string) {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  function handlePriceChange(id: string, value: string) {
    setFormError(null);
    setPrices((prev) => ({ ...prev, [id]: value }));
  }

  function resetPriceToSuggested(item: StudioInventoryItem) {
    const suggested = getSuggestedPrice(item);
    setPrices((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    if (suggested <= 0) setFormError("No suggested price available.");
  }

  function applySmartPricing() {
    if (selectedItems.length === 0) {
      setFormError("Select at least one card before applying smart pricing.");
      return;
    }
    const rule = toStudioPricingRule(smartDefaults);
    const next = { ...prices };
    let applied = 0;
    let skipped = 0;
    for (const item of selectedItems) {
      const finish = (item.finish || "").trim().toLowerCase();
      const result = computeSmartListingPrice({
        marketValue:
          item.estimated_market_value !== null
            ? Number(item.estimated_market_value)
            : null,
        acquisitionCost:
          item.acquisition_cost !== null ? Number(item.acquisition_cost) : null,
        provider: primaryProvider,
        rule,
        hasUncertainFinish:
          !finish || finish === "unknown" || finish === "needs_review",
      });
      if (result.price === null || result.needsReview) {
        skipped += 1;
        continue;
      }
      next[item.id] = result.price.toFixed(2);
      applied += 1;
    }
    setPrices(next);
    setFormError(null);
    notify({
      variant: skipped > 0 ? "info" : "success",
      title: `Smart pricing applied to ${applied} card${applied === 1 ? "" : "s"}`,
      description:
        skipped > 0
          ? `${skipped} skipped — review those prices manually.`
          : STUDIO_PRICING_STRATEGY_LABELS[smartDefaults.strategy],
    });
  }

  async function runPublish(
    payloads: CreateListingPayload[],
    mode: "publish" | "draft",
    retry: boolean
  ) {
    if (payloads.length === 0) return;
    setSubmitting(mode);
    setFormError(null);
    const accumulated: StudioPublishItemOutcome[] = [];
    const connectionById = new Map(connections.map((c) => [c.id, c] as const));
    const itemById = new Map(items.map((i) => [i.id, i] as const));

    try {
      for (let offset = 0; offset < payloads.length; offset += CHUNK_SIZE) {
        const chunk = payloads.slice(offset, offset + CHUNK_SIZE);
        try {
          const res = await fetch("/api/listings/studio/publish", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ items: chunk, mode }),
          });
          const json = await res.json().catch(() => ({}));
          if (res.ok && Array.isArray(json.results)) {
            accumulated.push(...(json.results as StudioPublishItemOutcome[]));
          } else {
            const message =
              json.error || "Marketplace publishing request failed.";
            for (const entry of chunk) {
              const item = itemById.get(entry.inventoryItemId);
              const conn = connectionById.get(entry.connectionId);
              accumulated.push({
                inventoryItemId: entry.inventoryItemId,
                connectionId: entry.connectionId,
                provider: conn?.provider ?? "unknown",
                cardName: item?.card_name ?? "Card",
                sku: item?.sku ?? "",
                status: "failed",
                error: message,
                retryable: true,
              });
            }
          }
        } catch {
          for (const entry of chunk) {
            const item = itemById.get(entry.inventoryItemId);
            const conn = connectionById.get(entry.connectionId);
            accumulated.push({
              inventoryItemId: entry.inventoryItemId,
              connectionId: entry.connectionId,
              provider: conn?.provider ?? "unknown",
              cardName: item?.card_name ?? "Card",
              sku: item?.sku ?? "",
              status: "failed",
              error: "Network error while publishing.",
              retryable: true,
            });
          }
        }
      }

      const nextOutcomes = retry
        ? [...outcomes.filter((o) => o.status !== "failed"), ...accumulated]
        : accumulated;
      setOutcomes(nextOutcomes);
      setLastPayloads(payloads);
      setLastMode(mode);
      setReviewAttempted(false);

      const summary = summarizePublishOutcomes(accumulated);
      const succeeded = summary.published + summary.drafts;
      if (summary.failed > 0) {
        notify({
          variant: "error",
          title: `${succeeded} of ${accumulated.length} listings completed`,
          description: `${summary.failed} failed. Use Retry failed listings.`,
        });
      } else {
        notify({
          variant: "success",
          title:
            mode === "draft"
              ? `${summary.drafts} draft${summary.drafts === 1 ? "" : "s"} saved`
              : `${summary.published} listing${summary.published === 1 ? "" : "s"} published`,
          description:
            summary.skippedDuplicates > 0
              ? `${summary.skippedDuplicates} already listed — skipped.`
              : undefined,
        });
      }

      await refreshStudio();
    } finally {
      setSubmitting(null);
    }
  }

  async function handlePrimaryAction(mode: "publish" | "draft") {
    setReviewAttempted(true);
    setFormError(null);

    if (selectedItems.length === 0) {
      setFormError("Select at least one card.");
      return;
    }
    if (selectedConnections.length === 0) {
      setFormError("Choose at least one marketplace.");
      return;
    }
    if (buildResult.blockers.length > 0) {
      setFormError(
        `Fix ${buildResult.blockers.length} issue${
          buildResult.blockers.length === 1 ? "" : "s"
        } before ${mode === "draft" ? "saving drafts" : "publishing"}.`
      );
      return;
    }
    if (buildResult.payloads.length === 0) {
      setFormError("No listings are ready to publish.");
      return;
    }
    await runPublish(buildResult.payloads, mode, false);
  }

  async function retryFailed() {
    const retryPayloads = buildRetryPayloads(lastPayloads, outcomes);
    if (retryPayloads.length === 0) return;
    await runPublish(retryPayloads, lastMode, true);
  }

  function listedOnText(item: StudioInventoryItem): string | null {
    if (!isItemAlreadyListed(item.id, existingListings)) return null;
    const activeIds = getActiveListingConnectionIds(item.id, existingListings);
    const names = connections
      .filter((conn) => activeIds.has(conn.id))
      .map((conn) => getProviderDisplayName(conn.provider));
    return names.length > 0 ? names.join(", ") : "a marketplace";
  }

  const pricingSummary = STUDIO_PRICING_STRATEGY_LABELS[smartDefaults.strategy];

  if (loading) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Create Listings"
          description="Loading your inventory and marketplaces..."
          breadcrumbs={[
            { label: "Listings", href: "/listings" },
            { label: "Create Listings" },
          ]}
        />
        <div className="flex items-center justify-center gap-2 rounded-xl border bg-card py-16 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading create listing workspace...
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-24 xl:pb-2">
      <PageHeader
        title="Create Listings"
        description={`Select cards from ${businessName}, choose where to list them, review prices, and publish — all on one screen.`}
        breadcrumbs={[
          { label: "Listings", href: "/listings" },
          { label: "Create Listings" },
        ]}
        actions={
          <Button
            variant="outline"
            size="sm"
            className="h-9"
            render={<Link href="/listings" />}
            nativeButton={false}
          >
            Back to Listings
          </Button>
        }
      />

      {loadError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Could not load the workspace</AlertTitle>
          <AlertDescription className="text-xs">{loadError}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-5">
          {/* STEP 1 — SELECT CARDS */}
          <section
            aria-labelledby="select-cards-heading"
            className="rounded-xl border bg-card shadow-sm"
          >
            <div className="flex flex-col gap-3 border-b p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                      1
                    </span>
                    <h3
                      id="select-cards-heading"
                      className="text-base font-semibold tracking-tight"
                    >
                      Select Cards
                    </h3>
                  </div>
                  <p className="mt-1 pl-8 text-xs text-muted-foreground">
                    Tap a card to add it to your listings. Prices come from your
                    saved pricing defaults and can be edited in the panel.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 pl-8 sm:pl-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8"
                    onClick={selectAllEligible}
                    disabled={eligibleFilteredItems.length === 0}
                  >
                    {allEligibleSelected ? "All eligible selected" : "Select all eligible"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8"
                    onClick={clearSelection}
                    disabled={selectedItemIds.size === 0}
                  >
                    Clear selection
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <div className="relative min-w-0 flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search cards by name, set, or number..."
                    aria-label="Search cards"
                    className="h-9 pl-9"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={gameFilter}
                    onChange={(e) => setGameFilter(e.target.value)}
                    aria-label="Filter by game"
                    className="h-9 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
                  >
                    <option value="all">All games</option>
                    {games.map((game) => (
                      <option key={game} value={game}>
                        {gameLabel(game)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setInStockOnly((v) => !v)}
                    aria-pressed={inStockOnly}
                    className={cn(
                      "inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
                      inStockOnly
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-input text-muted-foreground hover:bg-muted"
                    )}
                  >
                    {inStockOnly && <Check className="h-3.5 w-3.5" />}
                    In stock
                  </button>
                  <button
                    type="button"
                    onClick={() => setUnlistedOnly((v) => !v)}
                    aria-pressed={unlistedOnly}
                    className={cn(
                      "inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
                      unlistedOnly
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-input text-muted-foreground hover:bg-muted"
                    )}
                  >
                    {unlistedOnly && <Check className="h-3.5 w-3.5" />}
                    Unlisted only
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Showing {filteredItems.length} of {items.length} card
                {items.length === 1 ? "" : "s"}
                {selectedItemIds.size > 0
                  ? ` · ${selectedItemIds.size} selected`
                  : ""}
              </p>
            </div>

            {filteredItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
                <Layers className="h-6 w-6 text-muted-foreground/60" />
                <p className="text-sm font-medium">No cards match these filters</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Try a different search, clear a filter, or add inventory
                  first.
                </p>
              </div>
            ) : (
              <div className="grid gap-2.5 p-3 sm:grid-cols-2 sm:p-4">
                {filteredItems.map((item) => {
                  const selected = selectedItemIds.has(item.id);
                  const available = getAvailableQuantity(item);
                  const cardPrice = priceForItem(item);
                  const listedOn = listedOnText(item);
                  const imageUrls = resolveCreateItemImageUrls(item);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleItem(item.id)}
                      disabled={available <= 0}
                      className={cn(
                        "group flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-55",
                        selected
                          ? "border-primary bg-primary/5 shadow-sm ring-1 ring-primary/30"
                          : "border-border bg-background hover:border-primary/40 hover:bg-muted/40"
                      )}
                    >
                      <div className="relative shrink-0">
                        <ListingCardImage
                          urls={imageUrls}
                          alt={item.card_name}
                          className="h-[104px] w-[74px]"
                        />
                        <span
                          aria-hidden="true"
                          className={cn(
                            "absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-card transition-colors",
                            selected
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-muted-foreground/40 bg-background text-transparent group-hover:border-primary/60"
                          )}
                        >
                          <Check className="h-3 w-3" />
                        </span>
                      </div>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <p className="line-clamp-2 text-sm font-semibold leading-snug">
                            {item.card_name}
                          </p>
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {item.set_name || "Unknown set"}
                          {item.card_number ? ` · #${item.card_number}` : ""}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-medium">
                            {formatConditionLabel(item.condition)}
                          </Badge>
                          <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-medium">
                            Qty {available}
                          </Badge>
                          {listedOn && (
                            <Badge
                              variant="outline"
                              className="h-5 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                            >
                              Listed on {listedOn}
                            </Badge>
                          )}
                          {available <= 0 && (
                            <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                              Out of stock
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-baseline gap-1 pt-0.5">
                          <span className="text-[11px] text-muted-foreground">
                            {prices[item.id] !== undefined
                              ? "Your price"
                              : "Suggested price"}
                          </span>
                          <span className="text-sm font-semibold tabular-nums">
                            {cardPrice > 0
                              ? formatCurrencyAmount(
                                  cardPrice,
                                  item.currency || baseCurrency
                                )
                              : "Set price"}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* STEP 2 — CHOOSE MARKETPLACES */}
          <section
            aria-labelledby="marketplaces-heading"
            className="rounded-xl border bg-card shadow-sm"
          >
            <div className="border-b p-4 sm:p-5">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                  2
                </span>
                <h3
                  id="marketplaces-heading"
                  className="text-base font-semibold tracking-tight"
                >
                  Choose Marketplaces
                </h3>
              </div>
              <p className="mt-1 pl-8 text-xs text-muted-foreground">
                Select one or more connected marketplaces. Every selected card
                is listed on each selected marketplace.
              </p>
            </div>

            {connections.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
                <Store className="h-6 w-6 text-muted-foreground/60" />
                <p className="text-sm font-medium">No marketplaces yet</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Connect a marketplace account to start publishing listings.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-1"
                  render={<Link href="/marketplaces" />}
                  nativeButton={false}
                >
                  Connect Account
                </Button>
              </div>
            ) : (
              <div className="grid gap-2.5 p-3 sm:grid-cols-2 sm:p-4">
                {connections.map((conn) => {
                  const selectable = isSelectableConnection(conn);
                  const selected = selectedConnectionIds.includes(conn.id);
                  const account =
                    conn.account_identifier || conn.shop_domain || null;
                  const providerName = createProviderLabel(conn.provider);

                  if (!selectable) {
                    return (
                      <div
                        key={conn.id}
                        className="flex items-center gap-3 rounded-xl border border-dashed bg-muted/20 p-3"
                      >
                        <MarketplaceIcon
                          provider={asProvider(conn.provider)}
                          size="md"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">
                            {providerName}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {connectionStatusLabel(conn.status)}
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 shrink-0"
                          render={<Link href="/marketplaces" />}
                          nativeButton={false}
                        >
                          Connect Account
                        </Button>
                      </div>
                    );
                  }

                  return (
                    <button
                      key={conn.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleConnection(conn.id)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                        selected
                          ? "border-primary bg-primary/5 shadow-sm ring-1 ring-primary/30"
                          : "border-border bg-background hover:border-primary/40 hover:bg-muted/40"
                      )}
                    >
                      <MarketplaceIcon
                        provider={asProvider(conn.provider)}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-semibold">
                            {providerName}
                          </p>
                          {conn.region && (
                            <span className="text-[10px] font-medium text-muted-foreground">
                              {conn.region}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {conn.status === "csv_only"
                            ? "Export as CSV / save draft"
                            : account || connectionStatusLabel(conn.status)}
                        </p>
                        <div className="mt-1">
                          <Badge
                            variant="outline"
                            className={cn(
                              "h-5 px-1.5 text-[10px]",
                              conn.status === "connected" &&
                                "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            )}
                          >
                            {connectionStatusLabel(conn.status)}
                          </Badge>
                        </div>
                      </div>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors",
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-muted-foreground/40 bg-background text-transparent"
                        )}
                      >
                        <Check className="h-3 w-3" />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* STEP 3 & 4 — SUMMARY, REVIEW, PUBLISH */}
        <aside
          className={cn(
            "min-w-0",
            showAllSelected && selectedListExpandable
              ? "xl:self-start"
              : "xl:sticky xl:top-20 xl:self-start"
          )}
        >
          <section
            aria-labelledby="selected-listings-heading"
            className="rounded-xl border bg-card shadow-sm"
          >
            <div className="border-b p-4">
              <div className="flex items-center justify-between gap-2">
                <h3
                  id="selected-listings-heading"
                  className="text-base font-semibold tracking-tight"
                >
                  Selected Listings
                </h3>
                <Badge variant="secondary" className="tabular-nums">
                  {selectedItems.length} card
                  {selectedItems.length === 1 ? "" : "s"}
                </Badge>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-muted/50 px-2 py-1.5">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    Cards
                  </p>
                  <p className="text-sm font-semibold tabular-nums">
                    {selectedItems.length}
                  </p>
                </div>
                <div className="rounded-lg bg-muted/50 px-2 py-1.5">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    Marketplaces
                  </p>
                  <p className="text-sm font-semibold tabular-nums">
                    {selectedConnections.length}
                  </p>
                </div>
                <div className="rounded-lg bg-muted/50 px-2 py-1.5">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    Listings
                  </p>
                  <p className="text-sm font-semibold tabular-nums">
                    {buildResult.payloads.length}
                  </p>
                </div>
              </div>
            </div>

            {/* Totals */}
            <div className="space-y-2 border-b p-4">
              {displayTotals.map((entry) => (
                <div key={entry.currency} className="space-y-1">
                  {displayTotals.length > 1 && (
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {entry.currency}
                    </p>
                  )}
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <CircleDollarSign className="h-3.5 w-3.5" />
                      Estimated listing value
                    </span>
                    <span className="font-semibold tabular-nums">
                      {formatCurrencyAmount(entry.value, entry.currency)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground">Estimated fees</span>
                    <span className="tabular-nums text-muted-foreground">
                      −{formatCurrencyAmount(entry.fees, entry.currency)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground">
                      Estimated profit
                    </span>
                    <span
                      className={cn(
                        "font-semibold tabular-nums",
                        entry.costedCount > 0 && entry.profit >= 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : entry.costedCount > 0
                            ? "text-destructive"
                            : "text-muted-foreground"
                      )}
                    >
                      {entry.costedCount > 0
                        ? formatCurrencyAmount(entry.profit, entry.currency)
                        : "—"}
                    </span>
                  </div>
                </div>
              ))}
              {displayTotals.some(
                (entry) => entry.costedCount < entry.totalCount && entry.totalCount > 0
              ) && (
                <p className="pt-0.5 text-[10px] text-muted-foreground">
                  Profit includes only cards with an acquisition cost.
                </p>
              )}
            </div>

            {/* Issues needing attention */}
            {(buildResult.blockers.length > 0 ||
              buildResult.notices.length > 0 ||
              formError) && (
              <div className="space-y-2 border-b p-4">
                {formError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive"
                  >
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}
                {buildResult.blockers.length > 0 && (
                  <div
                    className={cn(
                      "rounded-lg border p-2.5",
                      reviewAttempted
                        ? "border-destructive/40 bg-destructive/5"
                        : "border-amber-500/40 bg-amber-500/5"
                    )}
                  >
                    <p className="flex items-center gap-1.5 text-xs font-semibold">
                      <AlertCircle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                      Needs attention
                    </p>
                    <ul className="mt-1.5 space-y-1.5">
                      {buildResult.blockers.map((issue, idx) => (
                        <li
                          key={`${issue.itemId ?? "global"}-${idx}`}
                          className="text-[11px] leading-snug text-muted-foreground"
                        >
                          {issue.itemName && (
                            <span className="font-medium text-foreground">
                              {issue.itemName}:{" "}
                            </span>
                          )}
                          {issue.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {buildResult.notices.length > 0 && (
                  <div className="rounded-lg border border-border bg-muted/30 p-2.5">
                    <p className="flex items-center gap-1.5 text-xs font-semibold">
                      <Info className="h-3.5 w-3.5 text-muted-foreground" />
                      Already listed — will be skipped
                    </p>
                    <ul className="mt-1.5 space-y-1.5">
                      {buildResult.notices.map((issue, idx) => (
                        <li
                          key={`${issue.itemId ?? "note"}-${idx}`}
                          className="text-[11px] leading-snug text-muted-foreground"
                        >
                          {issue.itemName && (
                            <span className="font-medium text-foreground">
                              {issue.itemName}:{" "}
                            </span>
                          )}
                          {issue.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* Primary action */}
            <div className="space-y-2 border-b p-4">
              <Button
                type="button"
                className="h-10 w-full text-sm font-semibold"
                onClick={() => void handlePrimaryAction("publish")}
                disabled={submitting !== null}
              >
                {submitting === "publish" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
                Review &amp; Publish
                {buildResult.payloads.length > 0 &&
                  submitting === null && (
                    <span className="ml-1 rounded bg-primary-foreground/20 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums">
                      {buildResult.payloads.length}
                    </span>
                  )}
              </Button>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void handlePrimaryAction("draft")}
                  disabled={submitting !== null}
                  className="text-[11px] text-muted-foreground hover:text-foreground hover:underline disabled:opacity-50"
                >
                  {submitting === "draft" ? "Saving drafts..." : "Save as drafts"}
                </button>
                <span className="text-[10px] text-muted-foreground">
                  Prices and fees are estimates.
                </span>
              </div>
            </div>

            {/* Selected cards + inline price editing */}
            <div className="border-b p-4">
              {selectedItems.length === 0 ? (
                <p className="rounded-lg border border-dashed px-3 py-5 text-center text-xs text-muted-foreground">
                  No cards selected yet. Pick cards on the left to get started.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {visibleSelectedItems.map((item) => {
                    const price = priceForItem(item);
                    const suggested = getSuggestedPrice(item);
                    const currency = item.currency || baseCurrency;
                    const hasCustomPrice =
                      prices[item.id] !== undefined &&
                      Math.abs(price - suggested) > 0.001;
                    const priceInvalid = price <= 0;
                    return (
                      <div
                        key={item.id}
                        className="flex items-center gap-2.5 rounded-lg border bg-background p-2"
                      >
                        <ListingCardImage
                          urls={resolveCreateItemImageUrls(item)}
                          alt={item.card_name}
                          className="h-14 w-10 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold leading-tight">
                            {item.card_name}
                          </p>
                          <p className="truncate text-[10px] text-muted-foreground">
                            {item.set_name || "Unknown set"}
                            {item.card_number ? ` · #${item.card_number}` : ""}
                          </p>
                          <div className="mt-1 flex items-center gap-1">
                            <span className="text-[10px] text-muted-foreground">
                              {currency}
                            </span>
                            <Input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              step={0.01}
                              value={
                                prices[item.id] !== undefined
                                  ? prices[item.id]
                                  : suggested > 0
                                    ? suggested.toFixed(2)
                                    : ""
                              }
                              onChange={(e) =>
                                handlePriceChange(item.id, e.target.value)
                              }
                              aria-label={`Listing price for ${item.card_name}`}
                              aria-invalid={priceInvalid}
                              placeholder="0.00"
                              className="h-7 w-20 px-1.5 text-right text-xs tabular-nums"
                            />
                          </div>
                          {hasCustomPrice && suggested > 0 && (
                            <button
                              type="button"
                              onClick={() => resetPriceToSuggested(item)}
                              className="mt-0.5 text-[10px] text-primary hover:underline"
                            >
                              Use suggested{" "}
                              {formatCurrencyAmount(suggested, currency)}
                            </button>
                          )}
                          {priceInvalid && (
                            <p className="mt-0.5 text-[10px] font-medium text-destructive">
                              Enter a price above 0.
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => removeSelectedItem(item.id)}
                          aria-label={`Remove ${item.card_name}`}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                  {selectedListExpandable && (
                    <button
                      type="button"
                      onClick={() => setShowAllSelected((v) => !v)}
                      className="w-full rounded-lg border border-dashed px-2.5 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      {showAllSelected
                        ? "Show fewer selected cards"
                        : `Show all ${selectedItems.length} selected cards`}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Advanced pricing (optional, out of the primary flow) */}
            <div className="border-b px-4 py-3">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                aria-expanded={showAdvanced}
                className="flex w-full items-center justify-between gap-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <span className="inline-flex items-center gap-1.5">
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Advanced pricing
                </span>
                <ChevronDown
                  className={cn(
                    "h-3.5 w-3.5 transition-transform",
                    showAdvanced && "rotate-180"
                  )}
                />
              </button>
              {showAdvanced && (
                <div className="mt-3 space-y-3 rounded-lg border bg-muted/30 p-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="listing-template-select"
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      Listing template
                    </label>
                    <select
                      id="listing-template-select"
                      value={templateId}
                      onChange={(e) => setTemplateId(e.target.value)}
                      className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
                    >
                      <option value="auto">Auto — best match per card</option>
                      {templates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                      <span>
                        Saved default:{" "}
                        <span className="font-medium text-foreground">
                          {pricingSummary}
                        </span>
                        {smartDefaults.strategy !== "match_market" &&
                        smartDefaults.strategy !== "profit_margin"
                          ? ` (${smartDefaults.adjustmentValue > 0 ? "+" : ""}${smartDefaults.adjustmentValue}${
                              smartDefaults.strategy.includes("percent")
                                ? "%"
                                : ""
                            })`
                          : ""}
                        {smartDefaults.roundToCents !== "none"
                          ? ` · rounds to .${smartDefaults.roundToCents}`
                          : ""}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={applySmartPricing}
                        disabled={selectedItems.length === 0}
                      >
                        Apply smart pricing
                      </Button>
                      <Link
                        href="/listings/settings/smart-pricing"
                        className="text-[11px] text-primary hover:underline"
                      >
                        Pricing settings
                      </Link>
                      <Link
                        href="/listings/settings/templates"
                        className="text-[11px] text-primary hover:underline"
                      >
                        Templates
                      </Link>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Publish outcomes */}
            {outcomes.length > 0 && (
              <div className="space-y-2 border-t p-4">
                {(() => {
                  const summary = summarizePublishOutcomes(outcomes);
                  return (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold">Publish results</p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {summary.published > 0 && (
                            <Badge className="h-5 bg-emerald-600 px-1.5 text-[10px] text-white">
                              {summary.published} published
                            </Badge>
                          )}
                          {summary.drafts > 0 && (
                            <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                              {summary.drafts} draft
                              {summary.drafts === 1 ? "" : "s"}
                            </Badge>
                          )}
                          {summary.failed > 0 && (
                            <Badge variant="destructive" className="h-5 px-1.5 text-[10px]">
                              {summary.failed} failed
                            </Badge>
                          )}
                          {summary.skippedDuplicates > 0 && (
                            <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                              {summary.skippedDuplicates} skipped
                            </Badge>
                          )}
                        </div>
                      </div>
                      <ul className="space-y-1.5">
                        {outcomes.map((outcome, idx) => (
                          <li
                            key={`${outcome.connectionId}-${outcome.inventoryItemId}-${idx}`}
                            className="flex items-start gap-2 rounded-lg border bg-background p-2 text-[11px]"
                          >
                            {outcome.status === "failed" ? (
                              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
                            ) : outcome.status === "skipped_duplicate" ? (
                              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            ) : (
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium">
                                {outcome.cardName}{" "}
                                <span className="font-normal text-muted-foreground">
                                  · {getProviderDisplayName(outcome.provider)}
                                </span>
                              </p>
                              {outcome.error && (
                                <p className="mt-0.5 break-words text-muted-foreground">
                                  {outcome.error}
                                </p>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                      {summary.failed > 0 && submitting === null && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 w-full"
                          onClick={() => void retryFailed()}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Retry failed listings
                        </Button>
                      )}
                    </>
                  );
                })()}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Persistent mobile action bar */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur xl:hidden">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div className="min-w-0 text-xs">
            <p className="truncate font-semibold">
              {selectedItems.length} card{selectedItems.length === 1 ? "" : "s"}{" "}
              · {buildResult.payloads.length} listing
              {buildResult.payloads.length === 1 ? "" : "s"}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {selectedConnections.length === 0
                ? "Choose a marketplace"
                : selectedConnections
                    .map((c) => createProviderLabel(c.provider))
                    .join(", ")}
            </p>
          </div>
          <Button
            type="button"
            className="h-9 shrink-0 font-semibold"
            onClick={() => void handlePrimaryAction("publish")}
            disabled={submitting !== null}
          >
            {submitting === "publish" && (
              <Loader2 className="h-4 w-4 animate-spin" />
            )}
            Review &amp; Publish
          </Button>
        </div>
      </div>
    </div>
  );
}
