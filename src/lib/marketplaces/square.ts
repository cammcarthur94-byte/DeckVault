import {
  renderMarketplaceListingTemplate,
  type CustomListingTemplateOverrides,
} from "@/lib/marketplaces/listing-templates";

export const SQUARE_API_VERSION = "2025-01-23";

/**
 * Official Square OAuth 2.0 scopes for DeckLedger:
 * - MERCHANT_PROFILE_READ: identify merchant name, country, currency, and locations
 * - ITEMS_READ / ITEMS_WRITE: publish and update TCG singles in the Square Item Library
 * - INVENTORY_READ / INVENTORY_WRITE: sync centralized stock counts per location
 * - ORDERS_READ: import Square POS & online orders and deduct stock
 */
export const SQUARE_OAUTH_SCOPES_LIST = [
  "MERCHANT_PROFILE_READ",
  "ITEMS_READ",
  "ITEMS_WRITE",
  "INVENTORY_READ",
  "INVENTORY_WRITE",
  "ORDERS_READ",
] as const;

export const SQUARE_OAUTH_SCOPES = SQUARE_OAUTH_SCOPES_LIST.join(" ");

export interface SquareConfig {
  appId: string | null;
  appSecret: string | null;
  environment: "sandbox" | "production";
  authBaseUrl: string;
  apiBaseUrl: string;
  appUrl: string;
  redirectUri: string;
  apiVersion: string;
  isConfigured: boolean;
}

export function getSquareConfig(): SquareConfig {
  const appId =
    process.env.SQUARE_APP_ID?.trim() ||
    process.env.SQUARE_APPLICATION_ID?.trim() ||
    null;
  const appSecret =
    process.env.SQUARE_APP_SECRET?.trim() ||
    process.env.SQUARE_APPLICATION_SECRET?.trim() ||
    null;
  const envRaw = (process.env.SQUARE_ENV || "").trim().toLowerCase();
  const environment: "sandbox" | "production" =
    envRaw === "production"
      ? "production"
      : envRaw === "sandbox"
        ? "sandbox"
        : appId?.startsWith("sandbox-")
          ? "sandbox"
          : "production";

  const baseHost =
    environment === "production"
      ? "https://connect.squareup.com"
      : "https://connect.squareupsandbox.com";

  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000"
  ).replace(/\/+$/, "");

  return {
    appId,
    appSecret,
    environment,
    authBaseUrl: `${baseHost}/oauth2/authorize`,
    apiBaseUrl: baseHost,
    appUrl,
    redirectUri: `${appUrl}/api/marketplaces/square/oauth/callback`,
    apiVersion: SQUARE_API_VERSION,
    isConfigured: Boolean(appId && appSecret),
  };
}

export interface DeckLedgerCardForSquare {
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
  listing_price: number | null;
  estimated_market_value: number | null;
  currency: string;
  image_url?: string | null;
}

export interface SquareCatalogCardPayload {
  name: string;
  description: string;
  sku: string;
  priceAmountCents: number;
  priceFormatted: string;
  currency: string;
  availableQuantity: number;
}

export function buildSquareCatalogCardPayload(
  item: DeckLedgerCardForSquare,
  options?: {
    overridePrice?: number | null;
    currency?: string | null;
    templateOverrides?: CustomListingTemplateOverrides | null;
  }
): SquareCatalogCardPayload {
  const rendered = renderMarketplaceListingTemplate(
    item,
    "shopify",
    options?.templateOverrides
  );

  const resolvedPrice =
    options?.overridePrice !== undefined && options?.overridePrice !== null
      ? options.overridePrice
      : item.listing_price !== null
        ? Number(item.listing_price)
        : item.estimated_market_value !== null
          ? Number(item.estimated_market_value)
          : 0;

  const safePrice = Math.max(0, Number.isFinite(resolvedPrice) ? resolvedPrice : 0);
  const priceAmountCents = Math.round(safePrice * 100);
  const availableQuantity = Math.max(
    0,
    Number(item.quantity ?? 0) - Number(item.reserved_quantity ?? 0)
  );
  const currency = (options?.currency || item.currency || "USD").toUpperCase();

  // Plain-text description for Square Catalog Item
  const plainDesc = rendered.descriptionHtml
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 4096);

  return {
    name: rendered.title.slice(0, 512),
    description: plainDesc || rendered.title,
    sku: item.sku,
    priceAmountCents,
    priceFormatted: safePrice.toFixed(2),
    currency,
    availableQuantity,
  };
}
