import {
  SHOPIFY_API_VERSION,
  getShopifyConfig,
} from "@/lib/marketplaces/shopify";

export type FetchLike = typeof fetch;

export interface ShopifyApiError {
  status: number;
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export interface ShopifyApiResult<T> {
  ok: boolean;
  data?: T;
  error?: ShopifyApiError;
}

export interface ShopifyTokenResponse {
  access_token: string;
  scope: string;
  expires_in?: number | null;
  refresh_token?: string | null;
  refresh_token_expires_in?: number | null;
}

export interface ShopifyShopInfo {
  id: string;
  name: string;
  myshopifyDomain: string;
  primaryDomain?: { host: string } | null;
  currencyCode: string;
  email?: string | null;
}

export interface ShopifyAccessScope {
  handle: string;
  description?: string | null;
}

export interface ShopifyWebhookSubscription {
  id: string;
  topic: string;
  callbackUrl: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface ShopifyLocation {
  id: string;
  name: string;
  isActive: boolean;
  fulfillsOnlineOrders: boolean;
  address?: {
    city?: string | null;
    provinceCode?: string | null;
    countryCode?: string | null;
  } | null;
}

export interface ShopifyPublication {
  id: string;
  name: string;
  autoPublish: boolean;
  catalogId?: string | null;
}

export interface ShopifyProductNode {
  id: string;
  title: string;
  handle: string;
  status: string;
  productType?: string | null;
  totalInventory?: number | null;
  updatedAt?: string | null;
  variants: {
    nodes: Array<{
      id: string;
      sku: string | null;
      price: string;
      inventoryQuantity?: number | null;
      inventoryItem?: { id: string } | null;
    }>;
  };
}

export interface ShopifyOrderNode {
  id: string;
  name: string;
  createdAt: string;
  displayFinancialStatus: string | null;
  displayFulfillmentStatus: string | null;
  cancelledAt: string | null;
  totalPriceSet: {
    shopMoney: { amount: string; currencyCode: string };
  };
  lineItems: {
    nodes: Array<{
      id: string;
      sku: string | null;
      title: string;
      quantity: number;
      variant?: { id: string } | null;
      originalUnitPriceSet: {
        shopMoney: { amount: string; currencyCode: string };
      };
    }>;
  };
  refunds?: Array<{
    id: string;
    refundLineItems?: {
      nodes: Array<{
        quantity: number;
        restockType?: string | null;
        lineItem?: { id?: string; sku?: string | null } | null;
      }>;
    } | null;
  }> | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function exchangeShopifyAuthorizationCode(
  shopDomain: string,
  code: string,
  fetchImpl: FetchLike = fetch
): Promise<ShopifyApiResult<ShopifyTokenResponse>> {
  const cfg = getShopifyConfig();
  if (!cfg.clientId || !cfg.clientSecret) {
    return {
      ok: false,
      error: {
        status: 503,
        code: "SHOPIFY_NOT_CONFIGURED",
        message: "SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET must be configured.",
        retryable: false,
      },
    };
  }

  try {
    const res = await fetchImpl(
      `https://${shopDomain}/admin/oauth/access_token`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          code,
          expiring: 1,
        }),
        cache: "no-store",
      }
    );

    const text = await res.text();
    const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok || typeof json.access_token !== "string") {
      return {
        ok: false,
        error: {
          status: res.status,
          code: "SHOPIFY_TOKEN_EXCHANGE_FAILED",
          message:
            (typeof json.error_description === "string"
              ? json.error_description
              : typeof json.error === "string"
                ? json.error
                : null) || `Shopify token exchange failed (HTTP ${res.status})`,
          retryable: res.status >= 500 || res.status === 429,
        },
      };
    }

    return {
      ok: true,
      data: {
        access_token: json.access_token,
        scope: typeof json.scope === "string" ? json.scope : "",
        expires_in:
          typeof json.expires_in === "number" ? json.expires_in : null,
        refresh_token:
          typeof json.refresh_token === "string" ? json.refresh_token : null,
        refresh_token_expires_in:
          typeof json.refresh_token_expires_in === "number"
            ? json.refresh_token_expires_in
            : null,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: {
        status: 0,
        code: "SHOPIFY_NETWORK_ERROR",
        message: err instanceof Error ? err.message : "Network error contacting Shopify",
        retryable: true,
      },
    };
  }
}

export async function refreshShopifyAccessToken(
  shopDomain: string,
  refreshToken: string,
  fetchImpl: FetchLike = fetch
): Promise<ShopifyApiResult<ShopifyTokenResponse>> {
  const cfg = getShopifyConfig();
  if (!cfg.clientId || !cfg.clientSecret) {
    return {
      ok: false,
      error: {
        status: 503,
        code: "SHOPIFY_NOT_CONFIGURED",
        message: "SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET must be configured.",
        retryable: false,
      },
    };
  }

  try {
    const res = await fetchImpl(
      `https://${shopDomain}/admin/oauth/access_token`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
        cache: "no-store",
      }
    );

    const text = await res.text();
    const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok || typeof json.access_token !== "string") {
      return {
        ok: false,
        error: {
          status: res.status,
          code: "SHOPIFY_TOKEN_REFRESH_FAILED",
          message:
            (typeof json.error_description === "string"
              ? json.error_description
              : typeof json.error === "string"
                ? json.error
                : null) || `Shopify token refresh failed (HTTP ${res.status})`,
          retryable: res.status >= 500 || res.status === 429,
        },
      };
    }

    return {
      ok: true,
      data: {
        access_token: json.access_token,
        scope: typeof json.scope === "string" ? json.scope : "",
        expires_in:
          typeof json.expires_in === "number" ? json.expires_in : null,
        refresh_token:
          typeof json.refresh_token === "string"
            ? json.refresh_token
            : refreshToken,
        refresh_token_expires_in:
          typeof json.refresh_token_expires_in === "number"
            ? json.refresh_token_expires_in
            : null,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: {
        status: 0,
        code: "SHOPIFY_NETWORK_ERROR",
        message: err instanceof Error ? err.message : "Network error refreshing Shopify token",
        retryable: true,
      },
    };
  }
}

/**
 * Executes a Shopify Admin GraphQL API (2026-10) request with automatic retry
 * on HTTP 429 / 5xx and GraphQL THROTTLED errors.
 */
