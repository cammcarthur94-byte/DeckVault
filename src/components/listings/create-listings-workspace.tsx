"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle, ChevronRight, Loader2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/page-header";
import { useToast } from "@/components/shared/toast-provider";
import {
  MarketplaceSelector,
  isSelectableConnection,
} from "@/components/listings/create/marketplace-selector";
import {
  InventoryFilterBar,
  type InventoryViewMode,
} from "@/components/listings/create/inventory-filter-bar";
import {
  InventoryBrowser,
  InventoryBrowserSkeleton,
} from "@/components/listings/create/inventory-browser";
import { SelectedListingsPanel } from "@/components/listings/create/selected-listings-panel";
import {
  buildPublishPayloads,
  buildRetryPayloads,
  calculateCreateListingTotals,
  countActiveCreateFilters,
  deduplicateMarketplaceConnections,
  DEFAULT_CREATE_LISTINGS_FILTERS,
  extractCreateInventoryFacets,
  filterCreateInventoryItems,
  getAvailableQuantity,
  getConnectionDisplayTitle,
  sortCreateInventoryItems,
  suggestCreateListingPrice,
  summarizePublishOutcomes,
  type CreateCurrencyTotals,
  type CreateInventoryFacets,
  type CreateListingPayload,
  type CreateListingsFilterState,
  type CreateListingsSortOption,
} from "@/lib/listings/create-workflow";
import {
  computeSmartListingPrice,
  STUDIO_PRICING_STRATEGY_LABELS,
  type StudioPricingRule,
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

interface CreateListingsWorkspaceProps {
  businessId?: string;
  businessName: string;
  baseCurrency: string;
  presetConnectionId?: string;
  presetInventoryItemId?: string;
}

const CHUNK_SIZE = 10;
const PAGE_SIZE = 60;
const SEARCH_DEBOUNCE_MS = 220;

function mpPriceKey(itemId: string, connectionId: string): string {
  return `${itemId}:${connectionId}`;
}

function readStoredJson<T>(storage: Storage | null, key: string): T | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeStoredJson(storage: Storage | null, key: string, value: unknown) {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota/storage errors in private browsing.
  }
}

function buildStudioQueryUrl(params: {
  page: number;
  pageSize: number;
  filters: CreateListingsFilterState;
  sort: CreateListingsSortOption;
  itemsOnly?: boolean;
}): string {
  const sp = new URLSearchParams();
  sp.set("mode", "create");
  sp.set("page", String(params.page));
  sp.set("pageSize", String(params.pageSize));
  sp.set("sort", params.sort);
  if (params.itemsOnly) sp.set("itemsOnly", "1");
  if (params.filters.search.trim()) {
    sp.set("q", params.filters.search.trim());
  }
  if (
    params.filters.quantityFilter === "all" ||
    params.filters.quantityFilter === "out_of_stock"
  ) {
    sp.set("includeOutOfStock", "1");
  }
  for (const g of params.filters.games) sp.append("game", g);
  for (const s of params.filters.sets) sp.append("set", s);
  for (const c of params.filters.conditions) sp.append("condition", c);
  for (const r of params.filters.rarities) sp.append("rarity", r);
  for (const f of params.filters.finishes) sp.append("finish", f);
  for (const l of params.filters.languages) sp.append("language", l);
  for (const loc of params.filters.locationIds) sp.append("locationId", loc);
  if (params.filters.dateAdded !== "all") {
    sp.set("dateAdded", params.filters.dateAdded);
  }
  return `/api/listings/studio?${sp.toString()}`;
}

