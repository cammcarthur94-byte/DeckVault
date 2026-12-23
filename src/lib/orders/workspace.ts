import {
  PAYMENT_STATUS_LABELS,
  PICKING_STATUS_LABELS,
  formatOrderNumberLabel,
  getMarketplaceOrderNumber,
  resolveOrderPaymentStatus,
  resolveOrderPickingStatus,
  type PaymentStatus,
  type PickingStatus,
} from "./helpers";

export type OrderTab = "all" | "ready" | "picking" | "completed";

export const ORDER_TAB_LABELS: Record<OrderTab, string> = {
  all: "All Orders",
  ready: "Ready to Pick",
  picking: "Picking",
  completed: "Completed",
};

export interface OrderItemLike {
  id: string;
  sku?: string | null;
  card_name?: string | null;
  card_number?: string | null;
  quantity?: number | null;
  unit_price?: number | null;
  location_snapshot?: string | null;
}

export interface OrderLike {
  id: string;
  marketplace: string;
  external_order_id: string;
  order_date?: string | null;
  customer_reference?: string | null;
  total_value?: number | string | null;
  currency?: string | null;
  order_status?: string | null;
  fulfillment_status?: string | null;
  payment_status?: string | null;
  picking_status?: string | null;
  raw_payload?: unknown;
  items?: OrderItemLike[] | null;
}

export type OrderSortKey =
  | "order_date"
  | "external_order_id"
  | "marketplace"
  | "item_count"
  | "total_value"
  | "payment_status"
  | "fulfillment_status"
  | "picking_status"
  | "customer_reference";

export type SortDirection = "asc" | "desc";

export interface OrderFilters {
  search: string;
  marketplace: string;
  paymentStatus: string;
  fulfillmentStatus: string;
  pickingStatus: string;
  dateFrom: string;
  dateTo: string;
  orderStatus: string;
}

export const EMPTY_ORDER_FILTERS: OrderFilters = {
  search: "",
  marketplace: "all",
  paymentStatus: "all",
  fulfillmentStatus: "all",
  pickingStatus: "all",
  dateFrom: "",
  dateTo: "",
  orderStatus: "all",
};

export interface OrderSort {
  key: OrderSortKey;
  direction: SortDirection;
}

export const DEFAULT_ORDER_SORT: OrderSort = {
  key: "order_date",
  direction: "desc",
};

export interface OrderEnrichment {
  payment_status: PaymentStatus;
  picking_status: PickingStatus;
  order_number: string;
  order_number_label: string;
  item_count: number;
  total_quantity: number;
}

export type EnrichedOrder<T extends OrderLike = OrderLike> = T & OrderEnrichment;

export function enrichOrder<T extends OrderLike>(order: T): EnrichedOrder<T> {
  const items = Array.isArray(order.items) ? order.items : [];
  const totalQuantity = items.reduce(
    (sum, item) => sum + Math.max(0, Number(item.quantity ?? 0)),
    0
  );
  const orderNumber = getMarketplaceOrderNumber(order);
  return {
    ...order,
    payment_status: resolveOrderPaymentStatus(order),
    picking_status: resolveOrderPickingStatus(order),
    order_number: orderNumber,
    order_number_label: formatOrderNumberLabel(orderNumber),
    item_count: items.length,
    total_quantity: totalQuantity,
  };
}

export function orderMatchesTab(
  order: Pick<OrderLike, "order_status" | "fulfillment_status" | "picking_status">,
  tab: OrderTab
): boolean {
  const status = resolveOrderPickingStatus(order);
  const orderStatus = String(order.order_status ?? "").toLowerCase();
  const fulfillmentStatus = String(order.fulfillment_status ?? "").toLowerCase();
  if (tab === "all") return true;
  if (tab === "ready") {
    return (
      status === "ready" &&
      orderStatus !== "canceled" &&
      orderStatus !== "completed" &&
      orderStatus !== "shipped" &&
      fulfillmentStatus !== "canceled" &&
      fulfillmentStatus !== "shipped" &&
      fulfillmentStatus !== "delivered"
    );
  }
  if (tab === "picking") return status === "picking" || status === "picked";
  return status === "packed";
}

export function isOrderPickEligible(
  order: Pick<
    OrderLike,
    | "order_status"
    | "fulfillment_status"
    | "picking_status"
    | "payment_status"
    | "raw_payload"
    | "items"
  >,
  activeBatch?: string | null
): boolean {
  if (activeBatch) return false;
  const status = resolveOrderPickingStatus(order);
  const orderStatus = String(order.order_status ?? "").toLowerCase();
  const fulfillmentStatus = String(order.fulfillment_status ?? "").toLowerCase();
  const paymentStatus = resolveOrderPaymentStatus(order);
  if (status !== "ready") return false;
  if (["refunded", "voided", "failed"].includes(paymentStatus)) return false;
  if (
    orderStatus === "canceled" ||
    orderStatus === "completed" ||
    orderStatus === "shipped" ||
    orderStatus === "packed" ||
    fulfillmentStatus === "canceled" ||
    fulfillmentStatus === "shipped" ||
    fulfillmentStatus === "delivered" ||
    fulfillmentStatus === "packed"
  ) {
    return false;
  }
  return (order.items ?? []).length > 0;
}

