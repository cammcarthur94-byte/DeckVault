import { normalizePaymentStatus, type PaymentStatus } from "@/lib/orders/helpers";

export interface NormalizedOrderLine {
  lineId: string;
  sku: string | null;
  title: string;
  quantity: number;
  unitPrice: number;
  /** Marketplace catalog item ID (Wix product / Square item variation). */
  catalogItemId?: string | null;
  /** Marketplace variant ID (Square catalog variation object ID). */
  catalogVariationId?: string | null;
}

export interface NormalizedOrderRefundLine {
  refundId: string;
  lineId: string;
  sku: string | null;
  quantity: number;
  restock: boolean;
  /** When true, quantity is the cumulative restocked quantity, not a delta. */
  cumulative?: boolean;
}

export interface NormalizedMarketplaceOrder {
  marketplace: "shopify" | "ebay" | "wix" | "square";
  externalOrderId: string;
  orderDate: string;
  orderStatus: "canceled" | "shipped" | "awaiting_fulfillment";
  fulfillmentStatus: "canceled" | "unfulfilled" | "shipped";
  totalValue: number;
  currency: string;
  paymentStatus?: PaymentStatus;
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
  const normalizedPaymentStatus = normalizePaymentStatus(financial);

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
    paymentStatus: normalizedPaymentStatus,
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
  const normalizedPaymentStatus = normalizePaymentStatus(paymentStatus);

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
    paymentStatus: normalizedPaymentStatus,
    customerReference: str(buyer.username) || null,
    isCanceled,
    isEligibleForStockDeduction,
    lines,
    refundLines,
    raw,
  };
}

function priceAmount(value: unknown): number {
  if (value && typeof value === "object") {
    const record = asRecord(value);
    if ("amount" in record) return num(record.amount);
    if ("value" in record) return num(record.value);
  }
  return num(value);
}

function priceCurrency(value: unknown, fallback: string): string {
  if (value && typeof value === "object") {
    const record = asRecord(value);
    return (
      str(record.currency) ||
      str(record.currencyCode) ||
      str(asRecord(record.total).currency) ||
      fallback
    );
  }
  return fallback;
}

