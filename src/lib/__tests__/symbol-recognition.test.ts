import { describe, expect, it } from "vitest";
import {
  areRaritiesCompatible,
  areSetCodesEquivalent,
  inferRarityFromCardIdentifiers,
  isSecretRareNumber,
  matchesSetSymbolDescription,
  normalizeRaritySymbol,
  resolveSetFromSymbols,
} from "@/lib/scanning/symbol-catalog";
import { extractTcgdexPricing } from "@/lib/scanning/catalog-adapters";
import {
  evaluateRecognitionDecision,
  scoreCandidate,
} from "@/lib/scanning/ranker";
import type {
  CatalogCardResult,
  VisionExtractionResult,
} from "@/lib/scanning/types";

function makeCard(
  overrides: Partial<CatalogCardResult> = {}
): CatalogCardResult {
  return {
    gameSlug: "pokemon",
    externalProvider: "pokemontcg",
    externalId: "ex2-69",
    cardName: "Numel",
    setName: "Sandstorm",
    setCode: "EX2",
    setSymbolUrl: null,
    cardNumber: "69/100",
    rarity: "Common",
    raritySymbol: null,
    language: "en",
    printing: "standard",
    finish: "normal",
    edition: null,
    imageUrl: null,
    releaseYear: 2003,
    marketValue: 0.25,
    currency: "USD",
    priceSource: "Pokémon TCG API (TCGplayer)",
    priceRetrievedAt: "2026-12-20T00:00:00Z",
    metadata: {},
    ...overrides,
  };
}

function makeExtraction(
  overrides: Partial<VisionExtractionResult> = {}
): VisionExtractionResult {
  return {
    provider: "gemini",
    gameSlug: "pokemon",
    cardName: "Numel",
    cardNumber: "69/100",
    setName: null,
    setCode: null,
    setSymbolDescription: "three curved claw marks",
    raritySymbol: "●",
    language: "en",
    finishHint: "non-foil",
    editionHint: null,
    variantHints: [],
    copyrightYear: 2003,
    isGraded: false,
    ocrLines: ["Numel", "69/100 ●", "©2003 Pokémon"],
    conditionEstimate: "near_mint",
    imageQuality: {
      isAdequateForCondition: true,
      hasBackImage: true,
      notes: [],
    },
    ...overrides,
  };
}

