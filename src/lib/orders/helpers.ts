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
