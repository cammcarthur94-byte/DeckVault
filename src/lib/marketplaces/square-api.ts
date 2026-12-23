import { randomUUID } from "crypto";
import { withExponentialBackoff } from "@/lib/reliability/retry";
import { getSquareConfig } from "@/lib/marketplaces/square";

// OAuth token exchange must use the same redirect_uri that was sent to
// /oauth2/authorize.
import type { FetchLike } from "@/lib/marketplaces/ebay-api";

export interface SquareApiError {
  status: number;
  code?: string;
  message: string;
  isAuthRevoked?: boolean;
  raw?: unknown;
}

export interface SquareApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: SquareApiError;
  pageInfo?: { nextCursor: string | null; hasNext: boolean };
}

export interface SquareTokenResponse {
  access_token: string;
  token_type?: string;
  expires_at?: string;
  merchant_id?: string;
  refresh_token?: string;
  short_lived?: boolean;
}

export interface SquareMerchantInfo {
  id: string;
  business_name?: string;
  country?: string;
  currency?: string;
  status?: string;
}

export interface SquareLocation {
  id: string;
  name: string;
  status?: string;
  country?: string;
  currency?: string;
  type?: string;
}

export interface SquareOrderRecord {
  id: string;
  location_id?: string;
  created_at?: string;
  updated_at?: string;
  closed_at?: string;
  state?: string;
  total_money?: { amount?: number; currency?: string };
  line_items?: Array<{
    uid?: string;
    name?: string;
    quantity?: string;
    catalog_object_id?: string;
    variation_name?: string;
    sku?: string;
    base_price_money?: { amount?: number; currency?: string };
    total_money?: { amount?: number; currency?: string };
  }>;
  tenders?: Array<Record<string, unknown>>;
  fulfillments?: Array<Record<string, unknown>>;
  returns?: Array<Record<string, unknown>>;
  refunds?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

function parseSquareErrorPayload(status: number, bodyText: string): SquareApiError {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    parsed = bodyText;
  }

  const obj = parsed as {
    errors?: Array<{ category?: string; code?: string; detail?: string }>;
    message?: string;
    type?: string;
  } | null;

  const first = obj?.errors?.[0];
  const msg =
    first?.detail ||
    obj?.message ||
    (typeof parsed === "string" && parsed.trim()
      ? parsed.slice(0, 240)
      : `Square API HTTP ${status}`);

  const isAuthRevoked =
    status === 401 ||
    first?.category === "AUTHENTICATION_ERROR" ||
    first?.code === "ACCESS_TOKEN_EXPIRED" ||
    first?.code === "ACCESS_TOKEN_REVOKED" ||
    first?.code === "UNAUTHORIZED";

  return {
    status,
    code: first?.code || obj?.type,
    message: msg,
    isAuthRevoked,
    raw: parsed,
  };
}