describe("Set Symbol, Printed Code Alias, and Rarity Symbol Recognition", () => {
  it("resolves printed Scarlet & Violet / SWSH codes to API set codes without conflict", () => {
    expect(areSetCodesEquivalent("pokemon", "PAL", "SV2")).toBe(true);
    expect(areSetCodesEquivalent("pokemon", "SSP", "SV8")).toBe(true);
    expect(areSetCodesEquivalent("pokemon", "MEW", "SV3PT5")).toBe(true);
    expect(areSetCodesEquivalent("pokemon", "EVS", "SWSH7")).toBe(true);
    expect(areSetCodesEquivalent("pokemon", "PAL", "SV8")).toBe(false);

    const resolved = resolveSetFromSymbols({
      gameSlug: "pokemon",
      setCode: "PAL",
    });
    expect(resolved.canonicalSetCode).toBe("SV2");
    expect(resolved.canonicalSetName).toBe("Paldea Evolved");
    expect(resolved.matchedBy).toBe("printed_code");
  });

  it("matches vintage set symbol descriptions to the right expansion and rejects conflicting symbols", () => {
    expect(
      matchesSetSymbolDescription(
        "pokemon",
        "three curved claw marks",
        "Sandstorm",
        "EX2"
      )
    ).toBe(true);
    expect(
      matchesSetSymbolDescription(
        "pokemon",
        "three curved claw marks",
        "Team Magma vs Team Aqua",
        "EX4"
      )
    ).toBe(false);

    const extraction = makeExtraction();
    const sandstormNumel = makeCard();
    const magmaNumel = makeCard({
      externalId: "ex4-64",
      cardName: "Team Magma's Numel",
      setName: "Team Magma vs Team Aqua",
      setCode: "EX4",
      cardNumber: "64/95",
      releaseYear: 2004,
    });

    const decision = evaluateRecognitionDecision(
      extraction,
      [magmaNumel, sandstormNumel],
      "pokemontcg"
    );
    expect(decision.status).toBe("matched");
    expect(decision.bestMatch?.externalId).toBe("ex2-69");
  });

  it("scores printed SV set codes (PAL) against API set codes (SV2) as a full match", () => {
    const extraction = makeExtraction({
      cardName: "Pikachu",
      cardNumber: "062/193",
      setCode: "PAL",
      setName: "Paldea Evolved",
      setSymbolDescription: "PAL box",
      raritySymbol: "●",
      copyrightYear: 2023,
      ocrLines: ["Pikachu", "PAL 062/193 ●"],
    });
    const paldeaCard = makeCard({
      externalId: "sv2-62",
      cardName: "Pikachu",
      setName: "Paldea Evolved",
      setCode: "SV2",
      cardNumber: "62/193",
      rarity: "Common",
      releaseYear: 2023,
    });

    const scored = scoreCandidate(extraction, paldeaCard);
    expect(scored.conflicts).toHaveLength(0);
    expect(scored.confidenceScore).toBeGreaterThanOrEqual(0.85);
  });

  it("normalizes visual rarity symbols across Pokémon colored stars, MTG symbol colors, and Lorcana icons", () => {
    expect(normalizeRaritySymbol("●")).toBe("common");
    expect(normalizeRaritySymbol("◆")).toBe("uncommon");
    expect(normalizeRaritySymbol("★")).toBe("rare");
    expect(normalizeRaritySymbol("two black stars")).toBe("double_rare");
    expect(normalizeRaritySymbol("two silver stars")).toBe("ultra_rare");
    expect(normalizeRaritySymbol("one gold star")).toBe("illustration_rare");
    expect(normalizeRaritySymbol("two gold stars")).toBe(
      "special_illustration_rare"
    );
    expect(normalizeRaritySymbol("three gold stars")).toBe("hyper_rare");
    expect(normalizeRaritySymbol("orange-red symbol")).toBe("mythic");
    expect(normalizeRaritySymbol("gold symbol")).toBe("rare");
    expect(normalizeRaritySymbol("rainbow hexagon")).toBe("enchanted");
    expect(areRaritiesCompatible("hyper_rare", "secret_rare")).toBe(true);
    expect(areRaritiesCompatible("common", "double_rare")).toBe(false);
  });

  it("maps every English visual symbol and Japanese code from the Pokémon TCG Rarity Guide", () => {
    // Common / Uncommon / Rare / Double Rare
    expect(normalizeRaritySymbol("●")).toBe("common");
    expect(normalizeRaritySymbol("C", "ja")).toBe("common");
    expect(normalizeRaritySymbol("◆")).toBe("uncommon");
    expect(normalizeRaritySymbol("U", "ja")).toBe("uncommon");
    expect(normalizeRaritySymbol("★")).toBe("rare");
    expect(normalizeRaritySymbol("R", "ja")).toBe("rare");
    expect(normalizeRaritySymbol("★★")).toBe("double_rare");
    expect(normalizeRaritySymbol("RR", "ja")).toBe("double_rare");

    // Ace Spec Rare (1 pink/magenta star / ACE)
    expect(normalizeRaritySymbol("pink star")).toBe("ace_spec_rare");
    expect(normalizeRaritySymbol("ACE", "ja")).toBe("ace_spec_rare");

    // Illustration Rare (1 solid gold star / AR) vs Shiny Rare (1 hollow gold star / S)
    expect(normalizeRaritySymbol("one solid gold star")).toBe("illustration_rare");
    expect(normalizeRaritySymbol("AR", "ja")).toBe("illustration_rare");
    expect(normalizeRaritySymbol("one hollow gold star")).toBe("shiny_rare");
    expect(normalizeRaritySymbol("S", "ja")).toBe("shiny_rare");

    // Ultra Rare (2 silver/white stars / JP SR)
    expect(normalizeRaritySymbol("two silver stars")).toBe("ultra_rare");
    expect(normalizeRaritySymbol("two white stars")).toBe("ultra_rare");
    expect(normalizeRaritySymbol("SR", "ja")).toBe("ultra_rare");

    // Special Illustration Rare (2 solid gold stars / SAR) vs Shiny Ultra Rare (2 hollow gold stars / SSR)
    expect(normalizeRaritySymbol("two solid gold stars")).toBe(
      "special_illustration_rare"
    );
    expect(normalizeRaritySymbol("SAR", "ja")).toBe("special_illustration_rare");
    expect(normalizeRaritySymbol("two hollow gold stars")).toBe("shiny_ultra_rare");
    expect(normalizeRaritySymbol("SSR", "ja")).toBe("shiny_ultra_rare");

    // Hyper Rare (3 solid gold stars / JP UR)
    expect(normalizeRaritySymbol("three solid gold stars")).toBe("hyper_rare");
    expect(normalizeRaritySymbol("UR", "ja")).toBe("hyper_rare");

    // Black Star Promo
    expect(normalizeRaritySymbol("black star promo")).toBe("promo");
    expect(normalizeRaritySymbol("PROMO", "ja")).toBe("promo");

    // Secret Rare collector number rule (numerator > set denominator)
    expect(isSecretRareNumber("152/151")).toBe(true);
    expect(isSecretRareNumber("276/217")).toBe(true);
    expect(isSecretRareNumber("151/151")).toBe(false);
    expect(isSecretRareNumber("062/193")).toBe(false);
  });

  it("flags rarity symbol conflict when scanned symbol contradicts catalog rarity", () => {
    const extraction = makeExtraction({
      cardName: "Pikachu ex",
      cardNumber: "057/191",
      setCode: "SSP",
      setName: "Surging Sparks",
      raritySymbol: "two black stars",
      finishHint: "holo",
      copyrightYear: 2024,
    });
    const wrongRarity = makeCard({
      externalId: "sv8-57-common",
      cardName: "Pikachu ex",
      setName: "Surging Sparks",
      setCode: "SV8",
      cardNumber: "57/191",
      rarity: "Common",
      finish: "holo",
      releaseYear: 2024,
    });

    const scored = scoreCandidate(extraction, wrongRarity);
    expect(scored.conflicts.some((c) => c.includes("Rarity conflict"))).toBe(
      true
    );
  });

  it("auto-matches Sword & Shield (SWSH vs SWSH1) and Ascended Heroes (ASC vs ME025) printed set codes", () => {
    expect(areSetCodesEquivalent("pokemon", "SWSH", "SWSH1")).toBe(true);
    expect(areSetCodesEquivalent("pokemon", "ASC", "ME025")).toBe(true);
    expect(areSetCodesEquivalent("pokemon", "XY", "XY1")).toBe(true);

    const ascExtraction = makeExtraction({
      cardName: "Pikachu ex",
      cardNumber: "276/217",
      setCode: "ASC",
      setName: "Ascended Heroes",
      setSymbolDescription: null,
      raritySymbol: "two solid gold stars",
      finishHint: "holo",
      variantHints: ["alt_art"],
      copyrightYear: 2026,
      ocrLines: ["Pikachu ex", "ASC 276/217"],
    });
    const ascCard = makeCard({
      externalId: "me02.5-276",
      cardName: "Pikachu ex",
      setName: "Ascended Heroes",
      setCode: "ME025",
      cardNumber: "276/217",
      rarity: "Special illustration rare",
      printing: "alt_art",
      finish: "holofoil",
      releaseYear: 2026,
    });

    const decision = evaluateRecognitionDecision(ascExtraction, [ascCard], "tcgdex");
    expect(decision.status).toBe("matched");
    expect(decision.bestMatch?.externalId).toBe("me02.5-276");
  });

  it("matches reverse holo against multi-finish catalog card and promotes finish + price", () => {
    const extraction = makeExtraction({
      cardName: "Pikachu",
      cardNumber: "065/202",
      setCode: "SWSH",
      setName: "Sword & Shield",
      setSymbolDescription: null,
      raritySymbol: "●",
      finishHint: "reverse_holo",
      copyrightYear: 2020,
      ocrLines: ["Pikachu", "065/202"],
    });
    const swshPikachu = makeCard({
      externalId: "swsh1-065",
      cardName: "Pikachu",
      setName: "Sword & Shield",
      setCode: "SWSH1",
      cardNumber: "65/202",
      rarity: "Common",
      finish: "normal",
      releaseYear: 2020,
      marketValue: 0.15,
      metadata: {
        availableFinishes: ["normal", "reverseHolofoil"],
        finishPrices: { normal: 0.15, reverseHolofoil: 1.25 },
      },
    });

    const decision = evaluateRecognitionDecision(extraction, [swshPikachu], "tcgdex");
    expect(decision.status).toBe("matched");
    expect(decision.bestMatch?.finish).toBe("reverseHolofoil");
    expect(decision.bestMatch?.marketValue).toBe(1.25);
  });

  it("auto-matches Flying Pikachu V (RR vs Holo Rare V) and Tera Pikachu ex 057/191", () => {
    const flyingExtraction = makeExtraction({
      cardName: "Flying Pikachu V",
      cardNumber: "006/025",
      setCode: "CEL",
      setName: "Celebrations",
      setSymbolDescription: "pikachu 25",
      raritySymbol: "RR",
      finishHint: "holo",
      copyrightYear: 2021,
    });
    const flyingCard = makeCard({
      externalId: "cel25-006",
      cardName: "Flying Pikachu V",
      setName: "Celebrations",
      setCode: "CEL25",
      cardNumber: "6/25",
      rarity: "Holo Rare V",
      finish: "holofoil",
      releaseYear: 2021,
    });
    const flyingDecision = evaluateRecognitionDecision(flyingExtraction, [flyingCard], "tcgdex");
    expect(flyingDecision.status).toBe("matched");

    const teraExtraction = makeExtraction({
      cardName: "Pikachu ex",
      cardNumber: "057/191",
      setCode: "SSP",
      setName: "Surging Sparks",
      setSymbolDescription: null,
      raritySymbol: "two silver stars",
      finishHint: "holo",
      variantHints: ["full_art"],
      copyrightYear: 2024,
    });
    const teraCard = makeCard({
      externalId: "sv08-057",
      cardName: "Pikachu ex",
      setName: "Surging Sparks",
      setCode: "SV8",
      cardNumber: "57/191",
      rarity: "Double rare",
      printing: "standard",
      finish: "holofoil",
      releaseYear: 2024,
    });
    const teraDecision = evaluateRecognitionDecision(teraExtraction, [teraCard], "tcgdex");
    expect(teraDecision.status).toBe("matched");
    expect(teraDecision.bestMatch?.externalId).toBe("sv08-057");
  });

  it("auto-matches Base Set unlimited cards without false 1st Edition conflict", () => {
    const extraction = makeExtraction({
      cardName: "Pikachu",
      cardNumber: "58/102",
      setCode: "BASE1",
      setName: "Base Set",
      setSymbolDescription: null,
      raritySymbol: "●",
      finishHint: "non-foil",
      editionHint: "unlimited",
      copyrightYear: 1999,
    });
    const basePikachu = makeCard({
      externalId: "base1-58",
      cardName: "Pikachu",
      setName: "Base Set",
      setCode: "BASE1",
      cardNumber: "58/102",
      rarity: "Common",
      finish: "normal",
      edition: null,
      releaseYear: 1999,
      metadata: { availableFinishes: ["normal", "1stEdition"] },
    });

    const decision = evaluateRecognitionDecision(extraction, [basePikachu], "tcgdex");
    expect(decision.status).toBe("matched");
    expect(decision.bestMatch?.externalId).toBe("base1-58");
  });

  it("infers Pokémon rarity deterministically from card identifiers when rarity symbols are missing", () => {
    expect(
      inferRarityFromCardIdentifiers({
        gameSlug: "pokemon",
        cardName: "Pikachu ex",
        cardNumber: "057/191",
      })
    ).toBe("double rare");

    expect(
      inferRarityFromCardIdentifiers({
        gameSlug: "pokemon",
        cardName: "Pikachu ex",
        cardNumber: "276/217",
        variantHints: ["alt_art"],
      })
    ).toBe("special illustration rare");

    expect(
      inferRarityFromCardIdentifiers({
        gameSlug: "pokemon",
        cardName: "Numel",
        cardNumber: "223/217",
        variantHints: ["alt_art"],
      })
    ).toBe("illustration rare");

    expect(
      inferRarityFromCardIdentifiers({
        gameSlug: "pokemon",
        cardName: "Pikachu",
        cardNumber: "SVP 088",
      })
    ).toBe("black star promo");

    expect(
      inferRarityFromCardIdentifiers({
        gameSlug: "pokemon",
        cardName: "Prime Catcher",
        cardNumber: "157/162",
        variantHints: ["ace_spec"],
      })
    ).toBe("ace spec rare");
  });

  it("extracts live TCGplayer USD and Cardmarket EUR market prices per finish from TCGdex", () => {
    const tcgResult = extractTcgdexPricing(
      {
        tcgplayer: {
          unit: "USD",
          updated: "2026-12-21T00:54:32Z",
          normal: { marketPrice: 0.24, midPrice: 0.27 },
          "reverse-holofoil": { marketPrice: 0.8, midPrice: 0.78 },
        },
      },
      "reverseHolofoil",
      "2026-12-21T01:00:00Z"
    );
    expect(tcgResult.marketValue).toBe(0.8);
    expect(tcgResult.currency).toBe("USD");
    expect(tcgResult.priceSource).toBe("TCGdex (TCGplayer)");
    expect(tcgResult.finishPrices).toEqual({ normal: 0.24, reverseHolofoil: 0.8 });

    const cmFallback = extractTcgdexPricing(
      {
        cardmarket: {
          unit: "EUR",
          updated: "2026-12-21T00:54:15Z",
          trend: 4.3,
          avg: 4.12,
        },
      },
      "holofoil",
      "2026-12-21T01:00:00Z"
    );
    expect(cmFallback.marketValue).toBe(4.3);
    expect(cmFallback.currency).toBe("EUR");
    expect(cmFallback.priceSource).toBe("TCGdex (Cardmarket)");
  });
});
