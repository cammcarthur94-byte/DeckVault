import { describe, expect, it } from "vitest";
import {
  buildLocationPath,
  canArchiveLocation,
  generateAutoLocationSpecs,
  generateUniqueSku,
  normalizeLocationCode,
} from "@/lib/inventory/helpers";
import {
  autoMapCsvHeaders,
  buildInventoryTemplateCsv,
  exportInventoryToCsv,
  parseCsvText,
  validateCsvRows,
} from "@/lib/inventory/csv";

describe("Phase 4: Hierarchical Locations & Archive Guard", () => {
  it("builds hierarchical paths and normalized codes cleanly", () => {
    expect(buildLocationPath(null, "Warehouse 1")).toBe("Warehouse 1");
    expect(buildLocationPath("Warehouse 1 / Shelf A", "Box 01")).toBe(
      "Warehouse 1 / Shelf A / Box 01"
    );
    expect(normalizeLocationCode("WH1-A", "Box 01")).toBe("WH1-A-BOX-01");
  });

  it("auto-generates sequentially padded location batches", () => {
    const specs = generateAutoLocationSpecs({
      prefix: "Box",
      startNumber: 1,
      count: 3,
      padWidth: 2,
      locationType: "box",
      parentCode: "WH1-A",
      parentPath: "Warehouse 1 / Shelf A",
    });

    expect(specs).toHaveLength(3);
    expect(specs[0]).toEqual({
      name: "Box 01",
      code: "WH1-A-BOX01",
      path: "Warehouse 1 / Shelf A / Box 01",
      location_type: "box",
    });
    expect(specs[2].name).toBe("Box 03");
  });

  it("blocks archiving occupied locations or locations with active children", () => {
    expect(
      canArchiveLocation({ occupiedQuantity: 5, activeChildCount: 0 }).allowed
    ).toBe(false);
    expect(
      canArchiveLocation({ occupiedQuantity: 0, activeChildCount: 2 }).allowed
    ).toBe(false);
    expect(
      canArchiveLocation({ occupiedQuantity: 0, activeChildCount: 0 }).allowed
    ).toBe(true);
  });

  it("generates standardized uppercase SKUs", () => {
    expect(generateUniqueSku("dl", "pokemon", "a1b2c3")).toBe("DL-POK-A1B2C3");
  });
});

describe("Phase 4: CSV Template, Parsing, Validation & Export", () => {
  it("parses template CSV with quoted values and auto-maps all 15 headers", () => {
    const template = buildInventoryTemplateCsv();
    const parsed = parseCsvText(template);
    expect(parsed.headers).toHaveLength(15);
    expect(parsed.rows).toHaveLength(1);

    const mapping = autoMapCsvHeaders(parsed.headers);
    expect(mapping.SKU).toBe(0);
    expect(mapping.CardName).toBe(2);
    expect(mapping.Location).toBe(14);
  });

  it("detects validation errors, in-file duplicates, and existing database SKUs", () => {
    const csv = [
      "SKU,Game,CardName,Set,CardNumber,Language,Rarity,Finish,Condition,Quantity,AcquisitionCost,MarketPrice,ListingPrice,Currency,Location",
      'SKU-1,Magic: The Gathering,"Niv-Mizzet, Parun",Guilds of Ravnica,192,en,Rare,non-foil,Near Mint,2,1.00,1.50,2.00,USD,WH1-A',
      "SKU-1,pokemon,Pikachu,Base Set,58/102,en,Common,normal,LP,1,0.20,0.50,0.75,USD,WH1-A",
      "SKU-EXISTING,pokemon,Charizard,Base Set,4/102,en,Rare Holo,holo,NM,1,100,300,320,USD,WH1-A",
      "SKU-BAD,unknown-game,,Base Set,1,en,Common,normal,BadCond,-5,abc,,,USD,",
    ].join("\n");

    const parsed = parseCsvText(csv);
    const mapping = autoMapCsvHeaders(parsed.headers);
    const results = validateCsvRows(
      parsed.rows,
      mapping,
      new Set(["SKU-EXISTING"])
    );

    expect(results).toHaveLength(4);
    expect(results[0].card_name).toBe("Niv-Mizzet, Parun");
    expect(results[0].game_slug).toBe("mtg");
    expect(results[0].errors).toHaveLength(0);

    expect(results[1].isDuplicateInFile).toBe(true);
    expect(results[2].isExistingSku).toBe(true);
    expect(results[3].errors.length).toBeGreaterThanOrEqual(4);
  });

  it("exports inventory items cleanly to RFC-4180 CSV", () => {
    const csv = exportInventoryToCsv([
      {
        sku: "DL-MTG-001",
        game_slug: "mtg",
        card_name: 'Urza, Lord High Artificer',
        set_name: "Modern Horizons",
        card_number: "75",
        language: "en",
        rarity: "Mythic",
        finish: "foil",
        condition: "near_mint",
        quantity: 2,
        acquisition_cost: 20,
        estimated_market_value: 35.5,
        listing_price: 39.99,
        currency: "USD",
        location_code: "WH1-A-B1",
      },
    ]);

    expect(csv).toContain('"Urza, Lord High Artificer"');
    expect(csv).toContain("DL-MTG-001,mtg");
    expect(csv).toContain("WH1-A-B1");
  });
});
