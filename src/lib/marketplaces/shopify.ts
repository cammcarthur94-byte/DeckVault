import { createHmac, timingSafeEqual } from "crypto";
import {
  renderMarketplaceListingTemplate,
  type CustomListingTemplateOverrides,
} from "@/lib/marketplaces/listing-templates";

export const SHOPIFY_API_VERSION = "2026-10";

/**
 * Official approved Shopify Admin API scopes required for DeckLedger:
 * - Products & variants publishing/updating
 * - Sales channel & catalog publishing (Online Store, Shop, Markets)
 * - Inventory & fulfillment locations synchronization
 * - Order retrieval & fulfillment tracking
 */
export const SHOPIFY_OAUTH_SCOPES_LIST = [
  "read_products",
  "write_products",
  "read_publications",
  "write_publications",
  "read_inventory",
  "write_inventory",
  "read_locations",
  "read_orders",
  "read_fulfillments",
  "write_fulfillments",
  "read_merchant_managed_fulfillment_orders",
  "write_merchant_managed_fulfillment_orders",
  "read_assigned_fulfillment_orders",
  "write_assigned_fulfillment_orders",
  "read_third_party_fulfillment_orders",
  "write_third_party_fulfillment_orders",
] as const;

export const SHOPIFY_OAUTH_SCOPES = SHOPIFY_OAUTH_SCOPES_LIST.join(",");

export interface ShopifyRequiredWebhookTopic {
  restTopic: string;
  graphqlTopic: string;
  label: string;
}

/**
 * Required Shopify webhook subscriptions for DeckLedger order, refund, and
 * uninstall handling. GraphQL topic names are used for Admin API registration.
 * The mandatory privacy webhooks are app-config managed and are listed
 * separately below because Shopify does not allow creating them through the
 * Admin API.
 */
export const SHOPIFY_REQUIRED_WEBHOOK_TOPICS: readonly ShopifyRequiredWebhookTopic[] = [
  { restTopic: "orders/create", graphqlTopic: "ORDERS_CREATE", label: "Order created" },
  { restTopic: "orders/paid", graphqlTopic: "ORDERS_PAID", label: "Order paid" },
  { restTopic: "orders/updated", graphqlTopic: "ORDERS_UPDATED", label: "Order updated" },
  { restTopic: "orders/cancelled", graphqlTopic: "ORDERS_CANCELLED", label: "Order cancelled" },
  { restTopic: "refunds/create", graphqlTopic: "REFUNDS_CREATE", label: "Refund created" },
  { restTopic: "app/uninstalled", graphqlTopic: "APP_UNINSTALLED", label: "App uninstalled" },
] as const;

/**
 * Mandatory Shopify privacy webhooks (Protected Customer Data compliance).
 * These must be configured in the Shopify app configuration or Partner
 * Dashboard. Shopify rejects Admin API subscriptions for these topics.
 */
export const SHOPIFY_COMPLIANCE_WEBHOOK_TOPICS: readonly ShopifyRequiredWebhookTopic[] = [
  {
    restTopic: "customers/data_request",
    graphqlTopic: "CUSTOMERS_DATA_REQUEST",
    label: "Customer data request",
  },
  {
    restTopic: "customers/redact",
    graphqlTopic: "CUSTOMERS_REDACT",
    label: "Customer redact",
  },
  {
    restTopic: "shop/redact",
    graphqlTopic: "SHOP_REDACT",
    label: "Shop redact",
  },
] as const;

export const SHOPIFY_PRIVACY_WEBHOOK_TOPICS = new Set<string>(
  SHOPIFY_COMPLIANCE_WEBHOOK_TOPICS.map((topic) => topic.restTopic)
);

export function parseShopifyScopes(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[,\s]+/)
        .map((scope) => scope.trim())
        .filter(Boolean)
    )
  );
}

/**
 * Shopify write scopes include the matching read access. For example,
 * write_products grants read_products. This keeps scope verification accurate
 * when Shopify returns only the expanded write handles.
 */
export function satisfiesShopifyScope(
  grantedScopes: readonly string[],
  requiredScope: string
): boolean {
  if (grantedScopes.includes(requiredScope)) return true;
  if (requiredScope.startsWith("read_")) {
    return grantedScopes.includes(`write_${requiredScope.slice("read_".length)}`);
  }
  return false;
}

