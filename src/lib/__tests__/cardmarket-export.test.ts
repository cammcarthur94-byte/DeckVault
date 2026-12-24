import { describe, expect, it } from "vitest";
import {
  DEFAULT_CARDMARKET_SETTINGS,
  buildCardmarketComment,
  escapeCsvValue,
  exportCardmarketCsv,
  mapConditionToCardmarket,
  mapGameToCardmarket,
  mapLanguageToCardmarket,
  parseCardmarketSettings,
  type CardmarketExportRow,
} from "@/lib/marketplaces/cardmarket";
import { MARKETPLACE_REGISTRY } from "@/lib/marketplaces/registry";

function baseRow(overrides: Partial<CardmarketExportRow> = {}): CardmarketExportRow {
  return {
    card_name: "Pikachu",
    game_slug: "pokemon",
    set_name: "Base Set",
    card_number: "58/102",
    finish: "holo",
    edition: null,
    condition: "near_mint",
    quantity: 1,
    currency: "USD",
    estimated_market_value: 10,
    price_status: "manual",
    location_path: "Box-A2",
    ...overrides,
  };
}

describe("Cardmarket registry entry", () => {
  it("exists as a csv_only channel with the required description and subtitle", () => {
    const cardmarket = MARKETPLACE_REGISTRY.find(
      (entry) => entry.provider === "cardmarket"
    );
    expect(cardmarket).toBeTruthy();
    expect(cardmarket?.capabilities.authentication).toBe("csv_only");
    expect(cardmarket?.directorySubtitle).toBe("CSV export (EUR)");
    expect(cardmarket?.apiNotes).toBe(
      "European TCG marketplace CSV export formatted for Cardmarket bulk-import tools (PowerTools compatible), with automatic EU condition mapping and EUR pricing."
    );
    expect(cardmarket?.supportedRegions[0]?.currency).toBe("EUR");
  });
});

describe("US to EU condition mapping", () => {
  it("maps LP to EX, MP to GD, and DMG to PO", () => {
    expect(mapConditionToCardmarket("lightly_played")).toBe("EX");
    expect(mapConditionToCardmarket("moderately_played")).toBe("GD");
    expect(mapConditionToCardmarket("damaged")).toBe("PO");
  });

  it("maps mint, near mint, and heavily played with selectable HP mapping", () => {
    expect(mapConditionToCardmarket("mint")).toBe("MT");
    expect(mapConditionToCardmarket("near_mint")).toBe("NM");
    expect(mapConditionToCardmarket("heavily_played")).toBe("LP");
    expect(mapConditionToCardmarket("heavily_played", "LP")).toBe("LP");
    expect(mapConditionToCardmarket("heavily_played", "PL")).toBe("PL");
  });

  it("maps game slugs and languages to Cardmarket names", () => {
    expect(mapGameToCardmarket("pokemon")).toBe("Pokémon");
    expect(mapGameToCardmarket("mtg")).toBe("Magic: The Gathering");
    expect(mapGameToCardmarket("yugioh")).toBe("Yu-Gi-Oh!");
    expect(mapGameToCardmarket("star-wars-unlimited")).toBe(
      "Star Wars: Unlimited"
    );
    expect(mapLanguageToCardmarket("en")).toBe("English");
    expect(mapLanguageToCardmarket("de")).toBe("German");
    expect(mapLanguageToCardmarket("ja")).toBe("Japanese");
  });
});

describe("Cardmarket CSV export guardrails", () => {
  it("skips unavailable, zero-price, and Sports cards and reports them", () => {
    const rows: CardmarketExportRow[] = [
      baseRow(),
      baseRow({ card_name: "Unpriced", estimated_market_value: null, price_status: "manual" }),
      baseRow({ card_name: "Unavailable", estimated_market_value: 12, price_status: "unavailable" }),
      baseRow({ card_name: "Zero", estimated_market_value: 0, price_status: "manual" }),
      baseRow({ card_name: "Patrick Mahomes", game_slug: "sports", estimated_market_value: 50 }),
    ];
    const result = exportCardmarketCsv(rows);
    const lines = result.csv.split("\n");

    expect(lines).toHaveLength(2);
    expect(result.summary.exported).toBe(1);
    expect(result.summary.skippedUnavailablePrices).toBe(3);
    expect(result.summary.skippedSports).toBe(1);
    expect(result.summary.message).toBe(
      "Exported 1 cards. Skipped 3 cards with unavailable prices and 1 unsupported Sports cards."
    );
    expect(result.csv).not.toContain("0.00");
    expect(result.csv).not.toContain("Unpriced");
    expect(result.csv).not.toContain("Unavailable");
    expect(result.csv).not.toContain("Mahomes");
  });

  it("exports the required 15 columns with EUR pricing rounded to 2 decimals", () => {
    const result = exportCardmarketCsv([
      baseRow({ currency: "USD", estimated_market_value: 10 }),
      baseRow({
        card_name: "Euro Card",
        currency: "EUR",
        estimated_market_value: 4.5,
        finish: "reverse holo",
        condition: "lightly_played",
      }),
    ]);
    const lines = result.csv.split("\n");
    expect(lines[0]).toBe(
      "Quantity,Name,Expansion,Collector Number,Game,Language,Condition,Is Foil,Is First Edition,Is Reverse Holo,Price,Comment,Cardmarket ID,Scryfall ID,TCGplayer ID"
    );
    const first = lines[1].split(",");
    expect(first).toHaveLength(15);
    expect(first[0]).toBe("1");
    expect(first[1]).toBe("Pikachu");
    expect(first[2]).toBe("Base Set");
    expect(first[3]).toBe("58/102");
    expect(first[4]).toBe("Pokémon");
    expect(first[5]).toBe("English");
    expect(first[6]).toBe("NM");
    expect(first[7]).toBe("true");
    expect(first[8]).toBe("false");
    expect(first[9]).toBe("false");
    expect(first[10]).toBe("9.20");
    expect(first[11]).toBe("Loc: Box-A2");

    const second = lines[2].split(",");
    expect(second[6]).toBe("EX");
    expect(second[7]).toBe("true");
    expect(second[9]).toBe("true");
    expect(second[10]).toBe("4.50");
  });

  it("uses the configured FX rate and supports convert_usd mode note data", () => {
    const result = exportCardmarketCsv(
      [baseRow({ currency: "USD", estimated_market_value: 100 })],
      { pricingMode: "convert_usd", fxRate: 0.87 }
    );
    expect(result.csv.split("\n")[1]).toContain(",87.00,");
    expect(result.summary.pricingMode).toBe("convert_usd");
    expect(result.summary.fxRate).toBe(0.87);
  });

  it("does not treat a non-foil finish as foil and detects first edition", () => {
    const result = exportCardmarketCsv([
      baseRow({ finish: "non-foil", edition: "1st Edition" }),
    ]);
    const cols = result.csv.split("\n")[1].split(",");
    expect(cols[7]).toBe("false");
    expect(cols[8]).toBe("true");
  });
});

