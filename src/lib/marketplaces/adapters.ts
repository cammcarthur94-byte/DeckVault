import { exportListingsToMarketplaceCsv } from "@/lib/marketplaces/ebay";
import type { MarketplaceProvider } from "@/lib/marketplaces/types";
import {
  exportCardmarketCsv,
  type CardmarketExportSummary,
  type CardmarketSettings,
} from "@/lib/marketplaces/cardmarket";

export interface ExportListingRow {
  sku: string;
  title: string;
  card_name: string;
  game_slug: string;
  set_name: string | null;
  card_number: string | null;
  rarity: string | null;
  finish: string | null;
  condition: string;
  language: string;
  quantity: number;
  listing_price: number;
  estimated_market_value: number | null;
  currency: string;
  description?: string;
  image_url?: string | null;
  edition?: string | null;
  manual_price?: number | null;
  market_price?: number | null;
  price_status?: string | null;
  location_path?: string | null;
  location_code?: string | null;
  notes?: string | null;
  cardmarket_id?: string | null;
  scryfall_id?: string | null;
  tcgplayer_id?: string | null;
  stored_eur_price?: number | null;
}

const CONDITION_MAP_TCGPLAYER: Record<string, string> = {
  near_mint: "Near Mint",
  lightly_played: "Lightly Played",
  moderately_played: "Moderately Played",
  heavily_played: "Heavily Played",
  damaged: "Damaged",
};

const GAME_TO_PRODUCT_LINE: Record<string, string> = {
  pokemon: "Pokemon",
  mtg: "Magic",
  yugioh: "YuGiOh",
  lorcana: "Disney Lorcana",
  "one-piece": "One Piece Card Game",
  "star-wars-unlimited": "Star Wars: Unlimited",
  "flesh-and-blood": "Flesh and Blood TCG",
  digimon: "Digimon Card Game",
  "dragon-ball-super": "Dragon Ball Super CCG",
  riftbound: "Riftbound",
  naruto: "Naruto",
  sports: "Sports Cards",
};

