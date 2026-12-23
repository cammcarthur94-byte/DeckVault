import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  POKEMON_REFERENCE,
  POKEMON_REFERENCE_SETS,
  findPokemonSetByCode,
  findPokemonSetsByPrintedTotal,
} from "@/lib/scanning/pokemon-reference";
import {
  computePokemonRoiBoxes,
  cropPokemonRois,
} from "@/lib/scanning/pokemon-roi";
import { preprocessCardImageForRecognition } from "@/lib/scanning/image-preprocess";
import {
  buildPokemonIdentification,
  classifyPokemonRarityFromObservation,
  verifyPokemonSet,
} from "@/lib/scanning/pokemon-recognition";
import type {
  CatalogCardResult,
  PokemonRarityObservation,
  VisionExtractionResult,
} from "@/lib/scanning/types";

function makeExtraction(
  overrides: Partial<VisionExtractionResult> = {}
): VisionExtractionResult {
  return {
    provider: "gemini",
    gameSlug: "pokemon",
    cardName: "Pikachu",
    cardNumber: "025/165",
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
      hasBackImage: false,
      notes: [],
    },
    ...overrides,
  };
}

function makeCatalogCard(
  overrides: Partial<CatalogCardResult> = {}
): CatalogCardResult {
  return {
    gameSlug: "pokemon",
    externalProvider: "tcgdex",
    externalId: "en:sv:1",
    cardName: "Pikachu",
    setName: "Scarlet & Violet",
    setCode: "SVI",
    setSymbolUrl: null,
    cardNumber: "025/165",
    rarity: "Common",
    raritySymbol: null,
    language: "en",
    printing: null,
    finish: null,
    edition: null,
    imageUrl: null,
    releaseYear: 2023,
    marketValue: null,
    currency: null,
    priceSource: null,
    priceRetrievedAt: null,
    metadata: {},
    ...overrides,
  };
}

