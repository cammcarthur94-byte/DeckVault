"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ClipboardList,
  Loader2,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Printer,
  Save,
  Search,
  X,
} from "lucide-react";
import {
  ORDER_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  PICKING_STATUS_LABELS,
  formatOrderNumberLabel,
  normalizePickListStatus,
  type OrderStatus,
  type PaymentStatus,
} from "@/lib/orders/helpers";
import {
  DEFAULT_ORDER_SORT,
  EMPTY_ORDER_FILTERS,
  ORDER_TAB_LABELS,
  activeFilterCount,
  countOrdersByTab,
  filterAndSortOrders,
  isOrderPickEligible,
  type OrderFilters,
  type OrderSort,
  type OrderSortKey,
  type OrderTab,
} from "@/lib/orders/workspace";
import type { PickListAction, PickListRecord } from "@/lib/orders/picking";
import { PageHeader } from "@/components/shared/page-header";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import {
  TableColumnsMenu,
  TablePagination,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
import { PickBatchCard } from "@/components/orders/pick-batch-card";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import type { MarketplaceProvider } from "@/lib/marketplaces/types";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { formatCurrencyValue } from "@/lib/pricing/currency";

const SAVED_VIEWS_KEY = "deckledger.orders.saved-views.v1";

const ORDER_COLUMNS: TableColumnDef[] = [
  { id: "order", label: "Order # / Date", locked: true },
  { id: "marketplace", label: "Marketplace" },
  { id: "items", label: "Items / Qty" },
  { id: "total", label: "Total" },
  { id: "payment", label: "Payment" },
  { id: "fulfillment", label: "Fulfillment" },
  { id: "picking", label: "Picking" },
];

const ORDER_COLUMN_ORDER: Array<TableColumnDef["id"]> = [
  "marketplace",
  "order",
  "items",
  "total",
  "payment",
  "fulfillment",
  "picking",
];

interface OrderItemRow {
  id: string;
  sku: string | null;
  card_name: string;
  card_number: string | null;
  quantity: number;
  unit_price?: number;
  location_snapshot: string | null;
}

interface OrderRow {
  id: string;
  marketplace: string;
  external_order_id: string;
  order_number?: string;
  order_number_label?: string;
  order_date: string;
  customer_reference: string | null;
  total_value: number;
  currency: string;
  order_status: OrderStatus;
  fulfillment_status: string;
  payment_status?: string | null;
  picking_status?: string | null;
  raw_payload?: unknown;
  local_fulfilled_at?: string | null;
  marketplace_fulfillment_status?: string | null;
  marketplace_fulfilled_at?: string | null;
  tracking_carrier?: string | null;
  tracking_number?: string | null;
  tracking_url?: string | null;
  marketplace_fulfillment_id?: string | null;
  fulfillment_error?: string | null;
  items: OrderItemRow[];
}

interface InventoryOption {
  id: string;
  sku: string;
  card_name: string;
  quantity: number;
  reserved_quantity: number;
  listing_price: number | null;
  estimated_market_value: number | null;
}

interface SavedOrderView {
  id: string;
  name: string;
  filters: OrderFilters;
  sort: OrderSort;
}

interface OrdersWorkspaceProps {
  initialOrders: OrderRow[];
  initialPickLists?: PickListRecord[];
  inventoryItems: InventoryOption[];
  businessName: string;
  baseCurrency: string;
  initialTab?: OrderTab;
}

const FULFILLMENT_OPTIONS = [
  "unfulfilled",
  "picking",
  "packed",
  "shipped",
  "delivered",
  "canceled",
];

function formatMarketplace(value?: string | null): string {
  if (!value) return "—";
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

const MARKETPLACE_PROVIDERS = new Set<string>([
  "ebay",
  "shopify",
  "square",
  "wix",
  "woocommerce",
  "tcgplayer",
  "whatnot",
  "mana_pool",
  "misprint",
]);

function MarketplaceMark({ value }: { value: string }) {
  const key = value.trim().toLowerCase();
  if (MARKETPLACE_PROVIDERS.has(key)) {
    return (
      <MarketplaceIcon
        provider={key as MarketplaceProvider}
        size="sm"
        className="h-5 w-5 rounded-md"
      />
    );
  }
  return (
    <span
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground ring-1 ring-border"
      title={formatMarketplace(value)}
    >
      <Pencil className="h-3 w-3" aria-hidden="true" />
    </span>
  );
}

function formatMoney(value: number | string | null | undefined, currency: string): string {
  const amount = Number(value ?? 0);
  return formatCurrencyValue(Number.isFinite(amount) ? amount : 0, currency || "USD");
}

function paymentVariant(status: PaymentStatus): "default" | "secondary" | "destructive" | "outline" {
  if (status === "paid") return "default";
  if (status === "unpaid" || status === "failed") return "destructive";
  if (status === "pending" || status === "partially_paid") return "secondary";
  return "outline";
}

function pickingVariant(status: string): "default" | "secondary" | "outline" {
  if (status === "packed") return "default";
  if (status === "picking" || status === "picked") return "secondary";
  return "outline";
}

function normalizeTab(value: string | undefined): OrderTab {
  if (value === "ready" || value === "picking" || value === "completed") return value;
  return "all";
}

function batchTab(pl: PickListRecord): OrderTab {
  const status = normalizePickListStatus(pl.status);
  if (status === "ready") return "ready";
  if (status === "picking" || status === "picked") return "picking";
  if (status === "packed") return "completed";
  return "all";
}

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `pick-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  align = "left",
}: {
  label: string;
  sortKey: OrderSortKey;
  sort: OrderSort;
  onSort: (key: OrderSortKey) => void;
  align?: "left" | "right";
}) {
  const active = sort.key === sortKey;
  const Icon = !active ? ArrowUpDown : sort.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <th className={`px-2.5 py-2 font-medium ${align === "right" ? "text-right" : "text-left"}`}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
      >
        {label}
        <Icon className={`h-3 w-3 ${active ? "text-foreground" : "opacity-50"}`} />
      </button>
    </th>
  );
}

export function OrdersWorkspace({
  initialOrders,
  initialPickLists = [],
  inventoryItems,
  businessName,
  baseCurrency,
  initialTab,
}: OrdersWorkspaceProps) {
  const router = useRouter();
  const [orders, setOrders] = useState<OrderRow[]>(initialOrders);
  const [pickLists, setPickLists] = useState<PickListRecord[]>(initialPickLists);
  const [tab, setTab] = useState<OrderTab>(() => normalizeTab(initialTab));
  const [filters, setFilters] = useState<OrderFilters>(EMPTY_ORDER_FILTERS);
  const [sort, setSort] = useState<OrderSort>(DEFAULT_ORDER_SORT);
  const [orderPage, setOrderPage] = useState(1);
  const orderPrefs = useTablePrefs("orders", ORDER_COLUMNS, {
    defaultPageSize: 25,
  });
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(new Set());
  const [savedViews, setSavedViews] = useState<SavedOrderView[]>([]);
  const [savedViewName, setSavedViewName] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const actionLockRef = useRef<string | null>(null);
  const [expandedBatchId, setExpandedBatchId] = useState<string | null>(null);
  const [createdBatchId, setCreatedBatchId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const busy = busyAction !== null;
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [statusDialogOrder, setStatusDialogOrder] = useState<OrderRow | null>(null);
  const [statusDraft, setStatusDraft] = useState<OrderStatus>("awaiting_fulfillment");
  const [fulfillmentDialogOrder, setFulfillmentDialogOrder] = useState<OrderRow | null>(null);
  const [fulfillmentCarrier, setFulfillmentCarrier] = useState("");
  const [fulfillmentTrackingNumber, setFulfillmentTrackingNumber] = useState("");
  const [fulfillmentTrackingUrl, setFulfillmentTrackingUrl] = useState("");
  const [fulfillmentRequestKey, setFulfillmentRequestKey] = useState("");

  // Record/Import Order form
  const [marketplace, setMarketplace] = useState("ebay");
  const [externalOrderId, setExternalOrderId] = useState("");
  const [customerRef, setCustomerRef] = useState("");
  const [selectedInvId, setSelectedInvId] = useState(inventoryItems[0]?.id ?? "");
  const [orderQty, setOrderQty] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const rawViews = window.localStorage.getItem(SAVED_VIEWS_KEY);
        if (!rawViews) return;
        const parsed = JSON.parse(rawViews);
        if (Array.isArray(parsed)) {
          setSavedViews(
            parsed
              .filter((entry) => entry && typeof entry.name === "string")
              .slice(0, 8)
              .map((entry) => ({
                id: String(entry.id ?? newIdempotencyKey()),
                name: String(entry.name),
                filters: { ...EMPTY_ORDER_FILTERS, ...(entry.filters ?? {}) },
                sort: {
                  key: entry.sort?.key ?? DEFAULT_ORDER_SORT.key,
                  direction: entry.sort?.direction === "asc" ? "asc" : "desc",
                },
              }))
          );
        }
      } catch {
        // Ignore malformed saved views.
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  function persistSavedViews(next: SavedOrderView[]) {
    setSavedViews(next);
    try {
      window.localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(next));
    } catch {
      // Ignore local storage access errors.
    }
  }

  function handleSaveView() {
    const name = savedViewName.trim();
    if (!name) return;
    const entry: SavedOrderView = {
      id: newIdempotencyKey(),
      name,
      filters: { ...filters },
      sort: { ...sort },
    };
    persistSavedViews([entry, ...savedViews.filter((view) => view.name !== name)].slice(0, 8));
    setSavedViewName("");
    setInfo(`Saved view "${name}".`);
  }

  function applySavedView(view: SavedOrderView) {
    setFilters({ ...EMPTY_ORDER_FILTERS, ...view.filters });
    setSort({ ...view.sort });
    setSelectedOrderIds(new Set());
    setIdempotencyKey(null);
  }

  function updateFilter<K extends keyof OrderFilters>(key: K, value: OrderFilters[K]) {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setIdempotencyKey(null);
    setOrderPage(1);
  }

  function clearFilters() {
    setFilters(EMPTY_ORDER_FILTERS);
    setIdempotencyKey(null);
    setOrderPage(1);
  }

  function toggleSort(key: OrderSortKey) {
    setOrderPage(1);
    setSort((prev) =>
      prev.key === key
        ? { key, direction: prev.direction === "asc" ? "desc" : "asc" }
        : { key, direction: key === "order_date" ? "desc" : "asc" }
    );
  }

  async function refreshData() {
    const [ordersRes, listsRes] = await Promise.all([
      fetch("/api/orders?pageSize=500"),
      fetch("/api/pick-lists"),
    ]);
    if (ordersRes.ok) {
      const json = await ordersRes.json();
      setOrders(json.orders ?? []);
    }
    if (listsRes.ok) {
      const json = await listsRes.json();
      setPickLists(json.pickLists ?? []);
    }
  }

  async function handleCreateOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedInvId) return;
    setBusyAction("create-order");
    setError(null);
    setInfo(null);
    try {
      const inv = inventoryItems.find((i) => i.id === selectedInvId);
      const price = unitPrice
        ? Number(unitPrice)
        : Number(inv?.listing_price ?? inv?.estimated_market_value ?? 0);

      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          marketplace,
          external_order_id: externalOrderId.trim(),
          customer_reference: customerRef.trim() || null,
          currency: baseCurrency,
          items: [
            {
              inventory_item_id: selectedInvId,
              quantity: Math.max(1, Number(orderQty) || 1),
              unit_price: price,
            },
          ],
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not record order.");
        return;
      }
      setCreateOpen(false);
      setExternalOrderId("");
      setCustomerRef("");
      setUnitPrice("");
      setInfo(
        json.duplicate
          ? json.message
          : `Recorded ${marketplace.toUpperCase()} order ${json.order.external_order_id} and reserved stock.`
      );
      await refreshData();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleStatusChange(orderId: string, nextStatus: OrderStatus) {
    setBusyAction(`status-${orderId}`);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_status: nextStatus }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not update order status.");
        return;
      }
      setInfo(
        `Local order updated to ${ORDER_STATUS_LABELS[nextStatus]} (not sent to the marketplace).`
      );
      await refreshData();
    } finally {
      setBusyAction(null);
    }
  }

  function openFulfillmentDialog(order: OrderRow) {
    setError(null);
    setInfo(null);
    setFulfillmentDialogOrder(order);
    setFulfillmentCarrier(order.tracking_carrier ?? "");
    setFulfillmentTrackingNumber(order.tracking_number ?? "");
    setFulfillmentTrackingUrl(order.tracking_url ?? "");
    setFulfillmentRequestKey(newIdempotencyKey());
  }

  async function handleMarketplaceFulfillment(orderId: string) {
    setBusyAction(`fulfillment-${orderId}`);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/orders/${orderId}/fulfillment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request_key: fulfillmentRequestKey,
          carrier: fulfillmentCarrier.trim(),
          tracking_number: fulfillmentTrackingNumber.trim(),
          tracking_url: fulfillmentTrackingUrl.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (json.order && typeof json.order === "object") {
        setFulfillmentDialogOrder((prev) =>
          prev && prev.id === orderId
            ? ({ ...prev, ...(json.order as Partial<OrderRow>) } as OrderRow)
            : prev
        );
      }
      await refreshData();
      if (!res.ok) {
        const state =
          json.localStatus || json.marketplaceStatus
            ? ` Local status: ${formatMarketplace(json.localStatus)}. Marketplace: ${formatMarketplace(json.marketplaceStatus)}.`
            : "";
        setError(`${json.error || "Marketplace fulfillment failed."}${state}`);
        return;
      }
      setInfo(
        json.message ||
          `Local status: ${formatMarketplace(json.localStatus)}. Marketplace: ${formatMarketplace(json.marketplaceStatus)}.`
      );
      if (json.marketplaceStatus === "confirmed" || json.marketplaceStatus === "unsupported") {
        setFulfillmentDialogOrder(null);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreatePickList(orderIdsOverride?: string[]) {
    const ids = orderIdsOverride ?? Array.from(selectedOrderIds);
    if (ids.length === 0) return;
    let requestKey = orderIdsOverride ? null : idempotencyKey;
    if (!requestKey) {
      requestKey = newIdempotencyKey();
      setIdempotencyKey(requestKey);
    }

    setBusyAction("create-pick");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/pick-lists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listType: ids.length === 1 ? "individual" : "batch",
          orderIds: ids,
          idempotencyKey: requestKey,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        const details = Array.isArray(json.details) && json.details.length > 0
          ? ` ${json.details.join(" ")}`
          : "";
        setError(`${json.error || "Failed to create pick list."}${details}`);
        // Keep the idempotency key so a safe retry reuses the same request.
        return;
      }
      const warnings = Array.isArray(json.warnings) && json.warnings.length > 0
        ? ` ${json.warnings.join(" ")}`
        : "";
      const batchNumber =
        json.pickList?.batch_number || "pick batch";
      const reused = Boolean(json.reusedExisting || json.idempotent || json.duplicate);
      setInfo(
        reused
          ? `Selected order(s) already belong to pick batch ${batchNumber}. Returned the existing batch.${warnings}`
          : `Created pick batch ${batchNumber} with ${json.itemCount ?? 0} line(s).${warnings}`
      );
      setSelectedOrderIds(new Set());
      setIdempotencyKey(null);
      const returnedBatchId = json.pickList?.id ?? null;
      setCreatedBatchId(returnedBatchId);
      setExpandedBatchId(returnedBatchId);
      await refreshData();
      const returnedStatus = normalizePickListStatus(json.pickList?.status);
      if (returnedBatchId && returnedStatus === "picking") setTab("picking");
      else if (returnedBatchId && returnedStatus === "picked") setTab("picking");
      else if (returnedBatchId && returnedStatus === "ready") setTab("ready");
      else if (returnedBatchId) setTab("ready");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleBatchAction(pl: PickListRecord, input: PickListAction) {
    // Ignore repeated clicks before React disables the button.
    if (actionLockRef.current) return;
    actionLockRef.current = pl.id;
    setBusyAction(pl.id);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/pick-lists/${pl.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not update pick batch.");
        return;
      }
      const batchNumber = pl.batch_number || "pick batch";
      if (input.action === "start_picking") {
        setInfo(`Started picking for ${batchNumber}.`);
      } else if (input.action === "confirm_quantities") {
        setInfo(`Confirmed ${json.updatedItems ?? 0} quantity update(s) for ${batchNumber}.`);
      } else if (input.action === "mark_picked") {
        setInfo(
          `Marked ${batchNumber} picked${json.shortages > 0 ? ` with ${json.shortages} shortage line(s) recorded` : ""}.`
        );
      } else if (input.action === "mark_packed") {
        setInfo(`Marked ${batchNumber} packed. Marketplace fulfillment was not changed.`);
      }
      await refreshData();
    } finally {
      actionLockRef.current = null;
      setBusyAction(null);
    }
  }

  function handlePrint(pl: PickListRecord) {
    const batchNumber = pl.batch_number || "pick batch";
    const url = `/pick-lists/${pl.id}/print`;
    const popup = window.open(url, "_blank");
    if (!popup) router.push(url);
    else popup.opener = null;

    void (async () => {
      try {
        const res = await fetch(`/api/pick-lists/${pl.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "register_print" }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(json.error || "Could not record pick list print.");
          return;
        }
        setInfo(`Opened print view for ${batchNumber}. Picking status did not change.`);
        await refreshData();
      } catch {
        setError("Could not record pick list print.");
      }
    })();
  }

  function toggleOrderSelection(orderId: string) {
    setSelectedOrderIds((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
    setIdempotencyKey(null);
  }

  // Pick the oldest active batch for each order as canonical.
  // Any other active batch that shares an order is a legacy duplicate and is
  // hidden from the active workflow, but kept in the database for review.
  const activeBatchByOrder = new Map<string, PickListRecord>();
  const duplicateBatchIds = new Set<string>();
  const activePickLists = pickLists
    .filter((pl) => {
      const status = normalizePickListStatus(pl.status);
      return status === "ready" || status === "picking" || status === "picked";
    })
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  for (const pl of activePickLists) {
    if (pl.is_duplicate) {
      duplicateBatchIds.add(pl.id);
      continue;
    }
    let conflictsWithActive = false;
    for (const item of pl.items ?? []) {
      if (!item.order_id) continue;
      const existing = activeBatchByOrder.get(item.order_id);
      if (existing && existing.id !== pl.id) {
        conflictsWithActive = true;
        break;
      }
    }
    if (conflictsWithActive) {
      duplicateBatchIds.add(pl.id);
      continue;
    }
    for (const item of pl.items ?? []) {
      if (item.order_id && !activeBatchByOrder.has(item.order_id)) {
        activeBatchByOrder.set(item.order_id, pl);
      }
    }
  }

  const visibleOrders = filterAndSortOrders(orders, filters, sort, tab);
  const orderPageCount = Math.max(
    1,
    Math.ceil(visibleOrders.length / orderPrefs.pageSize)
  );
  const orderSafePage = Math.min(orderPage, orderPageCount);
  const pagedOrders = visibleOrders.slice(
    (orderSafePage - 1) * orderPrefs.pageSize,
    orderSafePage * orderPrefs.pageSize
  );
  const orderHiddenColClasses = ORDER_COLUMN_ORDER.map((id, idx) => {
    if (orderPrefs.isVisible(id)) return "";
    const n = idx + 2;
    return `[&_th:nth-child(${n})]:hidden [&_td:nth-child(${n})]:hidden`;
  }).join(" ");
  const tabCounts = countOrdersByTab(orders);
  const batchesForTab = pickLists.filter((pl) => {
    const status = normalizePickListStatus(pl.status);
    const isActiveDuplicate =
      (status === "ready" || status === "picking" || status === "picked") &&
      duplicateBatchIds.has(pl.id);
    if (isActiveDuplicate) return false;
    if (tab === "all") {
      return status === "ready" || status === "picking" || status === "picked";
    }
    if (tab === "ready") return status === "ready";
    if (tab === "picking") return status === "picking" || status === "picked";
    if (tab === "completed") return status === "packed";
    return false;
  });
  const createdBatch = createdBatchId
    ? pickLists.find((pl) => pl.id === createdBatchId) ?? null
    : null;
  const eligibleVisible = visibleOrders.filter((order) =>
    isOrderPickEligible(order, activeBatchByOrder.get(order.id)?.id ?? null)
  );
  const allEligibleSelected =
    eligibleVisible.length > 0 &&
    eligibleVisible.every((order) => selectedOrderIds.has(order.id));
  const filterCount = activeFilterCount(filters);

  const marketplaces = Array.from(
    new Set(orders.map((order) => String(order.marketplace ?? "").toLowerCase()).filter(Boolean))
  ).sort();
  const fulfillmentOptions = Array.from(
    new Set([
      ...FULFILLMENT_OPTIONS,
      ...orders
        .map((order) => String(order.fulfillment_status ?? "").toLowerCase())
        .filter(Boolean),
    ])
  );

  const chips: Array<{ key: string; label: string; onRemove: () => void }> = [];
  if (filters.search.trim()) {
    chips.push({
      key: "search",
      label: `Search: ${filters.search.trim()}`,
      onRemove: () => updateFilter("search", ""),
    });
  }
  if (filters.marketplace !== "all") {
    chips.push({
      key: "marketplace",
      label: `Marketplace: ${formatMarketplace(filters.marketplace)}`,
      onRemove: () => updateFilter("marketplace", "all"),
    });
  }
  if (filters.paymentStatus !== "all") {
    chips.push({
      key: "payment",
      label: `Payment: ${PAYMENT_STATUS_LABELS[filters.paymentStatus as PaymentStatus] ?? filters.paymentStatus}`,
      onRemove: () => updateFilter("paymentStatus", "all"),
    });
  }
  if (filters.fulfillmentStatus !== "all") {
    chips.push({
      key: "fulfillment",
      label: `Fulfillment: ${formatMarketplace(filters.fulfillmentStatus)}`,
      onRemove: () => updateFilter("fulfillmentStatus", "all"),
    });
  }
  if (filters.pickingStatus !== "all") {
    chips.push({
      key: "picking",
      label: `Picking: ${PICKING_STATUS_LABELS[filters.pickingStatus as keyof typeof PICKING_STATUS_LABELS] ?? filters.pickingStatus}`,
      onRemove: () => updateFilter("pickingStatus", "all"),
    });
  }
  if (filters.orderStatus !== "all") {
    chips.push({
      key: "order-status",
      label: `Order: ${ORDER_STATUS_LABELS[filters.orderStatus as OrderStatus] ?? filters.orderStatus}`,
      onRemove: () => updateFilter("orderStatus", "all"),
    });
  }
  if (filters.dateFrom) {
    chips.push({
      key: "date-from",
      label: `From: ${filters.dateFrom}`,
      onRemove: () => updateFilter("dateFrom", ""),
    });
  }
  if (filters.dateTo) {
    chips.push({
      key: "date-to",
      label: `To: ${filters.dateTo}`,
      onRemove: () => updateFilter("dateTo", ""),
    });
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Order Management"
        description={`${businessName} · Unified orders, pick batches, and picking workflow.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Order Management" },
        ]}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="h-9" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Record / Import Order
            </Button>
          </div>
        }
      />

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

      <div
        role="tablist"
        aria-label="Order management tabs"
        className="flex w-full flex-wrap gap-1 rounded-lg border bg-muted/30 p-1 sm:w-fit"
      >
        {(Object.keys(ORDER_TAB_LABELS) as OrderTab[]).map((key) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setTab(key);
                setOrderPage(1);
              }}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors ${
                active
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {ORDER_TAB_LABELS[key]}
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                  active ? "bg-muted text-muted-foreground" : "bg-muted"
                }`}
              >
                {tabCounts[key]}
              </span>
            </button>
          );
        })}
      </div>

      {createdBatch ? (
        <div className="flex flex-col gap-2.5 rounded-lg border border-emerald-300 bg-emerald-50/70 px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between dark:border-emerald-800 dark:bg-emerald-950/30">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
            <div>
              <p className="font-semibold">
                Pick batch {createdBatch.batch_number} is ready.
              </p>
              <p className="text-muted-foreground">
                Orders:{" "}
                {Array.from(
                  new Set(
                    (createdBatch.items ?? [])
                      .map((item) =>
                        formatOrderNumberLabel(
                          item.order?.order_number ||
                            item.order?.external_order_id ||
                            ""
                        )
                      )
                      .filter((value) => value && value !== "—")
                  )
                ).join(", ") || "—"}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              onClick={() => handlePrint(createdBatch)}
            >
              <Printer className="mr-1.5 h-3.5 w-3.5" />
              Print Pick List
            </Button>
            {normalizePickListStatus(createdBatch.status) === "ready" ? (
              <Button
                size="sm"
                className="h-8"
                disabled={busy}
                onClick={() => handleBatchAction(createdBatch, { action: "start_picking" })}
              >
                {busyAction === createdBatch.id ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="mr-1.5 h-3.5 w-3.5" />
                )}
                Start Picking
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setExpandedBatchId(createdBatch.id)}
            >
              View batch
            </Button>
            <Button
              size="xs"
              variant="ghost"
              aria-label="Dismiss created batch notice"
              onClick={() => setCreatedBatchId(null)}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      ) : null}

      {duplicateBatchIds.size > 0 ? (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">
            Found {duplicateBatchIds.size} legacy duplicate pick batch(es). They
            are hidden from active batches and kept for review. No records were
            deleted.
          </AlertDescription>
        </Alert>
      ) : null}

      <Card className="shadow-xs">
        <CardHeader className="gap-3 pb-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-semibold">
                {ORDER_TAB_LABELS[tab]} ({visibleOrders.length})
              </CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Select eligible orders to build a pick batch. Marketplace status and
                internal picking status are tracked separately.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {filterCount > 0 ? (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    clearFilters();
                    setOrderPage(1);
                  }}
                >
                  Clear filters ({filterCount})
                </Button>
              ) : null}
              <TableColumnsMenu columns={ORDER_COLUMNS} prefs={orderPrefs} />
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={filters.search}
                onChange={(event) => updateFilter("search", event.target.value)}
                placeholder="Search order #, SKU, or card name"
                aria-label="Search orders by order number, SKU, or card name"
                className="h-8 pl-8 pr-7 text-xs"
              />
              {filters.search && (
                <button
                  type="button"
                  onClick={() => updateFilter("search", "")}
                  aria-label="Clear order search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <Select
              items={{ all: "All marketplaces", ...Object.fromEntries(marketplaces.map((m) => [m, formatMarketplace(m)])) }}
              value={filters.marketplace}
              onValueChange={(value) => {
                if (value) updateFilter("marketplace", value);
              }}
            >
              <SelectTrigger className="h-8 w-full text-xs" aria-label="Filter by marketplace">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All marketplaces</SelectItem>
                {marketplaces.map((m) => (
                  <SelectItem key={m} value={m}>
                    {formatMarketplace(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              items={{ all: "All payments", ...PAYMENT_STATUS_LABELS }}
              value={filters.paymentStatus}
              onValueChange={(value) => {
                if (value) updateFilter("paymentStatus", value);
              }}
            >
              <SelectTrigger className="h-8 w-full text-xs" aria-label="Filter by payment status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All payments</SelectItem>
                {(Object.keys(PAYMENT_STATUS_LABELS) as PaymentStatus[]).map((key) => (
                  <SelectItem key={key} value={key}>
                    {PAYMENT_STATUS_LABELS[key]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              items={{ all: "All fulfillment", ...Object.fromEntries(fulfillmentOptions.map((v) => [v, formatMarketplace(v)])) }}
              value={filters.fulfillmentStatus}
              onValueChange={(value) => {
                if (value) updateFilter("fulfillmentStatus", value);
              }}
            >
              <SelectTrigger className="h-8 w-full text-xs" aria-label="Filter by fulfillment status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All fulfillment</SelectItem>
                {fulfillmentOptions.map((value) => (
                  <SelectItem key={value} value={value}>
                    {formatMarketplace(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              items={{ all: "All picking", ...PICKING_STATUS_LABELS }}
              value={filters.pickingStatus}
              onValueChange={(value) => {
                if (value) updateFilter("pickingStatus", value);
              }}
            >
              <SelectTrigger className="h-8 w-full text-xs" aria-label="Filter by picking status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All picking</SelectItem>
                {(Object.keys(PICKING_STATUS_LABELS) as Array<keyof typeof PICKING_STATUS_LABELS>).map((key) => (
                  <SelectItem key={key} value={key}>
                    {PICKING_STATUS_LABELS[key]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              items={{ all: "All order statuses", ...ORDER_STATUS_LABELS }}
              value={filters.orderStatus}
              onValueChange={(value) => {
                if (value) updateFilter("orderStatus", value);
              }}
            >
              <SelectTrigger className="h-8 w-full text-xs" aria-label="Filter by marketplace order status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All order statuses</SelectItem>
                {(Object.keys(ORDER_STATUS_LABELS) as OrderStatus[]).map((key) => (
                  <SelectItem key={key} value={key}>
                    {ORDER_STATUS_LABELS[key]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex items-center gap-1.5 sm:col-span-1">
              <Label htmlFor="order-date-from" className="sr-only">
                From date
              </Label>
              <Input
                id="order-date-from"
                type="date"
                value={filters.dateFrom}
                onChange={(event) => updateFilter("dateFrom", event.target.value)}
                aria-label="From date"
                className="h-8 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <Label htmlFor="order-date-to" className="sr-only">
                To date
              </Label>
              <Input
                id="order-date-to"
                type="date"
                value={filters.dateTo}
                onChange={(event) => updateFilter("dateTo", event.target.value)}
                aria-label="To date"
                className="h-8 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5 sm:col-span-2">
              <Input
                value={savedViewName}
                onChange={(event) => setSavedViewName(event.target.value)}
                placeholder="Name this view"
                aria-label="Saved view name"
                className="h-8 text-xs"
              />
              <Button
                size="xs"
                variant="outline"
                disabled={!savedViewName.trim()}
                onClick={handleSaveView}
              >
                <Save className="mr-1 h-3.5 w-3.5" />
                Save view
              </Button>
            </div>
          </div>

          {savedViews.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">Saved views:</span>
              {savedViews.map((view) => (
                <span
                  key={view.id}
                  className="inline-flex items-center overflow-hidden rounded-full border text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => applySavedView(view)}
                    className="px-2 py-0.5 hover:bg-muted"
                  >
                    {view.name}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      persistSavedViews(savedViews.filter((entry) => entry.id !== view.id))
                    }
                    aria-label={`Delete saved view ${view.name}`}
                    className="border-l px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {chips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {chips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={chip.onRemove}
                  className="inline-flex items-center gap-1 rounded-full border bg-muted/50 px-2 py-0.5 text-[11px] hover:bg-muted"
                >
                  {chip.label}
                  <X className="h-3 w-3" />
                </button>
              ))}
              <button
                type="button"
                onClick={clearFilters}
                className="text-[11px] font-medium text-muted-foreground underline hover:text-foreground"
              >
                Clear filters
              </button>
            </div>
          )}
        </CardHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold">
              Selected orders: {selectedOrderIds.size}
            </span>
            {selectedOrderIds.size > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedOrderIds(new Set());
                  setIdempotencyKey(null);
                }}
                className="text-[11px] text-muted-foreground underline hover:text-foreground"
              >
                Clear selection
              </button>
            ) : (
              <span className="text-[11px] text-muted-foreground">
                Select eligible orders below, or use the header checkbox.
              </span>
            )}
          </div>
          <Button
            size="sm"
            className="h-8"
            disabled={busy || selectedOrderIds.size === 0}
            onClick={() => handleCreatePickList()}
          >
            {busyAction === "create-pick" ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <ClipboardList className="mr-1.5 h-3.5 w-3.5" />
            )}
            Create Pick List ({selectedOrderIds.size})
          </Button>
        </div>

        <CardContent className="p-0">
          <div
            className={`table-scroll max-h-[640px] overflow-y-auto ${
              orderPrefs.density === "compact" ? "[&_tbody_td]:!py-1.5" : ""
            } ${orderHiddenColClasses}`}
          >
            <table className="w-full min-w-[980px] text-xs">
              <thead className="sticky top-0 z-10 border-y bg-muted/95 text-[11px] text-muted-foreground backdrop-blur">
                <tr>
                  <th className="w-10 px-3 py-2 text-left">
                    <input
                      type="checkbox"
                      checked={allEligibleSelected}
                      onChange={() => {
                        setSelectedOrderIds((prev) => {
                          const next = new Set(prev);
                          if (allEligibleSelected) {
                            for (const order of eligibleVisible) next.delete(order.id);
                          } else {
                            for (const order of eligibleVisible) next.add(order.id);
                          }
                          return next;
                        });
                        setIdempotencyKey(null);
                      }}
                      disabled={eligibleVisible.length === 0}
                      aria-label="Select all eligible orders on this tab"
                    />
                  </th>
                  <SortHeader label="Marketplace" sortKey="marketplace" sort={sort} onSort={toggleSort} />
                  <SortHeader label="Order # / Date" sortKey="order_date" sort={sort} onSort={toggleSort} />
                  <SortHeader label="Items / Qty" sortKey="item_count" sort={sort} onSort={toggleSort} />
                  <SortHeader label="Total" sortKey="total_value" sort={sort} onSort={toggleSort} align="right" />
                  <SortHeader label="Payment" sortKey="payment_status" sort={sort} onSort={toggleSort} />
                  <SortHeader label="Fulfillment" sortKey="fulfillment_status" sort={sort} onSort={toggleSort} />
                  <SortHeader label="Picking" sortKey="picking_status" sort={sort} onSort={toggleSort} />
                  <th className="px-2 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {visibleOrders.length === 0 ? (
                  <TableEmptyRow
                    colSpan={9 - orderPrefs.hiddenColumns.length}
                    title="No orders match this view"
                    description={
                      filterCount > 0
                        ? "Adjust or clear the active filters."
                        : "Record a marketplace order or sync a connected marketplace."
                    }
                  />
                ) : (
                  pagedOrders.map((order) => {
                    const activeBatch = activeBatchByOrder.get(order.id);
                    const eligible = isOrderPickEligible(order, activeBatch?.id ?? null);
                    const itemSummary = (order.items ?? [])
                      .slice(0, 2)
                      .map((item) => `${item.quantity}× ${item.card_name}`)
                      .join(", ");
                    const extraLines = Math.max(0, (order.items ?? []).length - 2);
                    const isCanceledOrDone =
                      order.order_status === "canceled" || order.order_status === "completed";
                    return (
                      <tr key={order.id} className="hover:bg-muted/30">
                        <td className="px-3 py-2 align-middle">
                          <input
                            type="checkbox"
                            checked={selectedOrderIds.has(order.id)}
                            disabled={!eligible || isCanceledOrDone}
                            onChange={() => toggleOrderSelection(order.id)}
                            aria-label={`Select order ${order.order_number_label}`}
                          />
                        </td>
                        <td className="px-2 py-2 align-middle">
                          <div className="flex items-center gap-1.5">
                            <MarketplaceMark value={order.marketplace} />
                            <Badge
                              variant="outline"
                              className="text-[10px] font-semibold uppercase tracking-wide"
                            >
                              {formatMarketplace(order.marketplace)}
                            </Badge>
                          </div>
                        </td>
                        <td className="px-2 py-2 align-middle">
                          <p
                            className="text-xs font-semibold"
                            title={order.external_order_id}
                          >
                            {order.order_number_label}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {order.order_date
                              ? new Date(order.order_date).toLocaleDateString()
                              : "—"}
                            {order.customer_reference ? ` · ${order.customer_reference}` : ""}
                          </p>
                        </td>
                        <td className="max-w-[230px] px-2 py-2 align-middle">
                          <p className="text-xs font-medium">
                            {order.item_count} item(s) · {order.total_quantity} unit(s)
                          </p>
                          <p
                            className="truncate text-[11px] text-muted-foreground"
                            title={(order.items ?? [])
                              .map((item) => `${item.quantity}× ${item.card_name}${item.sku ? ` (${item.sku})` : ""}`)
                              .join(", ")}
                          >
                            {itemSummary || "No line items"}
                            {extraLines > 0 ? ` +${extraLines} more` : ""}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right text-xs font-medium tabular-nums">
                          {formatMoney(order.total_value, order.currency || baseCurrency)}
                        </td>
                        <td className="px-2 py-2 align-middle">
                          <Badge
                            variant={paymentVariant(order.payment_status)}
                            className="text-[10px]"
                          >
                            {PAYMENT_STATUS_LABELS[order.payment_status]}
                          </Badge>
                        </td>
                        <td className="px-2 py-2 align-middle">
                          <Badge variant="outline" className="text-[10px] capitalize">
                            {formatMarketplace(order.fulfillment_status)}
                          </Badge>
                          {order.marketplace_fulfillment_status === "confirmed" ? (
                            <p className="mt-0.5 text-[10px] text-emerald-700">
                              Marketplace confirmed
                            </p>
                          ) : order.marketplace_fulfillment_status === "failed" ? (
                            <p className="mt-0.5 text-[10px] text-destructive">
                              Marketplace failed
                            </p>
                          ) : order.marketplace_fulfillment_status === "pending" ? (
                            <p className="mt-0.5 text-[10px] text-muted-foreground">
                              Marketplace pending
                            </p>
                          ) : order.marketplace_fulfillment_status === "unsupported" ? (
                            <p className="mt-0.5 text-[10px] text-muted-foreground">
                              Local only (marketplace unsupported)
                            </p>
                          ) : order.local_fulfilled_at ? (
                            <p className="mt-0.5 text-[10px] text-muted-foreground">
                              Local fulfilled
                            </p>
                          ) : null}
                          {order.tracking_number ? (
                            <p
                              className="mt-0.5 max-w-[150px] truncate text-[10px] text-muted-foreground"
                              title={`${order.tracking_carrier ?? ""} ${order.tracking_number}`.trim()}
                            >
                              {order.tracking_carrier ? `${order.tracking_carrier} · ` : ""}
                              {order.tracking_number}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-2 py-2 align-middle">
                          <Badge
                            variant={pickingVariant(order.picking_status)}
                            className="text-[10px]"
                          >
                            {PICKING_STATUS_LABELS[order.picking_status]}
                          </Badge>
                          {activeBatch ? (
                            <button
                              type="button"
                              onClick={() => {
                                setTab(batchTab(activeBatch));
                                setExpandedBatchId(activeBatch.id);
                              }}
                              className="mt-0.5 block text-[10px] font-medium text-muted-foreground underline hover:text-foreground"
                              title="Open existing pick batch"
                            >
                              Batch {activeBatch.batch_number}
                            </button>
                          ) : null}
                        </td>
                        <td className="px-2 py-2 text-right align-middle">
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              aria-label={`Actions for order ${order.order_number_label}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-56">
                              <DropdownMenuLabel>Order actions</DropdownMenuLabel>
                              {activeBatch ? (
                                <>
                                  <DropdownMenuItem
                                    onClick={() => handlePrint(activeBatch)}
                                    className="text-xs"
                                  >
                                    {Number(activeBatch.print_count ?? 0) > 0
                                      ? "Reprint Pick List"
                                      : "Print Pick List"}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    onClick={() => {
                                      setTab(batchTab(activeBatch));
                                      setExpandedBatchId(activeBatch.id);
                                    }}
                                    className="text-xs"
                                  >
                                    Open batch {activeBatch.batch_number}
                                  </DropdownMenuItem>
                                </>
                              ) : (
                                <DropdownMenuItem
                                  disabled={!eligible || busy}
                                  onClick={() => handleCreatePickList([order.id])}
                                  className="text-xs"
                                >
                                  Create Pick List for this order
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => openFulfillmentDialog(order)}
                                className="text-xs"
                              >
                                Marketplace fulfillment &amp; tracking…
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={() => {
                                  setStatusDialogOrder(order);
                                  setStatusDraft(order.order_status);
                                }}
                                className="text-xs"
                              >
                                Update local order status…
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {visibleOrders.length > 0 && (
            <TablePagination
              page={orderSafePage}
              pageCount={orderPageCount}
              pageSize={orderPrefs.pageSize}
              total={visibleOrders.length}
              onPageChange={setOrderPage}
              onPageSizeChange={(size) => {
                orderPrefs.setPageSize(size);
                setOrderPage(1);
              }}
            />
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-[11px] text-muted-foreground">
            <span>
              {eligibleVisible.length} eligible order(s) on this page
              {activeBatchByOrder.size > 0
                ? ` · ${activeBatchByOrder.size} order(s) in active batches`
                : ""}
            </span>
            <span>
              Orders are listed first. Open a pick batch below to see its lines.
            </span>
          </div>
        </CardContent>
      </Card>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">
            {tab === "all"
              ? "Pick Batches"
              : tab === "ready"
                ? "Ready to Pick Batches"
                : tab === "picking"
                  ? "Picking Batches"
                  : "Completed Pick Batches"}
          </h3>
          <span className="text-[11px] text-muted-foreground">
            {batchesForTab.length} batch(es) · select a batch to expand
          </span>
        </div>
        {batchesForTab.length === 0 ? (
          <Card className="border-dashed shadow-none">
            <CardContent className="flex flex-col items-center gap-2 px-4 py-8 text-center">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary">
                <ClipboardList className="h-4 w-4" />
              </div>
              <p className="text-sm font-semibold">
                {tab === "all"
                  ? "No active pick batches"
                  : tab === "ready"
                    ? "No ready pick batches"
                    : tab === "picking"
                      ? "No batches being picked"
                      : "No completed pick batches"}
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                {tab === "all" || tab === "ready"
                  ? "Select eligible orders above and click Create Pick List."
                  : tab === "picking"
                    ? "Start picking on a ready batch to see it here."
                    : "Packed batches appear here after picking is complete."}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-2">
            {batchesForTab.map((pl) => (
              <PickBatchCard
                key={pl.id}
                pickList={pl}
                busyAction={busyAction}
                expanded={expandedBatchId === pl.id}
                onToggle={() =>
                  setExpandedBatchId((current) =>
                    current === pl.id ? null : pl.id
                  )
                }
                onAction={handleBatchAction}
                onPrint={handlePrint}
              />
            ))}
          </div>
        )}
      </section>

      {/* Record / Import Order Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Record / Import Marketplace Order</DialogTitle>
            <DialogDescription>
              Reserves available inventory atomically and deduplicates by
              Marketplace + External Order ID.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateOrder} className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Marketplace</Label>
                <Select
                  value={marketplace}
                  onValueChange={(v) => {
                    if (v) setMarketplace(v);
                  }}
                >
                  <SelectTrigger className="h-8 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ebay">eBay</SelectItem>
                    <SelectItem value="tcgplayer">TCGplayer</SelectItem>
                    <SelectItem value="shopify">Shopify</SelectItem>
                    <SelectItem value="wix">Wix</SelectItem>
                    <SelectItem value="square">Square</SelectItem>
                    <SelectItem value="whatnot">Whatnot</SelectItem>
                    <SelectItem value="mana_pool">Mana Pool</SelectItem>
                    <SelectItem value="in_store">In-Store / Direct</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">External Order ID</Label>
                <Input
                  required
                  className="h-8 font-mono text-xs"
                  placeholder="e.g. EBAY-10492"
                  value={externalOrderId}
                  onChange={(e) => setExternalOrderId(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Customer Reference (optional)</Label>
              <Input
                className="h-8 text-xs"
                placeholder="Buyer handle or reference"
                value={customerRef}
                onChange={(e) => setCustomerRef(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Inventory Card</Label>
              <Select
                value={selectedInvId}
                onValueChange={(v) => {
                  if (v) setSelectedInvId(v);
                }}
              >
                <SelectTrigger className="h-8 w-full text-xs">
                  <SelectValue placeholder="Select in-stock card" />
                </SelectTrigger>
                <SelectContent>
                  {inventoryItems.map((inv) => {
                    const avail = Math.max(0, inv.quantity - inv.reserved_quantity);
                    return (
                      <SelectItem key={inv.id} value={inv.id}>
                        {inv.card_name} ({inv.sku}) — Avail: {avail}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Quantity</Label>
                <Input
                  type="number"
                  min={1}
                  required
                  className="h-8 text-xs"
                  value={orderQty}
                  onChange={(e) => setOrderQty(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Selling Price ({baseCurrency})</Label>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  className="h-8 text-xs"
                  placeholder="Uses list price if blank"
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(e.target.value)}
                />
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
              <Button
                type="submit"
                disabled={busy || !externalOrderId.trim() || !selectedInvId}
              >
                {busyAction === "create-order" && (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                )}
                Save Order &amp; Reserve Stock
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Local order status dialog (does not contact the marketplace) */}
      <Dialog
        open={statusDialogOrder !== null}
        onOpenChange={(open) => {
          if (!open) setStatusDialogOrder(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Update local order status</DialogTitle>
            <DialogDescription>
              Local DeckLedger status for{" "}
              {statusDialogOrder?.order_number_label ??
                statusDialogOrder?.external_order_id ??
                "order"}
              . This does not send anything to the marketplace. Moving to shipped
              deducts reserved inventory once; picking status is unchanged. Use
              Marketplace fulfillment &amp; tracking to send tracking and confirm
              remote fulfillment.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label className="text-xs">Local order status</Label>
            <Select
              items={ORDER_STATUS_LABELS}
              value={statusDraft}
              onValueChange={(value) => {
                if (value) setStatusDraft(value as OrderStatus);
              }}
            >
              <SelectTrigger className="h-9 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(ORDER_STATUS_LABELS) as OrderStatus[]).map((key) => (
                  <SelectItem key={key} value={key}>
                    {ORDER_STATUS_LABELS[key]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStatusDialogOrder(null)}>
              Cancel
            </Button>
            <Button
              disabled={busy || !statusDialogOrder}
              onClick={async () => {
                if (!statusDialogOrder) return;
                await handleStatusChange(statusDialogOrder.id, statusDraft);
                setStatusDialogOrder(null);
              }}
            >
              {statusDialogOrder && busyAction === `status-${statusDialogOrder.id}` && (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              )}
              Save Local Status
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Marketplace fulfillment and tracking dialog */}
      <Dialog
        open={fulfillmentDialogOrder !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setFulfillmentDialogOrder(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Marketplace fulfillment &amp; tracking</DialogTitle>
            <DialogDescription>
              Saves tracking locally, marks the order locally fulfilled, and sends
              fulfillment to the marketplace when supported. Repeat requests reuse
              the same request key.
            </DialogDescription>
          </DialogHeader>
          {fulfillmentDialogOrder ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-md border p-2">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    Local status
                  </p>
                  <p className="font-medium">
                    {formatMarketplace(fulfillmentDialogOrder.order_status)}
                    {fulfillmentDialogOrder.local_fulfilled_at ? " · locally fulfilled" : ""}
                  </p>
                </div>
                <div className="rounded-md border p-2">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    Marketplace
                  </p>
                  <p className="font-medium">
                    {formatMarketplace(
                      fulfillmentDialogOrder.marketplace_fulfillment_status || "not_submitted"
                    )}
                  </p>
                  {fulfillmentDialogOrder.marketplace_fulfilled_at ? (
                    <p className="text-[10px] text-muted-foreground">
                      Confirmed {new Date(fulfillmentDialogOrder.marketplace_fulfilled_at).toLocaleString()}
                    </p>
                  ) : null}
                </div>
              </div>
              {fulfillmentDialogOrder.marketplace_fulfillment_id ? (
                <p className="break-all text-[11px] text-muted-foreground">
                  Provider fulfillment ID: {fulfillmentDialogOrder.marketplace_fulfillment_id}
                </p>
              ) : null}
              {fulfillmentDialogOrder.fulfillment_error ? (
                <Alert variant="destructive">
                  <AlertDescription className="text-xs">
                    {fulfillmentDialogOrder.fulfillment_error}
                  </AlertDescription>
                </Alert>
              ) : null}
              {fulfillmentDialogOrder.marketplace_fulfillment_status === "confirmed" ? (
                <p className="text-xs text-muted-foreground">
                  This order is confirmed fulfilled on the marketplace. Tracking:{" "}
                  {fulfillmentDialogOrder.tracking_carrier || "Carrier"}{" "}
                  {fulfillmentDialogOrder.tracking_number || "—"}
                </p>
              ) : (
                <>
                  <div className="space-y-1">
                    <Label className="text-xs" htmlFor="fulfillment-carrier">
                      Carrier
                    </Label>
                    <Input
                      id="fulfillment-carrier"
                      className="h-8 text-xs"
                      placeholder="e.g. USPS"
                      value={fulfillmentCarrier}
                      onChange={(event) => setFulfillmentCarrier(event.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs" htmlFor="fulfillment-tracking">
                      Tracking number
                    </Label>
                    <Input
                      id="fulfillment-tracking"
                      className="h-8 font-mono text-xs"
                      placeholder="Tracking number"
                      value={fulfillmentTrackingNumber}
                      onChange={(event) => setFulfillmentTrackingNumber(event.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs" htmlFor="fulfillment-tracking-url">
                      Tracking URL (optional)
                    </Label>
                    <Input
                      id="fulfillment-tracking-url"
                      className="h-8 text-xs"
                      placeholder="https://…"
                      value={fulfillmentTrackingUrl}
                      onChange={(event) => setFulfillmentTrackingUrl(event.target.value)}
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    eBay and Shopify support automatic marketplace fulfillment. Other
                    marketplaces save local fulfillment and tracking only.
                  </p>
                </>
              )}
            </div>
          ) : null}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setFulfillmentDialogOrder(null)}
            >
              Close
            </Button>
            {fulfillmentDialogOrder?.marketplace_fulfillment_status !== "confirmed" ? (
              <Button
                disabled={
                  busy ||
                  !fulfillmentDialogOrder ||
                  !fulfillmentCarrier.trim() ||
                  !fulfillmentTrackingNumber.trim()
                }
                onClick={async () => {
                  if (!fulfillmentDialogOrder) return;
                  await handleMarketplaceFulfillment(fulfillmentDialogOrder.id);
                }}
              >
                {fulfillmentDialogOrder &&
                  busyAction === `fulfillment-${fulfillmentDialogOrder.id}` && (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  )}
                {fulfillmentDialogOrder?.marketplace_fulfillment_status === "failed"
                  ? "Retry fulfillment"
                  : "Fulfill & save tracking"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
