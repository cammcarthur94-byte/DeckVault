import { withExponentialBackoff } from "@/lib/reliability/retry";
import { WIX_API_BASE_URL, getWixConfig } from "@/lib/marketplaces/wix";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";

export interface WixTokenResponse {
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  expires_in?: number;
}

export interface WixAppInstanceInfo {
  instance?: {
    instanceId?: string;
    appName?: string;
  };
  site?: {
    siteId?: string;
    siteDisplayName?: string;
    url?: string;
    locale?: string;
    paymentCurrency?: string;
  };
}

export interface WixApiError {
  status: number;
  code?: string;
  message: string;
  isAuthRevoked?: boolean;
  raw?: unknown;
}

export interface WixApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: WixApiError;
}

export interface WixOrderRecord {
  id: string;
  number?: string;
  createdDate?: string;
  status?: string;
  fulfillmentStatus?: string;
  paymentStatus?: string;
  buyerInfo?: { email?: string; contactId?: string };
  priceSummary?: {
    total?: { amount?: string; formattedAmount?: string };
  };
  currency?: string;
}

function parseWixErrorPayload(status: number, bodyText: string): WixApiError {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    parsed = bodyText;
  }

  const obj = parsed as {
    message?: string;
    details?: { applicationError?: { code?: string; description?: string } };
    error?: string;
  } | null;

  const appErr = obj?.details?.applicationError;
  const msg =
    appErr?.description ||
    obj?.message ||
    obj?.error ||
    (typeof parsed === "string" && parsed.trim()
      ? parsed.slice(0, 240)
      : `Wix API HTTP ${status}`);

  const lower = msg.toLowerCase();
  const isAuthRevoked =
    status === 401 ||
    status === 403 ||
    lower.includes("unauthenticated") ||
    lower.includes("permission denied") ||
    lower.includes("invalid api key");

  return {
    status,
    code: appErr?.code,
    message: msg,
    isAuthRevoked,
    raw: parsed,
  };
}