export async function squareApiRequest<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT" | "DELETE";
    accessToken?: string;
    body?: unknown;
    fetchImpl?: FetchLike;
  }
): Promise<SquareApiResult<T>> {
  const cfg = getSquareConfig();
  const url = path.startsWith("http") ? path : `${cfg.apiBaseUrl}${path}`;
  const fetchFn = options.fetchImpl ?? fetch;

  try {
    return await withExponentialBackoff(
      async () => {
        const headers: Record<string, string> = {
          Accept: "application/json",
          "Square-Version": cfg.apiVersion,
        };
        if (options.accessToken) {
          headers.Authorization = `Bearer ${options.accessToken}`;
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
          throw new Error(`Square API transient HTTP ${res.status}`);
        }

        const text = await res.text();
        if (!res.ok) {
          return {
            ok: false,
            status: res.status,
            error: parseSquareErrorPayload(res.status, text),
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
            : "Network error contacting Square API",
      },
    };
  }
}

export async function exchangeSquareAuthorizationCode(
  code: string,
  fetchImpl?: FetchLike
): Promise<SquareApiResult<SquareTokenResponse>> {
  const cfg = getSquareConfig();
  if (!cfg.isConfigured || !cfg.appId || !cfg.appSecret) {
    return {
      ok: false,
      status: 503,
      error: {
        status: 503,
        message:
          "Square OAuth credentials are not configured (SQUARE_APP_ID, SQUARE_APP_SECRET).",
      },
    };
  }
  if (!cfg.redirectUriValid) {
    return {
      ok: false,
      status: 503,
      error: {
        status: 503,
        message: `Square OAuth redirect URI is invalid: ${cfg.redirectUriError ?? "Invalid configuration."}`,
      },
    };
  }

  return squareApiRequest<SquareTokenResponse>("/oauth2/token", {
    method: "POST",
    body: {
      client_id: cfg.appId,
      client_secret: cfg.appSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: cfg.redirectUri,
    },
    fetchImpl,
  });
}

export async function refreshSquareAccessToken(
  refreshToken: string,
  fetchImpl?: FetchLike
): Promise<SquareApiResult<SquareTokenResponse>> {
  const cfg = getSquareConfig();
  if (!cfg.isConfigured || !cfg.appId || !cfg.appSecret) {
    return {
      ok: false,
      status: 503,
      error: {
        status: 503,
        message: "Square OAuth credentials are not configured.",
      },
    };
  }

  return squareApiRequest<SquareTokenResponse>("/oauth2/token", {
    method: "POST",
    body: {
      client_id: cfg.appId,
      client_secret: cfg.appSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    },
    fetchImpl,
  });
}

export async function fetchSquareMerchant(
  accessToken: string,
  merchantId = "me",
  fetchImpl?: FetchLike
): Promise<SquareApiResult<SquareMerchantInfo>> {
  const res = await squareApiRequest<{ merchant?: SquareMerchantInfo }>(
    `/v2/merchants/${encodeURIComponent(merchantId)}`,
    { accessToken, fetchImpl }
  );
  if (!res.ok || !res.data?.merchant) {
    return {
      ok: false,
      status: res.status,
      error: res.error ?? {
        status: res.status,
        message: "Square did not return merchant profile data.",
      },
    };
  }
  return { ok: true, status: res.status, data: res.data.merchant };
}

export async function fetchSquareLocations(
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<SquareApiResult<SquareLocation[]>> {
  const res = await squareApiRequest<{ locations?: SquareLocation[] }>(
    "/v2/locations",
    { accessToken, fetchImpl }
  );
  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }
  return {
    ok: true,
    status: res.status,
    data: res.data?.locations ?? [],
  };
}

export async function upsertSquareCatalogItem(params: {
  accessToken: string;
  name: string;
  description: string;
  sku: string;
  priceAmountCents: number;
  currency: string;
  existingItemId?: string | null;
  existingVariationId?: string | null;
  existingItemVersion?: number | null;
  existingVariationVersion?: number | null;
  isArchived?: boolean | null;
  fetchImpl?: FetchLike;
}): Promise<
  SquareApiResult<{
    itemId: string;
    variationId: string;
    itemVersion?: number;
    variationVersion?: number;
  }>
> {
  const itemId = params.existingItemId || `#item-${params.sku}`;
  const variationId = params.existingVariationId || `#var-${params.sku}`;

  const res = await squareApiRequest<{
    catalog_object?: {
      id: string;
      version?: number;
      item_data?: {
        variations?: Array<{ id: string; version?: number }>;
      };
    };
  }>("/v2/catalog/object", {
    method: "POST",
    accessToken: params.accessToken,
    body: {
      idempotency_key: randomUUID(),
      object: {
        type: "ITEM",
        id: itemId,
        ...(params.existingItemVersion !== undefined &&
        params.existingItemVersion !== null
          ? { version: params.existingItemVersion }
          : {}),
        ...(params.isArchived !== undefined && params.isArchived !== null
          ? { is_archived: params.isArchived }
          : {}),
        present_at_all_locations: true,
        item_data: {
          name: params.name,
          description: params.description,
          variations: [
            {
              type: "ITEM_VARIATION",
              id: variationId,
              ...(params.existingVariationVersion !== undefined &&
              params.existingVariationVersion !== null
                ? { version: params.existingVariationVersion }
                : {}),
              present_at_all_locations: true,
              item_variation_data: {
                name: "Regular",
                sku: params.sku,
                pricing_type: "FIXED_PRICING",
                price_money: {
                  amount: params.priceAmountCents,
                  currency: params.currency,
                },
                track_inventory: true,
              },
            },
          ],
        },
      },
    },
    fetchImpl: params.fetchImpl,
  });

  if (!res.ok || !res.data?.catalog_object?.id) {
    return {
      ok: false,
      status: res.status,
      error: res.error ?? {
        status: res.status,
        message: "Square did not return a catalog item ID.",
      },
    };
  }

  const created = res.data.catalog_object;
  const firstVar = created.item_data?.variations?.[0];
  return {
    ok: true,
    status: res.status,
    data: {
      itemId: created.id,
      variationId: firstVar?.id ?? variationId,
      itemVersion: created.version,
      variationVersion: firstVar?.version,
    },
  };
}

export async function setSquareInventoryCount(params: {
  accessToken: string;
  catalogObjectId: string;
  locationId: string;
  quantity: number;
  idempotencyKey?: string | null;
  fetchImpl?: FetchLike;
}): Promise<SquareApiResult<{ ok: true }>> {
  const res = await squareApiRequest<Record<string, unknown>>(
    "/v2/inventory/changes/batch-create",
    {
      method: "POST",
      accessToken: params.accessToken,
      body: {
        idempotency_key: params.idempotencyKey || randomUUID(),
        changes: [
          {
            type: "PHYSICAL_COUNT",
            physical_count: {
              catalog_object_id: params.catalogObjectId,
              location_id: params.locationId,
              state: "IN_STOCK",
              quantity: String(Math.max(0, Math.floor(params.quantity))),
              occurred_at: new Date().toISOString(),
            },
          },
        ],
      },
      fetchImpl: params.fetchImpl,
    }
  );

  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }
  return { ok: true, status: res.status, data: { ok: true } };
}

/**
 * Retrieves the current IN_STOCK quantity for one catalog variation at one
 * location. Returns null when Square has no count record yet.
 */
export async function fetchSquareInventoryCount(params: {
  accessToken: string;
  catalogObjectId: string;
  locationId: string;
  fetchImpl?: FetchLike;
}): Promise<{ ok: boolean; quantity: number | null; error?: string }> {
  const res = await squareApiRequest<{
    counts?: Array<{
      catalog_object_id?: string;
      location_id?: string;
      state?: string;
      quantity?: string | number;
    }>;
  }>("/v2/inventory/counts/batch-retrieve", {
    method: "POST",
    accessToken: params.accessToken,
    body: {
      catalog_object_ids: [params.catalogObjectId],
      location_ids: [params.locationId],
      states: ["IN_STOCK"],
    },
    fetchImpl: params.fetchImpl,
  });
  if (!res.ok) {
    return {
      ok: false,
      quantity: null,
      error: res.error?.message || "Could not read Square inventory count.",
    };
  }
  const counts = res.data?.counts ?? [];
  const matching = counts.filter(
    (count) =>
      (!count.catalog_object_id ||
        count.catalog_object_id === params.catalogObjectId) &&
      (!count.location_id || count.location_id === params.locationId) &&
      (!count.state || String(count.state).toUpperCase() === "IN_STOCK")
  );
  if (matching.length === 0) return { ok: true, quantity: null };
  const quantity = matching.reduce(
    (sum, count) => sum + (Number(count.quantity) || 0),
    0
  );
  return { ok: true, quantity };
}

/**
 * Archives a Square catalog item through UpsertCatalogObject with
 * is_archived=true. Archived items stay retrievable and keep order references;
 * they are not deleted.
 */
export async function archiveSquareCatalogItem(params: {
  accessToken: string;
  itemId: string;
  fetchImpl?: FetchLike;
}): Promise<SquareApiResult<{ itemId: string; version?: number }>> {
  const retrieve = await squareApiRequest<{
    object?: Record<string, unknown>;
  }>(`/v2/catalog/object/${encodeURIComponent(params.itemId)}`, {
    method: "GET",
    accessToken: params.accessToken,
    fetchImpl: params.fetchImpl,
  });
  if (!retrieve.ok || !retrieve.data?.object) {
    return {
      ok: false,
      status: retrieve.status,
      error: retrieve.error ?? {
        status: retrieve.status,
        message: "Square catalog item could not be retrieved for archiving.",
      },
    };
  }
  const object = retrieve.data.object;
  const upsert = await squareApiRequest<{
    catalog_object?: { id?: string; version?: number };
  }>("/v2/catalog/object", {
    method: "POST",
    accessToken: params.accessToken,
    body: {
      idempotency_key: randomUUID(),
      object: {
        ...object,
        is_archived: true,
      },
    },
    fetchImpl: params.fetchImpl,
  });
  if (!upsert.ok) {
    return { ok: false, status: upsert.status, error: upsert.error };
  }
  return {
    ok: true,
    status: upsert.status,
    data: {
      itemId: upsert.data?.catalog_object?.id || params.itemId,
      version: upsert.data?.catalog_object?.version,
    },
  };
}

export async function searchSquareOrders(params: {
  accessToken: string;
  locationIds: string[];
  limit?: number;
  cursor?: string | null;
  sinceIso?: string | null;
  fetchImpl?: FetchLike;
}): Promise<SquareApiResult<SquareOrderRecord[]>> {
  const filter: Record<string, unknown> = {};
  if (params.sinceIso) {
    // updated_at catches new orders, cancellations, and refund state changes.
    filter.date_time_filter = {
      updated_at: { start_at: params.sinceIso },
    };
  }
  const res = await squareApiRequest<{
    orders?: SquareOrderRecord[];
    cursor?: string;
  }>("/v2/orders/search", {
    method: "POST",
    accessToken: params.accessToken,
    body: {
      location_ids: params.locationIds,
      limit: Math.max(1, Math.min(100, params.limit ?? 50)),
      ...(params.cursor ? { cursor: params.cursor } : {}),
      query: {
        sort: {
          sort_field: "CREATED_AT",
          sort_order: "DESC",
        },
        ...(Object.keys(filter).length > 0 ? { filter } : {}),
      },
    },
    fetchImpl: params.fetchImpl,
  });
  if (!res.ok) {
    return { ok: false, status: res.status, error: res.error };
  }
  const nextCursor = res.data?.cursor || null;
  return {
    ok: true,
    status: res.status,
    data: res.data?.orders ?? [],
    pageInfo: { nextCursor, hasNext: Boolean(nextCursor) },
  };
}