export function normalizeWixOrder(rawInput: unknown): NormalizedMarketplaceOrder {
  const raw = asRecord(rawInput);
  const externalOrderId =
    str(raw.id) || str(raw._id) || str(raw.number) || str(raw.orderNumber);
  const lineItemsRaw = asArray(raw.lineItems).length
    ? asArray(raw.lineItems)
    : asArray(raw.line_items);

  const lines: NormalizedOrderLine[] = lineItemsRaw.map((item, index) => {
    const li = asRecord(item);
    const productName = li.productName ?? li.product_name;
    const productNameRecord = asRecord(productName);
    const physical = asRecord(li.physicalProperties ?? li.physical_properties);
    const catalogRef = asRecord(li.catalogReference ?? li.catalog_reference);
    const catalogOptions = asRecord(catalogRef.options);
    const quantity = Math.max(1, Math.floor(num(li.quantity, 1)));
    // Wix REST line-item price shapes:
    // - price / priceBeforeDiscounts / fullPrice: Price object for one unit.
    // - totalPriceBeforeTax / totalPriceAfterTax / lineItemPrice: line total
    //   for the whole quantity, so divide by quantity when used as fallback.
    const unitPriceFields = [li.price, li.priceBeforeDiscounts, li.fullPrice, li.unitPrice];
    const unitPriceSource = unitPriceFields.find(
      (value) => value !== undefined && value !== null && value !== ""
    );
    const lineTotalFields = [li.totalPriceBeforeTax, li.lineItemPrice, li.totalPriceAfterTax];
    const lineTotalSource = lineTotalFields.find(
      (value) => value !== undefined && value !== null && value !== ""
    );
    const unitPrice =
      unitPriceSource !== undefined
        ? priceAmount(unitPriceSource)
        : lineTotalSource !== undefined
          ? priceAmount(lineTotalSource) / quantity
          : 0;
    return {
      lineId: str(li.id) || str(li._id) || `line-${index}`,
      sku: str(physical.sku) || str(li.sku) || null,
      title:
        str(productNameRecord.original) ||
        str(productNameRecord.translated) ||
        (typeof productName === "string" ? productName : "") ||
        str(li.name) ||
        "Unknown item",
      quantity,
      unitPrice,
      catalogItemId:
        str(catalogRef.catalogItemId) || str(li.catalogItemId) || null,
      // Wix Stores variants carry the variant GUID here.
      catalogVariationId: str(catalogOptions.variantId) || null,
    };
  });

  const lineById = new Map(lines.map((line) => [line.lineId, line] as const));
  const refundLines: NormalizedOrderRefundLine[] = [];

  // Wix exposes refund state on line items as cumulative refundQuantity and
  // restockQuantity. Restock only when Wix reports restocked units.
  lines.forEach((line) => {
    const source = lineItemsRaw.find((item, index) => {
      const li = asRecord(item);
      return (
        (str(li.id) || str(li._id) || `line-${index}`) === line.lineId
      );
    });
    const li = asRecord(source);
    const restockQty = Math.max(
      0,
      Math.floor(num(li.restockQuantity ?? li.restock_quantity, 0))
    );
    const refundQty = Math.max(
      0,
      Math.floor(num(li.refundQuantity ?? li.refund_quantity, 0))
    );
    if (restockQty > 0 && refundQty > 0) {
      refundLines.push({
        refundId: `wix-line-${line.lineId}`,
        lineId: line.lineId,
        sku: line.sku,
        quantity: restockQty,
        restock: true,
        cumulative: true,
      });
    }
  });

  // Explicit refund objects are incremental when the payload includes them.
  const refundsRaw = asArray(raw.refunds);
  refundsRaw.forEach((refund, refundIndex) => {
    const r = asRecord(refund);
    const refundId = str(r.id) || str(r._id) || `refund-${refundIndex}`;
    const items = asArray(r.lineItems).length
      ? asArray(r.lineItems)
      : asArray(r.refundLineItems).length
        ? asArray(r.refundLineItems)
        : asArray(r.line_items);
    items.forEach((item, index) => {
      const rli = asRecord(item);
      const nested = asRecord(rli.lineItem ?? rli.line_item);
      const lineId =
        str(rli.lineItemId) ||
        str(rli.line_item_id) ||
        str(nested.id) ||
        str(nested._id) ||
        `refund-line-${index}`;
      const line = lineById.get(lineId);
      const quantity = Math.max(0, Math.floor(num(rli.quantity, 0)));
      if (quantity <= 0) return;
      const restockRaw = str(rli.restockType).toLowerCase();
      const restock =
        rli.restock === false || restockRaw === "no_restock"
          ? false
          : true;
      refundLines.push({
        refundId,
        lineId,
        sku: line?.sku ?? (str(rli.sku) || null),
        quantity,
        restock,
      });
    });
  });

  const rawStatus = str(raw.status).toUpperCase();
  const paymentStatus = (
    str(raw.paymentStatus) || str(raw.payment_status)
  ).toUpperCase();
  const fulfillment = (
    str(raw.fulfillmentStatus) || str(raw.fulfillment_status) || "NOT_FULFILLED"
  ).toUpperCase();

  const isCanceled =
    rawStatus === "CANCELED" ||
    rawStatus === "CANCELLED" ||
    paymentStatus === "FULLY_REFUNDED" ||
    paymentStatus === "VOIDED";
  const orderStatus: NormalizedMarketplaceOrder["orderStatus"] = isCanceled
    ? "canceled"
    : fulfillment === "FULFILLED"
      ? "shipped"
      : "awaiting_fulfillment";
  const fulfillmentStatus: NormalizedMarketplaceOrder["fulfillmentStatus"] =
    isCanceled ? "canceled" : fulfillment === "FULFILLED" ? "shipped" : "unfulfilled";

  const isEligibleForStockDeduction =
    !isCanceled &&
    !["NOT_PAID", "PENDING", "FAILED", "DECLINED", "CANCELED", "UNPAID"].includes(
      paymentStatus
    );
  const normalizedPaymentStatus = normalizePaymentStatus(paymentStatus);

  const priceSummary = asRecord(raw.priceSummary ?? raw.price_summary);
  const totalSource = priceSummary.total ?? raw.total ?? priceSummary.totalPrice;
  const totalValue = priceAmount(totalSource);
  const currency = priceCurrency(
    totalSource,
    str(raw.currency) ||
      str(raw.originalCurrency) ||
      str(raw.original_currency) ||
      "USD"
  ).toUpperCase();

  // REST order fields are createdDate / updatedDate / purchasedDate.
  // purchasedDate is the real purchase time; createdDate is when the order
  // record was created (these differ for imported orders).
  const createdDate =
    str(raw.createdDate) || str(raw._createdDate) || null;
  const updatedDate =
    str(raw.updatedDate) || str(raw._updatedDate) || null;
  const purchasedDate =
    str(raw.purchasedDate) || str(raw.purchased_date) || null;
  const orderDate = purchasedDate || createdDate || new Date().toISOString();

  const safeRaw = {
    id: externalOrderId || null,
    number: str(raw.number) || null,
    purchasedDate,
    createdDate,
    updatedDate,
    status: rawStatus || null,
    paymentStatus: paymentStatus || null,
    fulfillmentStatus: fulfillment || null,
    currency,
    totalValue,
    line_items: lines.map((line) => ({
      id: line.lineId,
      sku: line.sku,
      title: line.title,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      catalogItemId: line.catalogItemId ?? null,
      catalogVariationId: line.catalogVariationId ?? null,
    })),
    refunds: refundLines.map((line) => ({
      refundId: line.refundId,
      lineId: line.lineId,
      sku: line.sku,
      quantity: line.quantity,
      restock: line.restock,
      cumulative: Boolean(line.cumulative),
    })),
  };

  return {
    marketplace: "wix",
    externalOrderId,
    orderDate,
    orderStatus,
    fulfillmentStatus,
    totalValue,
    currency,
    paymentStatus: normalizedPaymentStatus,
    // Do not copy buyer email or contact data into the order record.
    customerReference: null,
    isCanceled,
    isEligibleForStockDeduction,
    lines,
    refundLines,
    raw: safeRaw,
  };
}

