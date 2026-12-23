import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { withExponentialBackoff } from "@/lib/reliability/retry";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";
import {
  isPublicIpAddress,
  normalizeWooCommerceStoreUrl,
} from "@/lib/marketplaces/woocommerce";

export interface WooCommerceApiError {
  status: number;
  code?: string;
  message: string;
  isAuthRevoked?: boolean;
  raw?: unknown;
}

export interface WooCommerceApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: WooCommerceApiError;
}

export interface WooCommerceOrderRecord {
  id: number;
  number?: string;
  status?: string;
  currency?: string;
  date_created_gmt?: string;
  date_created?: string;
  total?: string;
  billing?: { email?: string; first_name?: string; last_name?: string };
}

function parseWooErrorPayload(
  status: number,
  bodyText: string
): WooCommerceApiError {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    parsed = bodyText;
  }

  const obj = parsed as {
    code?: string;
    message?: string;
  } | null;

  const msg =
    obj?.message ||
    (typeof parsed === "string" && parsed.trim()
      ? parsed.slice(0, 240)
      : `WooCommerce REST API HTTP ${status}`);

  const isAuthRevoked =
    status === 401 ||
    status === 403 ||
    (obj?.code || "").includes("cannot_view") ||
    (obj?.code || "").includes("authentication_error");

  return {
    status,
    code: obj?.code,
    message: msg,
    isAuthRevoked,
    raw: parsed,
  };
}

export async function wooCommerceApiRequest<T>(
  storeUrl: string,
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT" | "DELETE";
    consumerKey: string;
    consumerSecret: string;
    body?: unknown;
    fetchImpl?: FetchLike;
  }
): Promise<WooCommerceApiResult<T>> {
  const cleanStore = normalizeWooCommerceStoreUrl(storeUrl);
  if (!cleanStore) {
    return {
      ok: false,
      status: 400,
      error: {
        status: 400,
        message: "WooCommerce store URL must be a public HTTPS host.",
      },
    };
  }

  // Resolve the host before the real outbound request so a public-looking
  // hostname cannot point at loopback, private, or cloud metadata addresses.
  // Custom fetch implementations are used by tests and injected transports.
  if (!options.fetchImpl) {
    const rawHost = new URL(cleanStore).hostname.replace(/^\[|\]$/g, "");
    if (isIP(rawHost) === 0) {
      try {
        const records = await lookup(rawHost, { all: true, verbatim: true });
        if (
          records.length === 0 ||
          records.some((record) => !isPublicIpAddress(record.address))
        ) {
          return {
            ok: false,
            status: 400,
            error: {
              status: 400,
              message:
                "WooCommerce store URL resolves to a private or reserved address.",
            },
          };
        }
      } catch {
        return {
          ok: false,
          status: 400,
          error: {
            status: 400,
            message: "Could not resolve WooCommerce store hostname.",
          },
        };
      }
    }
  }

  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${cleanStore}/wp-json/wc/v3${cleanPath}`;
  const fetchFn = options.fetchImpl ?? fetch;

  const basicAuth = Buffer.from(
    `${options.consumerKey}:${options.consumerSecret}`,
    "utf8"
  ).toString("base64");

  try {
    return await withExponentialBackoff(
      async () => {
        const headers: Record<string, string> = {
          Authorization: `Basic ${basicAuth}`,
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
          throw new Error(`WooCommerce API transient HTTP ${res.status}`);
        }

        const text = await res.text();
        if (!res.ok) {
          return {
            ok: false,
            status: res.status,
            error: parseWooErrorPayload(res.status, text),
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
            : "Network error contacting WooCommerce store",
      },
    };
  }
}

export async function verifyWooCommerceCredentials(params: {
  storeUrl: string;
  consumerKey: string;
  consumerSecret: string;
  fetchImpl?: FetchLike;
}): Promise<WooCommerceApiResult<{ ok: true; sampleCount: number }>> {
  const res = await wooCommerceApiRequest<Array<{ id: number }>>(
    params.storeUrl,
    "/products?per_page=1",
    {
      method: "GET",
      consumerKey: params.consumerKey,
      consumerSecret: params.consumerSecret,
      fetchImpl: params.fetchImpl,
    }
  );
  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  return {
    ok: true,
    status: res.status,
    data: { ok: true, sampleCount: Array.isArray(res.data) ? res.data.length : 0 },
  };
}

export async function createOrUpdateWooCommerceProduct(params: {
  storeUrl: string;
  consumerKey: string;
  consumerSecret: string;
  existingProductId?: string | null;
  name: string;
  description: string;
  shortDescription: string;
  sku: string;
  regularPrice: string;
  stockQuantity: number;
  imageUrl?: string | null;
  fetchImpl?: FetchLike;
}): Promise<WooCommerceApiResult<{ productId: string }>> {
  const isUpdate = Boolean(params.existingProductId);
  const path = isUpdate
    ? `/products/${encodeURIComponent(params.existingProductId!)}`
    : "/products";

  const body = {
    name: params.name,
    type: "simple",
    status: "publish",
    regular_price: params.regularPrice,
    description: params.description,
    short_description: params.shortDescription,
    sku: params.sku,
    manage_stock: true,
    stock_quantity: Math.max(0, Math.floor(params.stockQuantity)),
    stock_status: params.stockQuantity > 0 ? "instock" : "outofstock",
    ...(!isUpdate && params.imageUrl
      ? { images: [{ src: params.imageUrl }] }
      : {}),
  };

  const res = await wooCommerceApiRequest<{ id?: number | string }>(
    params.storeUrl,
    path,
    {
      method: isUpdate ? "PUT" : "POST",
      consumerKey: params.consumerKey,
      consumerSecret: params.consumerSecret,
      body,
      fetchImpl: params.fetchImpl,
    }
  );

  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  const id = res.data?.id ?? params.existingProductId;
  if (!id) {
    return {
      ok: false,
      status: res.status,
      error: {
        status: res.status,
        message: "WooCommerce did not return a product ID.",
      },
    };
  }

  return { ok: true, status: res.status, data: { productId: String(id) } };
}

export async function fetchWooCommerceOrders(params: {
  storeUrl: string;
  consumerKey: string;
  consumerSecret: string;
  perPage?: number;
  fetchImpl?: FetchLike;
}): Promise<WooCommerceApiResult<WooCommerceOrderRecord[]>> {
  const res = await wooCommerceApiRequest<WooCommerceOrderRecord[]>(
    params.storeUrl,
    `/orders?per_page=${params.perPage ?? 50}&orderby=date&order=desc`,
    {
      method: "GET",
      consumerKey: params.consumerKey,
      consumerSecret: params.consumerSecret,
      fetchImpl: params.fetchImpl,
    }
  );
  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  return {
    ok: true,
    status: res.status,
    data: Array.isArray(res.data) ? res.data : [],
  };
}
