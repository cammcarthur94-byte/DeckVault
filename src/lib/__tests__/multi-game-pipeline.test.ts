import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

vi.mock("@/lib/scanning/catalog-adapters", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanning/catalog-adapters")>();
  return { ...actual, searchCatalogByGame: vi.fn() };
});

import { searchCatalogByGame } from "@/lib/scanning/catalog-adapters";
import {
  GAME_CONFIGS,
  GAME_CONFIG_LIST,
  getGameConfig,
  type SportsMetadata,
} from "@/config/games";
import {
  computeGameRoiBoxes,
  cropGameRois,
} from "@/lib/scanning/game-roi";
import {
  normalizeGameRarity,
  resolveSportsRarity,
} from "@/lib/scanning/game-rarity";
import {
  routeScanGame,
  normalizeRouteGameSlug,
} from "@/lib/scanning/game-router";
import { buildCardIdentification } from "@/lib/scanning/game-identification";
import { runThreeTierCatalogFallback } from "@/lib/scanning/catalog-fallback";
import { buildVisionExtractionPrompt } from "@/lib/scanning/vision";
import type {
  CatalogCardResult,
  VisionExtractionResult,
} from "@/lib/scanning/types";

function makeExtraction(
  overrides: Partial<VisionExtractionResult> = {}
): VisionExtractionResult {
  return {
    provider: "gemini",
    gameSlug: "mtg",
    cardName: "Test Card",
    cardNumber: null,
    setName: null,
    setCode: null,
    setSymbolDescription: null,
    raritySymbol: null,
    language: "en",
    finishHint: null,
    editionHint: null,
    isGraded: false,
    ocrLines: [],
    conditionEstimate: "near_mint",
    imageQuality: {
      isAdequateForCondition: true,
      hasBackImage: true,
      notes: [],
    },
    ...overrides,
  };
}

function makeCard(
  overrides: Partial<CatalogCardResult> = {}
): CatalogCardResult {
  return {
    gameSlug: "mtg",
    externalProvider: "scryfall",
    externalId: "card-1",
    cardName: "Test Card",
    setName: "Test Set",
    setCode: "TST",
    setSymbolUrl: null,
    cardNumber: "001",
    rarity: "Common",
    raritySymbol: null,
    language: "en",
    printing: "standard",
    finish: "non-foil",
    edition: null,
    imageUrl: null,
    releaseYear: 2024,
    marketValue: null,
    currency: null,
    priceSource: null,
    priceRetrievedAt: null,
    metadata: {},
    ...overrides,
  };
}

const SIGNALS_IMAGE_QUALITY = {
  isAdequateForCondition: true,
  hasBackImage: true,
  notes: [],
};

describe("game config registry", () => {
  it("covers Pokémon and the 7 new categories with ROI, regex and strict enum configs", () => {
    expect(GAME_CONFIG_LIST.map((c) => c.id)).toEqual([
      "pokemon",
      "mtg",
      "yugioh",
      "lorcana",
      "riftbound",
      "one-piece",
      "dragon-ball-super",
      "sports",
    ]);
    for (const config of GAME_CONFIG_LIST) {
      expect(config.rois.length, `${config.id} rois`).toBeGreaterThan(0);
      expect(config.rarityEnum.length, `${config.id} rarity enum`).toBeGreaterThan(0);
      expect(Object.keys(config.regexes).length, `${config.id} regexes`).toBeGreaterThan(0);
      expect(config.extractionRules.length, `${config.id} rules`).toBeGreaterThan(20);
    }
    expect(GAME_CONFIGS.mtg.rarityEnum).toEqual([
      "Common",
      "Uncommon",
      "Rare",
      "Mythic Rare",
      "Special",
      "Bonus",
      "Promo",
    ]);
    expect(GAME_CONFIGS.yugioh.rarityEnum).toContain("Quarter Century Secret Rare");
    expect(GAME_CONFIGS.lorcana.rarityEnum).toEqual([
      "Common",
      "Uncommon",
      "Rare",
      "Super Rare",
      "Legendary",
      "Enchanted",
      "Promo",
    ]);
    expect(GAME_CONFIGS.riftbound.rarityEnum).toContain("Signature Overnumbered");
    expect(GAME_CONFIGS["one-piece"].rarityEnum).toContain("Treasure Rare");
    expect(GAME_CONFIGS["dragon-ball-super"].rarityEnum).toContain("God Rare");
    expect(GAME_CONFIGS.sports.rarityEnum).toContain("Case Hit");
  });
});