describe("Pokémon TCG reference lookup", () => {
  it("covers Base Set (1999) through Delta Reign (2026) with all eras", () => {
    expect(POKEMON_REFERENCE_SETS.length).toBeGreaterThan(120);
    expect(POKEMON_REFERENCE.eras).toEqual([
      "WotC",
      "e-Card",
      "EX",
      "DP",
      "Platinum",
      "HGSS",
      "BW",
      "XY",
      "SM",
      "SWSH",
      "SV",
      "Mega",
    ]);

    const base = findPokemonSetByCode("BS");
    expect(base).toMatchObject({
      set_name: "Base Set",
      release_year: 1999,
      era: "WotC",
    });

    const delta = findPokemonSetByCode("DLR");
    expect(delta).toMatchObject({
      set_name: "Delta Reign",
      release_year: 2026,
      era: "Mega",
    });
  });

  it("contains every required 2023-2026 set code with the right name and year", () => {
    const expected: Record<string, { name: string; year: number }> = {
      SVI: { name: "Scarlet & Violet", year: 2023 },
      PAL: { name: "Paldea Evolved", year: 2023 },
      OBF: { name: "Obsidian Flames", year: 2023 },
      MEW: { name: "151", year: 2023 },
      PAR: { name: "Paradox Rift", year: 2023 },
      PAF: { name: "Paldean Fates", year: 2024 },
      TEF: { name: "Temporal Forces", year: 2024 },
      TWM: { name: "Twilight Masquerade", year: 2024 },
      SFA: { name: "Shrouded Fable", year: 2024 },
      SCR: { name: "Stellar Crown", year: 2024 },
      SSP: { name: "Surging Sparks", year: 2024 },
      PRE: { name: "Prismatic Evolutions", year: 2025 },
      JTG: { name: "Journey Together", year: 2025 },
      DRI: { name: "Destined Rivals", year: 2025 },
      BLK: { name: "Black Bolt", year: 2025 },
      WHT: { name: "White Flare", year: 2025 },
      MEG: { name: "Mega Evolution", year: 2025 },
      PFL: { name: "Phantasmal Flames", year: 2025 },
      ASC: { name: "Ascended Heroes", year: 2026 },
      POR: { name: "Perfect Order", year: 2026 },
      CRI: { name: "Chaos Rising", year: 2026 },
      PBL: { name: "Pitch Black", year: 2026 },
      "30C": { name: "30th Celebration", year: 2026 },
      DLR: { name: "Delta Reign", year: 2026 },
    };

    for (const [code, exp] of Object.entries(expected)) {
      const set = findPokemonSetByCode(code);
      expect(set, `missing set code ${code}`).not.toBeNull();
      expect(set?.set_name).toBe(exp.name);
      expect(set?.release_year).toBe(exp.year);
    }

    // Regulation mark prefix glued onto a printed code still resolves.
    expect(findPokemonSetByCode("HPBL")?.set_name).toBe("Pitch Black");
  });

  it("includes all 14 modern rarity symbol definitions", () => {
    expect(POKEMON_REFERENCE.rarity_symbols).toHaveLength(14);
    const defs = POKEMON_REFERENCE.rarity_symbols.map((r) => r.definition);
    expect(defs).toContain("1 solid black circle");
    expect(defs).toContain("1 solid black diamond");
    expect(defs).toContain("1 solid black star");
    expect(defs).toContain("2 hollow black stars (white outline)");
    expect(defs).toContain("1 solid magenta/pink star (white outline)");
    expect(defs).toContain("1 hollow gold star");
    expect(defs).toContain("2 hollow gold stars");
    expect(defs).toContain("2 solid silver/grey stars (white outline)");
    expect(defs).toContain("2 stars (1 magenta/purple, 1 green)");
    expect(defs).toContain("1 solid gold star (white outline)");
    expect(defs).toContain("2 solid gold stars (white outline)");
    expect(defs).toContain("3 solid gold stars in a triangle (white outline)");
    expect(defs).toContain("2 stars (1 black with white outline, 1 solid white)");
    expect(defs).toContain(
      "1 four-pointed yellow/gold diamond star with black outlines"
    );
  });

  it("indexes printed collector totals for legacy denominator checks", () => {
    expect(findPokemonSetsByPrintedTotal(102).some((s) => s.set_code === "BS")).toBe(
      true
    );
    expect(findPokemonSetsByPrintedTotal(144).some((s) => s.set_code === "SK")).toBe(
      true
    );
    expect(
      findPokemonSetsByPrintedTotal(198).some((s) => s.set_code === "SVI")
    ).toBe(true);
  });
});

describe("Pokémon ROI cropping helper", () => {
  it("computes the required normalized crop boxes", () => {
    const boxes = computePokemonRoiBoxes(1000, 1400);
    expect(boxes.header_crop).toEqual({
      left: 0,
      top: 0,
      width: 1000,
      height: 210,
    });
    expect(boxes.bottom_left_crop).toEqual({
      left: 0,
      top: 1190,
      width: 250,
      height: 210,
    });
    expect(boxes.bottom_right_crop).toEqual({
      left: 750,
      top: 1190,
      width: 250,
      height: 210,
    });
    expect(boxes.footer_crop).toEqual({
      left: 200,
      top: 1288,
      width: 600,
      height: 112,
    });
  });

  it("generates high-resolution base64 crops from a card image", async () => {
    const card = await sharp({
      create: {
        width: 1000,
        height: 1400,
        channels: 3,
        background: { r: 180, g: 190, b: 200 },
      },
    })
      .jpeg({ quality: 92 })
      .toBuffer();

    const crops = await cropPokemonRois(card);
    expect(crops).not.toBeNull();
    expect(crops!.headerCropBase64).toBeTruthy();
    expect(crops!.bottomLeftCropBase64).toBeTruthy();
    expect(crops!.bottomRightCropBase64).toBeTruthy();
    expect(crops!.footerCropBase64).toBeTruthy();

    const headerMeta = await sharp(
      Buffer.from(crops!.headerCropBase64!, "base64")
    ).metadata();
    expect(headerMeta.width).toBe(1200);

    const leftMeta = await sharp(
      Buffer.from(crops!.bottomLeftCropBase64!, "base64")
    ).metadata();
    expect(leftMeta.width).toBe(900);

    const rightMeta = await sharp(
      Buffer.from(crops!.bottomRightCropBase64!, "base64")
    ).metadata();
    expect(rightMeta.width).toBe(900);
  });

  it("includes Pokémon ROI crops in preprocessing output", async () => {
    const input = await sharp({
      create: {
        width: 1200,
        height: 1600,
        channels: 3,
        background: { r: 210, g: 205, b: 195 },
      },
    })
      .jpeg({ quality: 92 })
      .toBuffer();

    const processed = await preprocessCardImageForRecognition(input);
    expect(processed.pokemonCrops).not.toBeNull();
    expect(processed.pokemonCrops?.bottomLeftCropBase64).toBeTruthy();
    expect(processed.pokemonCrops?.bottomRightCropBase64).toBeTruthy();
    expect(processed.pokemonCrops?.footerCropBase64).toBeTruthy();
  });
});

