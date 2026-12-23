export interface NormalizedOrderLine {
  lineId: string;
  sku: string | null;
  title: string;
  quantity: number;
  unitPrice: number;
}

export interface NormalizedOrderRefundLine {
  refundId: string;
  lineId: string;
  sku: string | null;
  quantity: number;
  restock: boolean;
}

export interface NormalizedMarketplaceOrder {
  marketplace: "shopify" | "ebay";
  externalOrderId: string;
  orderDate: string;
  orderStatus: "canceled" | "shipped" | "awaiting_fulfillment";
  fulfillmentStatus: "canceled" | "unfulfilled" | "shipped";
  totalValue: number;
  currency: string;
  customerReference: string | null;
  isCanceled: boolean;
  isEligibleForStockDeduction: boolean;
  lines: NormalizedOrderLine[];
  refundLines: NormalizedOrderRefundLine[];
  raw: unknown;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" ? (value as JsonRecord) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function moneyAmount(money: unknown): number {
  const record = asRecord(money);
  if ("shopMoney" in record) return num(asRecord(record.shopMoney).amount);
  if ("amount" in record) return num(record.amount);
  return num(money);
}

function moneyCurrency(money: unknown, fallback: string): string {
  const record = asRecord(money);
  if ("shopMoney" in record) {
    return str(asRecord(record.shopMoney).currencyCode) || fallback;
  }
  return str(record.currencyCode) || str(record.currency) || fallback;
}

const SHOPIFY_RESTOCK_TYPES = new Set([
  "return",
  "cancel",
  "legacy_restock",
  "restock",
]);

export function normalizeShopifyOrder(rawInput: unknown): NormalizedMarketplaceOrder {
  const raw = asRecord(rawInput);
  const externalOrderId = str(raw.name) || str(raw.id);

  // Line items: GraphQL uses lineItems.nodes, REST webhooks use line_items.
  const lineItemsRaw = asArray(asRecord(raw.lineItems).nodes).length
    ? asArray(asRecord(raw.lineItems).nodes)
    : asArray(raw.line_items).length
      ? asArray(raw.line_items)
      : asArray(asRecord(raw.lineItems).edges).map((edge) =>
          asRecord(asRecord(edge).node)
        );

  const lines: NormalizedOrderLine[] = lineItemsRaw.map((item, index) => {
    const li = asRecord(item);
    const priceSource =
      li.originalUnitPriceSet ??
      li.price_set ??
      li.price ??
      asRecord(li.originalUnitPriceSet).shopMoney;
    return {
      lineId: str(li.id) || `line-${index}`,
      sku: str(li.sku) || null,
      title: str(li.title) || str(li.name) || "Unknown item",
      quantity: Math.max(1, Math.floor(num(li.quantity, 1))),
      unitPrice: moneyAmount(priceSource),
    };
  });

  const lineById = new Map<string, NormalizedOrderLine>();
  lines.forEach((line) => lineById.set(line.lineId, line));

  const refundsRaw = Array.isArray(raw.refunds)
    ? raw.refunds
    : asArray(asRecord(raw.refunds).nodes);
  const refundLines: NormalizedOrderRefundLine[] = [];
  const parseRefundLine = (
    item: unknown,
    refundId: string,
    index: number
  ) => {
    const rli = asRecord(item);
    const nestedLine = asRecord(rli.line_item ?? rli.lineItem);
    const lineId =
      str(rli.line_item_id) ||
      str(rli.lineItemId) ||
      str(nestedLine.id) ||
      str(rli.lineId);
    const line = lineId ? lineById.get(lineId) : undefined;
    const restockTypeRaw =
      str(rli.restock_type) || str(rli.restockType) || "return";
    const restock =
      SHOPIFY_RESTOCK_TYPES.has(restockTypeRaw.toLowerCase()) ||
      restockTypeRaw === "";
    const quantity = Math.max(0, Math.floor(num(rli.quantity, 0)));
    if (quantity <= 0) return;
    refundLines.push({
      refundId,
      lineId: lineId || `refund-line-${index}`,
      sku: line?.sku ?? (str(nestedLine.sku) || str(rli.sku) || null),
      quantity,
      restock,
    });
  };

  refundsRaw.forEach((refund, refundIndex) => {
    const r = asRecord(refund);
    const refundId = str(r.id) || `refund-${refundIndex}`;
    const items = asArray(r.refund_line_items).length
      ? asArray(r.refund_line_items)
      : asArray(asRecord(r.refundLineItems).nodes).length
        ? asArray(asRecord(r.refundLineItems).nodes)
        : asArray(r.refundLineItems);
    items.forEach((item, index) => parseRefundLine(item, refundId, index));
  });
  const topRefundLines = asArray(raw.refund_line_items);
  if (topRefundLines.length > 0) {
    topRefundLines.forEach((item, index) =>
      parseRefundLine(item, str(raw.id) || "refund", index)
    );
  }

  const financial = (
    str(raw.displayFinancialStatus) || str(raw.financial_status)
  ).toUpperCase();
  const fulfillment = (
    str(raw.displayFulfillmentStatus) ||
    str(raw.fulfillment_status) ||
    "UNFULFILLED"
  ).toUpperCase();
  const cancelledAt = str(raw.cancelledAt) || str(raw.cancelled_at);
  const isCanceled =
    Boolean(cancelledAt) ||
    financial === "REFUNDED" ||
    financial === "VOIDED" ||
    str(raw.status).toLowerCase() === "cancelled";

  const orderStatus: NormalizedMarketplaceOrder["orderStatus"] = isCanceled
    ? "canceled"
    : fulfillment === "FULFILLED"
      ? "shipped"
      : "awaiting_fulfillment";
  const fulfillmentStatus: NormalizedMarketplaceOrder["fulfillmentStatus"] =
    isCanceled ? "canceled" : fulfillment === "FULFILLED" ? "shipped" : "unfulfilled";

  const isEligibleForStockDeduction =
    !isCanceled &&
    ["PAID", "PARTIALLY_PAID", "PARTIALLY_REFUNDED"].includes(financial);

  const totalSource = raw.totalPriceSet ?? raw.total_price ?? raw.total_price_set;
  const totalValue =
    typeof raw.totalPriceSet !== "undefined"
      ? moneyAmount(raw.totalPriceSet)
      : num(totalSource);
  const currency =
    raw.totalPriceSet !== undefined
      ? moneyCurrency(raw.totalPriceSet, "USD")
      : str(raw.currency) || "USD";

  // Shopify customer identifiers (email, phone, name, addresses) are not needed
  // for inventory sync. Never copy them into customer_reference.
  const customerReference: string | null = null;

  const orderDate =
    str(raw.createdAt) || str(raw.created_at) || new Date().toISOString();

  // Store a small whitelisted snapshot instead of the full Shopify payload.
  // REST webhook payloads include customer email, phone, and addresses. Only
  // order, line item, and refund fields needed for audit are retained.
  const refundsById = new Map<
    string,
    Array<{ sku: string | null; quantity: number; restock: boolean }>
  >();
  for (const line of refundLines) {
    const list = refundsById.get(line.refundId) ?? [];
    list.push({
      sku: line.sku,
      quantity: line.quantity,
      restock: line.restock,
    });
    refundsById.set(line.refundId, list);
  }
  const safeRaw = {
    id: str(raw.id) || null,
    name: externalOrderId || null,
    created_at: orderDate,
    financial_status: financial || null,
    fulfillment_status: fulfillment || null,
    cancelled_at: cancelledAt || null,
    currency,
    total_value: totalValue,
    line_items: lines.map((line) => ({
      id: line.lineId,
      sku: line.sku,
      title: line.title,
      quantity: line.quantity,
      unit_price: line.unitPrice,
    })),
    refunds: Array.from(refundsById.entries()).map(([id, items]) => ({
      id,
      refund_line_items: items,
    })),
  };

  return {
    marketplace: "shopify",
    externalOrderId,
    orderDate,
    orderStatus,
    fulfillmentStatus,
    totalValue,
    currency,
    customerReference,
    isCanceled,
    isEligibleForStockDeduction,
    lines,
    refundLines,
    raw: safeRaw,
  };
}