describe("Step 0 game router", () => {
  it("bypasses detection when the user selects a game filter", async () => {
    const result = await routeScanGame({
      gameHint: "One Piece Card Game",
      classifyImage: false,
    });
    expect(result).toEqual({ gameSlug: "one-piece", source: "filter" });
    expect(normalizeRouteGameSlug("DBS")).toBe("dragon-ball-super");
    expect(normalizeRouteGameSlug("basketball")).toBe("sports");
  });

  it("routes from collector/code and text signals when no filter is selected", async () => {
    expect(
      await routeScanGame({ cardNumber: "FB01-001", classifyImage: false })
    ).toEqual({ gameSlug: "dragon-ball-super", source: "signals" });
    expect(
      await routeScanGame({ cardNumber: "OP01-001", classifyImage: false })
    ).toEqual({ gameSlug: "one-piece", source: "signals" });
    expect(
      await routeScanGame({
        text: "Panini Prizm NBA rookie card",
        classifyImage: false,
      })
    ).toEqual({ gameSlug: "sports", source: "signals" });
  });
});

describe("game-specific ROI crops", () => {
  it("computes normalized boxes from the game config", () => {
    const boxes = computeGameRoiBoxes("mtg", 1000, 1400);
    expect(boxes.header_crop).toEqual({
      left: 0,
      top: 0,
      width: 1000,
      height: 168,
    });
    expect(boxes.bottom_left_crop).toEqual({
      left: 0,
      top: 1204,
      width: 400,
      height: 196,
    });
    expect(boxes.mid_right_crop).toEqual({
      left: 600,
      top: 588,
      width: 400,
      height: 392,
    });
  });

  it("generates crops for every new game and sports back crops", async () => {
    const card = await sharp({
      create: {
        width: 1000,
        height: 1400,
        channels: 3,
        background: { r: 180, g: 190, b: 200 },
      },
    })
      .jpeg({ quality: 90 })
      .toBuffer();

    for (const game of [
      "mtg",
      "yugioh",
      "lorcana",
      "riftbound",
      "one-piece",
      "dragon-ball-super",
      "sports",
    ] as const) {
      const config = getGameConfig(game)!;
      const result = await cropGameRois(card, game, "front");
      expect(result, game).not.toBeNull();
      const frontNames = config.rois
        .filter((roi) => (roi.side ?? "front") === "front")
        .map((roi) => roi.name);
      expect(result!.crops.map((c) => c.name).sort(), game).toEqual(
        frontNames.sort()
      );
      expect(result!.crops.every((c) => c.base64.length > 50), game).toBe(true);
    }

    const back = await cropGameRois(card, "sports", "back");
    expect(back?.crops.map((c) => c.name).sort()).toEqual([
      "back_bottom_crop",
      "back_top_crop",
    ]);
  });
});

describe("strict rarity enums", () => {
  it("maps game codes and gem shapes into the exact strict enums", () => {
    expect(normalizeGameRarity("mtg", "M")).toBe("Mythic Rare");
    expect(normalizeGameRarity("mtg", "orange-red symbol")).toBe("Mythic Rare");
    expect(normalizeGameRarity("yugioh", "QCSR")).toBe("Quarter Century Secret Rare");
    expect(normalizeGameRarity("yugioh", "Collector's Rare")).toBe("Collector's Rare");
    expect(normalizeGameRarity("lorcana", "rainbow hexagon")).toBe("Enchanted");
    expect(normalizeGameRarity("lorcana", "bronze triangle")).toBe("Rare");
    expect(normalizeGameRarity("riftbound", "hexagon gem")).toBe("Showcase");
    expect(normalizeGameRarity("riftbound", "overnumbered")).toBe("Overnumbered");
    expect(normalizeGameRarity("one-piece", "SEC")).toBe("Secret Rare");
    expect(normalizeGameRarity("one-piece", "TR")).toBe("Treasure Rare");
    expect(normalizeGameRarity("dragon-ball-super", "SPR")).toBe("Special Rare");
    expect(normalizeGameRarity("dragon-ball-super", "God Rare")).toBe("God Rare");
    expect(normalizeGameRarity("sports", "refractor")).toBe("Refractor / Prizm");
    expect(normalizeGameRarity("sports", "auto relic")).toBe("Auto Relic");
    expect(normalizeGameRarity("mtg", "totally invented rarity")).toBeNull();
  });

  it("resolves sports variants from metadata cues", () => {
    expect(
      resolveSportsRarity(null, {
        is_autograph: true,
        is_rookie: true,
        serial_number: "12/99",
      })
    ).toBe("Autograph");
    expect(resolveSportsRarity("Base")).toBe("Base");
  });
});