export async function wixApiRequest<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
    apiKey?: string;
    siteId?: string | null;
    body?: unknown;
    fetchImpl?: FetchLike;
  }
): Promise<WixApiResult<T>> {
  const url = path.startsWith("http")
    ? path
    : `${WIX_API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const fetchFn = options.fetchImpl ?? fetch;

  try {
    return await withExponentialBackoff(
      async () => {
        const headers: Record<string, string> = {
          Accept: "application/json",
        };
        if (options.apiKey) {
          headers.Authorization = options.apiKey;
        }
        if (options.siteId) {
          headers["wix-site-id"] = options.siteId;
        }
        if (options.body !== undefined) {
          headers["Content-Type"] = "application/json";
        }

        const res = await fetchFn(url, {
          method: options.method ?? "GET",
          headers,
          body:
            options.body !== undefined
              ? JSON.stringify(options.body)
              : undefined,
          cache: "no-store",
        });

        if (res.status === 429 || res.status >= 500) {
          throw new Error(`Wix API transient HTTP ${res.status}`);
        }

        const text = await res.text();
        if (!res.ok) {
          return {
            ok: false,
            status: res.status,
            error: parseWixErrorPayload(res.status, text),
          };
        }

        if (!text.trim()) {
          return { ok: true, status: res.status, data: {} as T };
        }

        return {
          ok: true,
          status: res.status,
          data: JSON.parse(text) as T,
        };
      },
      { maxAttempts: 3, baseDelayMs: 300 }
    );
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: {
        status: 0,
        message:
          err instanceof Error
            ? err.message
            : "Network error contacting Wix API",
      },
    };
  }
}

/**
 * Modern Wix OAuth 2.0 (`client_credentials` with `instance_id`).
 * Exchanges app credentials + installed site `instance_id` for a 4-hour access token.
 */
export async function fetchWixClientCredentialsToken(
  instanceId: string,
  fetchImpl?: FetchLike
): Promise<WixApiResult<WixTokenResponse>> {
  const cfg = getWixConfig();
  if (!cfg.isConfigured || !cfg.appId || !cfg.appSecret) {
    return {
      ok: false,
      status: 503,
      error: {
        status: 503,
        message:
          "Wix OAuth credentials are not configured (WIX_APP_ID, WIX_APP_SECRET).",
      },
    };
  }

  return wixApiRequest<WixTokenResponse>("/oauth2/token", {
    method: "POST",
    body: {
      grant_type: "client_credentials",
      client_id: cfg.appId,
      client_secret: cfg.appSecret,
      instance_id: instanceId,
    },
    fetchImpl,
  });
}

export async function exchangeWixAuthorizationCode(
  code: string,
  fetchImpl?: FetchLike
): Promise<WixApiResult<WixTokenResponse>> {
  const cfg = getWixConfig();
  if (!cfg.isConfigured || !cfg.appId || !cfg.appSecret) {
    return {
      ok: false,
      status: 503,
      error: {
        status: 503,
        message: "Wix OAuth credentials are not configured (WIX_APP_ID, WIX_APP_SECRET).",
      },
    };
  }

  return wixApiRequest<WixTokenResponse>("/oauth/access", {
    method: "POST",
    body: {
      grant_type: "authorization_code",
      client_id: cfg.appId,
      client_secret: cfg.appSecret,
      code,
    },
    fetchImpl,
  });
}

export async function refreshWixAccessToken(
  refreshToken: string,
  fetchImpl?: FetchLike
): Promise<WixApiResult<WixTokenResponse>> {
  const cfg = getWixConfig();
  if (!cfg.isConfigured || !cfg.appId || !cfg.appSecret) {
    return {
      ok: false,
      status: 503,
      error: {
        status: 503,
        message: "Wix OAuth credentials are not configured.",
      },
    };
  }

  return wixApiRequest<WixTokenResponse>("/oauth/access", {
    method: "POST",
    body: {
      grant_type: "refresh_token",
      client_id: cfg.appId,
      client_secret: cfg.appSecret,
      refresh_token: refreshToken,
    },
    fetchImpl,
  });
}

export async function fetchWixAppInstance(
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<WixApiResult<WixAppInstanceInfo>> {
  return wixApiRequest<WixAppInstanceInfo>("/apps/v1/instance", {
    method: "GET",
    apiKey: accessToken,
    fetchImpl,
  });
}

export async function verifyWixCredentials(
  apiKey: string,
  siteId?: string | null,
  fetchImpl?: FetchLike
): Promise<WixApiResult<{ totalProducts: number }>> {
  const res = await wixApiRequest<{
    products?: unknown[];
    totalResults?: number;
  }>("/stores/v1/products/query", {
    method: "POST",
    apiKey,
    siteId,
    body: {
      query: {
        paging: { limit: 1, offset: 0 },
      },
    },
    fetchImpl,
  });

  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }

  return {
    ok: true,
    status: res.status,
    data: { totalProducts: res.data?.totalResults ?? res.data?.products?.length ?? 0 },
  };
}

export async function createOrUpdateWixProduct(params: {
  apiKey: string;
  siteId?: string | null;
  existingProductId?: string | null;
  name: string;
  description: string;
  sku: string;
  price: number;
  currency: string;
  quantity: number;
  fetchImpl?: FetchLike;
}): Promise<WixApiResult<{ productId: string }>> {
  const isUpdate = Boolean(params.existingProductId);
  const path = isUpdate
    ? `/stores/v1/products/${encodeURIComponent(params.existingProductId!)}`
    : "/stores/v1/products";

  const productBody = {
    name: params.name,
    productType: "physical",
    description: params.description,
    priceData: {
      price: params.price,
      currency: params.currency,
    },
    sku: params.sku,
    visible: true,
    weight: 0.06,
    stock: {
      trackInventory: true,
      quantity: Math.max(0, Math.floor(params.quantity)),
      inStock: params.quantity > 0,
    },
  };

  const res = await wixApiRequest<{
    product?: { id?: string };
    id?: string;
  }>(path, {
    method: isUpdate ? "PATCH" : "POST",
    apiKey: params.apiKey,
    siteId: params.siteId,
    body: { product: productBody },
    fetchImpl: params.fetchImpl,
  });

  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }

  const productId =
    res.data?.product?.id || res.data?.id || params.existingProductId;
  if (!productId) {
    return {
      ok: false,
      status: res.status,
      error: {
        status: res.status,
        message: "Wix Stores API did not return a product ID.",
      },
    };
  }

  return { ok: true, status: res.status, data: { productId } };
}

export async function addWixProductMedia(params: {
  apiKey: string;
  siteId?: string | null;
  productId: string;
  imageUrl: string;
  fetchImpl?: FetchLike;
}): Promise<WixApiResult<Record<string, unknown>>> {
  return wixApiRequest<Record<string, unknown>>(
    `/stores/v1/products/${encodeURIComponent(params.productId)}/media`,
    {
      method: "POST",
      apiKey: params.apiKey,
      siteId: params.siteId,
      body: {
        media: [{ url: params.imageUrl }],
      },
      fetchImpl: params.fetchImpl,
    }
  );
}

export async function updateWixInventory(params: {
  apiKey: string;
  siteId?: string | null;
  productId: string;
  quantity: number;
  fetchImpl?: FetchLike;
}): Promise<WixApiResult<Record<string, unknown>>> {
  const qty = Math.max(0, Math.floor(params.quantity));
  return wixApiRequest<Record<string, unknown>>(
    `/stores/v2/inventoryItems/product/${encodeURIComponent(params.productId)}`,
    {
      method: "PATCH",
      apiKey: params.apiKey,
      siteId: params.siteId,
      body: {
        inventoryItem: {
          trackQuantity: true,
          variants: [
            {
              variantId: "00000000-0000-0000-0000-000000000000",
              inStock: qty > 0,
              quantity: qty,
            },
          ],
        },
      },
      fetchImpl: params.fetchImpl,
    }
  );
}

export async function searchWixOrders(params: {
  apiKey: string;
  siteId?: string | null;
  limit?: number;
  fetchImpl?: FetchLike;
}): Promise<WixApiResult<WixOrderRecord[]>> {
  const res = await wixApiRequest<{ orders?: WixOrderRecord[] }>(
    "/ecom/v1/orders/search",
    {
      method: "POST",
      apiKey: params.apiKey,
      siteId: params.siteId,
      body: {
        search: {
          sort: [{ fieldName: "createdDate", order: "DESC" }],
          cursorPaging: { limit: params.limit ?? 50 },
        },
      },
      fetchImpl: params.fetchImpl,
    }
  );
  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  return {
    ok: true,
    status: res.status,
    data: res.data?.orders ?? [],
  };
}
