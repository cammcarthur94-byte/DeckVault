import { describe, expect, it } from "vitest";
import { parseCsvText } from "@/lib/inventory/csv";
import {
  buildColumnMapping,
  detectPlatform,
  mergeColumnMapping,
  normalizeCollectorNumber,
  normalizeCondition,
  normalizeCurrency,
  normalizeFinish,
  normalizeGame,
  normalizeLanguage,
  normalizeImportRow,
  normalizePrinting,
  resolvePlatform,
} from "@/lib/inventory/import/formats";
import type { ImportRowOverride } from "@/lib/inventory/import/types";

function parseAndNormalize(
  csv: string,
  options?: {
    platform?: Parameters<typeof resolvePlatform>[0];
    mapping?: ReturnType<typeof buildColumnMapping>;
    overrides?: ImportRowOverride;
    rowIndex?: number;
  }
) {
  const parsed = parseCsvText(csv);
  const detection = resolvePlatform(options?.platform ?? "auto", parsed.headers);
  const mapping = options?.mapping ?? detection.mapping;
  const rows = parsed.rows.map((rawRow, index) => {
    const rawValues: Record<string, string> = {};
    parsed.headers.forEach((header, i) => {
      rawValues[header] = rawRow[i] ?? "";
    });
    return normalizeImportRow({
      rawRow,
      rawValues,
      mapping,
      overrides: index === (options?.rowIndex ?? 0) ? options?.overrides : null,
      rowIndex: index + 2,
    });
  });
  return { parsed, detection, mapping, rows };
}

