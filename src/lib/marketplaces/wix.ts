import {
  renderMarketplaceListingTemplate,
  type CustomListingTemplateOverrides,
} from "@/lib/marketplaces/listing-templates";

export const WIX_API_BASE_URL = "https://www.wixapis.com";
export const WIX_INSTALLER_URL = "https://www.wix.com/installer/install";

export interface WixConfig {
  appId: string | null;
  appSecret: string | null;
  appUrl: string;
  redirectUri: string;
  isConfigured: boolean;
}

export function getWixConfig(): WixConfig {
  const appId = process.env.WIX_APP_ID?.trim() || null;
  const appSecret = process.env.WIX_APP_SECRET?.trim() || null;
  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000"
  ).replace(/\/+$/, "");

  return {
    appId,
    appSecret,
    appUrl,
    redirectUri: `${appUrl}/api/marketplaces/wix/oauth/callback`,
    isConfigured: Boolean(appId && appSecret),
  };
}

export interface DeckLedgerCardForWix {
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

export interface WixProductPayload {
  name: string;
  description: string;
  sku: string;
  price: number;
  currency: string;
  quantity: number;
  imageUrl: string | null;
}

export function buildWixProductPayload(
  item: DeckLedgerCardForWix,
  options?: {
    overridePrice?: number | null;
    currency?: string | null;
    templateOverrides?: CustomListingTemplateOverrides | null;
  }
): WixProductPayload {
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
  const quantity = Math.max(
    0,
    Number(item.quantity ?? 0) - Number(item.reserved_quantity ?? 0)
  );
  const currency = (options?.currency || item.currency || "USD").toUpperCase();

  return {
    name: rendered.title.slice(0, 80),
    description: rendered.descriptionHtml || rendered.title,
    sku: item.sku,
    price: safePrice,
    currency,
    quantity,
    imageUrl:
      item.image_url && item.image_url.startsWith("https://")
        ? item.image_url
        : null,
  };
}
