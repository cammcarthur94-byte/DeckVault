export type OrderStatus =
  | "new"
  | "awaiting_fulfillment"
  | "picking"
  | "packed"
  | "shipped"
  | "completed"
  | "canceled"
  | "exception";

export type FulfillmentStatus =
  | "unfulfilled"
  | "picking"
  | "packed"
  | "shipped"
  | "delivered"
  | "canceled";

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  new: "New",
  awaiting_fulfillment: "Awaiting Fulfillment",
  picking: "Picking",
  packed: "Packed",
  shipped: "Shipped",
  completed: "Completed",
  canceled: "Canceled",
  exception: "Exception",
};

export interface StockAllocationCheck {
  allowed: boolean;
  available: number;
  reason?: string;
}

export function checkAvailableStockForOrder(params: {
  quantity: number;
  reservedQuantity: number;
  requestedQuantity: number;
}): StockAllocationCheck {
  const available = Math.max(0, params.quantity - params.reservedQuantity);
  if (params.requestedQuantity <= 0) {
    return {
      allowed: false,
      available,
      reason: "Order quantity must be greater than 0.",
    };
  }
  if (params.requestedQuantity > available) {
    return {
      allowed: false,
      available,
      reason: `Insufficient available stock (requested ${params.requestedQuantity}, available ${available}).`,
    };
  }
  return { allowed: true, available };
}

export function computeStockTransition(params: {
  currentQuantity: number;
  currentReserved: number;
  itemQuantity: number;
  previousStatus: OrderStatus;
  nextStatus: OrderStatus;
}): {
  nextQuantity: number;
  nextReserved: number;
  movementType: "order_fulfill" | "order_cancel" | null;
  quantityDelta: number;
} {
  const shippedStatuses = new Set<OrderStatus>(["shipped", "completed"]);
  const wasShipped = shippedStatuses.has(params.previousStatus);
  const willBeShipped = shippedStatuses.has(params.nextStatus);
  const wasCanceled = params.previousStatus === "canceled";
  const willBeCanceled = params.nextStatus === "canceled";

  // Transitioning from active/reserved -> shipped/completed: deduct stock & clear reservation
  if (!wasShipped && !wasCanceled && willBeShipped) {
    const nextQuantity = Math.max(0, params.currentQuantity - params.itemQuantity);
    const nextReserved = Math.max(
      0,
      Math.min(nextQuantity, params.currentReserved - params.itemQuantity)
    );
    return {
      nextQuantity,
      nextReserved,
      movementType: "order_fulfill",
      quantityDelta: -params.itemQuantity,
    };
  }

  // Transitioning from active/reserved -> canceled: release reservation without deducting stock
  if (!wasShipped && !wasCanceled && willBeCanceled) {
    const nextReserved = Math.max(0, params.currentReserved - params.itemQuantity);
    return {
      nextQuantity: params.currentQuantity,
      nextReserved,
      movementType: "order_cancel",
      quantityDelta: 0,
    };
  }

  return {
    nextQuantity: params.currentQuantity,
    nextReserved: params.currentReserved,
    movementType: null,
    quantityDelta: 0,
  };
}

export type PaymentStatus =
  | "paid"
  | "partially_paid"
  | "pending"
  | "unpaid"
  | "refunded"
  | "partially_refunded"
  | "voided"
  | "failed"
  | "unknown";

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  paid: "Paid",
  partially_paid: "Partially Paid",
  pending: "Pending",
  unpaid: "Unpaid",
  refunded: "Refunded",
  partially_refunded: "Partially Refunded",
  voided: "Voided",
  failed: "Failed",
  unknown: "Unknown",
};

export function normalizePaymentStatus(value: unknown): PaymentStatus {
  if (typeof value !== "string" && typeof value !== "number") return "unknown";
  const key = String(value)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!key) return "unknown";
  if (["paid", "authorized", "captured", "complete", "completed", "settled", "approved", "succeeded", "success"].includes(key)) {
    return "paid";
  }
  if (["partially_paid", "partial_paid", "part_paid"].includes(key)) return "partially_paid";
  if (["not_paid", "unpaid", "awaiting_payment", "not_paid_yet"].includes(key)) return "unpaid";
  if (["pending", "pending_payment", "open", "processing", "on_hold", "draft", "proposed"].includes(key)) {
    return "pending";
  }
  if (["refunded", "fully_refunded", "full_refund", "full_refunded"].includes(key)) return "refunded";
  if (["partially_refunded", "partial_refund", "part_refunded"].includes(key)) return "partially_refunded";
  if (["voided", "void", "cancelled", "canceled"].includes(key)) return "voided";
  if (["failed", "declined", "error", "payment_failed"].includes(key)) return "failed";
  return "unknown";
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/**
 * Return the readable marketplace order number when the stored payload has one.
 * Wix stores a long GUID in external_order_id but also stores a short number
 * such as "10001" in raw_payload.number.
 */
