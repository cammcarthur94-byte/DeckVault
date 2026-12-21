import { describe, expect, it } from "vitest";
import {
  exportListingsForProvider,
  slugifyHandle,
  type ExportListingRow,
} from "@/lib/marketplaces/adapters";

const SAMPLE_ROW: ExportListingRow = {
  sku: "DL-MTG-99",
  title: "Lightning Bolt #141 Alpha NM",
  card_name: "Lightning Bolt",
  game_slug: "mtg",
  set_name: "Alpha",
  card_number: "141",
  rarity: "Common",
  finish: "non-foil",
  condition: "near_mint",
  language: "en",
  quantity: 3,
  listing_price: 299.99,
  estimated_market_value: 285.0,
  currency: "USD",
  description: "Classic Alpha Lightning Bolt NM",
};

describe("Phase 8: Multi-Marketplace CSV & Adapter Exporters", () => {
  it("exports official TCGplayer, Shopify, Whatnot, Mana Pool, Misprint, and eBay CSV schemas", () => {
    const tcg = exportListingsForProvider("tcgplayer", [SAMPLE_ROW]);
    expect(tcg.filename).toBe("deckledger-tcgplayer-export.csv");
    expect(tcg.csv).toContain("Product Line,Set Name,Product Name");
    expect(tcg.csv).toContain("Magic,Alpha,Lightning Bolt");

    const shopify = exportListingsForProvider("shopify", [SAMPLE_ROW]);
    expect(shopify.filename).toBe("deckledger-shopify-products.csv");
    expect(shopify.csv).toContain("Handle,Title,Body (HTML),Vendor");
    expect(shopify.csv).toContain("lightning-bolt-dl-mtg-99");

    const whatnot = exportListingsForProvider("whatnot", [SAMPLE_ROW]);
    expect(whatnot.filename).toBe("deckledger-whatnot-bulk.csv");
    expect(whatnot.csv).toContain("Category,Sub Category,Title");
    expect(whatnot.csv).toContain("Trading Card Games,Magic");

    const manapool = exportListingsForProvider("mana_pool", [SAMPLE_ROW]);
    expect(manapool.filename).toBe("deckledger-manapool-export.csv");
    expect(manapool.csv).toContain("SKU,Card Name,Set,Collector Number");
    expect(manapool.csv).toContain("DL-MTG-99,Lightning Bolt,Alpha,141");

    const misprint = exportListingsForProvider("misprint", [SAMPLE_ROW]);
    expect(misprint.filename).toBe("deckledger-misprint-export.csv");
    expect(misprint.csv).toContain("SKU,Game,Card Name");

    const square = exportListingsForProvider("square", [SAMPLE_ROW]);
    expect(square.filename).toBe("deckledger-square-items.csv");
    expect(square.csv).toContain("Token,Item Name,Variation Name,SKU");
    expect(square.csv).toContain("Lightning Bolt #141 Alpha NM");
    expect(square.csv).toContain("Regular,DL-MTG-99");
    expect(square.csv).toContain("299.99,3,Physical good");

    const wix = exportListingsForProvider("wix", [SAMPLE_ROW]);
    expect(wix.filename).toBe("deckledger-wix-products.csv");
    expect(wix.csv).toContain("handleId,fieldType,name,description");
    expect(wix.csv).toContain("lightning-bolt-dl-mtg-99,Product");
    expect(wix.csv).toContain("Magic,Alpha,DL-MTG-99,299.99,0,true,3");

    const woo = exportListingsForProvider("woocommerce", [SAMPLE_ROW]);
    expect(woo.filename).toBe("deckledger-woocommerce-products.csv");
    expect(woo.csv).toContain("ID,Type,SKU,Name,Published");
    expect(woo.csv).toContain(",simple,DL-MTG-99,");
    expect(woo.csv).toContain("Trading Card Singles > Magic > Alpha");
    expect(woo.csv).toContain("Condition,Near Mint,1,0");

    const ebay = exportListingsForProvider("ebay", [SAMPLE_ROW]);
    expect(ebay.filename).toBe("deckledger-ebay-sellerhub.csv");
    expect(ebay.csv).toContain("CustomLabel,Category,Title");
  });

  it("slugifies Shopify product handles cleanly", () => {
    expect(slugifyHandle("Urza, Lord High Artificer — DL-MTG-1")).toBe(
      "urza-lord-high-artificer-dl-mtg-1"
    );
  });
});
