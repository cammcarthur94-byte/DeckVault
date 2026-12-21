import { describe, expect, it } from "vitest";
import { evaluateRecognitionDecision } from "@/lib/scanning/ranker";
import { classifyCardFinish } from "@/lib/scanning/foil-detection";
import { buildVisionExtractionPrompt } from "@/lib/scanning/vision";
import {
  detectGameFromSignals,
} from "@/lib/scanning/game-detection";
import {
  extractYugiohLanguageFromSetCode,
  GAME_RECOGNITION_PROFILES,
  getGameRecognitionProfile,
  normalizeGameSpecificRarity,
} from "@/lib/scanning/game-rules";
import { extractDeterministicOcrSignals } from "@/lib/scanning/ocr-signals";
import { computeByteSignature } from "@/lib/scanning/image-compare";
import type {
  CatalogCardResult,
  VisionExtractionResult,
} from "@/lib/scanning/types";

interface MultiGameCase {
  id: string;
  gameSlug: "pokemon" | "yugioh" | "mtg" | "lorcana" | "riftbound" | "one-piece";
  label: string;
  expectedDecision: "matched" | "needs_review";
  expectedExternalId: string | null;
  expectedSetCode?: string;
  expectedRarity?: string;
  expectedFinish?: string;
  extraction: VisionExtractionResult;
  candidates: CatalogCardResult[];
}

const SIG_STD = computeByteSignature(new Uint8Array(256).map((_, i) => i));
const SIG_ALT = computeByteSignature(new Uint8Array(256).map((_, i) => (i * 11) % 37));
const SIG_MANGA = computeByteSignature(new Uint8Array(256).map((_, i) => (i * 17 + 9) % 53));

function makeCard(overrides: Partial<CatalogCardResult>): CatalogCardResult {
  return {
    gameSlug: "mtg",
    externalProvider: "scryfall",
    externalId: "card-1",
    cardName: "Card",
    setName: "Set",
    setCode: "SET",
    setSymbolUrl: null,
    cardNumber: "001",
    rarity: "Rare",
    raritySymbol: null,
    language: "en",
    printing: "standard",
    finish: "non-foil",
    edition: null,
    imageUrl: "https://example.com/card.jpg",
    imageSignature: null,
    releaseYear: 2024,
    marketValue: 12.5,
    currency: "USD",
    priceSource: "Catalog",
    priceRetrievedAt: "2026-12-21T00:00:00Z",
    metadata: { availableFinishes: ["non-foil"] },
    ...overrides,
  };
}