describe("unified identification across games", () => {
  it("builds the shared MG schema with top candidates for Magic", () => {
    const card = makeCard({
      gameSlug: "mtg",
      cardName: "Lightning Bolt",
      setName: "Magic 2010",
      setCode: "M10",
      cardNumber: "146",
      rarity: "common",
    });
    const result = buildCardIdentification({
      extraction: makeExtraction({
        gameSlug: "mtg",
        cardName: "Lightning Bolt",
        cardNumber: "146",
        setCode: "M10",
        raritySymbol: "C",
        finishHint: "foil",
        ocrLines: ["M10 • EN ★"],
      }),
      matchedCard: card,
      decisionConfidence: 0.92,
    });
    expect(result).toMatchObject({
      game: "Magic: The Gathering",
      name: "Lightning Bolt",
      card_number: "146",
      set_code: "M10",
      rarity: "Common",
      finish: "Foil",
      needs_manual_review: false,
    });
    expect(result?.top_candidates[0]).toMatchObject({
      game: "Magic: The Gathering",
      name: "Lightning Bolt",
      card_number: "146",
    });
  });

  it("expands MTG SLD + M and One Piece P-001 + P codes", () => {
    const mtg = buildCardIdentification({
      extraction: makeExtraction({
        gameSlug: "mtg",
        cardName: "Lightning Bolt",
        cardNumber: "1932",
        setCode: "SLD",
        setName: null,
        raritySymbol: "M",
      }),
      decisionConfidence: 0.92,
    });
    expect(mtg?.set).toBe("Secret Lair Drop");
    expect(mtg?.set_code).toBe("SLD");
    expect(mtg?.rarity).toBe("Mythic Rare");

    const onePiece = buildCardIdentification({
      extraction: makeExtraction({
        gameSlug: "one-piece",
        cardName: "Monkey D. Luffy",
        cardNumber: "P-001",
        setCode: null,
        setName: null,
        raritySymbol: "P",
      }),
      decisionConfidence: 0.92,
    });
    expect(onePiece?.set).toBe("Promotion Cards");
    expect(onePiece?.set_code).toBe("P");
    expect(onePiece?.rarity).toBe("Promo");
  });

  it("extracts the Yu-Gi-Oh! SET-EN code first and flags glare", () => {
    const result = buildCardIdentification({
      extraction: makeExtraction({
        gameSlug: "yugioh",
        cardName: "Blue-Eyes White Dragon",
        cardNumber: "89631139",
        raritySymbol: "Ultra Rare",
        ocrLines: ["LOB-EN001", "89631139"],
        imageQuality: {
          isAdequateForCondition: false,
          hasBackImage: true,
          notes: ["Heavy surface glare detected"],
          isGlared: true,
          glareRatio: 0.4,
        },
      }),
      matchedCard: makeCard({
        gameSlug: "yugioh",
        cardName: "Blue-Eyes White Dragon",
        setCode: "LOB",
        cardNumber: "LOB-EN001",
        rarity: "Ultra Rare",
      }),
      decisionConfidence: 0.9,
    });
    expect(result?.card_number).toBe("LOB-EN001");
    expect(result?.set_code).toBe("LOB");
    expect(result?.rarity).toBe("Ultra Rare");
    expect(result?.needs_manual_review).toBe(true);
    expect(result?.review_reason).toContain("Glare");
  });

  it("parses Lorcana footer, gem rarity and subtitle", () => {
    const result = buildCardIdentification({
      extraction: makeExtraction({
        gameSlug: "lorcana",
        cardName: "Elsa - Spirit of Winter",
        cardNumber: null,
        setCode: null,
        raritySymbol: "rainbow hexagon",
        ocrLines: ["207/204 · EN · 5"],
      }),
      matchedCard: makeCard({
        gameSlug: "lorcana",
        cardName: "Elsa - Spirit of Winter",
        cardNumber: "207/204",
        setCode: "5",
        rarity: "enchanted",
      }),
      decisionConfidence: 0.92,
    });
    expect(result?.card_number).toBe("207/204");
    expect(result?.set_code).toBe("5");
    expect(result?.rarity).toBe("Enchanted");
    expect(result?.needs_manual_review).toBe(false);
  });

  it("applies Riftbound suffix/over-number rules", () => {
    const base = {
      extraction: makeExtraction({
        gameSlug: "riftbound",
        cardName: "Jinx",
        cardNumber: "OGN 042/298",
        raritySymbol: "circle",
      }),
      matchedCard: makeCard({
        gameSlug: "riftbound",
        cardName: "Jinx",
        setCode: "OGN",
        cardNumber: "042/298",
        rarity: "common",
      }),
      decisionConfidence: 0.92,
    };
    expect(buildCardIdentification(base)?.rarity).toBe("Common");
    expect(
      buildCardIdentification({
        ...base,
        extraction: makeExtraction({
          gameSlug: "riftbound",
          cardName: "Jinx",
          cardNumber: "OGN 301/298",
          raritySymbol: "circle",
        }),
      })?.rarity
    ).toBe("Overnumbered");
    expect(
      buildCardIdentification({
        ...base,
        extraction: makeExtraction({
          gameSlug: "riftbound",
          cardName: "Jinx",
          cardNumber: "OGN 042a/298",
          raritySymbol: "circle",
        }),
      })?.rarity
    ).toBe("Alternate Art");
  });

  it("marks One Piece parallels from the ★ star", () => {
    const result = buildCardIdentification({
      extraction: makeExtraction({
        gameSlug: "one-piece",
        cardName: "Monkey D. Luffy",
        cardNumber: "OP05-119",
        raritySymbol: "SR ★",
        variantHints: ["parallel"],
        finishHint: "foil",
      }),
      matchedCard: makeCard({
        gameSlug: "one-piece",
        cardName: "Monkey D. Luffy",
        setCode: "OP05",
        cardNumber: "OP05-119",
        rarity: "Super Rare",
      }),
      decisionConfidence: 0.92,
    });
    expect(result?.card_number).toBe("OP05-119");
    expect(result?.rarity).toBe("Super Rare");
    expect(result?.finish).toContain("Parallel / Alternate Art");
  });

  it("tags Dragon Ball Super Masters and Fusion World sub-games", () => {
    const fusion = buildCardIdentification({
      extraction: makeExtraction({
        gameSlug: "dragon-ball-super",
        cardName: "Son Goku",
        cardNumber: "FB01-001",
        raritySymbol: "SPR",
      }),
      matchedCard: makeCard({
        gameSlug: "dragon-ball-super",
        cardName: "Son Goku",
        setCode: "FB01",
        cardNumber: "FB01-001",
        rarity: "Special Rare",
      }),
      decisionConfidence: 0.92,
    });
    expect(fusion?.sub_game).toBe("Fusion World");
    expect(fusion?.rarity).toBe("Special Rare");

    const masters = buildCardIdentification({
      extraction: makeExtraction({
        gameSlug: "dragon-ball-super",
        cardName: "Son Goku",
        cardNumber: "BT24-001",
        raritySymbol: "SR",
      }),
      matchedCard: makeCard({
        gameSlug: "dragon-ball-super",
        cardName: "Son Goku",
        setCode: "BT24",
        cardNumber: "BT24-001",
        rarity: "Super Rare",
      }),
      decisionConfidence: 0.92,
    });
    expect(masters?.sub_game).toBe("Masters");
  });

  it("returns sports_metadata and flags front-only cards missing number/year", () => {
    const metadata: SportsMetadata = {
      player_name: "Victor Wembanyama",
      sport: "NBA",
      team: "San Antonio Spurs",
      brand: "Panini Prizm",
      set_name: "Prizm",
      year: 2023,
      card_number: "136",
      parallel_color: "Silver",
      serial_number: "12/99",
      is_rookie: true,
      is_autograph: true,
      is_graded: true,
      slab_company: "PSA",
      slab_grade: "10",
    };
    const complete = buildCardIdentification({
      extraction: makeExtraction({
        gameSlug: "sports",
        cardName: "Victor Wembanyama",
        raritySymbol: null,
        sportsMetadata: metadata,
      }),
      matchedCard: makeCard({
        gameSlug: "sports",
        cardName: "Victor Wembanyama",
        setName: "Prizm",
        cardNumber: "136",
        releaseYear: 2023,
      }),
      decisionConfidence: 0.92,
    });
    expect(complete?.game).toBe("Sports");
    expect(complete?.sports_metadata).toMatchObject({
      player_name: "Victor Wembanyama",
      year: 2023,
      card_number: "136",
      is_rookie: true,
      is_autograph: true,
      is_graded: true,
      slab_company: "PSA",
    });
    expect(complete?.rarity).toBe("Autograph");
    expect(complete?.needs_manual_review).toBe(false);

    const frontOnly = buildCardIdentification({
      extraction: makeExtraction({
        gameSlug: "sports",
        cardName: "Victor Wembanyama",
        imageQuality: {
          ...SIGNALS_IMAGE_QUALITY,
          hasBackImage: false,
        },
        sportsMetadata: {
          ...metadata,
          year: null,
          card_number: null,
        },
      }),
      decisionConfidence: 0.9,
    });
    expect(frontOnly?.needs_manual_review).toBe(true);
    expect(frontOnly?.review_reason).toContain("Front photo only");

    const nonExact = makeCard({
      gameSlug: "sports",
      externalProvider: "ebay_browse",
      externalId: "ebay-1",
      cardName: "Victor Wembanyama",
      setName: "Prizm",
      cardNumber: "136",
      releaseYear: 2023,
      marketValue: 250,
      currency: "USD",
      priceSource: "eBay Browse (comps)",
      metadata: { exactCatalogId: false },
    });
    const nonExactResult = buildCardIdentification({
      extraction: makeExtraction({
        gameSlug: "sports",
        cardName: "Victor Wembanyama",
        raritySymbol: null,
        sportsMetadata: metadata,
      }),
      matchedCard: nonExact,
      candidates: [{ card: nonExact, confidenceScore: 0.8 }],
      decisionConfidence: 0.8,
    });
    expect(nonExactResult?.needs_manual_review).toBe(true);
    expect(nonExactResult?.review_reason).toContain("No exact sports catalog ID");
    expect(nonExactResult?.top_candidates[0]).toMatchObject({
      name: "Victor Wembanyama",
      market_value: 250,
      currency: "USD",
      price_source: "eBay Browse (comps)",
    });
  });

  it("wraps the existing Pokémon output in the unified schema", () => {
    const card = makeCard({
      gameSlug: "pokemon",
      cardName: "Pikachu",
      setName: "Scarlet & Violet",
      setCode: "SVI",
      cardNumber: "025/165",
      rarity: "Common",
    });
    const result = buildCardIdentification({
      extraction: makeExtraction({
        gameSlug: "pokemon",
        cardName: "Pikachu",
        cardNumber: "025/165",
        setCode: "SVI",
        raritySymbol: "Common",
      }),
      matchedCard: card,
      decisionConfidence: 0.93,
    });
    expect(result?.game).toBe("Pokémon");
    expect(result?.name).toBe("Pikachu");
    expect(result?.top_candidates[0]).toMatchObject({
      game: "Pokémon",
      name: "Pikachu",
      card_number: "025/165",
    });
  });
});