describe("Two-path Pokémon set & year verification", () => {
  it("Path A locks set and year from a 2023-2026 set code box", () => {
    const result = verifyPokemonSet({
      setCode: "PBL",
      cardNumber: "12/84",
      copyrightYear: 2026,
      setCodeBoxDetected: true,
      catalogSetCode: "PBL",
      catalogSetName: "Pitch Black",
      catalogReleaseYear: 2026,
    });
    expect(result.path).toBe("A");
    expect(result.locked).toBe(true);
    expect(result.setCode).toBe("PBL");
    expect(result.setName).toBe("Pitch Black");
    expect(result.year).toBe(2026);
    expect(result.conflicts).toEqual([]);
  });

  it("Path A flags an unrecognized or mismatched modern set code", () => {
    const unknown = verifyPokemonSet({
      setCode: "ZZZ",
      setCodeBoxDetected: true,
    });
    expect(unknown.path).toBe("A");
    expect(unknown.locked).toBe(false);
    expect(unknown.conflicts.join(" ")).toContain("ZZZ");

    const mismatch = verifyPokemonSet({
      setCode: "DLR",
      setCodeBoxDetected: true,
      catalogSetCode: "MEP",
      catalogSetName: "Mega Evolution Black Star Promos",
      catalogReleaseYear: 2025,
    });
    expect(mismatch.path).toBe("A");
    expect(mismatch.locked).toBe(false);
    expect(mismatch.conflicts.length).toBeGreaterThan(0);
  });

  it("Path B cross-verifies legacy set symbol, copyright year, and denominator", () => {
    const skyridge = verifyPokemonSet({
      setName: "Skyridge",
      setSymbolDescription: "mountain peaks",
      copyrightYear: 2003,
      cardNumber: "12/144",
    });
    expect(skyridge.path).toBe("B");
    expect(skyridge.locked).toBe(true);
    expect(skyridge.setName).toBe("Skyridge");
    expect(skyridge.year).toBe(2003);
    expect(skyridge.setCode).toBe("SK");

    const base = verifyPokemonSet({
      setName: "Base Set",
      setSymbolDescription: "base set",
      copyrightYear: 1999,
      cardNumber: "4/102",
    });
    expect(base.path).toBe("B");
    expect(base.locked).toBe(true);
    expect(base.setName).toBe("Base Set");
    expect(base.year).toBe(1999);
  });

  it("Path B flags legacy year/denominator contradictions", () => {
    const result = verifyPokemonSet({
      setName: "Skyridge",
      setSymbolDescription: "mountain peaks",
      copyrightYear: 2004,
      cardNumber: "12/144",
    });
    expect(result.path).toBe("B");
    expect(result.locked).toBe(false);
    expect(result.conflicts.join(" ")).toContain("Copyright year 2004");
  });
});