export async function shopifyGraphql<T>(
  shopDomain: string,
  accessToken: string,
  query: string,
  variables: Record<string, unknown> = {},
  fetchImpl: FetchLike = fetch
): Promise<ShopifyApiResult<T>> {
  const endpoint = `https://${shopDomain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`;
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Shopify-Access-Token": accessToken,
        },
        body: JSON.stringify({ query, variables }),
        cache: "no-store",
      });

      if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
        const retryAfterSec = Number(res.headers.get("retry-after") || "0");
        const delayMs =
          retryAfterSec > 0 ? retryAfterSec * 1000 : 400 * Math.pow(2, attempt - 1);
        await sleep(Math.min(delayMs, 4000));
        continue;
      }

      const rawText = await res.text();
      if (!res.ok) {
        return {
          ok: false,
          error: {
            status: res.status,
            code: res.status === 401 ? "SHOPIFY_UNAUTHORIZED" : `HTTP_${res.status}`,
            message:
              res.status === 401
                ? "Shopify access token was revoked or is invalid. Reconnect your Shopify store."
                : `Shopify Admin API HTTP ${res.status}: ${rawText.slice(0, 200)}`,
            retryable: res.status === 429 || res.status >= 500,
          },
        };
      }

      const parsed = JSON.parse(rawText) as {
        data?: T;
        errors?: Array<{ message?: string; extensions?: { code?: string } }>;
      };

      const throttled = parsed.errors?.some(
        (e) => e.extensions?.code === "THROTTLED"
      );
      if (throttled && attempt < maxAttempts) {
        await sleep(600 * attempt);
        continue;
      }

      if (parsed.errors && parsed.errors.length > 0 && !parsed.data) {
        return {
          ok: false,
          error: {
            status: 400,
            code: parsed.errors[0]?.extensions?.code || "GRAPHQL_ERROR",
            message: parsed.errors.map((e) => e.message).filter(Boolean).join("; "),
            retryable: Boolean(throttled),
          },
        };
      }

      return { ok: true, data: parsed.data };
    } catch (err) {
      if (attempt < maxAttempts) {
        await sleep(350 * attempt);
        continue;
      }
      return {
        ok: false,
        error: {
          status: 0,
          code: "SHOPIFY_NETWORK_ERROR",
          message: err instanceof Error ? err.message : "Network error calling Shopify GraphQL",
          retryable: true,
        },
      };
    }
  }

  return {
    ok: false,
    error: {
      status: 503,
      code: "SHOPIFY_RETRY_EXHAUSTED",
      message: "Shopify API request failed after retries.",
      retryable: true,
    },
  };
}

