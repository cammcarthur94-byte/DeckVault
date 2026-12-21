import { createHmac, timingSafeEqual } from "crypto";
import {
  renderMarketplaceListingTemplate,
  type CustomListingTemplateOverrides,
} from "@/lib/marketplaces/listing-templates";

export const SHOPIFY_API_VERSION = "2026-04";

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
  "write_fulfillments",
] as const;

export const SHOPIFY_OAUTH_SCOPES = SHOPIFY_OAUTH_SCOPES_LIST.join(",");

export interface ShopifyConfig {
  clientId: string | null;
  clientSecret: string | null;
  appUrl: string;
  redirectUri: string;
  webhookUrl: string;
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

  const pairs: string[] = [];
  const keys = Array.from(new Set(Array.from(searchParams.keys())))
    .filter((k) => k !== "hmac" && k !== "signature")
    .sort();

  for (const key of keys) {
    const val = searchParams.get(key) ?? "";
    pairs.push(`${key}=${val}`);
  }

  const message = pairs.join("&");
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
