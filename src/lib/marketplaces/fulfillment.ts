import { ebayApiRequest, type FetchLike } from "@/lib/marketplaces/ebay-api";
import { shopifyGraphql } from "@/lib/marketplaces/shopify-api";

export const SUPPORTED_FULFILLMENT_PROVIDERS = new Set(["ebay", "shopify"]);

export function isMarketplaceFulfillmentSupported(
  marketplace: string | null | undefined
): boolean {
  return SUPPORTED_FULFILLMENT_PROVIDERS.has((marketplace ?? "").trim().toLowerCase());
}

export interface FulfillmentAdapterResult {
  ok: boolean;
  providerFulfillmentId?: string | null;
  alreadyFulfilled?: boolean;
  error?: string;
  retryable?: boolean;
}

export async function submitEbayFulfillment(params: {
  accessToken: string;
  externalOrderId: string;
  carrier: string;
  trackingNumber: string;
  fetchImpl?: FetchLike;
}): Promise<FulfillmentAdapterResult> {
  const orderId = params.externalOrderId.trim();
  if (!orderId) {
    return { ok: false, error: "eBay order ID is missing.", retryable: false };
  }

  const orderRes = await ebayApiRequest<{
    lineItems?: Array<{
      lineItemId?: string;
      quantity?: number;
      lineItemFulfillmentStatus?: string;
    }>;
  }>(`/sell/fulfillment/v1/order/${encodeURIComponent(orderId)}`, {
    accessToken: params.accessToken,
    fetchImpl: params.fetchImpl,
  });

  if (!orderRes.ok) {
    return {
      ok: false,
      error: `eBay order lookup failed: ${orderRes.error?.message || "Unknown error"}`,
      retryable: orderRes.status === 429 || orderRes.status >= 500 || orderRes.status === 0,
    };
  }

  const order = orderRes.data;
  const lineItems = (order?.lineItems ?? [])
    .filter((line) => line.lineItemId && Number(line.quantity ?? 0) > 0)
    .map((line) => ({
      lineItemId: line.lineItemId,
      quantity: Number(line.quantity),
    }));

  if (lineItems.length === 0) {
    return {
      ok: false,
      error: "eBay order has no line items that can be fulfilled.",
      retryable: false,
    };
  }

  const res = await ebayApiRequest<{
    fulfillmentId?: string;
    orderId?: string;
    shippingCarrierCode?: string;
    trackingNumber?: string;
  }>(`/sell/fulfillment/v1/order/${encodeURIComponent(orderId)}/shipping_fulfillment`, {
    method: "POST",
    accessToken: params.accessToken,
    body: {
      lineItems,
      shippedDate: new Date().toISOString(),
      shippingCarrierCode: params.carrier.trim(),
      trackingNumber: params.trackingNumber.trim(),
    },
    fetchImpl: params.fetchImpl,
  });

  if (!res.ok) {
    const message = res.error?.message || "eBay fulfillment failed.";
    const alreadyFulfilled = /already (been )?(shipped|fulfilled)|already.*tracking/i.test(message);
    if (alreadyFulfilled) {
      return { ok: true, providerFulfillmentId: null, alreadyFulfilled: true };
    }
    return {
      ok: false,
      error: `eBay fulfillment failed: ${message}`,
      retryable: res.status === 429 || res.status >= 500 || res.status === 0,
    };
  }

  return {
    ok: true,
    providerFulfillmentId: res.data?.fulfillmentId || res.data?.orderId || null,
  };
}

interface ShopifyFulfillmentOrderNode {
  id: string;
  status: string | null;
  lineItems?: {
    nodes?: Array<{
      id: string;
      remainingQuantity?: number | null;
    }>;
  } | null;
}