export function getMarketplaceOrderNumber(order: {
  external_order_id?: string | null;
  raw_payload?: unknown;
}): string {
  const raw = recordValue(order.raw_payload);
  for (const key of [
    "number",
    "orderNumber",
    "order_number",
    "displayOrderNumber",
    "name",
  ]) {
    const value = raw[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  const external = String(order.external_order_id ?? "").trim();
  return external || "—";
}

export function formatOrderNumberLabel(value: string): string {
  if (!value || value === "—") return "—";
  return /^\d+$/.test(value) ? `#${value}` : value;
}

export function resolveOrderPaymentStatus(order: {
  payment_status?: string | null;
  raw_payload?: unknown;
}): PaymentStatus {
  const stored = normalizePaymentStatus(order.payment_status);
  if (stored !== "unknown") return stored;
  const raw = recordValue(order.raw_payload);
  for (const key of [
    "paymentStatus",
    "payment_status",
    "financial_status",
    "displayFinancialStatus",
    "orderPaymentStatus",
    "order_payment_status",
  ]) {
    const candidate = normalizePaymentStatus(raw[key]);
    if (candidate !== "unknown") return candidate;
  }
  const state = String(raw.state ?? "").toUpperCase();
  if (state === "COMPLETED" || state === "CLOSED") {
    const tenders = Number(raw.tenders ?? 0);
    return Number.isFinite(tenders) && tenders > 0 ? "paid" : "pending";
  }
  if (state === "CANCELED" || state === "CANCELLED") return "voided";
  if (state === "OPEN" || state === "DRAFT" || state === "PROPOSED") return "pending";
  return "unknown";
}

export type PickingStatus = "ready" | "picking" | "picked" | "packed";

export const PICKING_STATUS_LABELS: Record<PickingStatus, string> = {
  ready: "Ready",
  picking: "Picking",
  picked: "Picked",
  packed: "Packed",
};

export function normalizePickingStatus(value: unknown): PickingStatus | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (key === "ready" || key === "picking" || key === "picked" || key === "packed") {
    return key;
  }
  return null;
}

export function resolveOrderPickingStatus(order: {
  picking_status?: string | null;
  order_status?: string | null;
  fulfillment_status?: string | null;
}): PickingStatus {
  const stored = normalizePickingStatus(order.picking_status);
  if (stored) return stored;
  const orderStatus = String(order.order_status ?? "").toLowerCase();
  if (orderStatus === "packed") return "packed";
  if (orderStatus === "picking" || orderStatus === "exception") return "picking";
  if (orderStatus === "shipped" || orderStatus === "completed") return "packed";
  return "ready";
}

export type PickListStatus =
  | "ready"
  | "picking"
  | "picked"
  | "packed"
  | "canceled"
  | "open"
  | "in_progress"
  | "completed";

export const PICK_LIST_STATUS_LABELS: Record<string, string> = {
  ready: "Ready to Pick",
  picking: "Picking",
  picked: "Picked",
  packed: "Packed",
  canceled: "Canceled",
  open: "Ready to Pick",
  in_progress: "Picking",
  completed: "Completed",
};

export function normalizePickListStatus(value: unknown): PickListStatus {
  const key = typeof value === "string" ? value.trim().toLowerCase() : "";
  switch (key) {
    case "ready":
    case "open":
      return "ready";
    case "picking":
    case "in_progress":
      return "picking";
    case "picked":
      return "picked";
    case "packed":
    case "completed":
      return "packed";
    case "canceled":
      return "canceled";
    default:
      return "ready";
  }
}

export function isActivePickListStatus(status: unknown): boolean {
  return ["ready", "picking", "picked", "open", "in_progress"].includes(
    String(status ?? "").toLowerCase()
  );
}

export interface PickListLineItem {
  id: string;
  orderNumber: string;
  sku: string | null;
  cardName: string;
  cardNumber: string | null;
  quantityRequired: number;
  quantityPicked: number;
  locationPath: string | null;
  isPicked: boolean;
}

export function sortPickListByLocation<T extends { locationPath: string | null; cardName: string }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    const locA = (a.locationPath || "ZZZ_UNASSIGNED").toLowerCase();
    const locB = (b.locationPath || "ZZZ_UNASSIGNED").toLowerCase();
    if (locA !== locB) return locA.localeCompare(locB);
    return a.cardName.localeCompare(b.cardName);
  });
}

function escapeCsv(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportPickListToCsv(items: PickListLineItem[]): string {
  const headers = [
    "Location",
    "OrderNumber",
    "SKU",
    "CardName",
    "CardNumber",
    "QuantityRequired",
    "QuantityPicked",
    "Picked",
  ];

  const sorted = sortPickListByLocation(items);
  const rows = sorted.map((item) =>
    [
      item.locationPath || "Unassigned",
      item.orderNumber,
      item.sku || "",
      item.cardName,
      item.cardNumber || "",
      item.quantityRequired,
      item.quantityPicked,
      item.isPicked ? "YES" : "NO",
    ]
      .map(escapeCsv)
      .join(",")
  );

  return [headers.join(","), ...rows].join("\n");
}