function matchesSearch(order: EnrichedOrder, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;
  if (String(order.external_order_id ?? "").toLowerCase().includes(query)) return true;
  if (order.order_number.toLowerCase().includes(query)) return true;
  if (String(order.customer_reference ?? "").toLowerCase().includes(query)) return true;
  for (const item of order.items ?? []) {
    if (String(item.sku ?? "").toLowerCase().includes(query)) return true;
    if (String(item.card_name ?? "").toLowerCase().includes(query)) return true;
    if (String(item.card_number ?? "").toLowerCase().includes(query)) return true;
  }
  return false;
}

export function filterOrders<T extends OrderLike>(
  orders: T[],
  filters: OrderFilters,
  tab: OrderTab = "all"
): Array<EnrichedOrder<T>> {
  const enriched = orders.map((order) => enrichOrder(order));
  const fromTime = filters.dateFrom
    ? Date.parse(`${filters.dateFrom}T00:00:00.000Z`)
    : null;
  const toTime = filters.dateTo
    ? Date.parse(`${filters.dateTo}T23:59:59.999Z`)
    : null;

  return enriched.filter((order) => {
    if (!orderMatchesTab(order, tab)) return false;
    if (!matchesSearch(order, filters.search)) return false;
    if (
      filters.marketplace !== "all" &&
      String(order.marketplace).toLowerCase() !== filters.marketplace.toLowerCase()
    ) {
      return false;
    }
    if (filters.paymentStatus !== "all" && order.payment_status !== filters.paymentStatus) {
      return false;
    }
    if (
      filters.fulfillmentStatus !== "all" &&
      String(order.fulfillment_status ?? "").toLowerCase() !== filters.fulfillmentStatus.toLowerCase()
    ) {
      return false;
    }
    if (filters.pickingStatus !== "all" && order.picking_status !== filters.pickingStatus) {
      return false;
    }
    if (filters.orderStatus !== "all" && order.order_status !== filters.orderStatus) {
      return false;
    }
    if (fromTime !== null || toTime !== null) {
      const orderTime = order.order_date ? Date.parse(order.order_date) : Number.NaN;
      if (Number.isNaN(orderTime)) return false;
      if (fromTime !== null && orderTime < fromTime) return false;
      if (toTime !== null && orderTime > toTime) return false;
    }
    return true;
  });
}

function sortValue(order: EnrichedOrder, key: OrderSortKey): string | number {
  switch (key) {
    case "order_date": {
      const parsed = order.order_date ? Date.parse(order.order_date) : Number.NaN;
      return Number.isNaN(parsed) ? 0 : parsed;
    }
    case "external_order_id":
      return order.order_number_label.toLowerCase();
    case "marketplace":
      return String(order.marketplace ?? "").toLowerCase();
    case "item_count":
      return order.item_count;
    case "total_value":
      return Number(order.total_value ?? 0);
    case "payment_status":
      return PAYMENT_STATUS_LABELS[order.payment_status] ?? order.payment_status;
    case "fulfillment_status":
      return String(order.fulfillment_status ?? "").toLowerCase();
    case "picking_status":
      return PICKING_STATUS_LABELS[order.picking_status] ?? order.picking_status;
    case "customer_reference":
      return String(order.customer_reference ?? "").toLowerCase();
    default:
      return 0;
  }
}

export function sortOrders<T extends OrderLike>(orders: T[], sort: OrderSort): Array<EnrichedOrder<T>> {
  const enriched = orders.map((order) => enrichOrder(order));
  const factor = sort.direction === "asc" ? 1 : -1;
  return enriched.sort((a, b) => {
    const left = sortValue(a, sort.key);
    const right = sortValue(b, sort.key);
    if (typeof left === "number" && typeof right === "number") {
      if (left !== right) return (left - right) * factor;
    } else {
      const cmp = String(left).localeCompare(String(right));
      if (cmp !== 0) return cmp * factor;
    }
    const dateCmp = String(b.order_date ?? "").localeCompare(String(a.order_date ?? ""));
    if (dateCmp !== 0) return dateCmp;
    return String(a.external_order_id ?? "").localeCompare(String(b.external_order_id ?? ""));
  });
}

export function filterAndSortOrders<T extends OrderLike>(
  orders: T[],
  filters: OrderFilters,
  sort: OrderSort,
  tab: OrderTab = "all"
): Array<EnrichedOrder<T>> {
  return sortOrders(filterOrders(orders, filters, tab), sort);
}

export function countOrdersByTab(orders: OrderLike[]): Record<OrderTab, number> {
  const counts: Record<OrderTab, number> = { all: 0, ready: 0, picking: 0, completed: 0 };
  for (const order of orders) {
    counts.all += 1;
    for (const tab of ["ready", "picking", "completed"] as const) {
      if (orderMatchesTab(order, tab)) counts[tab] += 1;
    }
  }
  return counts;
}

export function activeFilterCount(filters: OrderFilters): number {
  let count = 0;
  if (filters.search.trim()) count += 1;
  for (const key of [
    "marketplace",
    "paymentStatus",
    "fulfillmentStatus",
    "pickingStatus",
    "orderStatus",
  ] as const) {
    if (filters[key] !== "all") count += 1;
  }
  if (filters.dateFrom) count += 1;
  if (filters.dateTo) count += 1;
  return count;
}
