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

export const SQUARE_OAUTH_CALLBACK_PATH =
  "/api/marketplaces/square/oauth/callback";

export interface SquareConfig {
  appId: string | null;
  appSecret: string | null;
  environment: "sandbox" | "production";
  authBaseUrl: string;
  apiBaseUrl: string;
  appUrl: string;
  redirectUri: string;
  redirectUriValid: boolean;
  redirectUriError: string | null;
  apiVersion: string;
  isConfigured: boolean;
}

/**
 * Square requires the redirect URL to match the Redirect URL registered in the
 * Developer Dashboard, including the path and trailing slash.
 * Production requires HTTPS and does not allow localhost.
 */
export function validateSquareRedirectUri(
  appUrl: string,
  environment: "sandbox" | "production"
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(appUrl);
  } catch {
    return "NEXT_PUBLIC_APP_URL is not a valid URL. Set it to the public app origin, for example https://your-domain.com.";
  }
  if (parsed.username || parsed.password) {
    return "NEXT_PUBLIC_APP_URL must not include a username or password.";
  }
  if (parsed.search || parsed.hash) {
    return "NEXT_PUBLIC_APP_URL must not include a query string or hash.";
  }

  const host = parsed.hostname.toLowerCase();
  const isLocalhost =
    host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";

  if (environment === "production") {
    if (parsed.protocol !== "https:") {
      return "Square production OAuth requires NEXT_PUBLIC_APP_URL to use HTTPS. Set it to the public production HTTPS URL.";
    }
    if (isLocalhost) {
      return "Square production OAuth does not support localhost. Set NEXT_PUBLIC_APP_URL to the public production HTTPS URL.";
    }
  } else if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && isLocalhost)
  ) {
    return "Square sandbox OAuth requires HTTPS, or HTTP only for a localhost callback.";
  }

  return null;
}

/**
 * Builds the authorization URL from the same config used for token exchange.
 * URLSearchParams encodes redirect_uri exactly once.
 */
export function buildSquareAuthorizationUrl(
  cfg: SquareConfig,
  state: string
): string {
  const authUrl = new URL(cfg.authBaseUrl);
  authUrl.searchParams.set("client_id", cfg.appId ?? "");
  authUrl.searchParams.set("scope", SQUARE_OAUTH_SCOPES);
  authUrl.searchParams.set("redirect_uri", cfg.redirectUri);
  // In Square Sandbox, `session=false` breaks OAuth because Sandbox requires
  // reusing the open Sandbox Test Account browser session.
  if (cfg.environment === "production") {
    authUrl.searchParams.set("session", "false");
  }
  authUrl.searchParams.set("state", state);
  return authUrl.toString();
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
  const redirectUriError = validateSquareRedirectUri(appUrl, environment);

  return {
    appId,
    appSecret,
    environment,
    authBaseUrl: `${baseHost}/oauth2/authorize`,
    apiBaseUrl: baseHost,
    appUrl,
    redirectUri: `${appUrl}${SQUARE_OAUTH_CALLBACK_PATH}`,
    redirectUriValid: redirectUriError === null,
    redirectUriError,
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