export function getMissingShopifyScopes(
  grantedScopes: readonly string[],
  requiredScopes: readonly string[] = SHOPIFY_OAUTH_SCOPES_LIST
): string[] {
  return requiredScopes.filter(
    (scope) => !satisfiesShopifyScope(grantedScopes, scope)
  );
}

export interface ShopifyWebhookSubscriptionLike {
  id: string;
  topic: string;
  callbackUrl: string;
}

export interface ShopifyWebhookRegistrationStatus {
  callbackUrl: string;
  requiredTopics: string[];
  registeredTopics: string[];
  missingTopics: string[];
  mismatchedTopics: Array<{
    topic: string;
    subscriptionId: string;
    callbackUrl: string;
  }>;
  healthy: boolean;
}

function normalizeCallbackUrl(value: string): string {
  return value.trim().replace(/\/+$/, "").toLowerCase();
}

/**
 * Compares live Shopify webhook subscriptions against the required topics and
 * the exact DeckLedger callback URL. Never treats a shop domain as proof.
 */
export function evaluateShopifyWebhookRegistrations(
  subscriptions: readonly ShopifyWebhookSubscriptionLike[],
  callbackUrl: string
): ShopifyWebhookRegistrationStatus {
  const expectedUrl = normalizeCallbackUrl(callbackUrl);
  const registeredTopics: string[] = [];
  const missingTopics: string[] = [];
  const mismatchedTopics: ShopifyWebhookRegistrationStatus["mismatchedTopics"] = [];

  const byTopic = new Map(
    subscriptions.map((subscription) => [
      subscription.topic.toUpperCase(),
      subscription,
    ])
  );

  for (const required of SHOPIFY_REQUIRED_WEBHOOK_TOPICS) {
    const found = byTopic.get(required.graphqlTopic);
    if (!found) {
      missingTopics.push(required.restTopic);
      continue;
    }
    if (normalizeCallbackUrl(found.callbackUrl) !== expectedUrl) {
      mismatchedTopics.push({
        topic: required.restTopic,
        subscriptionId: found.id,
        callbackUrl: found.callbackUrl,
      });
      continue;
    }
    registeredTopics.push(required.restTopic);
  }

  return {
    callbackUrl,
    requiredTopics: SHOPIFY_REQUIRED_WEBHOOK_TOPICS.map((topic) => topic.restTopic),
    registeredTopics,
    missingTopics,
    mismatchedTopics,
    healthy:
      missingTopics.length === 0 && mismatchedTopics.length === 0,
  };
}

export interface ShopifyConfig {
  clientId: string | null;
  clientSecret: string | null;
  appUrl: string;
  redirectUri: string;
  webhookUrl: string;
  privacyPolicyUrl: string;
  termsOfServiceUrl: string;
  apiVersion: string;
  isConfigured: boolean;
}

export function getShopifyConfig(): ShopifyConfig {
  const clientId = process.env.SHOPIFY_CLIENT_ID?.trim() || null;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET?.trim() || null;
  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000"
  ).replace(/\/+$/, "");

  return {
    clientId,
    clientSecret,
    appUrl,
    redirectUri: `${appUrl}/api/marketplaces/shopify/oauth/callback`,
    webhookUrl: `${appUrl}/api/marketplaces/shopify/webhooks`,
    privacyPolicyUrl: `${appUrl}/privacy`,
    termsOfServiceUrl: `${appUrl}/terms`,
    apiVersion: SHOPIFY_API_VERSION,
    isConfigured: Boolean(clientId && clientSecret),
  };
}

/**
 * Validates and normalizes a Shopify store domain to `<shop>.myshopify.com`.
 * Rejects arbitrary hostnames, paths, or credentials to prevent SSRF/open redirects.
 */
export function normalizeShopifyDomain(input: string | null | undefined): string | null {
  if (!input) return null;
  let raw = input.trim().toLowerCase();
  raw = raw.replace(/^https?:\/\//, "");
  raw = raw.split("/")[0] ?? "";
  raw = raw.split("?")[0] ?? "";
  raw = raw.replace(/\.+$/, "");

  if (!raw) return null;
  // Allow short shop handle (e.g. "my-card-shop" -> "my-card-shop.myshopify.com")
  if (!raw.includes(".")) {
    raw = `${raw}.myshopify.com`;
  }

  if (!/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]?\.myshopify\.com$/.test(raw)) {
    return null;
  }
  return raw;
}