export function normalizeSquareOrder(rawInput: unknown): NormalizedMarketplaceOrder {
  const raw = asRecord(rawInput);
  const externalOrderId = str(raw.id) || str(raw.order_id);
  const lineItemsRaw = asArray(raw.line_items).length
    ? asArray(raw.line_items)
    : asArray(raw.lineItems);

  const lines: NormalizedOrderLine[] = lineItemsRaw.map((item, index) => {
    const li = asRecord(item);
    const quantity = Math.max(1, Math.floor(num(li.quantity, 1)));
    const baseMoney = li.base_price_money ?? li.basePriceMoney;
    const totalMoney = li.total_money ?? li.totalMoney;
    const unitPrice = baseMoney
      ? priceAmount(baseMoney) / 100
      : totalMoney
        ? priceAmount(totalMoney) / 100 / quantity
        : 0;
    const catalogObjectId =
      str(li.catalog_object_id) ||
      str(li.catalogObjectId) ||
      str(asRecord(li.catalog_reference ?? li.catalogReference).catalogObjectId) ||
      null;
    return {
      lineId: str(li.uid) || str(li.id) || `line-${index}`,
      sku: str(li.sku) || null,
      title:
        str(li.name) ||
        str(li.variation_name) ||
        str(li.variationName) ||
        "Unknown item",
      quantity,
      unitPrice,
      catalogItemId: catalogObjectId,
      catalogVariationId: catalogObjectId,
    };
  });

  const lineById = new Map(lines.map((line) => [line.lineId, line] as const));
  const refundLines: NormalizedOrderRefundLine[] = [];
  const localLineByCatalogId = new Map<string, NormalizedOrderLine>();
  for (const line of lines) {
    if (line.catalogVariationId) {
      localLineByCatalogId.set(line.catalogVariationId, line);
    }
  }

  const parseRefundItem = (
    item: unknown,
    refundId: string,
    index: number,
    options?: { lineIdKeys?: string[] }
  ) => {
    const rli = asRecord(item);
    const nested = asRecord(rli.line_item ?? rli.lineItem);
    const catalogId =
      str(rli.catalog_object_id) || str(rli.catalogObjectId) || null;
    const candidateLineId =
      (options?.lineIdKeys ?? [])
        .map((key) => str(rli[key]))
        .find((value) => value.length > 0) ||
      str(rli.lineItemId) ||
      str(rli.line_item_id) ||
      str(nested.uid) ||
      str(nested.id) ||
      "";
    const line =
      (candidateLineId ? lineById.get(candidateLineId) : undefined) ??
      (catalogId ? localLineByCatalogId.get(catalogId) : undefined);
    const lineId =
      candidateLineId ||
      line?.lineId ||
      catalogId ||
      `refund-line-${index}`;
    const quantity = Math.max(0, Math.floor(num(rli.quantity, 0)));
    if (quantity <= 0) return;
    refundLines.push({
      refundId,
      lineId,
      sku:
        line?.sku ??
        (str(rli.sku) || str(nested.sku) || null),
      quantity,
      restock: true,
    });
  };

  // Square Returns carry line-level restock details.
  const returnsRaw = asArray(raw.returns);
  returnsRaw.forEach((ret, returnIndex) => {
    const r = asRecord(ret);
    const refundId = str(r.id) || str(r.return_id) || `return-${returnIndex}`;
    const items = asArray(r.return_line_items).length
      ? asArray(r.return_line_items)
      : asArray(r.line_items);
    items.forEach((item, index) =>
      parseRefundItem(item, refundId, index, {
        lineIdKeys: ["source_order_line_uid", "uid"],
      })
    );
  });

  // Payment refund objects only carry line detail on some Square versions.
  const refundsRaw = asArray(raw.refunds);
  refundsRaw.forEach((refund, refundIndex) => {
    const r = asRecord(refund);
    const refundId =
      str(r.id) || str(r.refund_id) || str(r.payment_id) || `refund-${refundIndex}`;
    const items = asArray(r.line_items).length
      ? asArray(r.line_items)
      : asArray(r.refund_line_items);
    items.forEach((item, index) => parseRefundItem(item, refundId, index));
  });

  const state = (str(raw.state) || "").toUpperCase();
  const isCanceled = state === "CANCELED" || state === "CANCELLED";
  const fulfillments = asArray(raw.fulfillments);
  const allFulfilled =
    fulfillments.length > 0 &&
    fulfillments.every(
      (entry) =>
        (str(asRecord(entry).state) || "").toUpperCase() === "COMPLETED"
    );
  const isFulfilled =
    allFulfilled ||
    (state === "COMPLETED" && fulfillments.length === 0);
  const orderStatus: NormalizedMarketplaceOrder["orderStatus"] = isCanceled
    ? "canceled"
    : isFulfilled
      ? "shipped"
      : "awaiting_fulfillment";
  const fulfillmentStatus: NormalizedMarketplaceOrder["fulfillmentStatus"] =
    isCanceled ? "canceled" : isFulfilled ? "shipped" : "unfulfilled";

  const totalMoney = raw.total_money ?? raw.totalMoney;
  const totalValue = priceAmount(totalMoney) / 100;
  const currency = (
    priceCurrency(totalMoney, str(raw.currency) || "USD") || "USD"
  ).toUpperCase();
  const orderDate =
    str(raw.created_at) ||
    str(raw.createdAt) ||
    str(raw.updated_at) ||
    new Date().toISOString();
  const tenders = asArray(raw.tenders);
  const isEligibleForStockDeduction =
    !isCanceled &&
    !["DRAFT", "PROPOSED", "FAILED", "CANCELED"].includes(state) &&
    totalValue >= 0;
  const normalizedPaymentStatus = isCanceled
    ? "voided"
    : tenders.length > 0
      ? "paid"
      : normalizePaymentStatus(state);

  const safeRaw = {
    id: externalOrderId || null,
    location_id: str(raw.location_id) || null,
    created_at: orderDate,
    updated_at: str(raw.updated_at) || null,
    state: state || null,
    currency,
    totalValue,
    tenders: tenders.length,
    fulfillments: fulfillments.map((entry) => {
      const f = asRecord(entry);
      return {
        uid: str(f.uid) || null,
        type: str(f.type) || null,
        state: str(f.state) || null,
      };
    }),
    line_items: lines.map((line) => ({
      uid: line.lineId,
      sku: line.sku,
      title: line.title,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      catalogObjectId: line.catalogVariationId ?? null,
    })),
    refunds: refundLines.map((line) => ({
      refundId: line.refundId,
      lineId: line.lineId,
      sku: line.sku,
      quantity: line.quantity,
      restock: line.restock,
    })),
  };

  return {
    marketplace: "square",
    externalOrderId,
    orderDate,
    orderStatus,
    fulfillmentStatus,
    totalValue,
    currency,
    paymentStatus: normalizedPaymentStatus,
    // Do not copy customer contact details into the order record.
    customerReference: null,
    isCanceled,
    isEligibleForStockDeduction,
    lines,
    refundLines,
    raw: safeRaw,
  };
}