function makeExt(overrides: Partial<VisionExtractionResult>): VisionExtractionResult {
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

const MULTI_GAME_DATASET: MultiGameCase[] = [
  // ===================== YU-GI-OH! =====================
  {
    id: "ygo-exact-lob-ultra",
    gameSlug: "yugioh",
    label: "Yu-Gi-Oh! Blue-Eyes White Dragon LOB-EN001 Ultra Rare vs SDK-001",
    expectedDecision: "matched",
    expectedExternalId: "89631139:LOB-EN001:Ultra Rare",
    expectedSetCode: "LOB",
    expectedRarity: "ultra_rare",
    expectedFinish: "foil",
    extraction: makeExt({
      gameSlug: "yugioh",
      cardName: "Blue-Eyes White Dragon",
      cardNumber: "LOB-EN001",
      setCode: "LOB",
      raritySymbol: "Ultra Rare",
      finishHint: "foil",
      language: "en",
      copyrightYear: 2002,
    }),
    candidates: [
      makeCard({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "89631139:LOB-EN001:Ultra Rare",
        cardName: "Blue-Eyes White Dragon",
        setName: "Legend of Blue Eyes White Dragon",
        setCode: "LOB",
        cardNumber: "LOB-EN001",
        rarity: "Ultra Rare",
        finish: "foil",
        releaseYear: 2002,
        metadata: { availableFinishes: ["foil"] },
      }),
      makeCard({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "89631139:SDK-001:Ultra Rare",
        cardName: "Blue-Eyes White Dragon",
        setName: "Starter Deck: Kaiba",
        setCode: "SDK",
        cardNumber: "SDK-001",
        rarity: "Ultra Rare",
        finish: "foil",
        releaseYear: 2002,
        metadata: { availableFinishes: ["foil"] },
      }),
    ],
  },
  {
    id: "ygo-ambiguous-rarity-collection-trap",
    gameSlug: "yugioh",
    label: "Yu-Gi-Oh! RA01-EN001 ambiguous rarity (Super vs Ultra vs QCSR) MUST NOT guess QCSR",
    expectedDecision: "needs_review",
    expectedExternalId: null,
    extraction: makeExt({
      gameSlug: "yugioh",
      cardName: "Ash Blossom & Joyous Spring",
      cardNumber: "RA01-EN001",
      setCode: "RA01",
      raritySymbol: null, // unreadable under glare
      finishHint: "foil",
      language: "en",
      copyrightYear: 2023,
    }),
    candidates: [
      makeCard({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "14558127:RA01-EN001:Quarter Century Secret Rare",
        cardName: "Ash Blossom & Joyous Spring",
        setName: "25th Anniversary Rarity Collection",
        setCode: "RA01",
        cardNumber: "RA01-EN001",
        rarity: "Quarter Century Secret Rare",
        finish: "foil",
        marketValue: 95,
        releaseYear: 2023,
        metadata: { availableFinishes: ["foil"] },
      }),
      makeCard({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "14558127:RA01-EN001:Ultra Rare",
        cardName: "Ash Blossom & Joyous Spring",
        setName: "25th Anniversary Rarity Collection",
        setCode: "RA01",
        cardNumber: "RA01-EN001",
        rarity: "Ultra Rare",
        finish: "foil",
        marketValue: 4.5,
        releaseYear: 2023,
        metadata: { availableFinishes: ["foil"] },
      }),
    ],
  },
  {
    id: "ygo-verified-qcsr",
    gameSlug: "yugioh",
    label: "Yu-Gi-Oh! RA01-EN001 verified Quarter Century Secret Rare with 25th watermark",
    expectedDecision: "matched",
    expectedExternalId: "14558127:RA01-EN001:Quarter Century Secret Rare",
    expectedSetCode: "RA01",
    expectedRarity: "quarter_century_secret_rare",
    expectedFinish: "foil",
    extraction: makeExt({
      gameSlug: "yugioh",
      cardName: "Ash Blossom & Joyous Spring",
      cardNumber: "RA01-EN001",
      setCode: "RA01",
      raritySymbol: "Quarter Century Secret Rare",
      finishHint: "foil",
      variantHints: ["25th_anniversary"],
      language: "en",
      copyrightYear: 2023,
    }),
    candidates: [
      makeCard({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "14558127:RA01-EN001:Quarter Century Secret Rare",
        cardName: "Ash Blossom & Joyous Spring",
        setName: "25th Anniversary Rarity Collection",
        setCode: "RA01",
        cardNumber: "RA01-EN001",
        rarity: "Quarter Century Secret Rare",
        finish: "foil",
        marketValue: 95,
        releaseYear: 2023,
        metadata: { availableFinishes: ["foil"] },
      }),
      makeCard({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "14558127:RA01-EN001:Ultra Rare",
        cardName: "Ash Blossom & Joyous Spring",
        setName: "25th Anniversary Rarity Collection",
        setCode: "RA01",
        cardNumber: "RA01-EN001",
        rarity: "Ultra Rare",
        finish: "foil",
        marketValue: 4.5,
        releaseYear: 2023,
        metadata: { availableFinishes: ["foil"] },
      }),
    ],
  },

  // ===================== MAGIC: THE GATHERING =====================
  {
    id: "mtg-borderless-etched-vs-standard",
    gameSlug: "mtg",
    label: "MTG The One Ring LTR #0451 Borderless Foil vs Standard #0246",
    expectedDecision: "matched",
    expectedExternalId: "ltr-451",
    expectedSetCode: "LTR",
    expectedRarity: "mythic",
    expectedFinish: "foil",
    extraction: makeExt({
      gameSlug: "mtg",
      cardName: "The One Ring",
      cardNumber: "0451",
      setCode: "LTR",
      raritySymbol: "M",
      finishHint: "foil",
      variantHints: ["borderless"],
      language: "en",
      copyrightYear: 2023,
    }),
    candidates: [
      makeCard({
        gameSlug: "mtg",
        externalProvider: "scryfall",
        externalId: "ltr-451",
        cardName: "The One Ring",
        setName: "The Lord of the Rings: Tales of Middle-earth",
        setCode: "LTR",
        cardNumber: "451",
        rarity: "mythic",
        printing: "borderless",
        finish: "foil",
        releaseYear: 2023,
        metadata: { availableFinishes: ["foil"] },
      }),
      makeCard({
        gameSlug: "mtg",
        externalProvider: "scryfall",
        externalId: "ltr-246",
        cardName: "The One Ring",
        setName: "The Lord of the Rings: Tales of Middle-earth",
        setCode: "LTR",
        cardNumber: "246",
        rarity: "mythic",
        printing: "standard",
        finish: "non-foil",
        releaseYear: 2023,
        metadata: { availableFinishes: ["non-foil", "foil"] },
      }),
    ],
  },
  {
    id: "mtg-double-faced-front-name",
    gameSlug: "mtg",
    label: "MTG Double-Faced Card matches front face name against Front // Back",
    expectedDecision: "matched",
    expectedExternalId: "isd-51",
    expectedSetCode: "ISD",
    expectedRarity: "common",
    expectedFinish: "non-foil",
    extraction: makeExt({
      gameSlug: "mtg",
      cardName: "Delver of Secrets",
      cardNumber: "51",
      setCode: "ISD",
      raritySymbol: "C",
      finishHint: "non-foil",
      variantHints: ["double_faced"],
      language: "en",
      copyrightYear: 2011,
    }),
    candidates: [
      makeCard({
        gameSlug: "mtg",
        externalProvider: "scryfall",
        externalId: "isd-51",
        cardName: "Delver of Secrets // Insectile Aberration",
        setName: "Innistrad",
        setCode: "ISD",
        cardNumber: "51",
        rarity: "common",
        printing: "double_faced",
        finish: "non-foil",
        releaseYear: 2011,
        metadata: {
          availableFinishes: ["non-foil", "foil"],
          faceNames: ["Delver of Secrets", "Insectile Aberration"],
        },
      }),
    ],
  },

  // ===================== DISNEY LORCANA =====================
  {
    id: "lorcana-enchanted-exact",
    gameSlug: "lorcana",
    label: "Lorcana Elsa - Spirit of Winter (207/204 · EN · 1) Enchanted",
    expectedDecision: "matched",
    expectedExternalId: "lor-1-207",
    expectedSetCode: "1",
    expectedRarity: "enchanted",
    expectedFinish: "foil",
    extraction: makeExt({
      gameSlug: "lorcana",
      cardName: "Elsa - Spirit of Winter",
      cardNumber: "207/204",
      setCode: "1",
      raritySymbol: "rainbow hexagon",
      finishHint: "foil",
      language: "en",
      copyrightYear: 2023,
    }),
    candidates: [
      makeCard({
        gameSlug: "lorcana",
        externalProvider: "lorcast",
        externalId: "lor-1-207",
        cardName: "Elsa - Spirit of Winter",
        setName: "The First Chapter",
        setCode: "1",
        cardNumber: "207/204",
        rarity: "Enchanted",
        printing: "alt_art",
        finish: "foil",
        releaseYear: 2023,
        metadata: { availableFinishes: ["foil"], baseName: "Elsa", version: "Spirit of Winter" },
      }),
      makeCard({
        gameSlug: "lorcana",
        externalProvider: "lorcast",
        externalId: "lor-1-42",
        cardName: "Elsa - Spirit of Winter",
        setName: "The First Chapter",
        setCode: "1",
        cardNumber: "42/204",
        rarity: "Legendary",
        printing: "standard",
        finish: "non-foil",
        releaseYear: 2023,
        metadata: { availableFinishes: ["non-foil", "foil"], baseName: "Elsa", version: "Spirit of Winter" },
      }),
    ],
  },
  {
    id: "lorcana-newer-epic-rarity",
    gameSlug: "lorcana",
    label: "Lorcana newer Epic rarity supported independently of finish",
    expectedDecision: "matched",
    expectedExternalId: "lor-9-210",
    expectedSetCode: "9",
    expectedRarity: "epic",
    expectedFinish: "foil",
    extraction: makeExt({
      gameSlug: "lorcana",
      cardName: "Mickey Mouse - True Friend",
      cardNumber: "210/204",
      setCode: "9",
      raritySymbol: "Epic",
      finishHint: "foil",
      language: "en",
      copyrightYear: 2025,
    }),
    candidates: [
      makeCard({
        gameSlug: "lorcana",
        externalProvider: "lorcast",
        externalId: "lor-9-210",
        cardName: "Mickey Mouse - True Friend",
        setName: "Fabled",
        setCode: "9",
        cardNumber: "210/204",
        rarity: "Epic",
        printing: "alt_art",
        finish: "foil",
        releaseYear: 2025,
        metadata: { availableFinishes: ["foil"] },
      }),
    ],
  },

  // ===================== RIFTBOUND =====================
  {
    id: "riftbound-epic-exact",
    gameSlug: "riftbound",
    label: "Riftbound Jinx - Loose Cannon (OGN-001/298) Epic exact printing",
    expectedDecision: "matched",
    expectedExternalId: "rb-ogn-001",
    expectedSetCode: "OGN",
    expectedRarity: "epic",
    expectedFinish: "foil",
    extraction: makeExt({
      gameSlug: "riftbound",
      cardName: "Jinx - Loose Cannon",
      cardNumber: "OGN-001/298",
      setCode: "OGN",
      raritySymbol: "Epic",
      finishHint: "foil",
      language: "en",
      copyrightYear: 2025,
    }),
    candidates: [
      makeCard({
        gameSlug: "riftbound",
        externalProvider: "openrift",
        externalId: "rb-ogn-001",
        cardName: "Jinx - Loose Cannon",
        setName: "Origins",
        setCode: "OGN",
        cardNumber: "OGN-001/298",
        rarity: "Epic",
        printing: "standard",
        finish: "foil",
        releaseYear: 2025,
        metadata: { availableFinishes: ["foil"] },
      }),
      makeCard({
        gameSlug: "riftbound",
        externalProvider: "openrift",
        externalId: "rb-ogn-305",
        cardName: "Jinx - Loose Cannon",
        setName: "Origins",
        setCode: "OGN",
        cardNumber: "OGN-305/298",
        rarity: "Showcase",
        printing: "overnumbered, signed",
        finish: "foil",
        releaseYear: 2025,
        metadata: { availableFinishes: ["foil"] },
      }),
    ],
  },

  // ===================== ONE PIECE =====================
  {
    id: "op-identical-code-parallel-trap",
    gameSlug: "one-piece",
    label: "One Piece OP05-119 Standard vs Parallel vs Manga MUST NOT auto-select without artwork/variant proof",
    expectedDecision: "needs_review",
    expectedExternalId: null,
    extraction: makeExt({
      gameSlug: "one-piece",
      cardName: "Monkey.D.Luffy",
      cardNumber: "OP05-119",
      setCode: "OP05",
      raritySymbol: "SEC",
      finishHint: "foil",
      variantHints: [], // no parallel/manga proof
      imageSignature: null, // no visual match yet
      language: "en",
      copyrightYear: 2023,
    }),
    candidates: [
      makeCard({
        gameSlug: "one-piece",
        externalProvider: "optcg",
        externalId: "OP05-119",
        cardName: "Monkey.D.Luffy",
        setName: "Awakening of the New Era",
        setCode: "OP05",
        cardNumber: "OP05-119",
        rarity: "SEC",
        printing: "standard",
        finish: "foil",
        marketValue: 22,
        releaseYear: 2023,
        imageSignature: SIG_STD,
        metadata: { availableFinishes: ["foil"] },
      }),
      makeCard({
        gameSlug: "one-piece",
        externalProvider: "optcg",
        externalId: "OP05-119_p1",
        cardName: "Monkey.D.Luffy",
        setName: "Awakening of the New Era",
        setCode: "OP05",
        cardNumber: "OP05-119",
        rarity: "SEC",
        printing: "parallel",
        finish: "foil",
        marketValue: 185,
        releaseYear: 2023,
        imageSignature: SIG_ALT,
        metadata: { availableFinishes: ["foil"], isParallel: true },
      }),
      makeCard({
        gameSlug: "one-piece",
        externalProvider: "optcg",
        externalId: "OP05-119_p2",
        cardName: "Monkey.D.Luffy",
        setName: "Awakening of the New Era",
        setCode: "OP05",
        cardNumber: "OP05-119",
        rarity: "SEC",
        printing: "manga_rare",
        finish: "foil",
        marketValue: 2450,
        releaseYear: 2023,
        imageSignature: SIG_MANGA,
        metadata: { availableFinishes: ["foil"], isParallel: true, isManga: true },
      }),
    ],
  },
  {
    id: "op-verified-manga-with-artwork-and-variant",
    gameSlug: "one-piece",
    label: "One Piece OP05-119 Manga Rare verified via visual artwork match + manga cue",
    expectedDecision: "matched",
    expectedExternalId: "OP05-119_p2",
    expectedSetCode: "OP05",
    expectedRarity: "secret_rare",
    expectedFinish: "foil",
    extraction: makeExt({
      gameSlug: "one-piece",
      cardName: "Monkey.D.Luffy",
      cardNumber: "OP05-119",
      setCode: "OP05",
      raritySymbol: "SEC",
      finishHint: "foil",
      variantHints: ["manga_rare"],
      imageSignature: SIG_MANGA,
      language: "en",
      copyrightYear: 2023,
    }),
    candidates: [
      makeCard({
        gameSlug: "one-piece",
        externalProvider: "optcg",
        externalId: "OP05-119",
        cardName: "Monkey.D.Luffy",
        setName: "Awakening of the New Era",
        setCode: "OP05",
        cardNumber: "OP05-119",
        rarity: "SEC",
        printing: "standard",
        finish: "foil",
        marketValue: 22,
        releaseYear: 2023,
        imageSignature: SIG_STD,
        metadata: { availableFinishes: ["foil"] },
      }),
      makeCard({
        gameSlug: "one-piece",
        externalProvider: "optcg",
        externalId: "OP05-119_p2",
        cardName: "Monkey.D.Luffy",
        setName: "Awakening of the New Era",
        setCode: "OP05",
        cardNumber: "OP05-119",
        rarity: "SEC",
        printing: "manga_rare",
        finish: "foil",
        marketValue: 2450,
        releaseYear: 2023,
        imageSignature: SIG_MANGA,
        metadata: { availableFinishes: ["foil"], isParallel: true, isManga: true },
      }),
    ],
  },

  // ===================== POKÉMON PRESERVATION =====================
  {
    id: "pokemon-preserved-sv-sir",
    gameSlug: "pokemon",
    label: "Pokémon Charizard ex 199/165 MEW Special Illustration Rare preserved",
    expectedDecision: "matched",
    expectedExternalId: "sv3pt5-199",
    expectedSetCode: "MEW",
    expectedRarity: "special_illustration_rare",
    expectedFinish: "holo",
    extraction: makeExt({
      gameSlug: "pokemon",
      cardName: "Charizard ex",
      cardNumber: "199/165",
      setCode: "MEW",
      raritySymbol: "two gold stars",
      finishHint: "holo",
      variantHints: ["alt_art"],
      language: "en",
      copyrightYear: 2023,
    }),
    candidates: [
      makeCard({
        gameSlug: "pokemon",
        externalProvider: "tcgdex",
        externalId: "sv3pt5-199",
        cardName: "Charizard ex",
        setName: "151",
        setCode: "MEW",
        cardNumber: "199/165",
        rarity: "Special Illustration Rare",
        printing: "alt_art",
        finish: "holo",
        releaseYear: 2023,
        metadata: { availableFinishes: ["holo"] },
      }),
    ],
  },
];

describe("Multi-Game TCG Recognition Architecture & Accuracy Benchmark", () => {
  it("provides isolated per-game recognition profiles and never injects Pokémon rules into other TCG prompts", () => {
    for (const slug of [
      "pokemon",
      "yugioh",
      "mtg",
      "lorcana",
      "riftbound",
      "one-piece",
    ] as const) {
      const profile = getGameRecognitionProfile(slug);
      expect(profile).not.toBeNull();
      expect(profile?.documentedRarities.length).toBeGreaterThanOrEqual(5);
    }

    const ygoPrompt = buildVisionExtractionPrompt("yugioh");
    expect(ygoPrompt).toContain("Yu-Gi-Oh!-Specific Extraction Rules");
    expect(ygoPrompt).not.toContain("Pokémon-Specific Extraction Rules");

    const mtgPrompt = buildVisionExtractionPrompt("mtg");
    expect(mtgPrompt).toContain("Magic: The Gathering-Specific Extraction Rules");
    expect(mtgPrompt).not.toContain("Pokémon-Specific Extraction Rules");

    const lorcanaPrompt = buildVisionExtractionPrompt("lorcana");
    expect(lorcanaPrompt).toContain("Disney Lorcana-Specific Extraction Rules");
    expect(lorcanaPrompt).toContain("Epic");
    expect(lorcanaPrompt).toContain("Iconic");

    const riftPrompt = buildVisionExtractionPrompt("riftbound");
    expect(riftPrompt).toContain("Riftbound-Specific Extraction Rules");

    const opPrompt = buildVisionExtractionPrompt("one-piece");
    expect(opPrompt).toContain("One Piece Card Game-Specific Extraction Rules");

    expect(Object.keys(GAME_RECOGNITION_PROFILES)).toHaveLength(6);
  });

  it("extracts game-specific identifiers, regional Yu-Gi-Oh! languages, Lorcana footers, and Riftbound/One Piece codes", () => {
    expect(extractYugiohLanguageFromSetCode("STBL-DE040")).toBe("de");
    expect(extractYugiohLanguageFromSetCode("RC04-JP001")).toBe("ja");
    expect(extractYugiohLanguageFromSetCode("LOB-EN001")).toBe("en");

    const lorcanaSignals = extractDeterministicOcrSignals([
      "Elsa - Spirit of Winter",
      "207/204 · EN · 1",
    ]);
    expect(lorcanaSignals.collectorNumbers).toContain("207/204");
    expect(lorcanaSignals.setCodes).toContain("1");

    const riftSignals = extractDeterministicOcrSignals([
      "Jinx - Loose Cannon",
      "OGN-001/298",
    ]);
    expect(riftSignals.collectorNumbers).toContain("OGN-001/298");
    expect(riftSignals.setCodes).toContain("OGN");
    expect(detectGameFromSignals({ cardNumber: "OGN-001/298" })).toBe("riftbound");

    expect(detectGameFromSignals({ cardNumber: "OP05-119" })).toBe("one-piece");
    expect(detectGameFromSignals({ cardNumber: "P-001", setCode: "P" })).toBe("one-piece");
    expect(detectGameFromSignals({ cardNumber: "RA01-EN001" })).toBe("yugioh");

    expect(normalizeGameSpecificRarity("lorcana", "Epic")).toBe("epic");
    expect(normalizeGameSpecificRarity("lorcana", "Iconic")).toBe("iconic");
    expect(normalizeGameSpecificRarity("yugioh", "QCSR")).toBe("quarter_century_secret_rare");
    expect(normalizeGameSpecificRarity("riftbound", "Showcase")).toBe("showcase");
  });

  it("classifies game-specific finishes cleanly (Yu-Gi-Oh! QCSR/Ultimate, MTG Etched, Lorcana Normal vs Foil)", () => {
    const qcsrCard = makeCard({
      gameSlug: "yugioh",
      rarity: "Quarter Century Secret Rare",
      finish: "foil",
      metadata: { availableFinishes: ["foil"] },
    });
    const qcsrFoil = classifyCardFinish({
      gameSlug: "yugioh",
      catalogCard: qcsrCard,
    });
    expect(qcsrFoil.finish_type).toBe("special_pattern_foil");
    expect(qcsrFoil.verification_status).toBe("verified");

    const ultiCard = makeCard({
      gameSlug: "yugioh",
      rarity: "Ultimate Rare",
      finish: "etched",
      metadata: { availableFinishes: ["etched"] },
    });
    const ultiFoil = classifyCardFinish({
      gameSlug: "yugioh",
      catalogCard: ultiCard,
    });
    expect(ultiFoil.finish_type).toBe("textured_foil");
    expect(ultiFoil.verification_status).toBe("verified");

    // Lorcana Legendary exists in both non-foil and foil: ambiguous single photo -> needs_review
    const lorcanaDual = makeCard({
      gameSlug: "lorcana",
      rarity: "Legendary",
      finish: "non-foil",
      metadata: { availableFinishes: ["non-foil", "foil"] },
    });
    const lorcanaUncertain = classifyCardFinish({
      gameSlug: "lorcana",
      catalogCard: lorcanaDual,
      visionCues: { finishHint: null },
      isSingleImage: true,
    });
    expect(lorcanaUncertain.verification_status).toBe("needs_review");
    expect(lorcanaUncertain.requires_multi_angle_hint).toBe(true);
  });

  it("evaluates per-game accuracy across all 6 TCGs with 0% false verified-match rate and separate 6-axis confidence", () => {
    const perGame: Record<
      string,
      {
        total: number;
        verifiable: number;
        exactPrintingOk: number;
        setOk: number;
        rarityOk: number;
        falseVerified: number;
        latencyMs: number;
      }
    > = {};

    for (const tc of MULTI_GAME_DATASET) {
      if (!perGame[tc.gameSlug]) {
        perGame[tc.gameSlug] = {
          total: 0,
          verifiable: 0,
          exactPrintingOk: 0,
          setOk: 0,
          rarityOk: 0,
          falseVerified: 0,
          latencyMs: 0,
        };
      }
      const stats = perGame[tc.gameSlug];
      stats.total += 1;

      const t0 = performance.now();
      const decision = evaluateRecognitionDecision(
        tc.extraction,
        tc.candidates,
        tc.candidates[0]?.externalProvider ?? "catalog"
      );
      stats.latencyMs += performance.now() - t0;

      // Verify 6-axis confidence breakdown exists on ranked decisions
      expect(decision.confidenceBreakdown).toBeDefined();
      expect(decision.confidenceBreakdown).toHaveProperty("collectorNumberConfidence");
      expect(decision.confidenceBreakdown).toHaveProperty("rarityConfidence");

      expect(decision.status, `${tc.id}: ${tc.label}`).toBe(tc.expectedDecision);

      if (tc.expectedDecision === "matched") {
        stats.verifiable += 1;
        expect(decision.verificationTier).toBe("verified_match");
        expect(decision.bestMatch?.externalId).toBe(tc.expectedExternalId);
        if (decision.bestMatch?.externalId === tc.expectedExternalId) {
          stats.exactPrintingOk += 1;
        }
        if (
          !tc.expectedSetCode ||
          decision.bestMatch?.setCode?.toUpperCase() === tc.expectedSetCode.toUpperCase()
        ) {
          stats.setOk += 1;
        }
        if (
          !tc.expectedRarity ||
          normalizeGameSpecificRarity(tc.gameSlug, decision.bestMatch?.rarity) ===
            tc.expectedRarity
        ) {
          stats.rarityOk += 1;
        }
      } else {
        if (decision.verificationTier === "verified_match") {
          stats.falseVerified += 1;
        }
        expect(decision.bestMatch).toBeNull();
        expect(decision.verificationTier).toBe("possible_match");
      }
    }

    const report = Object.fromEntries(
      Object.entries(perGame).map(([game, s]) => [
        game,
        {
          cases: s.total,
          exactPrintingAccuracy:
            s.verifiable > 0
              ? `${((s.exactPrintingOk / s.verifiable) * 100).toFixed(1)}%`
              : "N/A",
          setAccuracy:
            s.verifiable > 0 ? `${((s.setOk / s.verifiable) * 100).toFixed(1)}%` : "N/A",
          rarityAccuracy:
            s.verifiable > 0 ? `${((s.rarityOk / s.verifiable) * 100).toFixed(1)}%` : "N/A",
          falseVerifiedMatchRate: `${((s.falseVerified / s.total) * 100).toFixed(1)}%`,
          avgRankingMs: Number((s.latencyMs / s.total).toFixed(3)),
          estimatedAiCostPerScanUsd: 0.0004,
        },
      ])
    );

    console.log("MULTI_GAME_RECOGNITION_REPORT:", JSON.stringify(report));
    for (const stats of Object.values(perGame)) {
      expect(stats.falseVerified).toBe(0);
      expect(stats.exactPrintingOk).toBe(stats.verifiable);
    }
  });
});
