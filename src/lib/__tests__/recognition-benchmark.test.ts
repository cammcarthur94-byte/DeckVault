import { describe, expect, it } from "vitest";
import { evaluateRecognitionDecision } from "@/lib/scanning/ranker";
import {
  detectLanguageFromText,
  extractDeterministicOcrSignals,
} from "@/lib/scanning/ocr-signals";
import {
  compareImageSignatures,
  computeByteSignature,
} from "@/lib/scanning/image-compare";
import type {
  CatalogCardResult,
  VisionExtractionResult,
} from "@/lib/scanning/types";

interface BenchmarkCase {
  id: string;
  label: string;
  expectedDecision: "matched" | "needs_review";
  expectedExternalId: string | null;
  expectedSetCode?: string;
  expectedRarity?: string;
  expectedLanguage?: string;
  expectedVariant?: string;
  extraction: VisionExtractionResult;
  candidates: CatalogCardResult[];
}

function card(overrides: Partial<CatalogCardResult>): CatalogCardResult {
  return {
    gameSlug: "pokemon",
    externalProvider: "pokemontcg",
    externalId: "default-1",
    cardName: "Card",
    setName: "Set",
    setCode: "SET1",
    setSymbolUrl: null,
    cardNumber: "1/100",
    rarity: "Rare",
    raritySymbol: null,
    language: "en",
    printing: "standard",
    finish: "non-foil",
    edition: null,
    imageUrl: null,
    imageSignature: null,
    releaseYear: 2020,
    marketValue: 10,
    currency: "USD",
    priceSource: "Catalog",
    priceRetrievedAt: "2026-12-20T00:00:00Z",
    metadata: {},
    ...overrides,
  };
}

