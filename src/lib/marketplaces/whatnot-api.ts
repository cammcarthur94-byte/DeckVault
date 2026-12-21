import { randomUUID } from "crypto";
import { withExponentialBackoff } from "@/lib/reliability/retry";
import { WHATNOT_API_BASE_URL } from "@/lib/marketplaces/whatnot";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";

export interface WhatnotApiError {
  status: number;
  code?: string;
  message: string;
  isAuthRevoked?: boolean;
  raw?: unknown;
}

export interface WhatnotApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: WhatnotApiError;
}

export interface WhatnotProductRecord {
  id: string;
  title?: string;
  sku?: string;
  price?: number | { amount?: number; currency?: string };
  quantity?: number;
  status?: string;
}

export interface WhatnotOrderRecord {
  id: string;
  created_at?: string;
  status?: string;
  buyer?: { username?: string };
  total?: number | { amount?: number; currency?: string };
  currency?: string;
  line_items?: Array<{
    sku?: string;
    title?: string;
    quantity?: number;
    price?: number;
  }>;
}

function parseWhatnotErrorPayload(
  status: number,
  bodyText: string
): WhatnotApiError {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    parsed = bodyText;
  }

  const obj = parsed as {
    error?: string | { message?: string; code?: string };
    message?: string;
    detail?: string;
    errors?: Array<{ message?: string; code?: string }>;
  } | null;

  const nestedErr =
    obj?.error && typeof obj.error === "object" ? obj.error : null;
  const firstErr = obj?.errors?.[0];

  const msg =
    nestedErr?.message ||
    firstErr?.message ||
    obj?.message ||
    obj?.detail ||
    (typeof obj?.error === "string" ? obj.error : null) ||
    (typeof parsed === "string" && parsed.trim()
      ? parsed.slice(0, 240)
      : `Whatnot Seller API HTTP ${status}`);

  const lower = msg.toLowerCase();
  const isAuthRevoked =
    status === 401 ||
    status === 403 ||
    lower.includes("unauthorized") ||
    lower.includes("invalid token") ||
    lower.includes("revoked");

  return {
    status,
    code: nestedErr?.code || firstErr?.code,
    message: msg,
    isAuthRevoked,
    raw: parsed,
  };
}

export async function whatnotApiRequest<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
    accessToken: string;
    body?: unknown;
    fetchImpl?: FetchLike;
  }
): Promise<WhatnotApiResult<T>> {
  const url = path.startsWith("http")
    ? path
    : `${WHATNOT_API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  const fetchFn = options.fetchImpl ?? fetch;

  try {
    return await withExponentialBackoff(
      async () => {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${options.accessToken}`,
          Accept: "application/json",
        };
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
          throw new Error(`Whatnot API transient HTTP ${res.status}`);
        }

        const text = await res.text();
        if (!res.ok) {
          return {
            ok: false,
            status: res.status,
            error: parseWhatnotErrorPayload(res.status, text),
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
            : "Network error contacting Whatnot Seller API",
      },
    };
  }
}

export interface WhatnotUserRecord {
  id: string;
  username: string;
  display_name?: string | null;
  seller_currency?: string;
  country_code?: string | null;
  can_go_live?: boolean;
}

export async function fetchWhatnotCurrentUser(
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<WhatnotApiResult<WhatnotUserRecord>> {
  return whatnotApiRequest<WhatnotUserRecord>("/users/me", {
    method: "GET",
    accessToken,
    fetchImpl,
  });
}

export async function verifyWhatnotToken(
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<WhatnotApiResult<{ productCount: number }>> {
  const res = await whatnotApiRequest<{
    data?: WhatnotProductRecord[];
    products?: WhatnotProductRecord[];
    items?: WhatnotProductRecord[];
  }>("/products?limit=1", {
    method: "GET",
    accessToken,
    fetchImpl,
  });

  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }

  const list = res.data?.data ?? res.data?.products ?? res.data?.items ?? [];
  return {
    ok: true,
    status: res.status,
    data: { productCount: Array.isArray(list) ? list.length : 0 },
  };
}

export async function createOrUpdateWhatnotProduct(params: {
  accessToken: string;
  existingProductId?: string | null;
  title: string;
  description: string;
  sku: string;
  categoryId: string;
  imageUrls?: string[];
  fetchImpl?: FetchLike;
}): Promise<WhatnotApiResult<{ productId: string; firstVariantId?: string }>> {
  const isUpdate = Boolean(params.existingProductId);
  const path = isUpdate
    ? `/products/${encodeURIComponent(params.existingProductId!)}`
    : "/products";

  // Matches official Whatnot REST v2 CreateProductRequest (additionalProperties: false)
  const payload = isUpdate
    ? {
        title: params.title,
        description: params.description,
        external_id: params.sku,
      }
    : {
        title: params.title,
        description: params.description,
        external_id: params.sku,
        category: { id: params.categoryId },
        dimension_profile: {
          name: "Trading Card Single",
          dimensions: {
            length: 6,
            width: 4,
            height: 1,
            unit: "inch",
          },
          weight: {
            value: 1,
            unit: "ounce",
          },
        },
        ...(params.imageUrls && params.imageUrls.length > 0
          ? {
              media: params.imageUrls.map((url) => ({
                url,
                alt: params.title.slice(0, 100),
              })),
            }
          : {}),
      };

  const res = await whatnotApiRequest<{
    id?: string;
    variants?: Array<{ id?: string }>;
    data?: { id?: string; variants?: Array<{ id?: string }> };
  }>(path, {
    method: isUpdate ? "PATCH" : "POST",
    accessToken: params.accessToken,
    body: payload,
    fetchImpl: params.fetchImpl,
  });

  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }

  const productId =
    res.data?.id || res.data?.data?.id || params.existingProductId;
  const firstVariantId =
    res.data?.variants?.[0]?.id || res.data?.data?.variants?.[0]?.id;

  if (!productId) {
    return {
      ok: false,
      status: res.status,
      error: {
        status: res.status,
        message: "Whatnot Seller API did not return a product ID.",
      },
    };
  }

  return {
    ok: true,
    status: res.status,
    data: { productId, firstVariantId },
  };
}