export function normalizeEbayOrder(rawInput: unknown): NormalizedMarketplaceOrder {
  const raw = asRecord(rawInput);
  const externalOrderId = str(raw.orderId) || str(raw.order_id);
  const lineItemsRaw = asArray(raw.lineItems);

  const lines: NormalizedOrderLine[] = lineItemsRaw.map((item, index) => {
    const li = asRecord(item);
    return {
      lineId: str(li.lineItemId) || str(li.line_item_id) || `line-${index}`,
      sku: str(li.sku) || null,
      title: str(li.title) || "Unknown item",
      quantity: Math.max(1, Math.floor(num(li.quantity, 1))),
      unitPrice: moneyAmount(li.lineItemCost ?? li.price),
    };
  });

  const cancelState = str(asRecord(raw.cancelStatus).cancelState).toUpperCase();
  const paymentStatus = (
    str(raw.orderPaymentStatus) || str(raw.order_payment_status)
  ).toUpperCase();
  const fulfillment = (
    str(raw.orderFulfillmentStatus) || str(raw.order_fulfillment_status) || ""
  ).toUpperCase();

  const isCanceled =
    cancelState === "CANCELED" ||
    cancelState === "CANCELLED" ||
    paymentStatus === "FULLY_REFUNDED";

  const orderStatus: NormalizedMarketplaceOrder["orderStatus"] = isCanceled
    ? "canceled"
    : fulfillment === "FULFILLED"
      ? "shipped"
      : "awaiting_fulfillment";
  const fulfillmentStatus: NormalizedMarketplaceOrder["fulfillmentStatus"] =
    isCanceled ? "canceled" : fulfillment === "FULFILLED" ? "shipped" : "unfulfilled";

  const isEligibleForStockDeduction =
    !isCanceled && !["PENDING", "FAILED"].includes(paymentStatus);

  const lineById = new Map(lines.map((line) => [line.lineId, line] as const));
  const refundLines: NormalizedOrderRefundLine[] = asArray(raw.refundLineItems).map(
    (item, index) => {
      const rli = asRecord(item);
      const lineId =
        str(rli.lineItemId) || str(rli.line_item_id) || `refund-line-${index}`;
      const line = lineById.get(lineId);
      const restockType = str(rli.restockType).toLowerCase();
      return {
        refundId: str(rli.refundId) || `refund-${index}`,
        lineId,
        sku: line?.sku ?? (str(rli.sku) || null),
        quantity: Math.max(0, Math.floor(num(rli.quantity, 0))),
        restock: restockType !== "no_restock",
      };
    }
  ).filter((line) => line.quantity > 0);

  const pricing = asRecord(raw.pricingSummary);
  const totalSource = pricing.total;
  const buyer = asRecord(raw.buyer);

  return {
    marketplace: "ebay",
    externalOrderId,
    orderDate: str(raw.creationDate) || new Date().toISOString(),
    orderStatus,
    fulfillmentStatus,
    totalValue: moneyAmount(totalSource),
    currency: moneyCurrency(totalSource, "USD"),
    customerReference: str(buyer.username) || null,
    isCanceled,
    isEligibleForStockDeduction,
    lines,
    refundLines,
    raw,
  };
}