describe("3-tier catalog fallback across games", () => {
  beforeEach(() => {
    vi.mocked(searchCatalogByGame).mockReset();
  });

  it("Tier 1 matches MTG set code and normalized punctuation/zeros", async () => {
    const card = makeCard({
      gameSlug: "mtg",
      externalId: "neo-451",
      cardName: "Lightning Bolt",
      setName: "Kamigawa: Neon Dynasty",
      setCode: "NEO",
      cardNumber: "451",
      rarity: "common",
    });
    vi.mocked(searchCatalogByGame).mockResolvedValue({
      gameSlug: "mtg",
      provider: "scryfall",
      providerStatus: "ok",
      cards: [card],
    });
    const result = await runThreeTierCatalogFallback({
      extraction: makeExtraction({
        gameSlug: "mtg",
        cardName: "Lightning Bolt",
        setCode: "NEO",
        setName: "Kamigawa: Neon Dynasty",
        cardNumber: "0451",
      }),
      gameSlug: "mtg",
      setCode: "NEO",
      setName: "Kamigawa: Neon Dynasty",
      conditionEstimate: "near_mint",
    });
    expect(result?.tier).toBe(1);
    expect(result?.decision.candidates[0]?.card.externalId).toBe("neo-451");
  });

  it("Tier 2 matches One Piece name + exact card_number without a denominator", async () => {
    const card = makeCard({
      gameSlug: "one-piece",
      externalProvider: "optcg",
      externalId: "op05-119",
      cardName: "Monkey D. Luffy",
      setName: "Awakening of the New Era",
      setCode: "OP05",
      cardNumber: "OP05-119",
      rarity: "super_rare",
    });
    vi.mocked(searchCatalogByGame).mockResolvedValue({
      gameSlug: "one-piece",
      provider: "optcg",
      providerStatus: "ok",
      cards: [card],
    });
    const result = await runThreeTierCatalogFallback({
      extraction: makeExtraction({
        gameSlug: "one-piece",
        cardName: "Monkey D. Luffy",
        cardNumber: "OP05-119",
        setCode: "ZZZ",
        setName: "Wrong Set",
      }),
      gameSlug: "one-piece",
      setCode: "ZZZ",
      setName: "Wrong Set",
      conditionEstimate: "near_mint",
    });
    expect(result?.tier).toBe(2);
    expect(result?.decision.candidates[0]?.card.externalId).toBe("op05-119");
    expect(result?.decision.reviewReason).toContain("OP05-119");
  });

  it("Tier 3 fuzzy matches sports player_name + year + brand and returns top 3", async () => {
    const cards = [
      makeCard({
        gameSlug: "sports",
        externalProvider: "sports",
        externalId: "best",
        cardName: "Victor Wembanyama",
        setName: "Panini Prizm",
        releaseYear: 2023,
        metadata: { playerName: "Victor Wembanyama", brand: "Panini Prizm", year: 2023 },
      }),
      makeCard({
        gameSlug: "sports",
        externalProvider: "sports",
        externalId: "wrong-brand",
        cardName: "Victor Wembanyama",
        setName: "Topps Chrome",
        releaseYear: 2023,
        metadata: { playerName: "Victor Wembanyama", brand: "Topps Chrome", year: 2023 },
      }),
      makeCard({
        gameSlug: "sports",
        externalProvider: "sports",
        externalId: "wrong-year",
        cardName: "Victor Wembanyama",
        setName: "Panini Prizm",
        releaseYear: 2019,
        metadata: { playerName: "Victor Wembanyama", brand: "Panini Prizm", year: 2019 },
      }),
      makeCard({
        gameSlug: "sports",
        externalProvider: "sports",
        externalId: "fourth",
        cardName: "Victor Wembanyama",
        setName: "Panini Mosaic",
        releaseYear: 2020,
        metadata: { playerName: "Victor Wembanyama", brand: "Panini Mosaic", year: 2020 },
      }),
    ];
    vi.mocked(searchCatalogByGame).mockResolvedValue({
      gameSlug: "sports",
      provider: "sports",
      providerStatus: "ok",
      cards,
    });
    const result = await runThreeTierCatalogFallback({
      extraction: makeExtraction({
        gameSlug: "sports",
        cardName: "Victor Wembanyama",
        cardNumber: null,
        sportsMetadata: {
          player_name: "Victor Wembanyama",
          sport: "NBA",
          team: "Spurs",
          brand: "Panini Prizm",
          set_name: "Prizm",
          year: 2023,
          card_number: null,
          parallel_color: null,
          serial_number: null,
          is_rookie: null,
          is_autograph: null,
          is_graded: null,
        },
      }),
      gameSlug: "sports",
      setCode: null,
      setName: "Prizm",
      conditionEstimate: "near_mint",
    });
    expect(result?.tier).toBe(3);
    expect(result?.decision.candidates.length).toBe(3);
    expect(result?.decision.candidates[0]?.card.externalId).toBe("best");
  });
});

describe("vision prompt game modules", () => {
  it("includes ROI and strict-enum rules for every game and sports metadata", () => {
    const all = buildVisionExtractionPrompt();
    expect(all).toContain("Magic: The Gathering ROI crops");
    expect(all).toContain("Yu-Gi-Oh! ROI crops");
    expect(all).toContain("Disney Lorcana ROI crops");
    expect(all).toContain("Riftbound ROI crops");
    expect(all).toContain("One Piece Card Game ROI crops");
    expect(all).toContain("Dragon Ball Super ROI crops");
    expect(all).toContain("Sports Cards ROI crops");
    expect(all).toContain("sportsMetadata");
    expect(all).toContain("SVP → Scarlet & Violet Black Star Promos");
    expect(all).toContain("SLD → Secret Lair Drop");
    expect(all).toContain("P-### → Set: Promotion Cards");
    expect(all).toContain("OGN = Origins");
    expect(all).toContain("Player Name as cardName");

    const sports = buildVisionExtractionPrompt("sports");
    expect(sports).toContain("Strict variant/rarity enum");
    expect(sports).toContain("back_top_crop");
    expect(sports).toContain("PSA, BGS, SGC, or CGC slab");
  });
});