function ext(overrides: Partial<VisionExtractionResult>): VisionExtractionResult {
  return {
    provider: "gemini",
    gameSlug: "pokemon",
    cardName: "Card",
    cardNumber: "1/100",
    setName: "Set",
    setCode: "SET1",
    setSymbolDescription: null,
    raritySymbol: null,
    language: "en",
    finishHint: "non-foil",
    editionHint: null,
    variantHints: [],
    copyrightYear: 2020,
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

const SIG_A = computeByteSignature(new Uint8Array(256).map((_, i) => i));
const SIG_B = computeByteSignature(new Uint8Array(256).map((_, i) => (i * 7) % 32));

const BENCHMARK_CASES: BenchmarkCase[] = [
  // 1. Base Set 1999 vs Evolutions 2016 vs Celebrations 2021
  {
    id: "case-1-reprint-year",
    label: "Charizard Base Set (1999) vs Evolutions (2016) vs Celebrations (2021)",
    expectedDecision: "matched",
    expectedExternalId: "base1-4",
    expectedSetCode: "BASE1",
    expectedRarity: "Rare Holo",
    expectedLanguage: "en",
    expectedVariant: "holo",
    extraction: ext({
      cardName: "Charizard",
      cardNumber: "4/102",
      setName: "Base Set",
      setCode: "BASE1",
      raritySymbol: "★",
      finishHint: "holo",
      copyrightYear: 1999,
      ocrLines: ["Charizard", "4/102 ★", "©1995, 96, 98, 99 Nintendo"],
    }),
    candidates: [
      card({
        externalId: "base1-4",
        cardName: "Charizard",
        setName: "Base Set",
        setCode: "BASE1",
        cardNumber: "4/102",
        rarity: "Rare Holo",
        finish: "holo",
        releaseYear: 1999,
      }),
      card({
        externalId: "xy12-11",
        cardName: "Charizard",
        setName: "Evolutions",
        setCode: "XY12",
        cardNumber: "11/108",
        rarity: "Rare Holo",
        finish: "holo",
        releaseYear: 2016,
      }),
      card({
        externalId: "cel25c-4_A",
        cardName: "Charizard",
        setName: "Celebrations: Classic Collection",
        setCode: "CEL25C",
        cardNumber: "4/102",
        rarity: "Classic Collection",
        finish: "holo",
        releaseYear: 2021,
      }),
    ],
  },
  // 2. Alternate Art Umbreon VMAX vs Regular VMAX
  {
    id: "case-2-alt-art",
    label: "Umbreon VMAX Alternate Art (215/203) vs Standard (095/203)",
    expectedDecision: "matched",
    expectedExternalId: "swsh7-215",
    expectedSetCode: "SWSH7",
    expectedRarity: "Rare Secret",
    expectedLanguage: "en",
    expectedVariant: "alt_art",
    extraction: ext({
      cardName: "Umbreon VMAX",
      cardNumber: "215/203",
      setName: "Evolving Skies",
      setCode: "SWSH7",
      raritySymbol: "SEC",
      finishHint: "holo",
      variantHints: ["alt_art", "full_art"],
      copyrightYear: 2021,
      imageSignature: SIG_A,
    }),
    candidates: [
      card({
        externalId: "swsh7-215",
        cardName: "Umbreon VMAX",
        setName: "Evolving Skies",
        setCode: "SWSH7",
        cardNumber: "215/203",
        rarity: "Secret Rare",
        printing: "alt_art",
        finish: "holo",
        releaseYear: 2021,
        imageSignature: SIG_A,
      }),
      card({
        externalId: "swsh7-95",
        cardName: "Umbreon VMAX",
        setName: "Evolving Skies",
        setCode: "SWSH7",
        cardNumber: "95/203",
        rarity: "Ultra Rare",
        printing: "standard",
        finish: "holo",
        releaseYear: 2021,
        imageSignature: SIG_B,
      }),
    ],
  },
  // 3. Reverse Holo exact match vs Non-Foil sibling
  {
    id: "case-3-reverse-holo",
    label: "Pikachu Reverse Holo vs Non-Foil",
    expectedDecision: "matched",
    expectedExternalId: "sv1-62-rev",
    expectedSetCode: "SV1",
    expectedRarity: "Common",
    expectedLanguage: "en",
    expectedVariant: "reverse_holo",
    extraction: ext({
      cardName: "Pikachu",
      cardNumber: "062/198",
      setName: "Scarlet & Violet",
      setCode: "SV1",
      raritySymbol: "●",
      finishHint: "reverse_holo",
      copyrightYear: 2023,
    }),
    candidates: [
      card({
        externalId: "sv1-62-rev",
        cardName: "Pikachu",
        setName: "Scarlet & Violet",
        setCode: "SV1",
        cardNumber: "62/198",
        rarity: "Common",
        finish: "reverse_holo",
        releaseYear: 2023,
      }),
      card({
        externalId: "sv1-62-norm",
        cardName: "Pikachu",
        setName: "Scarlet & Violet",
        setCode: "SV1",
        cardNumber: "62/198",
        rarity: "Common",
        finish: "non-foil",
        releaseYear: 2023,
      }),
    ],
  },
  // 4. Japanese SAR Card (Kana Script + SAR Rarity)
  {
    id: "case-4-japanese-sar",
    label: "Japanese Charizard ex SAR (SV2a 201/165)",
    expectedDecision: "matched",
    expectedExternalId: "sv2a-201-ja",
    expectedSetCode: "SV2A",
    expectedRarity: "Special Illustration Rare",
    expectedLanguage: "ja",
    expectedVariant: "alt_art",
    extraction: ext({
      cardName: "リザードンex",
      cardNumber: "201/165",
      setName: "Pokémon Card 151",
      setCode: "SV2A",
      raritySymbol: "SAR",
      language: "ja",
      finishHint: "holo",
      variantHints: ["alt_art"],
      copyrightYear: 2023,
      ocrLines: ["リザードンex", "201/165 SAR", "SV2a"],
    }),
    candidates: [
      card({
        externalId: "sv2a-201-ja",
        cardName: "リザードンex",
        setName: "Pokémon Card 151",
        setCode: "SV2A",
        cardNumber: "201/165",
        rarity: "Special Illustration Rare",
        language: "ja",
        printing: "alt_art",
        finish: "holo",
        releaseYear: 2023,
      }),
      card({
        externalId: "sv3pt5-199-en",
        cardName: "Charizard ex",
        setName: "151",
        setCode: "MEW",
        cardNumber: "199/165",
        rarity: "Special Illustration Rare",
        language: "en",
        printing: "alt_art",
        finish: "holo",
        releaseYear: 2023,
      }),
    ],
  },
  // 5. Japanese MTG Showcase Variant
  {
    id: "case-5-mtg-jp-showcase",
    label: "MTG Japanese Wandering Emperor Showcase (NEO #316)",
    expectedDecision: "matched",
    expectedExternalId: "sf-neo-316-ja",
    expectedSetCode: "NEO",
    expectedRarity: "mythic",
    expectedLanguage: "ja",
    expectedVariant: "showcase",
    extraction: ext({
      gameSlug: "mtg",
      cardName: "放浪皇",
      cardNumber: "316",
      setName: "Kamigawa: Neon Dynasty",
      setCode: "NEO",
      raritySymbol: "M",
      language: "ja",
      finishHint: "foil",
      variantHints: ["alt_art", "showcase"],
      copyrightYear: 2022,
      ocrLines: ["放浪皇", "NEO · JP 316 M"],
    }),
    candidates: [
      card({
        gameSlug: "mtg",
        externalProvider: "scryfall",
        externalId: "sf-neo-316-ja",
        cardName: "放浪皇",
        setName: "Kamigawa: Neon Dynasty",
        setCode: "NEO",
        cardNumber: "316",
        rarity: "mythic",
        language: "ja",
        printing: "showcase",
        finish: "foil",
        releaseYear: 2022,
        metadata: { englishName: "The Wandering Emperor" },
      }),
      card({
        gameSlug: "mtg",
        externalProvider: "scryfall",
        externalId: "sf-neo-42-en",
        cardName: "The Wandering Emperor",
        setName: "Kamigawa: Neon Dynasty",
        setCode: "NEO",
        cardNumber: "42",
        rarity: "mythic",
        language: "en",
        printing: "standard",
        finish: "non-foil",
        releaseYear: 2022,
      }),
    ],
  },
  // 6. Yu-Gi-Oh! 1st Edition Ultra Rare vs Unlimited
  {
    id: "case-6-ygo-1st-ed",
    label: "Yu-Gi-Oh! Blue-Eyes White Dragon LOB-EN001 1st Edition Ultra Rare",
    expectedDecision: "matched",
    expectedExternalId: "ygo-lob-001-1st",
    expectedSetCode: "LOB",
    expectedRarity: "Ultra Rare",
    expectedLanguage: "en",
    expectedVariant: "1st_edition",
    extraction: ext({
      gameSlug: "yugioh",
      cardName: "Blue-Eyes White Dragon",
      cardNumber: "LOB-EN001",
      setName: "Legend of Blue Eyes White Dragon",
      setCode: "LOB",
      raritySymbol: "UR",
      finishHint: "holo",
      editionHint: "1st_edition",
      copyrightYear: 2002,
      ocrLines: ["Blue-Eyes White Dragon", "LOB-EN001", "1st Edition"],
    }),
    candidates: [
      card({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "ygo-lob-001-1st",
        cardName: "Blue-Eyes White Dragon",
        setName: "Legend of Blue Eyes White Dragon",
        setCode: "LOB",
        cardNumber: "LOB-EN001",
        rarity: "Ultra Rare",
        finish: "holo",
        edition: "1st_edition",
        releaseYear: 2002,
      }),
      card({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "ygo-lob-001-unl",
        cardName: "Blue-Eyes White Dragon",
        setName: "Legend of Blue Eyes White Dragon",
        setCode: "LOB",
        cardNumber: "LOB-EN001",
        rarity: "Ultra Rare",
        finish: "holo",
        edition: "unlimited",
        releaseYear: 2002,
      }),
    ],
  },
  // 7. Promo Card Disambiguation
  {
    id: "case-7-promo",
    label: "Pokémon Black Star Promo SWSH039 vs SWSH020",
    expectedDecision: "matched",
    expectedExternalId: "swshp-SWSH039",
    expectedSetCode: "SWSHP",
    expectedRarity: "Promo",
    expectedLanguage: "en",
    expectedVariant: "promo",
    extraction: ext({
      cardName: "Pikachu",
      cardNumber: "SWSH039",
      setName: "SWSH Black Star Promos",
      setCode: "SWSHP",
      finishHint: "holo",
      variantHints: ["promo"],
      copyrightYear: 2020,
      ocrLines: ["Pikachu", "SWSH039", "PROMO"],
    }),
    candidates: [
      card({
        externalId: "swshp-SWSH039",
        cardName: "Pikachu",
        setName: "SWSH Black Star Promos",
        setCode: "SWSHP",
        cardNumber: "SWSH039",
        rarity: "Promo",
        printing: "promo",
        finish: "holo",
        releaseYear: 2020,
      }),
      card({
        externalId: "swshp-SWSH020",
        cardName: "Pikachu",
        setName: "SWSH Black Star Promos",
        setCode: "SWSHP",
        cardNumber: "SWSH020",
        rarity: "Promo",
        printing: "promo",
        finish: "holo",
        releaseYear: 2020,
      }),
    ],
  },
  // 8. MTG Etched Foil vs Regular Foil
  {
    id: "case-8-etched-foil",
    label: "MTG Urza Etched Foil vs Non-Foil",
    expectedDecision: "matched",
    expectedExternalId: "sf-mh1-75-etched",
    expectedSetCode: "MH1",
    expectedRarity: "mythic",
    expectedLanguage: "en",
    expectedVariant: "etched",
    extraction: ext({
      gameSlug: "mtg",
      cardName: "Urza, Lord High Artificer",
      cardNumber: "75",
      setName: "Modern Horizons",
      setCode: "MH1",
      raritySymbol: "M",
      finishHint: "etched",
      copyrightYear: 2019,
    }),
    candidates: [
      card({
        gameSlug: "mtg",
        externalProvider: "scryfall",
        externalId: "sf-mh1-75-etched",
        cardName: "Urza, Lord High Artificer",
        setName: "Modern Horizons",
        setCode: "MH1",
        cardNumber: "75",
        rarity: "mythic",
        finish: "etched",
        releaseYear: 2019,
      }),
      card({
        gameSlug: "mtg",
        externalProvider: "scryfall",
        externalId: "sf-mh1-75-norm",
        cardName: "Urza, Lord High Artificer",
        setName: "Modern Horizons",
        setCode: "MH1",
        cardNumber: "75",
        rarity: "mythic",
        finish: "non-foil",
        releaseYear: 2019,
      }),
    ],
  },
  // 9. Ambiguous similar-looking printings -> MUST require manual review
  {
    id: "case-9-ambiguous",
    label: "Ambiguous Pikachu with unreadable collector number -> Needs Review",
    expectedDecision: "needs_review",
    expectedExternalId: null,
    extraction: ext({
      cardName: "Pikachu",
      cardNumber: null,
      setName: null,
      setCode: null,
      copyrightYear: null,
      finishHint: "non-foil",
    }),
    candidates: [
      card({ externalId: "sv1-62", cardName: "Pikachu", setName: "Scarlet & Violet", cardNumber: "62/198" }),
      card({ externalId: "sv2-62", cardName: "Pikachu", setName: "Paldea Evolved", cardNumber: "62/193" }),
      card({ externalId: "sv3-62", cardName: "Pikachu", setName: "Obsidian Flames", cardNumber: "62/197" }),
    ],
  },
  // 10. Wrong finish variant (Reverse Holo scanned, only Non-Foil in candidates) -> MUST reject auto-match
  {
    id: "case-10-finish-conflict",
    label: "Reverse Holo vs Non-Foil Conflict -> Needs Review",
    expectedDecision: "needs_review",
    expectedExternalId: null,
    extraction: ext({
      cardName: "Eevee",
      cardNumber: "101/198",
      setCode: "SV1",
      finishHint: "reverse_holo",
    }),
    candidates: [
      card({
        externalId: "sv1-101-norm",
        cardName: "Eevee",
        setCode: "SV1",
        cardNumber: "101/198",
        finish: "non-foil",
      }),
    ],
  },
  // 11. Collector number conflict -> MUST reject auto-match
  {
    id: "case-11-number-conflict",
    label: "Collector Number Conflict -> Needs Review",
    expectedDecision: "needs_review",
    expectedExternalId: null,
    extraction: ext({
      cardName: "Mewtwo",
      cardNumber: "150/165",
      setCode: "MEW",
    }),
    candidates: [
      card({
        externalId: "mew-151",
        cardName: "Mewtwo",
        setCode: "MEW",
        cardNumber: "151/165",
      }),
    ],
  },
  // 12. Blurry / poor-lighting image -> condition MUST be review_required
  {
    id: "case-12-poor-lighting",
    label: "Blurry & Poor Lighting Condition Safeguard",
    expectedDecision: "matched",
    expectedExternalId: "sv1-198",
    expectedSetCode: "SV1",
    expectedRarity: "Rare",
    expectedLanguage: "en",
    expectedVariant: "non-foil",
    extraction: ext({
      cardName: "Gardevoir ex",
      cardNumber: "86/198",
      setCode: "SV1",
      setName: "Scarlet & Violet",
      raritySymbol: "★",
      finishHint: "non-foil",
      copyrightYear: 2023,
      conditionEstimate: "near_mint",
      imageQuality: {
        isAdequateForCondition: false,
        hasBackImage: false,
        notes: ["Heavy glare and soft focus"],
      },
    }),
    candidates: [
      card({
        externalId: "sv1-198",
        cardName: "Gardevoir ex",
        setCode: "SV1",
        setName: "Scarlet & Violet",
        cardNumber: "86/198",
        rarity: "Rare",
        finish: "non-foil",
        releaseYear: 2023,
      }),
    ],
  },
];

describe("AI Card Recognition Multi-Signal Benchmark Suite", () => {
  it("parses deterministic OCR collector numbers, scripts, and visual signatures", () => {
    const signals = extractDeterministicOcrSignals([
      "リザードンex",
      "SV2a 201/165 SAR",
      "©2023 Pokémon",
    ]);
    expect(signals.detectedScriptLanguage).toBe("ja");
    expect(signals.collectorNumbers).toContain("201/165");
    expect(signals.copyrightYears).toContain(2023);
    expect(signals.raritySymbols).toContain("special illustration rare");

    expect(detectLanguageFromText("ピカチュウ")).toBe("ja");
    expect(detectLanguageFromText("피카츄")).toBe("ko");
    expect(compareImageSignatures(SIG_A, SIG_A)).toBe(1);
    expect(compareImageSignatures(SIG_A, SIG_B)).toBeLessThan(0.95);
  });

  it("measures Exact Match, Set, Rarity, Language, Variant accuracy and latency across 12 ground-truth cases", () => {
    const latencies: number[] = [];
    let matchableTotal = 0;
    let exactMatches = 0;
    let setMatches = 0;
    let rarityMatches = 0;
    let languageMatches = 0;
    let variantMatches = 0;
    let safeAbstentionTotal = 0;
    let safeAbstentionCorrect = 0;

    for (const tc of BENCHMARK_CASES) {
      const t0 = performance.now();
      const decision = evaluateRecognitionDecision(
        tc.extraction,
        tc.candidates,
        "benchmark"
      );
      latencies.push(performance.now() - t0);

      expect(decision.status, `Failed decision for ${tc.id}`).toBe(
        tc.expectedDecision
      );

      if (tc.id === "case-12-poor-lighting") {
        expect(decision.conditionEstimate).toBe("review_required");
      }

      if (tc.expectedDecision === "matched") {
        matchableTotal += 1;
        if (decision.bestMatch?.externalId === tc.expectedExternalId) {
          exactMatches += 1;
        }
        if (decision.bestMatch?.setCode === tc.expectedSetCode) {
          setMatches += 1;
        }
        if (
          tc.expectedRarity &&
          decision.bestMatch?.rarity?.toLowerCase().includes(
            tc.expectedRarity.toLowerCase().split(" ")[0]
          )
        ) {
          rarityMatches += 1;
        }
        if (decision.bestMatch?.language === tc.expectedLanguage) {
          languageMatches += 1;
        }
        const matchedVariant =
          decision.bestMatch?.printing === tc.expectedVariant ||
          decision.bestMatch?.finish === tc.expectedVariant ||
          decision.bestMatch?.edition === tc.expectedVariant;
        if (matchedVariant) variantMatches += 1;
      } else {
        safeAbstentionTotal += 1;
        if (decision.status === "needs_review" && decision.bestMatch === null) {
          safeAbstentionCorrect += 1;
        }
      }
    }

    const sortedLat = [...latencies].sort((a, b) => a - b);
    const avgMs =
      latencies.reduce((sum, v) => sum + v, 0) / latencies.length;
    const p95Ms = sortedLat[Math.floor(sortedLat.length * 0.95)] ?? avgMs;

    const metrics = {
      casesEvaluated: BENCHMARK_CASES.length,
      exactMatchAccuracy: `${((exactMatches / matchableTotal) * 100).toFixed(1)}% (${exactMatches}/${matchableTotal})`,
      setAccuracy: `${((setMatches / matchableTotal) * 100).toFixed(1)}% (${setMatches}/${matchableTotal})`,
      rarityAccuracy: `${((rarityMatches / matchableTotal) * 100).toFixed(1)}% (${rarityMatches}/${matchableTotal})`,
      languageAccuracy: `${((languageMatches / matchableTotal) * 100).toFixed(1)}% (${languageMatches}/${matchableTotal})`,
      variantAccuracy: `${((variantMatches / matchableTotal) * 100).toFixed(1)}% (${variantMatches}/${matchableTotal})`,
      safeAbstentionAccuracy: `${((safeAbstentionCorrect / safeAbstentionTotal) * 100).toFixed(1)}% (${safeAbstentionCorrect}/${safeAbstentionTotal})`,
      avgRankingLatencyMs: Number(avgMs.toFixed(3)),
      p95RankingLatencyMs: Number(p95Ms.toFixed(3)),
    };

    console.info("RECOGNITION_BENCHMARK_METRICS:", JSON.stringify(metrics));

    expect(exactMatches).toBe(matchableTotal);
    expect(setMatches).toBe(matchableTotal);
    expect(rarityMatches).toBe(matchableTotal);
    expect(languageMatches).toBe(matchableTotal);
    expect(variantMatches).toBe(matchableTotal);
    expect(safeAbstentionCorrect).toBe(safeAbstentionTotal);
  });
});
