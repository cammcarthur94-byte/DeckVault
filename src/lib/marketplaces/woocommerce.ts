import { createHmac, timingSafeEqual } from "crypto";
import {
  renderMarketplaceListingTemplate,
  type CustomListingTemplateOverrides,
} from "@/lib/marketplaces/listing-templates";

/**
 * Validates and normalizes a WooCommerce store URL to `https://host[:port][/path]`
 * (rejecting private/local metadata IPs and non-http(s) schemes to prevent SSRF).
 */
export function normalizeWooCommerceStoreUrl(
  input: string | null | undefined
): string | null {
  if (!input) return null;
  let raw = input.trim();
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) {
    raw = `https://${raw}`;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes(".")) return null;
    if (
      host === "localhost" ||
      host.startsWith("127.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.")
    ) {
      return null;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.protocol}//${parsed.host}${cleanPath}`;
  } catch {
    return null;
  }
}

export function getWooCommerceAppUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000"
  ).replace(/\/+$/, "");
}

function getSigningSecret(): string {
  return (
    process.env.MARKETPLACE_ENCRYPTION_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    "deckledger-woo-fallback-secret"
  );
}

export interface WooAuthStatePayload {
  businessId: string;
  storeUrl: string;
  connectionId?: string | null;
  exp: number;
}

/**
 * Signs a compact state token passed as WooCommerce's `user_id` parameter in
 * `/wc-auth/v1/authorize`, verified when WordPress POSTs keys to our callback.
 */
export function signWooCommerceAuthState(
  payload: Omit<WooAuthStatePayload, "exp">,
  ttlMs = 15 * 60 * 1000
): string {
  const full: WooAuthStatePayload = {
    ...payload,
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(full), "utf8").toString(
    "base64url"
  );
  const sig = createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyWooCommerceAuthState(
  token: string | null | undefined
): WooAuthStatePayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, receivedSig] = parts;
  if (!encoded || !receivedSig) return null;

  const expectedSig = createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");

  const a = Buffer.from(expectedSig, "utf8");
  const b = Buffer.from(receivedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as WooAuthStatePayload;
    if (!parsed.businessId || !parsed.storeUrl || !parsed.exp) return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface DeckLedgerCardForWooCommerce {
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

export interface WooCommerceProductPayload {
  name: string;
  description: string;
  shortDescription: string;
  sku: string;
  regularPrice: string;
  priceNum: number;
  currency: string;
  stockQuantity: number;
  imageUrl: string | null;
}

export function buildWooCommerceProductPayload(
  item: DeckLedgerCardForWooCommerce,
  options?: {
    overridePrice?: number | null;
    currency?: string | null;
    templateOverrides?: CustomListingTemplateOverrides | null;
  }
): WooCommerceProductPayload {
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

  const safePrice = Number(
    Math.max(0, Number.isFinite(resolvedPrice) ? resolvedPrice : 0).toFixed(2)
  );
  const stockQuantity = Math.max(
    0,
    Number(item.quantity ?? 0) - Number(item.reserved_quantity ?? 0)
  );
  const currency = (options?.currency || item.currency || "USD").toUpperCase();

  return {
    name: rendered.title.slice(0, 200),
    description: rendered.descriptionHtml || rendered.title,
    shortDescription: rendered.seoDescription || rendered.title,
    sku: item.sku,
    regularPrice: safePrice.toFixed(2),
    priceNum: safePrice,
    currency,
    stockQuantity,
    imageUrl:
      item.image_url && item.image_url.startsWith("https://")
        ? item.image_url
        : null,
  };
}