describe("Universal importer: platform detection and verified schemas", () => {
  it("detects and maps a representative TCGplayer inventory export", () => {
    const csv = [
      "TCGplayer ID,Product Line,Set Name,Product Name,Number,Rarity,Condition,TCG Market Price,TCG Direct Low,TCG Low w/ Shipping,TCG Low Price,Total Quantity,Pending Quantity,Photo URL,Add to Quantity,TCG Marketplace Price,My Store Reserve Quantity,My Store Price",
      '1234567,Pokemon,Base Set,Charizard,4/102,Holo Rare,"Near Mint Foil",350.00,340.00,345.00,342.00,2,0,https://img.example/charizard.jpg,0,369.99,0,375.00',
      '7654321,Magic: The Gathering,Magic 2010,Lightning Bolt,146,Common,"Lightly Played",2.50,,,,4,1,,0,3.25,0,3.50',
    ].join("\n");
    const { detection, mapping, rows } = parseAndNormalize(csv);
    expect(detection.platform).toBe("tcgplayer");
    expect(detection.confidence).toBe("high");
    expect(detection.verified).toBe(true);
    expect(mapping.tcgplayerProductId).toBe(0);
    expect(mapping.cardName).toBe(3);
    expect(mapping.quantity).toBe(11);
    expect(mapping.marketPrice).toBe(7);
    expect(mapping.imageUrl).toBe(13);

    expect(rows[0].tcgplayerProductId).toBe("1234567");
    expect(rows[0].gameSlug).toBe("pokemon");
    expect(rows[0].condition).toBe("near_mint");
    expect(rows[0].finish).toBe("foil");
    expect(rows[0].quantity).toBe(2);
    expect(rows[0].marketPrice).toBe(350);
    expect(rows[0].listingPrice).toBe(369.99);
    expect(rows[0].rawValues["Condition"]).toBe("Near Mint Foil");
    expect(rows[0].errors).toEqual([]);

    expect(rows[1].gameSlug).toBe("mtg");
    expect(rows[1].condition).toBe("lightly_played");
    expect(rows[1].finish).toBeNull();
    expect(rows[1].quantity).toBe(4);
    expect(rows[1].listingPrice).toBe(3.25);
  });

  it("detects and maps a representative ManaBox export including Scryfall ID", () => {
    const csv = [
      "Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Condition,Language,Purchase price currency,Binder Name,Binder Type,Added",
      'Lightning Bolt,M10,Magic 2010,146,foil,common,3,MB-001,5f8287b1-5bb6-4d0f-9f1e-2a6f6c8f9a11,2.25,false,false,LP,Japanese,EUR,"Shelf A / Binder 1",binder,2025-01-02',
      'Sol Ring,C21,Commander 2021,263,normal,uncommon,1,MB-002,5f8287b1-5bb6-4d0f-9f1e-2a6f6c8f9a12,,false,false,Near Mint,English,USD,,binder,2025-01-03',
    ].join("\n");
    const { detection, mapping, rows } = parseAndNormalize(csv);
    expect(detection.platform).toBe("manabox");
    expect(detection.verified).toBe(true);
    expect(mapping.scryfallId).toBe(8);
    expect(mapping.productId).toBe(7);
    expect(mapping.location).toBe(15);
    expect(mapping.acquisitionCost).toBe(9);
    expect(mapping.currency).toBe(14);

    expect(rows[0].gameSlug).toBe("mtg");
    expect(rows[0].finish).toBe("foil");
    expect(rows[0].condition).toBe("lightly_played");
    expect(rows[0].language).toBe("ja");
    expect(rows[0].currency).toBe("EUR");
    expect(rows[0].acquisitionCost).toBe(2.25);
    expect(rows[0].location).toBe("Shelf A / Binder 1");
    expect(rows[0].scryfallId).toBe("5f8287b1-5bb6-4d0f-9f1e-2a6f6c8f9a11");
    expect(rows[0].errors).toEqual([]);

    expect(rows[1].finish).toBe("non-foil");
    expect(rows[1].acquisitionCost).toBeNull();
    expect(rows[1].errors).toEqual([]);
  });

  it("detects and maps a representative BinderPOS export with Variant Title parsing", () => {
    const csv = [
      "Game Type,Binder ID,Variant Title,Card Name,Set Name,In stock,Current Price,SKU,Handle,Product Title,Shopify Variant ID,Barcode,Variant ID,Add Stock,Set Stock,Reserve Quantity",
      "Pokemon,BP-100,Near Mint Foil,Charizard,Base Set,2,375.00,BP-SKU-1,charizard-base,Charizard,777,123456,VP-1,0,0,0",
      "Pokemon,BP-101,Lightly Played,Pikachu,Jungle,1,12.50,BP-SKU-2,pikachu-jungle,Pikachu,778,123457,VP-2,0,0,0",
    ].join("\n");
    const { detection, mapping, rows } = parseAndNormalize(csv);
    expect(detection.platform).toBe("binderpos");
    expect(detection.verified).toBe(true);
    expect(mapping.productId).toBe(1);
    expect(mapping.condition).toBe(2);
    expect(mapping.finish).toBe(2);
    expect(mapping.marketplaceListingId).toBe(12);
    expect(mapping.quantity).toBe(5);
    expect(mapping.listingPrice).toBe(6);

    expect(rows[0].condition).toBe("near_mint");
    expect(rows[0].finish).toBe("foil");
    expect(rows[0].productId).toBe("BP-100");
    expect(rows[0].marketplaceListingId).toBe("VP-1");
    expect(rows[0].warnings).not.toContain("Finish missing");
    expect(rows[1].condition).toBe("lightly_played");
    expect(rows[1].finish).toBeNull();
    expect(rows[1].errors).toEqual([]);
  });

  it("does not invent verified schemas for SortSwift or TCG Automate", () => {
    const sortswiftCsv = [
      "Card Name,Set Code,Card Number,Condition,Printing,Quantity,Price,Location",
      "Pikachu,BS,58/102,NM,1st Edition,2,15.00,Box 1",
    ].join("\n");
    const sortswift = parseAndNormalize(sortswiftCsv, { platform: "sortswift" });
    expect(sortswift.detection.platform).toBe("sortswift");
    expect(sortswift.detection.verified).toBe(false);
    expect(sortswift.detection.needsConfirmation).toBe(true);
    expect(sortswift.mapping.cardName).toBe(0);
    expect(sortswift.mapping.setCode).toBe(1);
    expect(sortswift.rows[0].errors).toContain(
      "Game is required (use pokemon, mtg, yugioh, lorcana, one-piece, etc.)"
    );

    const automateCsv = [
      "Card Name,Set,Collector Number,Foil,Quantity,Language,Condition,SKU",
      "Dark Magician,LOB,001,Yes,1,en,NM,TA-1",
    ].join("\n");
    const autoDetect = detectPlatform(parseCsvText(automateCsv).headers);
    expect(autoDetect.platform).toBe("generic");
    expect(autoDetect.needsConfirmation).toBe(true);
    const automate = parseAndNormalize(automateCsv, { platform: "tcgautomate" });
    expect(automate.detection.verified).toBe(false);
    expect(automate.detection.needsConfirmation).toBe(true);
    expect(automate.mapping.cardName).toBe(0);
    expect(automate.mapping.condition).toBe(6);
    expect(automate.rows[0].finish).toBe("foil");
    expect(automate.rows[0].quantity).toBe(1);
  });

  it("handles generic CSVs with renamed columns, missing columns, and invalid values", () => {
    const csv = [
      "Card,Game,Expansion,Card No,Rarity,Lang,Foil Type,Print,Card Condition,Qty,Custom SKU,Cost,Currency,Inventory Location,Extra Notes",
      'Pikachu,Pokémon,Jungle,60/64,Common,JP,Holo,Standard,LP,2,GEN-1,1.50,USD,Box 7,keep me',
      "Charizard,Magic: The Gathering,Base Set,4/102,Rare Holo,,Reverse Holo,,SP,2,GEN-2,,USD,Bin 2,also keep",
      "MissingGame,,Base Set,1,Common,en,normal,,NM,-3,GEN-3,abc,ZZZZ,,notes",
      ",pokemon,Base Set,2,Common,en,foil,,NM,0,GEN-4,,USD,,notes",
    ].join("\n");
    const { detection, rows } = parseAndNormalize(csv);
    expect(detection.platform).toBe("generic");
    expect(detection.confidence).toBe("medium");
    expect(detection.needsConfirmation).toBe(true);

    expect(rows[0].gameSlug).toBe("pokemon");
    expect(rows[0].language).toBe("ja");
    expect(rows[0].finish).toBe("foil");
    expect(rows[0].printing).toBe("standard");
    expect(rows[0].condition).toBe("lightly_played");
    expect(rows[0].location).toBe("Box 7");
    expect(rows[0].rawValues["Extra Notes"]).toBe("keep me");
    expect(rows[0].errors).toEqual([]);

    expect(rows[1].gameSlug).toBe("mtg");
    expect(rows[1].finish).toBe("reverse_holo");
    expect(rows[1].language).toBe("en");
    expect(rows[1].warnings.length).toBeGreaterThan(0);
    expect(rows[1].errors).toEqual([]);

    expect(rows[2].errors.join("; ")).toContain("Game is required");
    expect(rows[2].errors.join("; ")).toContain("Quantity must be a whole number");
    expect(rows[2].errors.join("; ")).toContain("Acquisition Cost must be a valid");
    expect(rows[2].errors.join("; ")).toContain("Currency");
    expect(rows[3].errors.join("; ")).toContain("Card Name is required");
    expect(rows[3].quantity).toBe(0);
  });

  it("keeps manual mapping overrides authoritative and merges partial mappings", () => {
    const headers = ["Name", "Qty", "Condition"];
    const base = buildColumnMapping("generic", headers);
    expect(base.cardName).toBe(0);
    expect(base.quantity).toBe(1);
    expect(base.condition).toBe(2);
    expect(base.game).toBeNull();

    const merged = mergeColumnMapping(base, { condition: null, cardName: 1 });
    expect(merged.condition).toBeNull();
    expect(merged.cardName).toBe(1);
    expect(merged.quantity).toBe(1);
  });

  it("normalizes games, conditions, finishes, printing, languages, currency, and numbers", () => {
    expect(normalizeGame("Pokémon TCG")).toBe("pokemon");
    expect(normalizeGame("Magic: The Gathering")).toBe("mtg");
    expect(normalizeGame("Yu-Gi-Oh!")).toBe("yugioh");
    expect(normalizeGame("Disney Lorcana")).toBe("lorcana");
    expect(normalizeGame("not a game")).toBeNull();
    expect(normalizeCondition("NM")).toBe("near_mint");
    expect(normalizeCondition("LP")).toBe("lightly_played");
    expect(normalizeCondition("SP")).toBe("lightly_played");
    expect(normalizeCondition("MP")).toBe("moderately_played");
    expect(normalizeCondition("HP")).toBe("heavily_played");
    expect(normalizeCondition("DMG")).toBe("damaged");
    expect(normalizeCondition("Mint")).toBe("near_mint");
    expect(normalizeCondition("bent")).toBeNull();
    expect(normalizeFinish("non-foil")).toBe("non-foil");
    expect(normalizeFinish("Normal")).toBe("non-foil");
    expect(normalizeFinish("Holo")).toBe("foil");
    expect(normalizeFinish("Reverse Holo")).toBe("reverse_holo");
    expect(normalizeFinish("Etched")).toBe("etched");
    expect(normalizePrinting("1st Edition")).toBe("1st_edition");
    expect(normalizePrinting("Full Art")).toBe("full_art");
    expect(normalizeLanguage("Japanese")).toBe("ja");
    expect(normalizeLanguage("")).toBe("en");
    expect(normalizeCurrency("usd")).toEqual({ currency: "USD", error: null });
    expect(normalizeCurrency("€").currency).toBe("EUR");
    expect(normalizeCurrency("$").currency).toBe("USD");
    expect(normalizeCurrency("ZZZZ").error).toBeTruthy();
    expect(normalizeCollectorNumber(" # 058 / 102 ")).toBe("058/102");
  });
});