export function CreateListingsWorkspace({
  businessId,
  businessName,
  baseCurrency,
  presetConnectionId,
  presetInventoryItemId,
}: CreateListingsWorkspaceProps) {
  const { notify } = useToast();
  const storageScope = businessId || businessName || "default";
  const marketplaceStorageKey = `deckledger:create-listings:marketplaces:${storageScope}`;
  const filtersStorageKey = `deckledger:create-listings:filters:${storageScope}`;
  const viewStorageKey = `deckledger:create-listings:view:${storageScope}`;

  // Core data
  const [items, setItems] = useState<StudioInventoryItem[]>([]);
  const [totalServerCount, setTotalServerCount] = useState(0);
  const [totalInventoryCount, setTotalInventoryCount] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [serverFacets, setServerFacets] =
    useState<CreateInventoryFacets | null>(null);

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

  // Loading & error states
  const [initialLoading, setInitialLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Discovery state (persisted in sessionStorage during workflow)
  const [searchInput, setSearchInput] = useState("");
  const [filters, setFilters] = useState<CreateListingsFilterState>(
    DEFAULT_CREATE_LISTINGS_FILTERS
  );
  const [sort, setSort] = useState<CreateListingsSortOption>("newest");
  const [viewMode, setViewMode] = useState<InventoryViewMode>("grid");
  const [hydratedStorage, setHydratedStorage] = useState(false);

  // Selection & pricing state
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(
    new Set()
  );
  const [selectedItemsCache, setSelectedItemsCache] = useState<
    Record<string, StudioInventoryItem>
  >({});
  const [selectedConnectionIds, setSelectedConnectionIds] = useState<string[]>(
    []
  );
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [marketplacePrices, setMarketplacePrices] = useState<
    Record<string, string>
  >({});
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [templateId, setTemplateId] = useState("auto");

  // Publishing state
  const [submitting, setSubmitting] = useState<"publish" | "draft" | null>(
    null
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [reviewAttempted, setReviewAttempted] = useState(false);
  const [outcomes, setOutcomes] = useState<StudioPublishItemOutcome[]>([]);
  const [lastPayloads, setLastPayloads] = useState<CreateListingPayload[]>([]);
  const [lastMode, setLastMode] = useState<"publish" | "draft">("publish");

  const didInitialFetchRef = useRef(false);
  const fetchCounterRef = useRef(0);

  // Persist filters & sort during workflow
  useEffect(() => {
    if (!hydratedStorage) return;
    writeStoredJson(
      typeof window !== "undefined" ? window.sessionStorage : null,
      filtersStorageKey,
      { filters, sort }
    );
  }, [filters, sort, hydratedStorage, filtersStorageKey]);

  // Persist view mode
  useEffect(() => {
    if (!hydratedStorage) return;
    writeStoredJson(
      typeof window !== "undefined" ? window.localStorage : null,
      viewStorageKey,
      viewMode
    );
  }, [viewMode, hydratedStorage, viewStorageKey]);

  // Debounce search input -> filters.search
  useEffect(() => {
    if (!hydratedStorage) return;
    const timer = window.setTimeout(() => {
      setFilters((prev) =>
        prev.search === searchInput ? prev : { ...prev, search: searchInput }
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, hydratedStorage]);

  // Initial load (hydrate saved workflow filters + fetch metadata, connections, first page, smart pricing)
  useEffect(() => {
    didInitialFetchRef.current = true;
    let active = true;

    async function loadInitial() {
      try {
        const savedFilters = readStoredJson<{
          filters?: Partial<CreateListingsFilterState>;
          sort?: CreateListingsSortOption;
        }>(
          typeof window !== "undefined" ? window.sessionStorage : null,
          filtersStorageKey
        );
        const initialFilters: CreateListingsFilterState = savedFilters?.filters
          ? { ...DEFAULT_CREATE_LISTINGS_FILTERS, ...savedFilters.filters }
          : DEFAULT_CREATE_LISTINGS_FILTERS;
        const initialSort: CreateListingsSortOption =
          savedFilters?.sort ?? "newest";
        const savedView = readStoredJson<InventoryViewMode>(
          typeof window !== "undefined" ? window.localStorage : null,
          viewStorageKey
        );

        const url = buildStudioQueryUrl({
          page: 1,
          pageSize: PAGE_SIZE,
          filters: initialFilters,
          sort: initialSort,
        });
        const [studioRes, pricingRes] = await Promise.all([
          fetch(url),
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

        setFilters(initialFilters);
        setSearchInput(initialFilters.search);
        setSort(initialSort);
        if (savedView === "grid" || savedView === "table") {
          setViewMode(savedView);
        }
        setHydratedStorage(true);

        const loadedItems: StudioInventoryItem[] = Array.isArray(
          studioJson.items
        )
          ? studioJson.items
          : [];
        const rawConnections: StudioMarketplaceConnection[] = Array.isArray(
          studioJson.connections
        )
          ? studioJson.connections
          : [];
        const dedupedConnections =
          deduplicateMarketplaceConnections(rawConnections);

        setItems(loadedItems);
        setTotalServerCount(
          Number(studioJson.totalCount ?? loadedItems.length)
        );
        setTotalInventoryCount(
          Number(
            studioJson.totalInventoryCount ??
              studioJson.totalCount ??
              loadedItems.length
          )
        );
        setPage(1);
        setHasMore(Boolean(studioJson.hasMore));
        if (studioJson.facets) {
          setServerFacets(studioJson.facets as CreateInventoryFacets);
        }

        setConnections(dedupedConnections);
        setExistingListings(
          Array.isArray(studioJson.existingListings)
            ? studioJson.existingListings
            : []
        );
        setTemplates(
          Array.isArray(studioJson.templates) ? studioJson.templates : []
        );

        // Select marketplaces: URL preset -> saved localStorage selection -> all selectable
        const selectable = dedupedConnections.filter(isSelectableConnection);
        const selectableIdSet = new Set(selectable.map((c) => c.id));
        const presetConnectionIds = (presetConnectionId || "")
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean);
        const presetConns = selectable.filter((c) =>
          presetConnectionIds.includes(c.id)
        );

        if (presetConns.length > 0) {
          setSelectedConnectionIds(presetConns.map((c) => c.id));
        } else {
          const savedConnIds = readStoredJson<string[]>(
            typeof window !== "undefined" ? window.localStorage : null,
            marketplaceStorageKey
          );
          const validSaved = Array.isArray(savedConnIds)
            ? savedConnIds.filter((id) => selectableIdSet.has(id))
            : [];
          if (validSaved.length > 0) {
            setSelectedConnectionIds(validSaved);
          } else {
            setSelectedConnectionIds(selectable.map((c) => c.id));
          }
        }

        if (presetInventoryItemId) {
          const presetIds = new Set(
            presetInventoryItemId
              .split(",")
              .map((id) => id.trim())
              .filter(Boolean)
          );
          const presetItems = loadedItems.filter((item) =>
            presetIds.has(item.id)
          );
          if (presetItems.length > 0) {
            setSelectedItemIds(new Set(presetItems.map((item) => item.id)));
            setSelectedItemsCache((prev) => ({
              ...prev,
              ...Object.fromEntries(
                presetItems.map((item) => [item.id, item] as const)
              ),
            }));
            if (
              presetItems.some((item) => getAvailableQuantity(item) <= 0)
            ) {
              setFilters((prev) => ({ ...prev, quantityFilter: "all" }));
            }
          }
        }

        setSmartDefaults({
          strategy: pricingJson.defaults?.strategy ?? "match_market",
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
        if (active) setInitialLoading(false);
      }
    }

    void loadInitial();
    return () => {
      active = false;
    };
  }, [
    filtersStorageKey,
    viewStorageKey,
    presetConnectionId,
    presetInventoryItemId,
    marketplaceStorageKey,
  ]);

  // Server-side query whenever search / server-supported filters / sort change
  const serverFilterSignature = useMemo(
    () =>
      JSON.stringify({
        search: filters.search,
        games: filters.games,
        sets: filters.sets,
        conditions: filters.conditions,
        rarities: filters.rarities,
        finishes: filters.finishes,
        languages: filters.languages,
        locationIds: filters.locationIds,
        quantityFilter: filters.quantityFilter,
        dateAdded: filters.dateAdded,
        sort,
      }),
    [
      filters.search,
      filters.games,
      filters.sets,
      filters.conditions,
      filters.rarities,
      filters.finishes,
      filters.languages,
      filters.locationIds,
      filters.quantityFilter,
      filters.dateAdded,
      sort,
    ]
  );

  const prevSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (initialLoading || !didInitialFetchRef.current) return;
    if (prevSignatureRef.current === null) {
      prevSignatureRef.current = serverFilterSignature;
      return;
    }
    if (prevSignatureRef.current === serverFilterSignature) return;
    prevSignatureRef.current = serverFilterSignature;

    const reqId = ++fetchCounterRef.current;
    setSearching(true);

    async function fetchFiltered() {
      try {
        const url = buildStudioQueryUrl({
          page: 1,
          pageSize: PAGE_SIZE,
          filters,
          sort,
          itemsOnly: true,
        });
        const res = await fetch(url);
        const json = await res.json().catch(() => ({}));
        if (reqId !== fetchCounterRef.current) return;
        if (!res.ok) return;
        const nextItems: StudioInventoryItem[] = Array.isArray(json.items)
          ? json.items
          : [];
        setItems(nextItems);
        setTotalServerCount(Number(json.totalCount ?? nextItems.length));
        setPage(1);
        setHasMore(Boolean(json.hasMore));
      } finally {
        if (reqId === fetchCounterRef.current) {
          setSearching(false);
        }
      }
    }

    void fetchFiltered();
  }, [serverFilterSignature, initialLoading, filters, sort]);

  async function handleLoadMore() {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      const url = buildStudioQueryUrl({
        page: nextPage,
        pageSize: PAGE_SIZE,
        filters,
        sort,
        itemsOnly: true,
      });
      const res = await fetch(url);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return;
      const moreItems: StudioInventoryItem[] = Array.isArray(json.items)
        ? json.items
        : [];
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        const merged = [...prev];
        for (const item of moreItems) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return merged;
      });
      setPage(nextPage);
      setHasMore(Boolean(json.hasMore));
      setTotalServerCount(Number(json.totalCount ?? totalServerCount));
    } finally {
      setLoadingMore(false);
    }
  }

  async function refreshStudio() {
    try {
      const url = buildStudioQueryUrl({
        page: 1,
        pageSize: Math.max(PAGE_SIZE, items.length),
        filters,
        sort,
      });
      const res = await fetch(url);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return;
      const refreshedItems: StudioInventoryItem[] = Array.isArray(json.items)
        ? json.items
        : [];
      setItems(refreshedItems);
      setTotalServerCount(Number(json.totalCount ?? refreshedItems.length));
      setHasMore(Boolean(json.hasMore));
      if (Array.isArray(json.connections)) {
        setConnections(deduplicateMarketplaceConnections(json.connections));
      }
      if (Array.isArray(json.existingListings)) {
        setExistingListings(json.existingListings);
      }
      if (Array.isArray(json.templates)) {
        setTemplates(json.templates);
      }
      // Update cached selected items with freshest quantities/prices
      setSelectedItemsCache((prev) => {
        const next = { ...prev };
        for (const item of refreshedItems) {
          if (next[item.id]) next[item.id] = item;
        }
        return next;
      });
    } catch {
      // Keep current data if refresh fails; outcomes remain visible.
    }
  }

  // Persist marketplace selection changes
  function updateSelectedConnections(nextIds: string[]) {
    setFormError(null);
    setSelectedConnectionIds(nextIds);
    writeStoredJson(
      typeof window !== "undefined" ? window.localStorage : null,
      marketplaceStorageKey,
      nextIds
    );
  }

  function handleToggleConnection(id: string) {
    const next = selectedConnectionIds.includes(id)
      ? selectedConnectionIds.filter((x) => x !== id)
      : [...selectedConnectionIds, id];
    updateSelectedConnections(next);
  }

  function handleSelectAllConnections() {
    const selectableIds = connections
      .filter(isSelectableConnection)
      .map((c) => c.id);
    updateSelectedConnections(selectableIds);
  }

  function handleClearAllConnections() {
    updateSelectedConnections([]);
  }

  const selectedConnections = useMemo(
    () =>
      connections.filter((conn) => selectedConnectionIds.includes(conn.id)),
    [connections, selectedConnectionIds]
  );

  const primaryProvider = selectedConnections[0]?.provider ?? "ebay";

  const getSuggestedPrice = useCallback(
    (item: StudioInventoryItem, provider: string = primaryProvider): number =>
      suggestCreateListingPrice({
        item,
        provider,
        defaults: smartDefaults,
      }),
    [primaryProvider, smartDefaults]
  );

  const getEffectivePrice = useCallback(
    (item: StudioInventoryItem, conn?: StudioMarketplaceConnection): number => {
      if (conn) {
        const mpRaw = marketplacePrices[mpPriceKey(item.id, conn.id)];
        if (mpRaw !== undefined) {
          const parsed = Number(mpRaw);
          return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
        }
      }
      const raw = prices[item.id];
      if (raw !== undefined) {
        const parsed = Number(raw);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
      }
      return getSuggestedPrice(item, conn?.provider ?? primaryProvider);
    },
    [marketplacePrices, prices, getSuggestedPrice, primaryProvider]
  );

  const getItemQuantity = useCallback(
    (item: StudioInventoryItem): number => {
      const custom = quantities[item.id];
      if (custom !== undefined && Number.isFinite(custom)) {
        return custom;
      }
      return getAvailableQuantity(item);
    },
    [quantities]
  );

  // Merge loaded items + cached selected items for lookups
  const allItemsById = useMemo(() => {
    const map = new Map<string, StudioInventoryItem>();
    for (const item of Object.values(selectedItemsCache)) {
      map.set(item.id, item);
    }
    for (const item of items) {
      map.set(item.id, item);
    }
    return map;
  }, [items, selectedItemsCache]);

  const selectedItems = useMemo(() => {
    const list: StudioInventoryItem[] = [];
    for (const id of selectedItemIds) {
      const item = allItemsById.get(id);
      if (item) list.push(item);
    }
    return list;
  }, [selectedItemIds, allItemsById]);

  const facets = useMemo(
    () => extractCreateInventoryFacets(items, serverFacets),
    [items, serverFacets]
  );

  // Apply client-side refinement (exact price range, marketplace-specific status, stable numeric sort)
  const visibleItems = useMemo(() => {
    const filtered = filterCreateInventoryItems({
      items,
      filters,
      existingListings,
      selectedConnectionIds,
      getEffectivePrice: (item) => getEffectivePrice(item),
    });
    return sortCreateInventoryItems(filtered, sort, (item) =>
      getEffectivePrice(item)
    );
  }, [
    items,
    filters,
    existingListings,
    selectedConnectionIds,
    sort,
    getEffectivePrice,
  ]);

  const eligibleVisibleItems = useMemo(
    () => visibleItems.filter((item) => getAvailableQuantity(item) > 0),
    [visibleItems]
  );

  const allVisibleEligibleSelected =
    eligibleVisibleItems.length > 0 &&
    eligibleVisibleItems.every((item) => selectedItemIds.has(item.id));

  const buildResult = useMemo(
    () =>
      buildPublishPayloads({
        items: selectedItems,
        connections: selectedConnections,
        existingListings,
        getPrice: getEffectivePrice,
        getQuantity: getItemQuantity,
        templates,
        templateId,
        mode: "publish",
      }),
    [
      selectedItems,
      selectedConnections,
      existingListings,
      getEffectivePrice,
      getItemQuantity,
      templates,
      templateId,
    ]
  );

  const totalsByCurrency = useMemo(
    () =>
      calculateCreateListingTotals({
        payloads: buildResult.payloads,
        connections,
        itemsById: allItemsById,
        baseCurrency,
      }),
    [buildResult.payloads, connections, allItemsById, baseCurrency]
  );

  const displayTotals: CreateCurrencyTotals[] =
    totalsByCurrency.length > 0
      ? totalsByCurrency
      : [
          {
            currency: (baseCurrency || "USD").toUpperCase(),
            revenue: 0,
            fees: 0,
            netProceeds: 0,
            profit: 0,
            costedCount: 0,
            missingCostCount: 0,
            totalCount: 0,
          },
        ];

  function handleToggleItem(item: StudioInventoryItem) {
    setFormError(null);
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) {
        next.delete(item.id);
      } else {
        next.add(item.id);
      }
      return next;
    });
    setSelectedItemsCache((prev) =>
      prev[item.id] ? prev : { ...prev, [item.id]: item }
    );
  }

  function handleSelectAllVisible() {
    setFormError(null);
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      for (const item of eligibleVisibleItems) next.add(item.id);
      return next;
    });
    setSelectedItemsCache((prev) => {
      const next = { ...prev };
      for (const item of eligibleVisibleItems) next[item.id] = item;
      return next;
    });
  }

  function handleDeselectAllVisible() {
    setFormError(null);
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      for (const item of eligibleVisibleItems) next.delete(item.id);
      return next;
    });
  }

  function handleClearSelection() {
    setFormError(null);
    setSelectedItemIds(new Set());
  }

  function handleRemoveItem(itemId: string) {
    setFormError(null);
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      next.delete(itemId);
      return next;
    });
  }

  function handlePriceChange(itemId: string, value: string) {
    setFormError(null);
    setPrices((prev) => ({ ...prev, [itemId]: value }));
  }

  function handleMarketplacePriceChange(
    itemId: string,
    connectionId: string,
    value: string
  ) {
    setFormError(null);
    setMarketplacePrices((prev) => ({
      ...prev,
      [mpPriceKey(itemId, connectionId)]: value,
    }));
  }

  function handleResetMarketplacePrice(itemId: string, connectionId: string) {
    setMarketplacePrices((prev) => {
      const next = { ...prev };
      delete next[mpPriceKey(itemId, connectionId)];
      return next;
    });
  }

  function handleResetPriceToSuggested(item: StudioInventoryItem) {
    const suggested = getSuggestedPrice(item);
    setPrices((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    if (suggested <= 0) setFormError("No suggested price available.");
  }

  function handleQuantityChange(itemId: string, nextQty: number) {
    setFormError(null);
    setQuantities((prev) => ({ ...prev, [itemId]: nextQty }));
  }

  function applyBulkPricingRule(rule: StudioPricingRule, label?: string) {
    if (selectedItems.length === 0) {
      setFormError("Select at least one card before applying bulk pricing.");
      return;
    }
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
      title: `Bulk pricing applied to ${applied} card${applied === 1 ? "" : "s"}`,
      description:
        skipped > 0
          ? `${skipped} skipped — review those prices manually.`
          : label || STUDIO_PRICING_STRATEGY_LABELS[rule.strategy],
    });
  }

  function handleApplySavedSmartDefaults() {
    applyBulkPricingRule(
      toStudioPricingRule(smartDefaults),
      STUDIO_PRICING_STRATEGY_LABELS[smartDefaults.strategy]
    );
  }

  function handleClearAllFilters() {
    setSearchInput("");
    setFilters(DEFAULT_CREATE_LISTINGS_FILTERS);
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
              const item = allItemsById.get(entry.inventoryItemId);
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
            const item = allItemsById.get(entry.inventoryItemId);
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

    if (selectedConnections.length === 0) {
      setFormError("Choose at least one marketplace in Step 1.");
      return;
    }
    if (selectedItems.length === 0) {
      setFormError("Select at least one inventory item in Step 2.");
      return;
    }

    const modeResult =
      mode === "publish"
        ? buildResult
        : buildPublishPayloads({
            items: selectedItems,
            connections: selectedConnections,
            existingListings,
            getPrice: getEffectivePrice,
            getQuantity: getItemQuantity,
            templates,
            templateId,
            mode: "draft",
          });

    if (modeResult.blockers.length > 0) {
      setFormError(
        `Fix ${modeResult.blockers.length} issue${
          modeResult.blockers.length === 1 ? "" : "s"
        } before ${mode === "draft" ? "saving drafts" : "publishing"}.`
      );
      return;
    }
    if (modeResult.payloads.length === 0) {
      setFormError("No listings are ready to publish.");
      return;
    }

    await runPublish(modeResult.payloads, mode, false);
  }

  async function handleRetryFailed() {
    const retryPayloads = buildRetryPayloads(lastPayloads, outcomes);
    if (retryPayloads.length === 0) return;
    await runPublish(retryPayloads, lastMode, true);
  }

  const hasActiveFilters =
    countActiveCreateFilters(filters) > 0 || searchInput.trim().length > 0;

  // Accurate filtered count: if client-side-only filters (price range, listing state, marketplace status)
  // are active, show visibleItems.length; otherwise show server count when paginated.
  const hasClientOnlyFilter =
    filters.minPrice.trim() !== "" ||
    filters.maxPrice.trim() !== "" ||
    filters.listingState !== "all" ||
    filters.marketplaceFilter !== "all";
  const displayFilteredCount = hasClientOnlyFilter
    ? visibleItems.length
    : hasMore
      ? totalServerCount
      : visibleItems.length;
  const displayTotalCount = Math.max(
    totalInventoryCount,
    totalServerCount,
    visibleItems.length
  );

  if (initialLoading) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Create Listings"
          description="Loading your connected marketplaces and inventory..."
          breadcrumbs={[
            { label: "Listings", href: "/listings" },
            { label: "Create Listings" },
          ]}
        />
        {/* Step 1 skeleton */}
        <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs">
          <div className="h-5 w-48 animate-pulse rounded bg-muted" />
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-16 animate-pulse rounded-lg bg-muted" />
            ))}
          </div>
        </div>
        {/* Step 2 & 3 skeleton */}
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_390px]">
          <div className="rounded-2xl border border-border/60 bg-card shadow-xs">
            <div className="border-b p-4">
              <div className="h-9 w-full animate-pulse rounded-lg bg-muted" />
            </div>
            <InventoryBrowserSkeleton viewMode="grid" />
          </div>
          <div className="h-80 animate-pulse rounded-2xl bg-card shadow-xs" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-24 xl:pb-4">
      <PageHeader
        title="Create Listings"
        description={`Choose marketplaces, discover inventory from ${businessName}, review pricing, and publish cleanly.`}
        breadcrumbs={[
          { label: "Listings", href: "/listings" },
          { label: "Create Listings" },
        ]}
        actions={
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs"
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

      {/* STEP 1 — CHOOSE MARKETPLACES (Top, full-width compact horizontal layout) */}
      <MarketplaceSelector
        connections={connections}
        selectedConnectionIds={selectedConnectionIds}
        onToggleConnection={handleToggleConnection}
        onSelectAll={handleSelectAllConnections}
        onClearAll={handleClearAllConnections}
      />

      {/* STEP 2 (Inventory) + STEP 3 (Review & Publish) */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_396px]">
        {/* STEP 2 — SELECT INVENTORY */}
        <section
          aria-labelledby="step-inventory-heading"
          className="min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                2
              </span>
              <div className="min-w-0">
                <h3
                  id="step-inventory-heading"
                  className="text-sm font-semibold tracking-tight"
                >
                  Select Inventory
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  Search, filter, sort, and select cards to list.
                  {selectedItemIds.size > 0
                    ? ` ${selectedItemIds.size} selected.`
                    : ""}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={
                  allVisibleEligibleSelected
                    ? handleDeselectAllVisible
                    : handleSelectAllVisible
                }
                disabled={eligibleVisibleItems.length === 0}
              >
                {allVisibleEligibleSelected
                  ? "Deselect visible"
                  : `Select visible (${eligibleVisibleItems.length})`}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={handleClearSelection}
                disabled={selectedItemIds.size === 0}
              >
                Clear ({selectedItemIds.size})
              </Button>
            </div>
          </div>

          <InventoryFilterBar
            searchInput={searchInput}
            onSearchInputChange={setSearchInput}
            filters={filters}
            onFiltersChange={setFilters}
            onClearAllFilters={handleClearAllFilters}
            sort={sort}
            onSortChange={setSort}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            facets={facets}
            connections={connections}
            selectedConnectionIds={selectedConnectionIds}
            filteredCount={displayFilteredCount}
            totalCount={displayTotalCount}
            searching={searching}
          />

          <InventoryBrowser
            items={visibleItems}
            viewMode={viewMode}
            loading={searching}
            loadingMore={loadingMore}
            hasMore={hasMore}
            onLoadMore={() => void handleLoadMore()}
            selectedItemIds={selectedItemIds}
            onToggleItem={handleToggleItem}
            onSelectAllVisible={handleSelectAllVisible}
            onDeselectAllVisible={handleDeselectAllVisible}
            allVisibleEligibleSelected={allVisibleEligibleSelected}
            hasActiveFilters={hasActiveFilters}
            onResetFilters={handleClearAllFilters}
            connections={connections}
            existingListings={existingListings}
            getEffectivePrice={(item) => getEffectivePrice(item)}
            hasCustomPrice={(itemId) => prices[itemId] !== undefined}
            baseCurrency={baseCurrency}
          />
        </section>

        {/* STEP 3 — REVIEW & PUBLISH (Sticky on desktop, collapsible on tablet/mobile) */}
        <aside className="min-w-0 xl:sticky xl:top-20 xl:self-start">
          {/* Desktop panel (always expanded) */}
          <div className="hidden xl:block">
            <SelectedListingsPanel
              selectedItems={selectedItems}
              selectedConnections={selectedConnections}
              allConnections={connections}
              buildResult={buildResult}
              displayTotals={displayTotals}
              baseCurrency={baseCurrency}
              prices={prices}
              marketplacePrices={marketplacePrices}
              quantities={quantities}
              onPriceChange={handlePriceChange}
              onMarketplacePriceChange={handleMarketplacePriceChange}
              onResetMarketplacePrice={handleResetMarketplacePrice}
              onResetPriceToSuggested={handleResetPriceToSuggested}
              onQuantityChange={handleQuantityChange}
              onRemoveItem={handleRemoveItem}
              getSuggestedPrice={getSuggestedPrice}
              getEffectivePrice={getEffectivePrice}
              templates={templates}
              templateId={templateId}
              onTemplateChange={setTemplateId}
              smartDefaults={smartDefaults}
              onApplyBulkPricingRule={(rule) => applyBulkPricingRule(rule)}
              onApplySavedSmartDefaults={handleApplySavedSmartDefaults}
              submitting={submitting}
              formError={formError}
              reviewAttempted={reviewAttempted}
              onPublish={(mode) => void handlePrimaryAction(mode)}
              outcomes={outcomes}
              onRetryFailed={() => void handleRetryFailed()}
              collapsible={false}
            />
          </div>

          {/* Tablet / Mobile panel (collapsible) */}
          <div className="xl:hidden">
            <SelectedListingsPanel
              selectedItems={selectedItems}
              selectedConnections={selectedConnections}
              allConnections={connections}
              buildResult={buildResult}
              displayTotals={displayTotals}
              baseCurrency={baseCurrency}
              prices={prices}
              marketplacePrices={marketplacePrices}
              quantities={quantities}
              onPriceChange={handlePriceChange}
              onMarketplacePriceChange={handleMarketplacePriceChange}
              onResetMarketplacePrice={handleResetMarketplacePrice}
              onResetPriceToSuggested={handleResetPriceToSuggested}
              onQuantityChange={handleQuantityChange}
              onRemoveItem={handleRemoveItem}
              getSuggestedPrice={getSuggestedPrice}
              getEffectivePrice={getEffectivePrice}
              templates={templates}
              templateId={templateId}
              onTemplateChange={setTemplateId}
              smartDefaults={smartDefaults}
              onApplyBulkPricingRule={(rule) => applyBulkPricingRule(rule)}
              onApplySavedSmartDefaults={handleApplySavedSmartDefaults}
              submitting={submitting}
              formError={formError}
              reviewAttempted={reviewAttempted}
              onPublish={(mode) => void handlePrimaryAction(mode)}
              outcomes={outcomes}
              onRetryFailed={() => void handleRetryFailed()}
              collapsible={true}
              defaultExpanded={true}
            />
          </div>
        </aside>
      </div>

      {/* Persistent mobile & tablet sticky bottom Review & Publish action bar */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 px-4 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] backdrop-blur xl:hidden">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div className="min-w-0 text-xs">
            <p className="truncate font-semibold tabular-nums">
              {selectedItems.length} card{selectedItems.length === 1 ? "" : "s"}{" "}
              · {buildResult.payloads.length} listing
              {buildResult.payloads.length === 1 ? "" : "s"}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {selectedConnections.length === 0
                ? "Choose a marketplace in Step 1"
                : selectedConnections
                    .map((c) => getConnectionDisplayTitle(c, connections))
                    .join(", ")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => {
                document
                  .getElementById("review-publish-panel")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            >
              Review
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9 gap-1 font-semibold"
              onClick={() => void handlePrimaryAction("publish")}
              disabled={submitting !== null}
            >
              {submitting === "publish" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              Publish
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
