import type { MarketplaceProvider } from "@/lib/marketplaces/types";

export interface ConnectionOption {
  id: string;
  provider: string;
  region: string;
  status: string;
  account_identifier?: string | null;
  shop_domain?: string | null;
  settings?: Record<string, unknown> | null;
  policies?: Record<string, unknown> | null;
}

export interface CatalogImageRef {
  image_url: string | null;
}

export interface InventoryOption {
  id: string;
  sku: string;
  card_name: string;
  game_slug: string;
  set_name: string | null;
  card_number: string | null;
  rarity?: string | null;
  finish?: string | null;
  language?: string | null;
  condition: string;
  quantity: number;
  reserved_quantity: number;
  sold_quantity?: number | null;
  listing_status?: string | null;
  listing_price: number | null;
  estimated_market_value: number | null;
  currency?: string | null;
  image_url?: string | null;
  card_catalog?: CatalogImageRef | CatalogImageRef[] | null;
}

export interface ListingInventoryItem {
  id: string;
  sku?: string | null;
  card_name: string;
  game_slug: string;
  set_name: string | null;
  set_code?: string | null;
  card_number: string | null;
  rarity?: string | null;
  finish?: string | null;
  printing?: string | null;
  language?: string | null;
  condition: string;
  quantity?: number;
  reserved_quantity?: number;
  sold_quantity?: number | null;
  listing_status?: string | null;
  created_at?: string | null;
  acquisition_cost?: number | null;
  listing_price?: number | null;
  estimated_market_value?: number | null;
  currency?: string | null;
  image_url?: string | null;
  card_catalog?: CatalogImageRef | CatalogImageRef[] | null;
}

export interface ListingRow {
  id: string;
  connection_id?: string | null;
  inventory_item_id?: string | null;
  sku: string;
  title: string;
  listing_price: number;
  currency: string;
  quantity: number;
  status: string;
  external_offer_id?: string | null;
  external_listing_id: string | null;
  applied_policies?: Record<string, unknown> | null;
  last_synced_at: string | null;
  last_error: string | null;
  created_at?: string | null;
  metadata?: Record<string, unknown> | null;
  connection: ConnectionOption | ConnectionOption[] | null;
  inventory_item: ListingInventoryItem | ListingInventoryItem[] | null;
}

export const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  ebay: "eBay",
  shopify: "Shopify",
  tcgplayer: "TCGplayer",
  whatnot: "Whatnot",
  mana_pool: "Mana Pool",
  misprint: "Misprint",
  square: "Square",
  wix: "Wix",
  woocommerce: "WooCommerce",
};

const VALID_PROVIDERS = new Set<string>(Object.keys(PROVIDER_DISPLAY_NAMES));

export function asProvider(value: string | undefined | null): MarketplaceProvider {
  if (value && VALID_PROVIDERS.has(value)) {
    return value as MarketplaceProvider;
  }
  return "square";
}

export function getProviderDisplayName(
  provider: string | undefined | null
): string {
  if (!provider) return "Unknown";
  return PROVIDER_DISPLAY_NAMES[provider] ?? provider.replace(/_/g, " ");
}

export function unwrapSingle<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? val[0] ?? null : val;
}

export function resolveCatalogImage(
  catalog: CatalogImageRef | CatalogImageRef[] | null | undefined
): string | null {
  const single = unwrapSingle(catalog);
  return single?.image_url ?? null;
}

export function resolveListingPrimaryImage(
  listing: ListingRow
): string | null {
  const inv = unwrapSingle(listing.inventory_item);
  const scannedImg = inv?.image_url ?? null;
  const catalogImg = resolveCatalogImage(inv?.card_catalog);
  const meta = listing.metadata;
  let metaImg: string | null = null;
  if (meta && typeof meta === "object") {
    if (typeof meta.imageUrl === "string" && meta.imageUrl) {
      metaImg = meta.imageUrl;
    } else if (typeof meta.image_url === "string" && meta.image_url) {
      metaImg = meta.image_url;
    }
  }
  return scannedImg || catalogImg || metaImg || null;
}

export function resolveInventoryImageUrl(
  inv: InventoryOption | ListingInventoryItem
): string | null {
  return inv.image_url || resolveCatalogImage(inv.card_catalog) || null;
}

export function formatConditionLabel(condition: string | undefined | null): string {
  if (!condition) return "";
  return condition.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatFinishLabel(finish: string | undefined | null): string {
  if (!finish) return "Unconfirmed";
  const norm = finish.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (norm === "normal" || norm === "nonfoil" || norm === "nonholo") {
    return "Non-Holo";
  }
  return finish
    .replace(/[_-]/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function resolveListingTemplateName(
  listing: ListingRow
): string | null {
  const meta = listing.metadata;
  if (!meta || typeof meta !== "object") return null;
  const name =
    (meta.listingTemplateName as unknown) ?? (meta.templateName as unknown);
  return typeof name === "string" && name.trim() ? name.trim() : null;
}