describe("Rarity symbol rubric classification", () => {
  it("maps all 14 modern symbol observations to exact rarity tiers", () => {
    const obs = (
      shape: string,
      count: number,
      fill: string,
      color: string,
      outline: string | null = null
    ): PokemonRarityObservation => ({
      crop: "bottom_left",
      shape,
      count,
      fill,
      color,
      outline,
      mappedRarity: null,
    });

    const cases: Array<[PokemonRarityObservation, string]> = [
      [obs("circle", 1, "solid", "black"), "Common"],
      [obs("diamond", 1, "solid", "black"), "Uncommon"],
      [obs("star", 1, "solid", "black"), "Rare"],
      [obs("star", 2, "hollow", "black", "white"), "Double Rare"],
      [obs("star", 1, "solid", "magenta/pink", "white"), "ACE SPEC Rare"],
      [obs("star", 1, "hollow", "gold"), "Shiny Rare"],
      [obs("star", 2, "hollow", "gold"), "Shiny Ultra Rare"],
      [obs("star", 2, "solid", "silver/grey", "white"), "Ultra Rare"],
      [obs("star", 2, "mixed", "magenta/purple and green"), "Mega Attack Rare"],
      [obs("star", 1, "solid", "gold", "white"), "Illustration Rare"],
      [obs("star", 2, "solid", "gold", "white"), "Special Illustration Rare"],
      [obs("star", 3, "solid", "gold", "white"), "Hyper Rare"],
      [obs("star", 2, "mixed", "black and white"), "Black White Rare"],
      [
        obs("four-pointed star", 1, "solid", "yellow/gold", "black"),
        "Mega Hyper Rare",
      ],
    ];

    for (const [observation, expected] of cases) {
      expect(
        classifyPokemonRarityFromObservation(observation),
        `${observation.shape} ${observation.count} ${observation.fill} ${observation.color}`
      ).toBe(expected);
    }
  });
});

