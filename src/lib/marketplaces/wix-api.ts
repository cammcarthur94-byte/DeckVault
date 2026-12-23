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
  pageInfo?: { nextCursor: string | null; hasNext: boolean };
}

export interface WixOrderRecord {
  id: string;
  _id?: string;
  number?: string;
  createdDate?: string;
  _createdDate?: string;
  updatedDate?: string;
  _updatedDate?: string;
  purchasedDate?: string;
  status?: string;
  fulfillmentStatus?: string;
  paymentStatus?: string;
  buyerInfo?: { email?: string; contactId?: string };
  priceSummary?: {
    total?: { amount?: string; formattedAmount?: string; currency?: string } | string | number;
    totalPrice?: { amount?: string };
  };
  currency?: string;
  originalCurrency?: string;
  lineItems?: Array<Record<string, unknown>>;
  refunds?: Array<Record<string, unknown>>;
  [key: string]: unknown;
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

        if (res.status === 429 || (res.status >= 500 && res.status !== 501)) {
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

export async function getWixCatalogVersion(
  apiKey: string,
  siteId?: string | null,
  fetchImpl?: FetchLike
): Promise<WixApiResult<{ catalogVersion: string | null }>> {
  const res = await wixApiRequest<{ catalogVersion?: string }>(
    "/stores/v3/provision/version",
    {
      method: "GET",
      apiKey,
      siteId,
      fetchImpl,
    }
  );
  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }
  return {
    ok: true,
    status: res.status,
    data: { catalogVersion: res.data?.catalogVersion ?? null },
  };
}

export async function verifyWixCredentials(
  apiKey: string,
  siteId?: string | null,
  fetchImpl?: FetchLike
): Promise<WixApiResult<{ totalProducts: number }>> {
  // Wix sites use either Catalog V1 or Catalog V3, never both. Using the
  // wrong catalog API fails, so check the version first.
  const versionRes = await getWixCatalogVersion(apiKey, siteId, fetchImpl);
  const catalogVersion = versionRes.ok ? versionRes.data?.catalogVersion : null;

  if (catalogVersion === "STORES_NOT_INSTALLED") {
    return {
      ok: false,
      status: 400,
      error: {
        status: 400,
        message:
          "Wix Stores is not installed on this site. Install Wix Stores, then reconnect.",
      },
    };
  }

  const candidates: Array<"v3" | "v1"> =
    catalogVersion === "V3_CATALOG"
      ? ["v3"]
      : catalogVersion === "V1_CATALOG"
        ? ["v1"]
        : ["v3", "v1"];

  let lastFailure: WixApiResult<{ totalProducts: number }> = {
    ok: false,
    status: versionRes.status,
    error: versionRes.error ?? {
      status: versionRes.status,
      message: "Could not determine the Wix catalog version.",
    },
  };

  for (const version of candidates) {
    if (version === "v3") {
      const res = await wixApiRequest<{ count?: number }>(
        "/stores/v3/products/count",
        {
          method: "POST",
          apiKey,
          siteId,
          body: {},
          fetchImpl,
        }
      );
      if (res.ok) {
        return {
          ok: true,
          status: res.status,
          data: { totalProducts: Number(res.data?.count ?? 0) || 0 },
        };
      }
      lastFailure = { ok: false, status: res.status, error: res.error };
    } else {
      const res = await wixApiRequest<{
        products?: unknown[];
        totalResults?: number;
      }>("/stores-reader/v1/products/query", {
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
      if (res.ok) {
        return {
          ok: true,
          status: res.status,
          data: {
            totalProducts:
              res.data?.totalResults ?? res.data?.products?.length ?? 0,
          },
        };
      }
      lastFailure = { ok: false, status: res.status, error: res.error };
    }

    // Auth and permission errors will not be fixed by trying another catalog
    // API. Only the wrong-catalog errors should fall through.
    if (
      lastFailure.status === 401 ||
      lastFailure.status === 403 ||
      lastFailure.error?.isAuthRevoked
    ) {
      return lastFailure;
    }
  }

  return lastFailure;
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
}): Promise<WixApiResult<{ productId: string; variantId: string | null }>> {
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
    product?: { id?: string; variants?: Array<{ id?: string }> };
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

  const variantId =
    res.data?.product?.variants?.find(
      (variant) => typeof variant?.id === "string" && variant.id.length > 0
    )?.id ?? null;

  return { ok: true, status: res.status, data: { productId, variantId } };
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
  variantId: string;
  quantity: number;
  fetchImpl?: FetchLike;
}): Promise<WixApiResult<Record<string, unknown>>> {
  const qty = Math.max(0, Math.floor(params.quantity));
  if (!params.variantId || !params.variantId.trim()) {
    return {
      ok: false,
      status: 400,
      error: {
        status: 400,
        message:
          "Wix product variant ID is required to update inventory. Re-publish the item or refresh the product from Wix.",
      },
    };
  }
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
              variantId: params.variantId,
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

/**
 * Hides a Wix product from the storefront without deleting it or its variants.
 * Catalog v3 requires the current product revision in the PATCH body.
 * Docs: GET /stores/v3/products/{productId}, then PATCH with
 * { product: { id, revision, visible: false } }.
 */
export async function unpublishWixProduct(params: {
  apiKey: string;
  siteId?: string | null;
  productId: string;
  fetchImpl?: FetchLike;
}): Promise<WixApiResult<{ productId: string; revision?: string }>> {
  const productPath = `/stores/v3/products/${encodeURIComponent(params.productId)}`;
  const current = await wixApiRequest<{
    product?: { id?: string; revision?: string | number; visible?: boolean };
  }>(productPath, {
    method: "GET",
    apiKey: params.apiKey,
    siteId: params.siteId,
    fetchImpl: params.fetchImpl,
  });
  if (!current.ok) {
    return { ok: false, status: current.status, error: current.error };
  }
  const revision = current.data?.product?.revision;
  if (revision === undefined || revision === null || String(revision).trim() === "") {
    return {
      ok: false,
      status: current.status,
      error: {
        status: current.status,
        message:
          "Wix product revision is missing. The product could not be updated or hidden safely.",
      },
    };
  }
  const productId = current.data?.product?.id || params.productId;
  const res = await wixApiRequest<{
    product?: { id?: string; revision?: string | number; visible?: boolean };
  }>(productPath, {
    method: "PATCH",
    apiKey: params.apiKey,
    siteId: params.siteId,
    body: {
      product: {
        id: productId,
        revision: String(revision),
        visible: false,
      },
    },
    fetchImpl: params.fetchImpl,
  });
  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }
  return {
    ok: true,
    status: res.status,
    data: {
      productId: res.data?.product?.id || productId,
      revision:
        res.data?.product?.revision !== undefined
          ? String(res.data.product.revision)
          : String(revision),
    },
  };
}

export async function searchWixOrders(params: {
  apiKey: string;
  siteId?: string | null;
  limit?: number;
  cursor?: string | null;
  sinceIso?: string | null;
  fetchImpl?: FetchLike;
}): Promise<WixApiResult<WixOrderRecord[]>> {
  const search: Record<string, unknown> = {
    sort: [{ fieldName: "createdDate", order: "DESC" }],
    cursorPaging: {
      limit: Math.max(1, Math.min(100, params.limit ?? 50)),
      ...(params.cursor ? { cursor: params.cursor } : {}),
    },
  };
  if (params.sinceIso) {
    // Use updatedDate so new orders, cancellations, and refunds are picked up.
    search.filter = { updatedDate: { $gte: params.sinceIso } };
  }
  const res = await wixApiRequest<{
    orders?: WixOrderRecord[];
    metadata?: {
      hasNext?: boolean;
      cursors?: { next?: string };
    };
    pagingMetadata?: {
      hasNext?: boolean;
      cursors?: { next?: string };
    };
  }>("/ecom/v1/orders/search", {
    method: "POST",
    apiKey: params.apiKey,
    siteId: params.siteId,
    body: { search },
    fetchImpl: params.fetchImpl,
  });
  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  const paging = res.data?.metadata ?? res.data?.pagingMetadata;
  const nextCursor = paging?.cursors?.next ?? null;
  return {
    ok: true,
    status: res.status,
    data: res.data?.orders ?? [],
    pageInfo: {
      nextCursor,
      hasNext: Boolean(paging?.hasNext && nextCursor),
    },
  };
}