/**
 * Verifies the Shopify OAuth callback `hmac` query parameter using HMAC-SHA256.
 * Per Shopify docs: sort all query params except `hmac` and `signature`, join as `k=v&...`.
 */
export function verifyShopifyOAuthHmac(
  searchParams: URLSearchParams,
  clientSecret: string
): boolean {
  const receivedHmac = searchParams.get("hmac");
  if (!receivedHmac || !clientSecret) return false;

  // Shopify signs percent-encoded query values (for example, the base64
  // `host` parameter ends in `%3D`, and spaces use `%20`). Rebuild the signed
  // message from the encoded parameters, not the decoded values.
  const signedParams = new URLSearchParams(searchParams);
  signedParams.delete("hmac");
  signedParams.delete("signature");
  signedParams.sort();
  const message = signedParams.toString().replaceAll("+", "%20");
  const expectedHex = createHmac("sha256", clientSecret)
    .update(message, "utf8")
    .digest("hex");

  const expectedBuf = Buffer.from(expectedHex, "utf8");
  const receivedBuf = Buffer.from(receivedHmac.toLowerCase(), "utf8");
  if (expectedBuf.length !== receivedBuf.length) return false;
  return timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Verifies Shopify webhook `X-Shopify-Hmac-Sha256` header (base64 HMAC-SHA256 of raw body).
 */
export function verifyShopifyWebhookHmac(
  rawBody: string,
  hmacHeader: string | null,
  clientSecret: string
): boolean {
  if (!hmacHeader || !clientSecret) return false;
  const expectedBase64 = createHmac("sha256", clientSecret)
    .update(rawBody, "utf8")
    .digest("base64");

  const expectedBuf = Buffer.from(expectedBase64, "utf8");
  const receivedBuf = Buffer.from(hmacHeader.trim(), "utf8");
  if (expectedBuf.length !== receivedBuf.length) return false;
  return timingSafeEqual(expectedBuf, receivedBuf);
}

export interface DeckLedgerCardForShopify {
  id: string;
  sku: string;
  card_name: string;
  game_slug: string;
  set_name: string | null;
  set_code?: string | null;
  card_number: string | null;
  rarity: string | null;
  finish: string | null;
  printing?: string | null;
  edition?: string | null;
  language: string;
  condition: string;
  quantity: number;
  reserved_quantity: number;
  acquisition_cost?: number | null;
  listing_price: number | null;
  estimated_market_value: number | null;
  currency: string;
  image_url?: string | null;
}

export interface ShopifyCardProductPayload {
  title: string;
  descriptionHtml: string;
  seoTitle: string;
  seoDescription: string;
  productType: string;
  vendor: string;
  tags: string[];
  sku: string;
  price: string;
  costPerItem: string | null;
  availableQuantity: number;
  imageUrl: string | null;
}

/**
 * Maps a DeckLedger inventory record to a structured Shopify product payload
 * using the shared marketplace listing template engine.
 */
export function buildShopifyCardProductPayload(
  item: DeckLedgerCardForShopify,
  overridePrice?: number | null,
  templateOverrides?: CustomListingTemplateOverrides | null
): ShopifyCardProductPayload {
  const rendered = renderMarketplaceListingTemplate(
    item,
    "shopify",
    templateOverrides
  );

  const resolvedPrice =
    overridePrice !== undefined && overridePrice !== null
      ? overridePrice
      : item.listing_price !== null
        ? Number(item.listing_price)
        : item.estimated_market_value !== null
          ? Number(item.estimated_market_value)
          : 0;

  const availableQuantity = Math.max(
    0,
    Number(item.quantity ?? 0) - Number(item.reserved_quantity ?? 0)
  );

  const costPerItem =
    item.acquisition_cost !== null &&
    item.acquisition_cost !== undefined &&
    !Number.isNaN(Number(item.acquisition_cost))
      ? Math.max(0, Number(item.acquisition_cost)).toFixed(2)
      : null;

  return {
    title: rendered.title,
    descriptionHtml: rendered.descriptionHtml,
    seoTitle: rendered.seoTitle,
    seoDescription: rendered.seoDescription,
    productType: rendered.productType,
    vendor: rendered.vendor,
    tags: rendered.tags,
    sku: item.sku,
    price: Math.max(0, resolvedPrice).toFixed(2),
    costPerItem,
    availableQuantity,
    imageUrl: item.image_url ?? null,
  };
}
