import { describe, expect, it } from "vitest";
import { SUPPORTED_GAMES, type SupportedGameSlug } from "@/lib/config/games";
import {
  GAME_REGISTRY,
  getUnconfiguredAdapterNotice,
} from "@/lib/scanning/game-registry";
import {
  GAME_ROUTER_PROMPT,
  mapRouterLabelToGameId,
  routeScanGame,
} from "@/lib/scanning/game-router";
import {
  hasCatalogAdapter,
  searchCatalogByGame,
} from "@/lib/scanning/catalog-adapters";
import {
  normalizeLanguageCode,
  resolveEffectiveLanguage,
} from "@/lib/scanning/language";
import { buildSessionVariantKey } from "@/lib/scanning/finish";
import { evaluateRecognitionDecision } from "@/lib/scanning/ranker";
import type {
  CatalogCardResult,
  VisionExtractionResult,
} from "@/lib/scanning/types";

function makeCard(overrides: Partial<CatalogCardResult>): CatalogCardResult {
  return {
    gameSlug: "mtg",
    externalProvider: "catalog",
    externalId: "card-1",
    cardName: "Card",
    setName: "Set",
    setCode: "SET",
    setSymbolUrl: null,
    cardNumber: "001",
    rarity: "Common",
    raritySymbol: null,
    language: "en",
    printing: "standard",
    finish: "non-foil",
    edition: null,
    imageUrl: "https://example.com/card.jpg",
    imageSignature: null,
    releaseYear: 2024,
    marketValue: null,
    currency: null,
    priceSource: null,
    priceRetrievedAt: null,
    metadata: { availableFinishes: ["non-foil"] },
    ...overrides,
  };
}