export async function fetchShopifyAccessScopes(
  shopDomain: string,
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<ShopifyApiResult<ShopifyAccessScope[]>> {
  const res = await shopifyGraphql<{
    currentAppInstallation: {
      accessScopes: Array<{ handle: string; description?: string | null }>;
    };
  }>(
    shopDomain,
    accessToken,
    `query AppAccessScopes {
      currentAppInstallation {
        accessScopes {
          handle
          description
        }
      }
    }`,
    {},
    fetchImpl
  );
  if (!res.ok || !res.data?.currentAppInstallation) {
    return { ok: false, error: res.error };
  }
  return {
    ok: true,
    data: (res.data.currentAppInstallation.accessScopes ?? []).map((scope) => ({
      handle: scope.handle,
      description: scope.description ?? null,
    })),
  };
}

export async function fetchShopifyWebhookSubscriptions(
  shopDomain: string,
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<ShopifyApiResult<ShopifyWebhookSubscription[]>> {
  const res = await shopifyGraphql<{
    webhookSubscriptions: {
      nodes: Array<{
        id: string;
        topic: string;
        createdAt?: string | null;
        updatedAt?: string | null;
        endpoint:
          | { __typename?: string; callbackUrl?: string | null }
          | null;
      }>;
    };
  }>(
    shopDomain,
    accessToken,
    `query WebhookSubscriptionsList {
      webhookSubscriptions(first: 50) {
        nodes {
          id
          topic
          createdAt
          updatedAt
          endpoint {
            __typename
            ... on WebhookHttpEndpoint {
              callbackUrl
            }
          }
        }
      }
    }`,
    {},
    fetchImpl
  );
  if (!res.ok || !res.data?.webhookSubscriptions) {
    return { ok: false, error: res.error };
  }
  return {
    ok: true,
    data: res.data.webhookSubscriptions.nodes.map((node) => ({
      id: node.id,
      topic: String(node.topic ?? "").toUpperCase(),
      callbackUrl:
        typeof node.endpoint?.callbackUrl === "string"
          ? node.endpoint.callbackUrl
          : "",
      createdAt: node.createdAt ?? null,
      updatedAt: node.updatedAt ?? null,
    })),
  };
}

export async function createShopifyWebhookSubscription(
  shopDomain: string,
  accessToken: string,
  input: { topic: string; callbackUrl: string },
  fetchImpl?: FetchLike
): Promise<ShopifyApiResult<{ id: string }>> {
  const res = await shopifyGraphql<{
    webhookSubscriptionCreate: {
      webhookSubscription: { id: string } | null;
      userErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(
    shopDomain,
    accessToken,
    `mutation CreateWebhookSubscription($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
      webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
        webhookSubscription { id }
        userErrors { field message }
      }
    }`,
    {
      topic: input.topic,
      webhookSubscription: {
        callbackUrl: input.callbackUrl,
        format: "JSON",
      },
    },
    fetchImpl
  );
  if (!res.ok || !res.data?.webhookSubscriptionCreate) {
    return { ok: false, error: res.error };
  }
  const errors = res.data.webhookSubscriptionCreate.userErrors ?? [];
  const subscription = res.data.webhookSubscriptionCreate.webhookSubscription;
  if (errors.length > 0 || !subscription?.id) {
    return {
      ok: false,
      error: {
        status: 422,
        code: "SHOPIFY_WEBHOOK_CREATE_ERROR",
        message:
          errors.map((e) => e.message).join("; ") ||
          "Shopify did not return a created webhook subscription.",
        retryable: false,
      },
    };
  }
  return { ok: true, data: { id: subscription.id } };
}

export async function updateShopifyWebhookSubscription(
  shopDomain: string,
  accessToken: string,
  input: { id: string; callbackUrl: string },
  fetchImpl?: FetchLike
): Promise<ShopifyApiResult<{ id: string }>> {
  const res = await shopifyGraphql<{
    webhookSubscriptionUpdate: {
      webhookSubscription: { id: string } | null;
      userErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(
    shopDomain,
    accessToken,
    `mutation UpdateWebhookSubscription($id: ID!, $webhookSubscription: WebhookSubscriptionInput!) {
      webhookSubscriptionUpdate(id: $id, webhookSubscription: $webhookSubscription) {
        webhookSubscription { id }
        userErrors { field message }
      }
    }`,
    {
      id: input.id,
      webhookSubscription: {
        callbackUrl: input.callbackUrl,
        format: "JSON",
      },
    },
    fetchImpl
  );
  if (!res.ok || !res.data?.webhookSubscriptionUpdate) {
    return { ok: false, error: res.error };
  }
  const errors = res.data.webhookSubscriptionUpdate.userErrors ?? [];
  const subscription = res.data.webhookSubscriptionUpdate.webhookSubscription;
  if (errors.length > 0 || !subscription?.id) {
    return {
      ok: false,
      error: {
        status: 422,
        code: "SHOPIFY_WEBHOOK_UPDATE_ERROR",
        message:
          errors.map((e) => e.message).join("; ") ||
          "Shopify did not return an updated webhook subscription.",
        retryable: false,
      },
    };
  }
  return { ok: true, data: { id: subscription.id } };
}

export async function fetchShopifyShopInfo(
  shopDomain: string,
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<ShopifyApiResult<ShopifyShopInfo>> {
  const res = await shopifyGraphql<{ shop: ShopifyShopInfo }>(
    shopDomain,
    accessToken,
    `query ShopInfo {
      shop {
        id
        name
        myshopifyDomain
        primaryDomain { host }
        currencyCode
        email
      }
    }`,
    {},
    fetchImpl
  );
  if (!res.ok || !res.data?.shop) {
    return { ok: false, error: res.error };
  }
  return { ok: true, data: res.data.shop };
}

export async function fetchShopifyLocations(
  shopDomain: string,
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<ShopifyApiResult<ShopifyLocation[]>> {
  const res = await shopifyGraphql<{ locations: { nodes: ShopifyLocation[] } }>(
    shopDomain,
    accessToken,
    `query LocationsList {
      locations(first: 25) {
        nodes {
          id
          name
          isActive
          fulfillsOnlineOrders
          address {
            city
            provinceCode
            countryCode
          }
        }
      }
    }`,
    {},
    fetchImpl
  );
  if (!res.ok || !res.data?.locations) {
    return { ok: false, error: res.error };
  }
  return { ok: true, data: res.data.locations.nodes };
}

export async function fetchShopifyPublications(
  shopDomain: string,
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<ShopifyApiResult<ShopifyPublication[]>> {
  const res = await shopifyGraphql<{
    publications: {
      nodes: Array<{
        id: string;
        autoPublish: boolean;
        catalog?: {
          id?: string | null;
          title?: string | null;
          apps?: { nodes?: Array<{ title?: string | null }> } | null;
        } | null;
      }>;
    };
  }>(
    shopDomain,
    accessToken,
    `query PublicationsList {
      publications(first: 25) {
        nodes {
          id
          autoPublish
          catalog {
            id
            title
            ... on AppCatalog {
              apps(first: 1) {
                nodes {
                  title
                }
              }
            }
          }
        }
      }
    }`,
    {},
    fetchImpl
  );
  if (!res.ok || !res.data?.publications) {
    return { ok: false, error: res.error };
  }

  const publications: ShopifyPublication[] = res.data.publications.nodes.map(
    (node) => {
      const appTitle = node.catalog?.apps?.nodes?.[0]?.title?.trim() || null;
      const catalogTitle = node.catalog?.title?.trim() || null;
      return {
        id: node.id,
        name: appTitle || catalogTitle || "Sales Channel",
        autoPublish: Boolean(node.autoPublish),
        catalogId: node.catalog?.id ?? null,
      };
    }
  );

  return { ok: true, data: publications };
}

export async function publishShopifyProductToPublications(
  shopDomain: string,
  accessToken: string,
  productId: string,
  publicationIds: string[],
  fetchImpl?: FetchLike
): Promise<
  ShopifyApiResult<{
    availablePublicationsCount: number;
    resourcePublicationsCount: number;
  }>
> {
  const uniqueIds = Array.from(new Set(publicationIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return {
      ok: true,
      data: { availablePublicationsCount: 0, resourcePublicationsCount: 0 },
    };
  }

  const res = await shopifyGraphql<{
    publishablePublish: {
      publishable?: {
        availablePublicationsCount?: { count: number } | null;
        resourcePublicationsCount?: { count: number } | null;
      } | null;
      userErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(
    shopDomain,
    accessToken,
    `mutation PublishProductToCatalogs($id: ID!, $input: [PublicationInput!]!) {
      publishablePublish(id: $id, input: $input) {
        publishable {
          availablePublicationsCount { count }
          resourcePublicationsCount { count }
        }
        userErrors { field message }
      }
    }`,
    {
      id: productId,
      input: uniqueIds.map((publicationId) => ({ publicationId })),
    },
    fetchImpl
  );

  if (!res.ok || !res.data?.publishablePublish) {
    return { ok: false, error: res.error };
  }

  const errs = res.data.publishablePublish.userErrors ?? [];
  if (errs.length > 0) {
    return {
      ok: false,
      error: {
        status: 422,
        code: "SHOPIFY_PUBLISH_CATALOG_ERROR",
        message: errs.map((e) => e.message).join("; "),
        retryable: false,
      },
    };
  }

  return {
    ok: true,
    data: {
      availablePublicationsCount:
        res.data.publishablePublish.publishable?.availablePublicationsCount
          ?.count ?? uniqueIds.length,
      resourcePublicationsCount:
        res.data.publishablePublish.publishable?.resourcePublicationsCount
          ?.count ?? uniqueIds.length,
    },
  };
}

export async function fetchShopifyProducts(
  shopDomain: string,
  accessToken: string,
  first = 25,
  queryFilter?: string,
  fetchImpl?: FetchLike
): Promise<ShopifyApiResult<ShopifyProductNode[]>> {
  const res = await shopifyGraphql<{ products: { nodes: ShopifyProductNode[] } }>(
    shopDomain,
    accessToken,
    `query ShopProducts($first: Int!, $query: String) {
      products(first: $first, query: $query, sortKey: UPDATED_AT, reverse: true) {
        nodes {
          id
          title
          handle
          status
          productType
          totalInventory
          updatedAt
          variants(first: 5) {
            nodes {
              id
              sku
              price
              inventoryQuantity
              inventoryItem { id }
            }
          }
        }
      }
    }`,
    { first, query: queryFilter || null },
    fetchImpl
  );
  if (!res.ok || !res.data?.products) {
    return { ok: false, error: res.error };
  }
  return { ok: true, data: res.data.products.nodes };
}

export interface ShopifyProductMappingResult {
  productId: string;
  handle: string;
  status: string;
  variantId: string | null;
  inventoryItemId: string | null;
  sku: string | null;
  tracked: boolean;
  inventoryQuantity: number | null;
  locationIds: string[];
}

/**
 * Fetches authoritative Shopify product, variant, inventory item, and location
 * mappings for an existing Shopify product GID without mutating anything.
 */
export async function fetchShopifyProductMapping(
  shopDomain: string,
  accessToken: string,
  productId: string,
  preferredSku?: string | null,
  fetchImpl?: FetchLike
): Promise<ShopifyApiResult<ShopifyProductMappingResult | null>> {
  const res = await shopifyGraphql<{
    product: {
      id: string;
      handle: string;
      status: string;
      variants?: {
        nodes?: Array<{
          id: string;
          sku: string | null;
          inventoryQuantity?: number | null;
          inventoryItem?: {
            id: string;
            tracked: boolean;
            inventoryLevels?: {
              nodes?: Array<{
                location?: { id: string } | null;
              }>;
            } | null;
          } | null;
        }>;
      };
    } | null;
  }>(
    shopDomain,
    accessToken,
    `query InspectShopifyProductMapping($id: ID!) {
      product(id: $id) {
        id
        handle
        status
        variants(first: 25) {
          nodes {
            id
            sku
            inventoryQuantity
            inventoryItem {
              id
              tracked
              inventoryLevels(first: 10) {
                nodes {
                  location { id }
                }
              }
            }
          }
        }
      }
    }`,
    { id: productId },
    fetchImpl
  );

  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  const prod = res.data?.product;
  if (!prod) {
    return { ok: true, data: null };
  }

  const variants = prod.variants?.nodes ?? [];
  const normSku = (preferredSku || "").trim().toLowerCase();
  const matchedVariant =
    (normSku
      ? variants.find((v) => (v.sku || "").trim().toLowerCase() === normSku)
      : null) ??
    (variants.length === 1 ? variants[0] : null);

  if (!matchedVariant) {
    return {
      ok: true,
      data: {
        productId: prod.id,
        handle: prod.handle,
        status: prod.status,
        variantId: null,
        inventoryItemId: null,
        sku: null,
        tracked: false,
        inventoryQuantity: null,
        locationIds: [],
      },
    };
  }

  const locationIds = (
    matchedVariant.inventoryItem?.inventoryLevels?.nodes ?? []
  )
    .map((node) => node.location?.id)
    .filter((id): id is string => Boolean(id));

  return {
    ok: true,
    data: {
      productId: prod.id,
      handle: prod.handle,
      status: prod.status,
      variantId: matchedVariant.id,
      inventoryItemId: matchedVariant.inventoryItem?.id ?? null,
      sku: matchedVariant.sku ?? null,
      tracked: Boolean(matchedVariant.inventoryItem?.tracked),
      inventoryQuantity:
        typeof matchedVariant.inventoryQuantity === "number"
          ? matchedVariant.inventoryQuantity
          : null,
      locationIds,
    },
  };
}

/**
 * Looks up an existing Shopify product variant by exact SKU.
 * Returns a match ONLY when a single unambiguous exact-SKU variant exists.
 * Never guesses when multiple variants share a SKU or no exact match is found.
 */
export async function findShopifyProductBySku(
  shopDomain: string,
  accessToken: string,
  sku: string,
  fetchImpl?: FetchLike
): Promise<
  ShopifyApiResult<{
    match: ShopifyProductMappingResult | null;
    ambiguousCount: number;
  }>
> {
  const trimmedSku = sku.trim();
  if (!trimmedSku) {
    return { ok: true, data: { match: null, ambiguousCount: 0 } };
  }
  const escaped = trimmedSku.replace(/["\\]/g, "");
  const res = await shopifyGraphql<{
    productVariants: {
      nodes: Array<{
        id: string;
        sku: string | null;
        inventoryQuantity?: number | null;
        product?: { id: string; handle: string; status: string } | null;
        inventoryItem?: {
          id: string;
          tracked: boolean;
          inventoryLevels?: {
            nodes?: Array<{ location?: { id: string } | null }>;
          } | null;
        } | null;
      }>;
    };
  }>(
    shopDomain,
    accessToken,
    `query FindVariantByExactSku($query: String!) {
      productVariants(first: 10, query: $query) {
        nodes {
          id
          sku
          inventoryQuantity
          product { id handle status }
          inventoryItem {
            id
            tracked
            inventoryLevels(first: 10) {
              nodes {
                location { id }
              }
            }
          }
        }
      }
    }`,
    { query: `sku:"${escaped}"` },
    fetchImpl
  );

  if (!res.ok || !res.data?.productVariants) {
    return { ok: false, error: res.error };
  }

  const exactMatches = res.data.productVariants.nodes.filter(
    (node) =>
      (node.sku || "").trim().toLowerCase() === trimmedSku.toLowerCase() &&
      Boolean(node.product?.id)
  );

  if (exactMatches.length === 0) {
    return { ok: true, data: { match: null, ambiguousCount: 0 } };
  }
  if (exactMatches.length > 1) {
    return { ok: true, data: { match: null, ambiguousCount: exactMatches.length } };
  }

  const found = exactMatches[0];
  const locationIds = (found.inventoryItem?.inventoryLevels?.nodes ?? [])
    .map((n) => n.location?.id)
    .filter((id): id is string => Boolean(id));

  return {
    ok: true,
    data: {
      ambiguousCount: 1,
      match: {
        productId: found.product!.id,
        handle: found.product!.handle,
        status: found.product!.status,
        variantId: found.id,
        inventoryItemId: found.inventoryItem?.id ?? null,
        sku: found.sku ?? null,
        tracked: Boolean(found.inventoryItem?.tracked),
        inventoryQuantity:
          typeof found.inventoryQuantity === "number"
            ? found.inventoryQuantity
            : null,
        locationIds,
      },
    },
  };
}

export async function createShopifyCardProduct(
  shopDomain: string,
  accessToken: string,
  input: {
    title: string;
    descriptionHtml: string;
    seoTitle?: string;
    seoDescription?: string;
    productType: string;
    vendor: string;
    tags: string[];
    status: "ACTIVE" | "DRAFT";
    sku: string;
    price: string;
    costPerItem?: string | null;
    availableQuantity: number;
    locationId?: string | null;
    imageUrl?: string | null;
  },
  fetchImpl?: FetchLike
): Promise<
  ShopifyApiResult<{
    productId: string;
    variantId: string | null;
    inventoryItemId: string | null;
    handle: string;
    status: string;
  }>
> {
  const media =
    input.imageUrl && /^https?:\/\//i.test(input.imageUrl)
      ? [{ originalSource: input.imageUrl, mediaContentType: "IMAGE", alt: input.title }]
      : undefined;

  const createRes = await shopifyGraphql<{
    productCreate: {
      product: ShopifyProductNode | null;
      userErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(
    shopDomain,
    accessToken,
    `mutation CreateCardProduct($product: ProductCreateInput!, $media: [CreateMediaInput!]) {
      productCreate(product: $product, media: $media) {
        product {
          id
          title
          handle
          status
          variants(first: 10) {
            nodes {
              id
              sku
              price
              inventoryItem { id }
            }
          }
        }
        userErrors { field message }
      }
    }`,
    {
      product: {
        title: input.title,
        descriptionHtml: input.descriptionHtml,
        productType: input.productType,
        vendor: input.vendor,
        tags: input.tags,
        status: input.status,
        ...(input.seoTitle || input.seoDescription
          ? {
              seo: {
                title: input.seoTitle || input.title.slice(0, 70),
                description: input.seoDescription || input.title,
              },
            }
          : {}),
      },
      media,
    },
    fetchImpl
  );

  if (!createRes.ok || !createRes.data?.productCreate) {
    return { ok: false, error: createRes.error };
  }
  const createErrors = createRes.data.productCreate.userErrors ?? [];
  const product = createRes.data.productCreate.product;
  if (createErrors.length > 0 || !product) {
    return {
      ok: false,
      error: {
        status: 422,
        code: "SHOPIFY_PRODUCT_CREATE_ERROR",
        message:
          createErrors.map((e) => e.message).join("; ") ||
          "Shopify did not return a created product.",
        retryable: false,
      },
    };
  }

  const defaultVariant = product.variants.nodes[0] ?? null;
  let variantId = defaultVariant?.id ?? null;
  let inventoryItemId = defaultVariant?.inventoryItem?.id ?? null;

  // Update default variant with SKU, price, and tracked inventory. A product
  // whose variant update is rejected is not a successful publish.
  if (!variantId) {
    return {
      ok: false,
      error: {
        status: 422,
        code: "SHOPIFY_VARIANT_UPDATE_ERROR",
        message:
          "Product was created in Shopify, but it has no default variant to update.",
        retryable: false,
      },
    };
  }
  const varRes = await shopifyGraphql<{
    productVariantsBulkUpdate: {
      productVariants: Array<{
        id: string;
        sku: string | null;
        price: string;
        inventoryItem?: { id: string } | null;
      }>;
      userErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(
    shopDomain,
    accessToken,
    `mutation UpdateCardVariants($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) {
        productVariants {
          id
          sku
          price
          inventoryItem { id }
        }
        userErrors { field message }
      }
    }`,
    {
      productId: product.id,
      variants: [
        {
          id: variantId,
          price: input.price,
          inventoryItem: {
            sku: input.sku,
            tracked: true,
            ...(input.costPerItem ? { cost: input.costPerItem } : {}),
          },
        },
      ],
    },
    fetchImpl
  );

  const varPayload = varRes.data?.productVariantsBulkUpdate;
  const varErrs = varPayload?.userErrors ?? [];
  const updatedVar = varPayload?.productVariants?.[0];
  if (!varRes.ok || !varPayload || varErrs.length > 0 || !updatedVar) {
    return {
      ok: false,
      error: {
        status: varRes.error?.status ?? 422,
        code: "SHOPIFY_VARIANT_UPDATE_ERROR",
        message: `Product was created in Shopify, but its variant could not be updated: ${
          varErrs.map((e) => e.message).filter(Boolean).join("; ") ||
          varRes.error?.message ||
          "Shopify did not confirm the variant update."
        }`,
        retryable: varRes.error?.retryable ?? false,
        ...(varRes.error?.details ? { details: varRes.error.details } : {}),
      },
    };
  }
  variantId = updatedVar.id;
  inventoryItemId = updatedVar.inventoryItem?.id ?? inventoryItemId;

  // Activate & set inventory at the selected Shopify location. A product
  // without its inventory quantity is not a successful publish.
  if (inventoryItemId && input.locationId) {
    const inventoryRes = await setShopifyInventoryQuantity(
      shopDomain,
      accessToken,
      inventoryItemId,
      input.locationId,
      input.availableQuantity,
      fetchImpl
    );
    if (!inventoryRes.ok) {
      return {
        ok: false,
        error: {
          status: inventoryRes.error?.status ?? 502,
          code: inventoryRes.error?.code ?? "SHOPIFY_INVENTORY_SET_ERROR",
          message: `Product was created in Shopify, but its inventory could not be set: ${
            inventoryRes.error?.message || "Shopify did not confirm the inventory update."
          }`,
          retryable: inventoryRes.error?.retryable ?? true,
          ...(inventoryRes.error?.details
            ? { details: inventoryRes.error.details }
            : {}),
        },
      };
    }
  }

  return {
    ok: true,
    data: {
      productId: product.id,
      variantId,
      inventoryItemId,
      handle: product.handle,
      status: product.status,
    },
  };
}

export async function updateShopifyCardProduct(
  shopDomain: string,
  accessToken: string,
  input: {
    productId: string;
    variantId?: string | null;
    inventoryItemId?: string | null;
    locationId?: string | null;
    title: string;
    descriptionHtml: string;
    seoTitle?: string;
    seoDescription?: string;
    productType: string;
    vendor: string;
    tags: string[];
    status: "ACTIVE" | "DRAFT";
    sku: string;
    price: string;
    costPerItem?: string | null;
    availableQuantity: number;
    imageUrl?: string | null;
  },
  fetchImpl?: FetchLike
): Promise<
  ShopifyApiResult<{
    productId: string;
    variantId: string | null;
    inventoryItemId: string | null;
    handle: string;
    status: string;
  }>
> {
  let resolvedVariantId = input.variantId ?? null;
  let resolvedInventoryItemId = input.inventoryItemId ?? null;
  let existingMediaCount = 0;

  // Fetch current product state to resolve missing variant/inventoryItem IDs
  // and check whether card media needs to be attached.
  const inspectRes = await shopifyGraphql<{
    product: {
      id: string;
      handle: string;
      status: string;
      media?: { nodes?: Array<{ id: string }> };
      variants?: {
        nodes?: Array<{
          id: string;
          sku: string | null;
          price: string;
          inventoryItem?: { id: string; tracked: boolean } | null;
        }>;
      };
    } | null;
  }>(
    shopDomain,
    accessToken,
    `query GetProductWithVariant($id: ID!) {
      product(id: $id) {
        id
        handle
        status
        media(first: 5) {
          nodes { id }
        }
        variants(first: 5) {
          nodes {
            id
            sku
            price
            inventoryItem {
              id
              tracked
            }
          }
        }
      }
    }`,
    { id: input.productId },
    fetchImpl
  );

  if (inspectRes.ok && inspectRes.data?.product) {
    const prod = inspectRes.data.product;
    existingMediaCount = prod.media?.nodes?.length ?? 0;
    const firstVar = prod.variants?.nodes?.[0] ?? null;
    if (!resolvedVariantId && firstVar?.id) resolvedVariantId = firstVar.id;
    if (!resolvedInventoryItemId && firstVar?.inventoryItem?.id) {
      resolvedInventoryItemId = firstVar.inventoryItem.id;
    }
  }

  const shouldAttachMedia =
    existingMediaCount === 0 &&
    Boolean(input.imageUrl && /^https?:\/\//i.test(input.imageUrl));
  const media = shouldAttachMedia
    ? [
        {
          originalSource: input.imageUrl!,
          mediaContentType: "IMAGE",
          alt: input.title,
        },
      ]
    : undefined;

  const updRes = await shopifyGraphql<{
    productUpdate: {
      product: { id: string; title: string; handle: string; status: string } | null;
      userErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(
    shopDomain,
    accessToken,
    `mutation UpdateCardProductWithMedia($product: ProductUpdateInput!, $media: [CreateMediaInput!]) {
      productUpdate(product: $product, media: $media) {
        product {
          id
          title
          handle
          status
        }
        userErrors { field message }
      }
    }`,
    {
      product: {
        id: input.productId,
        title: input.title,
        descriptionHtml: input.descriptionHtml,
        productType: input.productType,
        vendor: input.vendor,
        tags: input.tags,
        status: input.status,
        ...(input.seoTitle || input.seoDescription
          ? {
              seo: {
                title: input.seoTitle || input.title.slice(0, 70),
                description: input.seoDescription || input.title,
              },
            }
          : {}),
      },
      media,
    },
    fetchImpl
  );

  if (!updRes.ok || !updRes.data?.productUpdate) {
    return { ok: false, error: updRes.error };
  }
  const errs = updRes.data.productUpdate.userErrors ?? [];
  if (errs.length > 0 || !updRes.data.productUpdate.product) {
    return {
      ok: false,
      error: {
        status: 422,
        code: "SHOPIFY_PRODUCT_UPDATE_ERROR",
        message: errs.map((e) => e.message).join("; ") || "Product update failed.",
        retryable: false,
      },
    };
  }

  if (!resolvedVariantId) {
    return {
      ok: false,
      error: {
        status: 422,
        code: "SHOPIFY_VARIANT_UPDATE_ERROR",
        message:
          "Product was updated in Shopify, but it has no variant to update.",
        retryable: false,
      },
    };
  }
  const varRes = await shopifyGraphql<{
    productVariantsBulkUpdate: {
      productVariants: Array<{ id: string; sku: string | null; price: string }>;
      userErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(
    shopDomain,
    accessToken,
    `mutation UpdateCardVariants($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) {
        productVariants { id sku price }
        userErrors { field message }
      }
    }`,
    {
      productId: input.productId,
      variants: [
        {
          id: resolvedVariantId,
          price: input.price,
          inventoryItem: {
            sku: input.sku,
            tracked: true,
            ...(input.costPerItem ? { cost: input.costPerItem } : {}),
          },
        },
      ],
    },
    fetchImpl
  );
  const varPayload = varRes.data?.productVariantsBulkUpdate;
  const varErrs = varPayload?.userErrors ?? [];
  const updatedVar = varPayload?.productVariants?.[0];
  if (!varRes.ok || !varPayload || varErrs.length > 0 || !updatedVar) {
    return {
      ok: false,
      error: {
        status: varRes.error?.status ?? 422,
        code: "SHOPIFY_VARIANT_UPDATE_ERROR",
        message: `Product was updated in Shopify, but its variant could not be updated: ${
          varErrs.map((e) => e.message).filter(Boolean).join("; ") ||
          varRes.error?.message ||
          "Shopify did not confirm the variant update."
        }`,
        retryable: varRes.error?.retryable ?? false,
        ...(varRes.error?.details ? { details: varRes.error.details } : {}),
      },
    };
  }

  if (resolvedInventoryItemId && input.locationId) {
    const inventoryRes = await setShopifyInventoryQuantity(
      shopDomain,
      accessToken,
      resolvedInventoryItemId,
      input.locationId,
      input.availableQuantity,
      fetchImpl,
      { verifyQuantity: true }
    );
    if (!inventoryRes.ok) {
      return {
        ok: false,
        error: {
          status: inventoryRes.error?.status ?? 502,
          code: inventoryRes.error?.code ?? "SHOPIFY_INVENTORY_SET_ERROR",
          message: `Product was updated in Shopify, but its inventory could not be set: ${
            inventoryRes.error?.message || "Shopify did not confirm the inventory update."
          }`,
          retryable: inventoryRes.error?.retryable ?? true,
          ...(inventoryRes.error?.details
            ? { details: inventoryRes.error.details }
            : {}),
        },
      };
    }
  }

  return {
    ok: true,
    data: {
      productId: updRes.data.productUpdate.product.id,
      variantId: resolvedVariantId,
      inventoryItemId: resolvedInventoryItemId,
      handle: updRes.data.productUpdate.product.handle,
      status: updRes.data.productUpdate.product.status,
    },
  };
}

/**
 * Price-only update for an existing Shopify product variant.
 * Never creates products, changes inventory quantities, or rewrites content.
 */
export async function updateShopifyVariantPrice(
  shopDomain: string,
  accessToken: string,
  input: { productId: string; variantId: string; price: number; currency?: string },
  fetchImpl?: FetchLike
): Promise<ShopifyApiResult<{ productId: string; variantId: string; price: string }>> {
  const price = Number(input.price);
  if (!Number.isFinite(price) || price <= 0) {
    return {
      ok: false,
      error: {
        status: 400,
        code: "INVALID_PRICE",
        message: "Price must be a positive number.",
        retryable: false,
      },
    };
  }
  if (!input.productId || !input.variantId) {
    return {
      ok: false,
      error: {
        status: 400,
        code: "MISSING_SHOPIFY_IDS",
        message: "Shopify product and variant IDs are required to update an existing listing price.",
        retryable: false,
      },
    };
  }

  const priceString = price.toFixed(2);
  const res = await shopifyGraphql<{
    productVariantsBulkUpdate: {
      productVariants: Array<{ id: string; price: string }>;
      userErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(
    shopDomain,
    accessToken,
    `mutation UpdateVariantPrice($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) {
        productVariants { id price }
        userErrors { field message }
      }
    }`,
    {
      productId: input.productId,
      variants: [{ id: input.variantId, price: priceString }],
    },
    fetchImpl
  );

  if (!res.ok || !res.data?.productVariantsBulkUpdate) {
    return { ok: false, error: res.error };
  }
  const errs = res.data.productVariantsBulkUpdate.userErrors ?? [];
  const updated = res.data.productVariantsBulkUpdate.productVariants?.[0];
  if (errs.length > 0 || !updated) {
    return {
      ok: false,
      error: {
        status: 422,
        code: "SHOPIFY_PRICE_UPDATE_ERROR",
        message:
          errs.map((e) => e.message).join("; ") ||
          "Shopify did not confirm the variant price update.",
        retryable: false,
      },
    };
  }

  return {
    ok: true,
    data: { productId: input.productId, variantId: updated.id, price: updated.price },
  };
}

/**
 * Archives a Shopify product so it is no longer purchasable while preserving
 * the product record, orders, and analytics. Never hard-deletes a product.
 */
export async function archiveShopifyProduct(
  shopDomain: string,
  accessToken: string,
  productId: string,
  fetchImpl?: FetchLike
): Promise<ShopifyApiResult<{ productId: string; status: string }>> {
  const res = await shopifyGraphql<{
    productUpdate: {
      product: { id: string; status: string } | null;
      userErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(
    shopDomain,
    accessToken,
    `mutation ArchiveCardProduct($product: ProductUpdateInput!) {
      productUpdate(product: $product) {
        product { id status }
        userErrors { field message }
      }
    }`,
    {
      product: {
        id: productId,
        status: "ARCHIVED",
      },
    },
    fetchImpl
  );

  if (!res.ok || !res.data?.productUpdate) {
    return { ok: false, error: res.error };
  }
  const errs = res.data.productUpdate.userErrors ?? [];
  if (errs.length > 0 || !res.data.productUpdate.product) {
    return {
      ok: false,
      error: {
        status: 422,
        code: "SHOPIFY_PRODUCT_ARCHIVE_ERROR",
        message:
          errs.map((e) => e.message).join("; ") ||
          "Shopify did not confirm the product archive.",
        retryable: false,
      },
    };
  }
  return {
    ok: true,
    data: {
      productId: res.data.productUpdate.product.id,
      status: res.data.productUpdate.product.status,
    },
  };
}

interface ShopifyInventoryLevelNode {
  id: string;
  location?: { id?: string | null } | null;
  quantities?: Array<{ name: string; quantity: number | null }> | null;
}

interface ShopifyInventoryItemState {
  id: string;
  tracked: boolean;
  inventoryLevels?: { nodes?: ShopifyInventoryLevelNode[] | null } | null;
}

interface ShopifyInventoryState {
  exists: boolean;
  tracked: boolean;
  levelExists: boolean;
  available: number | null;
}

async function readShopifyInventoryState(
  shopDomain: string,
  accessToken: string,
  inventoryItemId: string,
  locationId: string,
  fetchImpl?: FetchLike
): Promise<ShopifyApiResult<ShopifyInventoryState>> {
  const res = await shopifyGraphql<{
    inventoryItem: ShopifyInventoryItemState | null;
  }>(
    shopDomain,
    accessToken,
    `query InventoryItemState($id: ID!) {
      inventoryItem(id: $id) {
        id
        tracked
        inventoryLevels(first: 10) {
          nodes {
            id
            location { id }
            quantities(names: ["available"]) {
              name
              quantity
            }
          }
        }
      }
    }`,
    { id: inventoryItemId },
    fetchImpl
  );
  if (!res.ok) {
    return {
      ok: false,
      error: res.error ?? {
        status: 502,
        code: "SHOPIFY_INVENTORY_READ_ERROR",
        message: "Shopify did not return the current inventory quantity.",
        retryable: true,
      },
    };
  }
  const item = res.data?.inventoryItem ?? null;
  if (!item) {
    return {
      ok: true,
      data: { exists: false, tracked: false, levelExists: false, available: null },
    };
  }
  const levels = item.inventoryLevels?.nodes ?? [];
  const level = levels.find((node) => node.location?.id === locationId) ?? null;
  const availableEntry = level?.quantities?.find((entry) => entry.name === "available");
  return {
    ok: true,
    data: {
      exists: true,
      tracked: Boolean(item.tracked),
      levelExists: Boolean(level),
      available: level
        ? Math.max(0, Math.floor(Number(availableEntry?.quantity ?? 0) || 0))
        : null,
    },
  };
}

function inventoryConflictError(params: {
  targetQuantity: number;
  expectedQuantity: number | null;
  observedQuantity: number | null;
  baselineQuantity?: number | null;
  message: string;
}): ShopifyApiError {
  return {
    status: 409,
    code: "SHOPIFY_INVENTORY_CONFLICT",
    message: params.message,
    retryable: false,
    details: {
      targetQuantity: params.targetQuantity,
      expectedQuantity: params.expectedQuantity,
      observedQuantity: params.observedQuantity,
      baselineQuantity: params.baselineQuantity ?? null,
    },
  };
}

/**
 * Sets the available quantity for one Shopify inventory item at one location.
 *
 * Uses the Admin API compare-and-swap contract that remains valid in 2026-07:
 * - reads the current Shopify quantity first and skips the mutation when the
 *   quantity already matches (no unnecessary updates)
 * - passes that current quantity as `changeFromQuantity` on every quantity item
 *   (never `ignoreCompareQuantity` or `compareQuantity`, which are removed in
 *   2026-07)
 * - passes a stable `@idempotent` key so retries cannot apply the update twice
 * - reads the item state before enabling tracking or activating the location
 * - never retries a stale compare-and-swap with a blind overwrite; returns a
 *   SHOPIFY_INVENTORY_CONFLICT error instead so callers can flag it
 * - when `options.expectedQuantity` (the last quantity DeckLedger pushed) is
 *   supplied and Shopify holds a different value, returns a conflict instead
 *   of overwriting an unexpected external stock change
 */
export async function setShopifyInventoryQuantity(
  shopDomain: string,
  accessToken: string,
  inventoryItemId: string,
  locationId: string,
  quantity: number,
  fetchImpl?: FetchLike,
  options?: {
    idempotencyKey?: string;
    expectedQuantity?: number | null;
    verifyQuantity?: boolean;
  }
): Promise<
  ShopifyApiResult<{
    updated: boolean;
    skipped?: boolean;
    previousQuantity?: number | null;
    quantity?: number;
  }>
> {
  const safeQty = Math.max(0, Math.floor(quantity));
  const idempotencyKey = options?.idempotencyKey?.trim() || crypto.randomUUID();
  const expectedBaseline =
    typeof options?.expectedQuantity === "number" &&
    Number.isFinite(options.expectedQuantity)
      ? Math.max(0, Math.floor(options.expectedQuantity))
      : null;

  const initial = await readShopifyInventoryState(
    shopDomain,
    accessToken,
    inventoryItemId,
    locationId,
    fetchImpl
  );
  if (!initial.ok || !initial.data) {
    return { ok: false, error: initial.error };
  }
  if (!initial.data.exists) {
    return {
      ok: false,
      error: {
        status: 404,
        code: "SHOPIFY_INVENTORY_ITEM_NOT_FOUND",
        message: "Shopify inventory item was not found for this listing.",
        retryable: false,
      },
    };
  }

  // 1. Enable tracking only when Shopify reports it off.
  if (!initial.data.tracked) {
    const trackRes = await shopifyGraphql<{
      inventoryItemUpdate: {
        inventoryItem: { id: string; tracked: boolean } | null;
        userErrors: Array<{ field?: string[]; message: string }>;
      };
    }>(
      shopDomain,
      accessToken,
      `mutation EnableInventoryTracking($id: ID!, $input: InventoryItemInput!) {
        inventoryItemUpdate(id: $id, input: $input) {
          inventoryItem { id tracked }
          userErrors { field message }
        }
      }`,
      { id: inventoryItemId, input: { tracked: true } },
      fetchImpl
    );
    const trackErrs = trackRes.data?.inventoryItemUpdate?.userErrors ?? [];
    if (!trackRes.ok || !trackRes.data?.inventoryItemUpdate || trackErrs.length > 0) {
      return {
        ok: false,
        error: {
          status: 422,
          code: "SHOPIFY_INVENTORY_TRACKING_ERROR",
          message:
            trackErrs.map((e) => e.message).join("; ") ||
            trackRes.error?.message ||
            "Shopify did not enable inventory tracking.",
          retryable: false,
        },
      };
    }
  }

  let state = initial.data;

  // 2. Activate the item at the location only when no level exists yet.
  // The inventoryActivate mutation requires an idempotency key and
  // preserves existing quantities when `available` is omitted.
  if (!state.levelExists) {
    const actRes = await shopifyGraphql<{
      inventoryActivate: {
        inventoryLevel: { id: string } | null;
        userErrors: Array<{ field?: string[]; message: string }>;
      };
    }>(
      shopDomain,
      accessToken,
      `mutation ActivateInventoryAtLocation($inventoryItemId: ID!, $locationId: ID!, $idempotencyKey: String!) {
        inventoryActivate(inventoryItemId: $inventoryItemId, locationId: $locationId) @idempotent(key: $idempotencyKey) {
          inventoryLevel { id }
          userErrors { field message }
        }
      }`,
      {
        inventoryItemId,
        locationId,
        idempotencyKey: `${idempotencyKey}:activate`,
      },
      fetchImpl
    );
    const actErrs = actRes.data?.inventoryActivate?.userErrors ?? [];
    if (!actRes.ok || !actRes.data?.inventoryActivate || actErrs.length > 0) {
      return {
        ok: false,
        error: {
          status: 422,
          code: "SHOPIFY_INVENTORY_ACTIVATE_ERROR",
          message:
            actErrs.map((e) => e.message).join("; ") ||
            actRes.error?.message ||
            "Shopify did not activate the inventory item at this location.",
          retryable: false,
        },
      };
    }
    const reread = await readShopifyInventoryState(
      shopDomain,
      accessToken,
      inventoryItemId,
      locationId,
      fetchImpl
    );
    if (!reread.ok || !reread.data) {
      return { ok: false, error: reread.error };
    }
    state = reread.data;
    if (!state.levelExists || state.available === null) {
      return {
        ok: false,
        error: {
          status: 422,
          code: "SHOPIFY_INVENTORY_LEVEL_MISSING",
          message: "Shopify did not return an inventory level after activation.",
          retryable: true,
        },
      };
    }
  }

  const currentQty = state.available ?? 0;
  if (currentQty === safeQty) {
    return {
      ok: true,
      data: {
        updated: false,
        skipped: true,
        previousQuantity: currentQty,
        quantity: safeQty,
      },
    };
  }

  // Never overwrite a quantity that differs from the last value DeckLedger
  // pushed to Shopify. The next sync reads fresh data, and a real external
  // change stays visible as an open conflict until resolved.
  if (expectedBaseline !== null && currentQty !== expectedBaseline) {
    return {
      ok: false,
      error: inventoryConflictError({
        targetQuantity: safeQty,
        expectedQuantity: currentQty,
        observedQuantity: currentQty,
        baselineQuantity: expectedBaseline,
        message: `Shopify quantity changed outside DeckLedger (last synced ${expectedBaseline}, found ${currentQty}). DeckLedger did not overwrite it.`,
      }),
    };
  }

  // 3. Set the exact available quantity with compare-and-swap protection and
  // an idempotency key so retries cannot apply the same adjustment twice.
  const setRes = await shopifyGraphql<{
    inventorySetQuantities: {
      inventoryAdjustmentGroup: { createdAt: string; reason: string } | null;
      userErrors: Array<{ field?: string[]; message: string; code?: string | null }>;
    };
  }>(
    shopDomain,
    accessToken,
    `mutation SetCardInventory($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) {
      inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
        inventoryAdjustmentGroup {
          createdAt
          reason
        }
        userErrors { field message code }
      }
    }`,
    {
      input: {
        name: "available",
        reason: "correction",
        quantities: [
          {
            inventoryItemId,
            locationId,
            quantity: safeQty,
            changeFromQuantity: currentQty,
          },
        ],
      },
      idempotencyKey,
    },
    fetchImpl
  );

  if (!setRes.ok || !setRes.data?.inventorySetQuantities) {
    return {
      ok: false,
      error: setRes.error ?? {
        status: 502,
        code: "SHOPIFY_INVENTORY_SET_ERROR",
        message: "Shopify did not confirm the inventory update.",
        retryable: true,
      },
    };
  }
  const errs = setRes.data.inventorySetQuantities.userErrors ?? [];
  if (errs.length > 0) {
    const stale = errs.some(
      (e) =>
        e.code === "CHANGE_FROM_QUANTITY_STALE" ||
        /change.?from.?quantity|stale/i.test(e.message ?? "")
    );
    if (stale) {
      const reread = await readShopifyInventoryState(
        shopDomain,
        accessToken,
        inventoryItemId,
        locationId,
        fetchImpl
      );
      const observed =
        reread.ok && reread.data?.levelExists ? reread.data.available : null;
      if (observed === safeQty) {
        return {
          ok: true,
          data: {
            updated: false,
            skipped: true,
            previousQuantity: currentQty,
            quantity: safeQty,
          },
        };
      }
      return {
        ok: false,
        error: inventoryConflictError({
          targetQuantity: safeQty,
          expectedQuantity: currentQty,
          observedQuantity: observed,
          message: `Shopify inventory changed during sync (expected ${currentQty}, found ${observed ?? "unknown"}). DeckLedger did not overwrite it.`,
        }),
      };
    }
    const retryable = errs.some(
      (e) => e.code === "IDEMPOTENCY_CONCURRENT_REQUEST"
    );
    return {
      ok: false,
      error: {
        status: 422,
        code: "SHOPIFY_INVENTORY_SET_ERROR",
        message: errs.map((e) => e.message).join("; "),
        retryable,
      },
    };
  }

  if (options?.verifyQuantity) {
    const verify = await readShopifyInventoryState(
      shopDomain,
      accessToken,
      inventoryItemId,
      locationId,
      fetchImpl
    );
    const observed =
      verify.ok && verify.data?.levelExists ? verify.data.available : null;
    if (!verify.ok || !verify.data || !verify.data.exists || observed !== safeQty) {
      return {
        ok: false,
        error: {
          status: 502,
          code: "SHOPIFY_INVENTORY_VERIFY_ERROR",
          message: `Shopify did not confirm the requested quantity of ${safeQty} (remote shows ${observed ?? "unknown"}). DeckLedger did not save the local quantity.`,
          retryable: true,
          ...(verify.error?.details ? { details: verify.error.details } : {}),
        },
      };
    }
  }

  return {
    ok: true,
    data: {
      updated: true,
      skipped: false,
      previousQuantity: currentQty,
      quantity: safeQty,
    },
  };
}

export interface ShopifyOrderPageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

export async function fetchShopifyOrders(
  shopDomain: string,
  accessToken: string,
  first = 30,
  queryFilter?: string,
  fetchImpl?: FetchLike,
  options?: { after?: string | null; maxPages?: number }
): Promise<
  ShopifyApiResult<ShopifyOrderNode[]> & {
    pageInfo?: ShopifyOrderPageInfo;
    pages?: number;
  }
> {
  const pageSize = Math.min(250, Math.max(1, Math.floor(first)));
  const maxPages = Math.max(1, Math.min(50, Math.floor(options?.maxPages ?? 25)));
  const orders: ShopifyOrderNode[] = [];
  const seen = new Set<string>();
  let cursor: string | null = options?.after ?? null;
  let lastPageInfo: ShopifyOrderPageInfo = { hasNextPage: false, endCursor: null };
  let pages = 0;

  while (pages < maxPages) {
    const res = await shopifyGraphql<{
      orders: {
        nodes: ShopifyOrderNode[];
        pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
      };
    }>(
      shopDomain,
      accessToken,
      `query RecentOrders($first: Int!, $after: String, $query: String) {
        orders(first: $first, after: $after, query: $query, sortKey: UPDATED_AT, reverse: true) {
          nodes {
            id
            name
            createdAt
            displayFinancialStatus
            displayFulfillmentStatus
            cancelledAt
            totalPriceSet {
              shopMoney { amount currencyCode }
            }
            lineItems(first: 50) {
              nodes {
                id
                sku
                title
                quantity
                variant { id }
                originalUnitPriceSet {
                  shopMoney { amount currencyCode }
                }
              }
            }
            refunds(first: 20) {
              id
              refundLineItems(first: 50) {
                nodes {
                  quantity
                  restockType
                  lineItem { id sku }
                }
              }
            }
          }
          pageInfo {
            hasNextPage
            endCursor
          }
        }
      }`,
      { first: pageSize, after: cursor, query: queryFilter || null },
      fetchImpl
    );
    if (!res.ok || !res.data?.orders) {
      return { ok: false, error: res.error };
    }

    pages += 1;
    for (const node of res.data.orders.nodes ?? []) {
      const key = node.id || `page-${pages}-${orders.length}`;
      if (seen.has(key)) continue;
      seen.add(key);
      orders.push(node);
    }

    const rawPageInfo = res.data.orders.pageInfo;
    lastPageInfo = {
      hasNextPage: Boolean(rawPageInfo?.hasNextPage),
      endCursor: rawPageInfo?.endCursor ?? null,
    };
    if (!lastPageInfo.hasNextPage || !lastPageInfo.endCursor) {
      return { ok: true, data: orders, pageInfo: lastPageInfo, pages };
    }
    cursor = lastPageInfo.endCursor;
  }

  return {
    ok: false,
    error: {
      status: 0,
      code: "SHOPIFY_ORDER_PAGE_LIMIT",
      message: `Shopify order pagination exceeded the ${maxPages}-page safety limit. Narrow the sync window or retry before more orders accumulate.`,
      retryable: true,
    },
  };
}