export async function submitShopifyFulfillment(params: {
  shopDomain: string;
  accessToken: string;
  externalOrderId: string;
  rawPayload?: unknown;
  carrier: string;
  trackingNumber: string;
  trackingUrl?: string | null;
  fetchImpl?: FetchLike;
}): Promise<FulfillmentAdapterResult> {
  const rawPayload =
    params.rawPayload && typeof params.rawPayload === "object"
      ? (params.rawPayload as Record<string, unknown>)
      : null;
  const rawId = rawPayload?.id ? String(rawPayload.id) : "";
  const candidate = rawId || params.externalOrderId.trim();
  const orderGid = candidate.startsWith("gid://shopify/Order/")
    ? candidate
    : /^\d+$/.test(candidate)
      ? `gid://shopify/Order/${candidate}`
      : null;

  if (!orderGid) {
    return {
      ok: false,
      error:
        "Shopify order ID is missing from the order payload. Re-sync the order before sending fulfillment.",
      retryable: false,
    };
  }

  const foRes = await shopifyGraphql<{
    order: {
      id: string;
      fulfillmentOrders?: {
        nodes?: ShopifyFulfillmentOrderNode[];
      } | null;
    } | null;
  }>(
    params.shopDomain,
    params.accessToken,
    `query OrderFulfillmentOrders($orderId: ID!) {
      order(id: $orderId) {
        id
        fulfillmentOrders(first: 10) {
          nodes {
            id
            status
            lineItems(first: 100) {
              nodes {
                id
                remainingQuantity
              }
            }
          }
        }
      }
    }`,
    { orderId: orderGid },
    params.fetchImpl
  );

  if (!foRes.ok || !foRes.data?.order) {
    return {
      ok: false,
      error: `Shopify fulfillment order lookup failed: ${foRes.error?.message || "Order not found"}`,
      retryable: foRes.error?.retryable ?? false,
    };
  }

  const fulfillmentOrders = foRes.data.order.fulfillmentOrders?.nodes ?? [];
  const openOrders = fulfillmentOrders.filter(
    (fo) => fo.status === "OPEN" || fo.status === "IN_PROGRESS"
  );
  const lineItemsByFulfillmentOrder = openOrders
    .map((fo) => ({
      fulfillmentOrderId: fo.id,
      fulfillmentOrderLineItems: (fo.lineItems?.nodes ?? [])
        .filter((line) => Number(line.remainingQuantity ?? 0) > 0)
        .map((line) => ({
          id: line.id,
          quantity: Number(line.remainingQuantity),
        })),
    }))
    .filter((entry) => entry.fulfillmentOrderLineItems.length > 0);

  if (lineItemsByFulfillmentOrder.length === 0) {
    const alreadyFulfilled = fulfillmentOrders.some((fo) => fo.status === "CLOSED");
    return alreadyFulfilled
      ? { ok: true, providerFulfillmentId: null, alreadyFulfilled: true }
      : {
          ok: false,
          error: "Shopify order has no open fulfillment orders with remaining items.",
          retryable: false,
        };
  }

  const trackingUrl = params.trackingUrl?.trim() || null;
  const res = await shopifyGraphql<{
    fulfillmentCreate?: {
      fulfillment?: {
        id: string;
        status?: string | null;
      } | null;
      userErrors?: Array<{ field?: string[] | null; message?: string | null }>;
    } | null;
  }>(
    params.shopDomain,
    params.accessToken,
    `mutation FulfillmentCreateWithTracking($fulfillment: FulfillmentInput!) {
      fulfillmentCreate(fulfillment: $fulfillment) {
        fulfillment {
          id
          status
        }
        userErrors {
          field
          message
        }
      }
    }`,
    {
      fulfillment: {
        notifyCustomer: false,
        trackingInfo: {
          company: params.carrier.trim(),
          number: params.trackingNumber.trim(),
          ...(trackingUrl ? { url: trackingUrl } : {}),
        },
        lineItemsByFulfillmentOrder,
      },
    },
    params.fetchImpl
  );

  if (!res.ok) {
    return {
      ok: false,
      error: `Shopify fulfillment failed: ${res.error?.message || "Unknown error"}`,
      retryable: res.error?.retryable ?? false,
    };
  }

  const payload = res.data?.fulfillmentCreate;
  const errors = (payload?.userErrors ?? [])
    .map((entry) => entry.message)
    .filter((message): message is string => Boolean(message));
  if (errors.length > 0 || !payload?.fulfillment?.id) {
    return {
      ok: false,
      error: `Shopify fulfillment failed: ${
        errors.join("; ") || "Shopify did not return a fulfillment ID."
      }`,
      retryable: false,
    };
  }

  return {
    ok: true,
    providerFulfillmentId: payload.fulfillment.id,
  };
}