function makeExtraction(
  overrides: Partial<VisionExtractionResult>
): VisionExtractionResult {
  return {
    provider: "gemini",
    gameSlug: "mtg",
    cardName: "Card",
    cardNumber: "001",
    setName: null,
    setCode: "SET",
    setSymbolDescription: null,
    raritySymbol: null,
    language: "en",
    finishHint: "non-foil",
    editionHint: null,
    variantHints: [],
    copyrightYear: 2024,
    imageSignature: null,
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

describe("Issue 5: supported game registry drift prevention", () => {
  it("aligns SUPPORTED_GAMES, GAME_REGISTRY, prompt, and catalog adapters", async () => {
    for (const game of SUPPORTED_GAMES) {
      expect(GAME_REGISTRY[game.slug], game.slug).toBeDefined();
      expect(GAME_ROUTER_PROMPT).toContain(game.slug);
      expect(mapRouterLabelToGameId(game.name), game.name).toBe(game.slug);
      expect(mapRouterLabelToGameId(game.slug), game.slug).toBe(game.slug);
      expect(hasCatalogAdapter(game.slug), game.slug).toBe(game.slug !== "naruto");
    }
    expect(Object.keys(GAME_REGISTRY)).toHaveLength(SUPPORTED_GAMES.length);
  });

  it("routes Naruto to review with an explicit unconfigured adapter reason", async () => {
    const route = await routeScanGame({
      gameHint: "Naruto Card Game",
      classifyImage: false,
    });
    expect(route).toEqual({ gameSlug: "naruto", source: "filter" });

    const catalog = await searchCatalogByGame({ gameSlug: "naruto", query: "Naruto" });
    expect(catalog.provider).toBe("unconfigured_adapter");
    expect(catalog.providerStatus).toBe("not_connected");
    expect(catalog.message).toContain("Manual selection required");
    expect(getUnconfiguredAdapterNotice("naruto")).toContain(
      "auto-catalog not yet enabled for Naruto"
    );
    expect(getUnconfiguredAdapterNotice("mtg")).toBeNull();
  });

  it.each([
    ["star-wars-unlimited", "Star Wars: Unlimited", "SWU"],
    ["flesh-and-blood", "Flesh and Blood", "FAB"],
    ["digimon", "Digimon", "Digimon Card Game"],
    ["dragon-ball-super", "Dragon Ball Super", "DBS"],
    ["sports", "Sports Cards", "basketball"],
  ] as const)("routes %s from labels and aliases", async (slug, label, alias) => {
    expect(mapRouterLabelToGameId(label)).toBe(slug);
    expect(mapRouterLabelToGameId(alias)).toBe(slug);
    expect((await routeScanGame({ gameHint: label, classifyImage: false })).gameSlug).toBe(slug);
  });
});

describe("Issue 6: effective language resolution", () => {
  it("normalizes aliases and rejects unknown values", () => {
    expect(normalizeLanguageCode("Japanese")).toBe("ja");
    expect(normalizeLanguageCode("jp")).toBe("ja");
    expect(normalizeLanguageCode("ja-JP")).toBe("ja");
    expect(normalizeLanguageCode("English")).toBe("en");
    expect(normalizeLanguageCode("eng")).toBe("en");
    expect(normalizeLanguageCode("Traditional Chinese")).toBe("zh-hant");
    expect(normalizeLanguageCode("zh-TW")).toBe("zh-hant");
    expect(normalizeLanguageCode("klingon")).toBeNull();
    expect(normalizeLanguageCode(null)).toBeNull();
  });

  it("trusts Japanese vision when the catalog value is a provider default", () => {
    expect(
      resolveEffectiveLanguage(
        { vision_raw: { language: "Japanese" } },
        { language: "en", language_source: "provider_default" }
      )
    ).toEqual({ language: "ja", needsReview: false });
  });

  it("flags a conflict when provider-verified catalog language disagrees with vision", () => {
    expect(
      resolveEffectiveLanguage(
        { vision_raw: { language: "ja" } },
        { language: "en", language_source: "provider_verified" }
      )
    ).toEqual({
      language: "en",
      needsReview: true,
      conflict: { vision: "ja", catalog: "en" },
    });
  });

  it("lets a manual override win over both vision and catalog", () => {
    expect(
      resolveEffectiveLanguage(
        { language_override: "fr", vision_raw: { language: "ja" } },
        { language: "en", language_source: "provider_verified" }
      )
    ).toEqual({ language: "fr", needsReview: false });
  });

  it("falls back cleanly for an invalid vision language", () => {
    expect(
      resolveEffectiveLanguage(
        { vision_raw: { language: "not-a-language" } },
        { language: "de", language_source: "provider_verified" }
      )
    ).toEqual({ language: "de", needsReview: false });
    expect(resolveEffectiveLanguage({ vision_raw: {} }, null)).toEqual({
      language: "en",
      needsReview: false,
    });
  });

  it("keeps Japanese and English copies in different variant keys", () => {
    const card = {
      id: "cat-1",
      finish: "normal",
      language: "en",
      language_source: "provider_default" as const,
    };
    expect(
      buildSessionVariantKey(
        { vision_raw: { language: "ja" }, finish_override: "normal" },
        card
      )
    ).toBe("cat-1|normal|ja");
    expect(
      buildSessionVariantKey(
        { vision_raw: { language: "en" }, finish_override: "normal" },
        card
      )
    ).toBe("cat-1|normal|en");
  });

  it("does not penalize a provider-default catalog card for Japanese vision", () => {
    const extraction = makeExtraction({
      cardName: "リザードンex",
      cardNumber: "201/165",
      setCode: "SV2A",
      raritySymbol: "SAR",
      language: "ja",
      ocrLines: ["リザードンex", "201/165 SAR", "SV2a"],
    });
    const card = makeCard({
      gameSlug: "pokemon",
      externalProvider: "tcgdex",
      externalId: "sv2a-201",
      cardName: "リザードンex",
      setName: "Pokémon Card 151",
      setCode: "SV2A",
      cardNumber: "201/165",
      rarity: "Special Illustration Rare",
      language: "en",
      language_source: "provider_default",
      printing: "alt_art",
      finish: "holo",
      releaseYear: 2023,
      metadata: { availableFinishes: ["holo"] },
    });
    const decision = evaluateRecognitionDecision(extraction, [card], "tcgdex");
    expect(decision.status).toBe("matched");
    expect(decision.bestMatch?.language).toBe("en");
  });
});

describe("Issue 5: synthetic multi-game recognition coverage", () => {
  it.each([
    {
      slug: "dragon-ball-super" as SupportedGameSlug,
      provider: "tcgcsv",
      name: "Son Goku, Reborn",
      number: "BT24-001",
      set: "BT24",
      rarity: "Leader",
      symbol: "Leader",
      year: 2024,
    },
    {
      slug: "star-wars-unlimited" as SupportedGameSlug,
      provider: "swudb",
      name: "Luke Skywalker - Jedi Knight",
      number: "SOR-001",
      set: "SOR",
      rarity: "Rare",
      symbol: "Rare",
      year: 2024,
    },
    {
      slug: "flesh-and-blood" as SupportedGameSlug,
      provider: "goagain",
      name: "Rhinar, Reckless Rampage",
      number: "WTR001",
      set: "WTR",
      rarity: "Majestic",
      symbol: "Majestic",
      year: 2019,
    },
    {
      slug: "digimon" as SupportedGameSlug,
      provider: "digimoncard",
      name: "Agumon",
      number: "BT1-010",
      set: "BT01",
      rarity: "Common",
      symbol: "Common",
      year: 2020,
    },
  ])("matches a synthetic $slug card", ({ slug, provider, name, number, set, rarity, symbol, year }) => {
    const extraction = makeExtraction({
      gameSlug: slug,
      cardName: name,
      cardNumber: number,
      setCode: set,
      raritySymbol: symbol,
      language: "en",
      copyrightYear: year,
    });
    const decision = evaluateRecognitionDecision(
      extraction,
      [
        makeCard({
          gameSlug: slug,
          externalProvider: provider,
          externalId: `${slug}-1`,
          cardName: name,
          setName: `${set} Set`,
          setCode: set,
          cardNumber: number,
          rarity,
          finish: "non-foil",
          releaseYear: year,
        }),
      ],
      provider
    );
    expect(decision.status).toBe("matched");
    expect(decision.bestMatch?.gameSlug).toBe(slug);
  });

  it("keeps Naruto candidates in review instead of auto-matching another game", () => {
    const extraction = makeExtraction({
      gameSlug: "naruto",
      cardName: "Naruto Uzumaki",
      cardNumber: "N-001",
      setCode: "N",
      raritySymbol: "Rare",
      language: "ja",
    });
    const decision = evaluateRecognitionDecision(
      extraction,
      [
        makeCard({
          gameSlug: "naruto",
          externalProvider: "catalog",
          externalId: "naruto-1",
          cardName: "Naruto Uzumaki",
          setName: "Naruto",
          setCode: "N",
          cardNumber: "N-001",
          rarity: "Rare",
        }),
      ],
      "unconfigured_adapter"
    );
    expect(decision.reviewReason).not.toBeNull();
    expect(decision.bestMatch?.gameSlug).not.toBe("pokemon");
  });
});