describe("Cardmarket CSV escaping", () => {
  it("escapes names with commas and quotes in comma-delimited CSV", () => {
    const result = exportCardmarketCsv(
      [
        baseRow({
          card_name: 'Pikachu, "Base" Set',
          notes: null,
        }),
      ],
      { delimiter: "," }
    );
    const dataLine = result.csv.split("\n")[1];
    expect(dataLine.startsWith('1,"Pikachu, ""Base"" Set",Base Set,')).toBe(true);
  });

  it("escapes names with semicolons and quotes in semicolon-delimited CSV", () => {
    const result = exportCardmarketCsv(
      [
        baseRow({
          card_name: 'Pikachu; "Base" Set',
        }),
      ],
      { delimiter: ";" }
    );
    const lines = result.csv.split("\n");
    expect(lines[0].startsWith("Quantity;Name;Expansion;")).toBe(true);
    expect(lines[1].startsWith('1;"Pikachu; ""Base"" Set";Base Set;')).toBe(true);
    expect(escapeCsvValue("a,b", ";")).toBe("a,b");
    expect(escapeCsvValue("a;b", ",")).toBe("a;b");
    expect(escapeCsvValue('a"b', ",")).toBe('"a""b"');
  });

  it("keeps comma-containing names parseable in semicolon CSV", () => {
    const result = exportCardmarketCsv(
      [baseRow({ card_name: "Pikachu, Base Set" })],
      { delimiter: ";" }
    );
    const dataLine = result.csv.split("\n")[1];
    const cols = dataLine.split(";");
    expect(cols).toHaveLength(15);
    expect(cols[1]).toBe("Pikachu, Base Set");
  });
});

describe("Cardmarket Comment storage location", () => {
  it("appends storage location to Comment when enabled by default", () => {
    expect(buildCardmarketComment(null, "Box-A2", true)).toBe("Loc: Box-A2");
    expect(buildCardmarketComment("Sleeved", "Box-A2", true)).toBe(
      "Sleeved · Loc: Box-A2"
    );
  });

  it("omits storage location from Comment when disabled", () => {
    expect(buildCardmarketComment(null, "Box-A2", false)).toBe("");
    expect(buildCardmarketComment("Sleeved", "Box-A2", false)).toBe("Sleeved");
    const result = exportCardmarketCsv([baseRow({ notes: "Sleeved" })], {
      includeLocation: false,
    });
    const cols = result.csv.split("\n")[1].split(",");
    expect(cols[11]).toBe("Sleeved");
  });

  it("supports notes plus location in exported Comment", () => {
    const result = exportCardmarketCsv([
      baseRow({ notes: "Sleeved, minty", location_path: "Box-A2" }),
    ]);
    expect(result.csv).toContain('"Sleeved, minty · Loc: Box-A2"');
  });
});

describe("Cardmarket settings parsing", () => {
  it("uses safe defaults for missing or invalid values", () => {
    expect(parseCardmarketSettings(undefined)).toEqual(
      DEFAULT_CARDMARKET_SETTINGS
    );
    expect(parseCardmarketSettings({ cardmarket: { language: "xx", fxRate: -3 } })).toEqual(
      expect.objectContaining({
        language: "en",
        fxRate: 0.92,
        includeLocation: true,
        hpMapping: "LP",
        delimiter: ",",
      })
    );
  });

  it("parses saved cardmarket settings and nested connection settings", () => {
    const parsed = parseCardmarketSettings({
      cardmarket: {
        language: "de",
        pricingMode: "convert_usd",
        fxRate: 0.9,
        includeLocation: false,
        hpMapping: "PL",
        delimiter: ";",
      },
    });
    expect(parsed).toEqual({
      language: "de",
      pricingMode: "convert_usd",
      fxRate: 0.9,
      includeLocation: false,
      hpMapping: "PL",
      delimiter: ";",
    });
  });
});