describe("Pokémon identification output", () => {
  it("returns the strict modern schema and locks set/year from set code", () => {
    const result = buildPokemonIdentification({
      extraction: makeExtraction({
        cardName: "Mega Rayquaza ex",
        cardNumber: "103/141",
        setCode: "DLR",
        setName: "Delta Reign",
        raritySymbol: "Special Illustration Rare",
        copyrightYear: 2026,
        pokemonObservations: {
          setCodeBoxDetected: true,
          rarity: {
            crop: "bottom_left",
            shape: "star",
            count: 2,
            fill: "solid",
            color: "gold",
            outline: "white",
            mappedRarity: "Special Illustration Rare",
          },
          finish: {
            artworkSheen: false,
            textBoxSheen: false,
            borderSheen: false,
            reverseHoloPattern: false,
            texturedLines: false,
            fullArt: false,
            specialPattern: null,
          },
          condition: {
            cornerWhitening: "none",
            edgeWhitening: "none",
            creases: false,
            scratches: false,
            heavyWear: false,
          },
        },
        foilCues: {
          artworkFoil: false,
          bodyOrTextBoxFoil: false,
          fullCardFoil: false,
          texturedSurface: false,
          specialFoilPattern: null,
          finishHint: "non-foil",
        },
      }),
      matchedCard: makeCatalogCard({
        cardName: "Mega Rayquaza ex",
        setName: "Delta Reign",
        setCode: "DLR",
        cardNumber: "103/141",
        rarity: "Special Illustration Rare",
        releaseYear: 2026,
      }),
      decisionConfidence: 0.93,
    });

    expect(result).toEqual({
      game: "Pokémon",
      name: "Mega Rayquaza ex",
      card_number: "103/141",
      set: "Delta Reign",
      set_code: "DLR",
      rarity: "Special Illustration Rare",
      year: 2026,
      finish: "Non-Holo",
      condition: "NM",
      confidence_score: 0.93,
      needs_manual_review: false,
      review_reason: null,
    });
  });

  it("maps foil observations to the five finish values", () => {
    const base = makeExtraction({
      cardNumber: "025/165",
      setCode: "SVI",
      pokemonObservations: {
        setCodeBoxDetected: true,
        rarity: null,
        finish: {
          artworkSheen: false,
          textBoxSheen: false,
          borderSheen: false,
          reverseHoloPattern: false,
          texturedLines: false,
          fullArt: false,
          specialPattern: null,
        },
        condition: null,
      },
    });

    const run = (foilCues: VisionExtractionResult["foilCues"]) =>
      buildPokemonIdentification({
        extraction: makeExtraction({ ...base, foilCues }),
        decisionConfidence: 0.9,
      })?.finish;

    expect(
      run({
        artworkFoil: true,
        bodyOrTextBoxFoil: false,
        fullCardFoil: false,
        texturedSurface: false,
        specialFoilPattern: null,
      })
    ).toBe("Holo");

    expect(
      run({
        artworkFoil: false,
        bodyOrTextBoxFoil: true,
        fullCardFoil: false,
        texturedSurface: false,
        specialFoilPattern: null,
      })
    ).toBe("Reverse Holo");

    expect(
      run({
        artworkFoil: true,
        bodyOrTextBoxFoil: true,
        fullCardFoil: true,
        texturedSurface: true,
        specialFoilPattern: null,
      })
    ).toBe("Full Art / Textured");

    expect(
      run({
        artworkFoil: true,
        bodyOrTextBoxFoil: true,
        fullCardFoil: true,
        texturedSurface: false,
        specialFoilPattern: "Poké Ball",
      })
    ).toBe("Poké Ball / Master Ball Foil");
  });

  it("flags glare/low confidence and explains why manual review is needed", () => {
    const result = buildPokemonIdentification({
      extraction: makeExtraction({
        setCode: "SVI",
        raritySymbol: "Ultra Rare",
        pokemonObservations: {
          setCodeBoxDetected: true,
          rarity: null,
          finish: null,
          condition: null,
        },
        foilCues: {
          artworkFoil: true,
          bodyOrTextBoxFoil: false,
          fullCardFoil: false,
          texturedSurface: false,
          specialFoilPattern: null,
          finishHint: "holo",
        },
        imageQuality: {
          isAdequateForCondition: false,
          hasBackImage: false,
          notes: ["Heavy surface glare detected"],
          isGlared: true,
          glareRatio: 0.4,
          isBlurry: false,
          sharpnessScore: 80,
        },
      }),
      decisionConfidence: 0.95,
    });

    expect(result).not.toBeNull();
    expect(result!.finish).toBe("Holo");
    expect(result!.needs_manual_review).toBe(true);
    expect(result!.review_reason).toContain("Glare");
    expect(result!.confidence_score).toBeLessThanOrEqual(0.8);
  });

  it("supports legacy cards using symbol, year, and denominator", () => {
    const result = buildPokemonIdentification({
      extraction: makeExtraction({
        cardName: "Charizard",
        cardNumber: "4/102",
        setName: null,
        setCode: null,
        setSymbolDescription: "base set",
        raritySymbol: "Rare",
        copyrightYear: 1999,
        pokemonObservations: {
          setCodeBoxDetected: false,
          rarity: {
            crop: "bottom_right",
            shape: "star",
            count: 1,
            fill: "solid",
            color: "black",
            outline: null,
            mappedRarity: "Rare",
          },
          finish: null,
          condition: null,
        },
        imageQuality: {
          isAdequateForCondition: true,
          hasBackImage: false,
          notes: [],
        },
      }),
      decisionConfidence: 0.9,
    });

    expect(result).not.toBeNull();
    expect(result!.set).toBe("Base Set");
    expect(result!.year).toBe(1999);
    expect(result!.rarity).toBe("Rare");
  });

  it("returns null for non-Pokémon cards", () => {
    const result = buildPokemonIdentification({
      extraction: makeExtraction({ gameSlug: "mtg" }),
    });
    expect(result).toBeNull();
  });
});