export async function listWhatnotProductVariants(params: {
  accessToken: string;
  productId: string;
  fetchImpl?: FetchLike;
}): Promise<WhatnotApiResult<Array<{ id: string; sku?: string | null }>>> {
  const res = await whatnotApiRequest<{
    data?: Array<{ id: string; sku?: string | null }>;
    variants?: Array<{ id: string; sku?: string | null }>;
    items?: Array<{ id: string; sku?: string | null }>;
  }>(`/products/${encodeURIComponent(params.productId)}/variants`, {
    method: "GET",
    accessToken: params.accessToken,
    fetchImpl: params.fetchImpl,
  });
  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  const list = res.data?.data ?? res.data?.variants ?? res.data?.items ?? [];
  return {
    ok: true,
    status: res.status,
    data: Array.isArray(list) ? list : [],
  };
}

export async function patchWhatnotProductVariant(params: {
  accessToken: string;
  productId: string;
  variantId: string;
  sku: string;
  priceAmount: string;
  currency: string;
  fetchImpl?: FetchLike;
}): Promise<WhatnotApiResult<Record<string, unknown>>> {
  return whatnotApiRequest<Record<string, unknown>>(
    `/products/${encodeURIComponent(params.productId)}/variants`,
    {
      method: "PATCH",
      accessToken: params.accessToken,
      body: {
        variants: [
          {
            id: params.variantId,
            sku: params.sku,
            external_id: params.sku,
            price: {
              amount: params.priceAmount,
              currency: params.currency,
            },
          },
        ],
      },
      fetchImpl: params.fetchImpl,
    }
  );
}

export async function setWhatnotInventoryLevel(params: {
  accessToken: string;
  variantId: string;
  quantity: number;
  fetchImpl?: FetchLike;
}): Promise<WhatnotApiResult<Record<string, unknown>>> {
  return whatnotApiRequest<Record<string, unknown>>("/inventory/set", {
    method: "POST",
    accessToken: params.accessToken,
    body: {
      items: [
        {
          variant_id: params.variantId,
          quantity: Math.max(0, Math.floor(params.quantity)),
          idempotency_key: randomUUID(),
        },
      ],
    },
    fetchImpl: params.fetchImpl,
  });
}

export async function merchandiseWhatnotProduct(params: {
  accessToken: string;
  productId: string;
  transactionType?: "buy_it_now" | "auction";
  reserveForLive?: boolean;
  fetchImpl?: FetchLike;
}): Promise<WhatnotApiResult<Record<string, unknown>>> {
  return whatnotApiRequest<Record<string, unknown>>(
    `/merchandising/products/${encodeURIComponent(params.productId)}`,
    {
      method: "POST",
      accessToken: params.accessToken,
      body: {
        transaction_type: params.transactionType ?? "buy_it_now",
        reserve_for_live: params.reserveForLive ?? false,
      },
      fetchImpl: params.fetchImpl,
    }
  );
}

export async function fetchWhatnotOrders(params: {
  accessToken: string;
  limit?: number;
  fetchImpl?: FetchLike;
}): Promise<WhatnotApiResult<WhatnotOrderRecord[]>> {
  const res = await whatnotApiRequest<{
    data?: WhatnotOrderRecord[];
    orders?: WhatnotOrderRecord[];
    items?: WhatnotOrderRecord[];
  }>(`/orders?limit=${params.limit ?? 50}`, {
    method: "GET",
    accessToken: params.accessToken,
    fetchImpl: params.fetchImpl,
  });

  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }

  const orders = res.data?.data ?? res.data?.orders ?? res.data?.items ?? [];
  return {
    ok: true,
    status: res.status,
    data: Array.isArray(orders) ? orders : [],
  };
}