function esc(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function slugifyHandle(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export function exportTcgplayerCsv(rows: ExportListingRow[]): string {
  const headers = [
    "Product Line",
    "Set Name",
    "Product Name",
    "Title",
    "Number",
    "Rarity",
    "Condition",
    "TCG Market Price",
    "Total Quantity",
    "Add to Quantity",
    "TCG Marketplace Price",
    "SKU",
  ];
  const lines = rows.map((r) =>
    [
      GAME_TO_PRODUCT_LINE[r.game_slug] || r.game_slug,
      r.set_name || "",
      r.card_name,
      r.title,
      r.card_number || "",
      r.rarity || "",
      CONDITION_MAP_TCGPLAYER[r.condition] || "Near Mint",
      r.estimated_market_value !== null ? r.estimated_market_value.toFixed(2) : "",
      r.quantity,
      0,
      r.listing_price.toFixed(2),
      r.sku,
    ]
      .map(esc)
      .join(",")
  );
  return [headers.join(","), ...lines].join("\n");
}

export function exportShopifyCsv(rows: ExportListingRow[]): string {
  const headers = [
    "Handle",
    "Title",
    "Body (HTML)",
    "Vendor",
    "Type",
    "Tags",
    "Published",
    "Variant SKU",
    "Variant Inventory Tracker",
    "Variant Inventory Qty",
    "Variant Price",
    "Status",
  ];
  const lines = rows.map((r) => {
    const cond = CONDITION_MAP_TCGPLAYER[r.condition] || r.condition;
    const gameLabel = GAME_TO_PRODUCT_LINE[r.game_slug] || r.game_slug;
    const bodyHtml = `<p>${r.card_name}${r.set_name ? ` — ${r.set_name}` : ""}${r.card_number ? ` #${r.card_number}` : ""} (${cond})</p>`;
    const tags = [gameLabel, r.set_name, r.rarity, r.finish, cond]
      .filter(Boolean)
      .join(", ");
    return [
      slugifyHandle(`${r.card_name}-${r.sku}`),
      r.title,
      bodyHtml,
      gameLabel,
      "Trading Card Single",
      tags,
      "TRUE",
      r.sku,
      "shopify",
      r.quantity,
      r.listing_price.toFixed(2),
      "draft",
    ]
      .map(esc)
      .join(",");
  });
  return [headers.join(","), ...lines].join("\n");
}

export function exportWhatnotCsv(rows: ExportListingRow[]): string {
  const headers = [
    "Category",
    "Sub Category",
    "Title",
    "Description",
    "Quantity",
    "Type",
    "Price",
    "Condition",
    "SKU",
  ];
  const lines = rows.map((r) =>
    [
      "Trading Card Games",
      GAME_TO_PRODUCT_LINE[r.game_slug] || r.game_slug,
      r.title,
      r.description || r.title,
      r.quantity,
      "Buy It Now",
      r.listing_price.toFixed(2),
      CONDITION_MAP_TCGPLAYER[r.condition] || "Near Mint",
      r.sku,
    ]
      .map(esc)
      .join(",")
  );
  return [headers.join(","), ...lines].join("\n");
}

export function exportManaPoolCsv(rows: ExportListingRow[]): string {
  const headers = [
    "SKU",
    "Card Name",
    "Set",
    "Collector Number",
    "Finish",
    "Condition",
    "Language",
    "Quantity",
    "Price",
  ];
  const lines = rows.map((r) =>
    [
      r.sku,
      r.card_name,
      r.set_name || "",
      r.card_number || "",
      r.finish || "non-foil",
      CONDITION_MAP_TCGPLAYER[r.condition] || "Near Mint",
      r.language.toUpperCase(),
      r.quantity,
      r.listing_price.toFixed(2),
    ]
      .map(esc)
      .join(",")
  );
  return [headers.join(","), ...lines].join("\n");
}

export function exportMisprintCsv(rows: ExportListingRow[]): string {
  const headers = [
    "SKU",
    "Game",
    "Card Name",
    "Set",
    "Card Number",
    "Condition",
    "Quantity",
    "Price",
    "Currency",
  ];
  const lines = rows.map((r) =>
    [
      r.sku,
      GAME_TO_PRODUCT_LINE[r.game_slug] || r.game_slug,
      r.card_name,
      r.set_name || "",
      r.card_number || "",
      CONDITION_MAP_TCGPLAYER[r.condition] || "Near Mint",
      r.quantity,
      r.listing_price.toFixed(2),
      r.currency,
    ]
      .map(esc)
      .join(",")
  );
  return [headers.join(","), ...lines].join("\n");
}

export function exportSquareCsv(rows: ExportListingRow[]): string {
  const headers = [
    "Token",
    "Item Name",
    "Variation Name",
    "SKU",
    "Description",
    "Categories",
    "Price",
    "New Quantity",
    "Item Type",
    "Archived",
    "Sellable",
  ];
  const lines = rows.map((r) => {
    const gameLabel = GAME_TO_PRODUCT_LINE[r.game_slug] || r.game_slug;
    const description =
      r.description ||
      `${r.card_name}${r.set_name ? ` - ${r.set_name}` : ""}${r.card_number ? ` #${r.card_number}` : ""}`;
    return [
      "",
      r.title,
      "Regular",
      r.sku,
      description,
      `${gameLabel} > Trading Card Singles`,
      r.listing_price.toFixed(2),
      r.quantity,
      "Physical good",
      "N",
      r.quantity > 0 ? "Y" : "N",
    ]
      .map(esc)
      .join(",");
  });
  return [headers.join(","), ...lines].join("\n");
}

export function exportWixCsv(rows: ExportListingRow[]): string {
  const headers = [
    "handleId",
    "fieldType",
    "name",
    "description",
    "brand",
    "collection",
    "sku",
    "price",
    "surcharge",
    "visible",
    "inventory",
  ];
  const lines = rows.map((r) => {
    const gameLabel = GAME_TO_PRODUCT_LINE[r.game_slug] || r.game_slug;
    const description =
      r.description ||
      `${r.card_name}${r.set_name ? ` - ${r.set_name}` : ""}${r.card_number ? ` #${r.card_number}` : ""} (${CONDITION_MAP_TCGPLAYER[r.condition] || r.condition})`;
    return [
      slugifyHandle(`${r.card_name}-${r.sku}`),
      "Product",
      r.title,
      description,
      gameLabel,
      r.set_name || "Trading Card Singles",
      r.sku,
      r.listing_price.toFixed(2),
      "0",
      "true",
      r.quantity,
    ]
      .map(esc)
      .join(",");
  });
  return [headers.join(","), ...lines].join("\n");
}

export function exportWooCommerceCsv(rows: ExportListingRow[]): string {
  const headers = [
    "ID",
    "Type",
    "SKU",
    "Name",
    "Published",
    "Is featured?",
    "Visibility in catalog",
    "Short description",
    "Description",
    "Tax status",
    "In stock?",
    "Stock",
    "Backorders allowed?",
    "Sold individually?",
    "Regular price",
    "Sale price",
    "Categories",
    "Tags",
    "Shipping class",
    "Images",
    "Parent",
    "Attribute 1 name",
    "Attribute 1 value(s)",
    "Attribute 1 visible",
    "Attribute 1 global",
  ];
  const lines = rows.map((r) => {
    const gameLabel = GAME_TO_PRODUCT_LINE[r.game_slug] || r.game_slug;
    const cond = CONDITION_MAP_TCGPLAYER[r.condition] || r.condition;
    const description =
      r.description ||
      `${r.card_name}${r.set_name ? ` - ${r.set_name}` : ""}${r.card_number ? ` #${r.card_number}` : ""} (${cond})`;
    const categories = ["Trading Card Singles", gameLabel, r.set_name]
      .filter(Boolean)
      .join(" > ");
    const tags = [gameLabel, r.set_name, r.rarity, r.finish, cond]
      .filter(Boolean)
      .join(", ");
    return [
      "",
      "simple",
      r.sku,
      r.title,
      "1",
      "0",
      "visible",
      description,
      description,
      "taxable",
      r.quantity > 0 ? "1" : "0",
      r.quantity,
      "0",
      "0",
      r.listing_price.toFixed(2),
      "",
      categories,
      tags,
      "",
      "",
      "",
      "Condition",
      cond,
      "1",
      "0",
    ]
      .map(esc)
      .join(",");
  });
  return [headers.join(","), ...lines].join("\n");
}

export function exportEbaySellerHubDraftsCsv(
  rows: ExportListingRow[],
  region?: string | null
): { csv: string; filename: string } {
  return {
    csv: exportListingsToMarketplaceCsv(
      rows.map((r) => ({
        sku: r.sku,
        title: r.title,
        listing_price: r.listing_price,
        currency: r.currency,
        quantity: r.quantity,
        game_slug: r.game_slug,
        condition: r.condition,
        description: r.description,
        image_url: r.image_url ?? null,
      })),
      { action: "Draft", region }
    ),
    filename: "deckledger-ebay-sellerhub-drafts.csv",
  };
}

export function exportListingsForProvider(
  provider: MarketplaceProvider,
  rows: ExportListingRow[],
  options?: {
    ebayAction?: "Add" | "Draft";
    ebayRegion?: string | null;
    cardmarket?: Partial<CardmarketSettings>;
  }
): { csv: string; filename: string; summary?: CardmarketExportSummary } {
  switch (provider) {
    case "tcgplayer":
      return {
        csv: exportTcgplayerCsv(rows),
        filename: "deckledger-tcgplayer-export.csv",
      };
    case "shopify":
      return {
        csv: exportShopifyCsv(rows),
        filename: "deckledger-shopify-products.csv",
      };
    case "whatnot":
      return {
        csv: exportWhatnotCsv(rows),
        filename: "deckledger-whatnot-bulk.csv",
      };
    case "mana_pool":
      return {
        csv: exportManaPoolCsv(rows),
        filename: "deckledger-manapool-export.csv",
      };
    case "misprint":
      return {
        csv: exportMisprintCsv(rows),
        filename: "deckledger-misprint-export.csv",
      };
    case "cardmarket": {
      const result = exportCardmarketCsv(rows, options?.cardmarket);
      return {
        csv: result.csv,
        filename: result.filename,
        summary: result.summary,
      };
    }
    case "square":
      return {
        csv: exportSquareCsv(rows),
        filename: "deckledger-square-items.csv",
      };
    case "wix":
      return {
        csv: exportWixCsv(rows),
        filename: "deckledger-wix-products.csv",
      };
    case "woocommerce":
      return {
        csv: exportWooCommerceCsv(rows),
        filename: "deckledger-woocommerce-products.csv",
      };
    case "ebay":
    default: {
      const action = options?.ebayAction ?? "Add";
      return {
        csv: exportListingsToMarketplaceCsv(
          rows.map((r) => ({
            sku: r.sku,
            title: r.title,
            listing_price: r.listing_price,
            currency: r.currency,
            quantity: r.quantity,
            game_slug: r.game_slug,
            condition: r.condition,
            description: r.description,
            image_url: r.image_url ?? null,
          })),
          { action, region: options?.ebayRegion }
        ),
        filename:
          action === "Draft"
            ? "deckledger-ebay-sellerhub-drafts.csv"
            : "deckledger-ebay-sellerhub.csv",
      };
    }
  }
}
