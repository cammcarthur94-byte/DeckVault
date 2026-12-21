import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { preprocessCardImageForRecognition } from "@/lib/scanning/image-preprocess";
import {
  compareImageSignaturesDetailed,
  computePerceptualSignature,
} from "@/lib/scanning/image-compare";
import {
  areGameRaritiesCompatible,
  detectIdenticalIdentifierMultiRarity,
  normalizeGameSpecificRarity,
} from "@/lib/scanning/game-rules";
import { evaluateRecognitionDecision } from "@/lib/scanning/ranker";
import type {
  CatalogCardResult,
  VerificationTier,
  VisionExtractionResult,
} from "@/lib/scanning/types";

function makeCard(overrides: Partial<CatalogCardResult>): CatalogCardResult {
  return {
    gameSlug: "pokemon",
    externalProvider: "tcgdex",
    externalId: "card-1",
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
    releaseYear: 2024,
    marketValue: 12.5,
    currency: "USD",
    priceSource: "Catalog",
    priceRetrievedAt: "2026-12-21T00:00:00Z",
    metadata: {},
    ...overrides,
  };
}

function makeExtraction(
  overrides: Partial<VisionExtractionResult>
): VisionExtractionResult {
  return {
    provider: "gemini",
    gameSlug: "pokemon",
    cardName: "Card",
    cardNumber: "1/100",
    setName: null,
    setCode: "SET1",
    setSymbolDescription: null,
    raritySymbol: null,
    language: "en",
    finishHint: null,
    editionHint: null,
    variantHints: [],
    copyrightYear: 2024,
    imageSignature: null,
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

describe("Phase 2: Card Image Preprocessing & Region Cropping", () => {
  it("rotates sideways photos upright, trims desk margins, and generates enlarged identifier crops", async () => {
    // Create a crisp 900x600 landscape image (card with dark border inside white desk margin)
    const cardSvg = `<svg width="900" height="600" xmlns="http://www.w3.org/2000/svg">
      <rect width="900" height="600" fill="#f5f5f5"/>
      <rect x="140" y="90" width="620" height="420" rx="18" fill="#1e293b" stroke="#0f172a" stroke-width="8"/>
      <rect x="170" y="120" width="560" height="220" fill="#eab308"/>
      <rect x="170" y="360" width="560" height="120" fill="#ffffff"/>
      <text x="200" y="420" font-size="36" fill="#000000">PIKACHU 062/193 PAL</text>
    </svg>`;
    const buf = await sharp(Buffer.from(cardSvg)).jpeg().toBuffer();

    const pre = await preprocessCardImageForRecognition(buf);
    expect(pre.quality.wasRotatedUpright).toBe(true);
    expect(pre.quality.height).toBeGreaterThan(pre.quality.width);
    expect(pre.footerCropBase64).toBeTruthy();
    expect(pre.headerCropBase64).toBeTruthy();
    expect(pre.midRightSymbolCropBase64).toBeTruthy();
    expect(pre.quality.sharpnessScore).toBeGreaterThan(45);
    expect(pre.quality.isBlurry).toBe(false);
  });

  it("detects blurry / low-contrast images and flags condition as inadequate", async () => {
    const flatBlur = await sharp({
      create: { width: 500, height: 700, channels: 3, background: "#808080" },
    })
      .jpeg()
      .toBuffer();

    const pre = await preprocessCardImageForRecognition(flatBlur);
    expect(pre.quality.isBlurry).toBe(true);
    expect(pre.quality.isAdequateForCondition).toBe(false);
    expect(pre.quality.notes.some((n) => n.toLowerCase().includes("blur"))).toBe(
      true
    );
  });
});

describe("Phase 5: Detailed Image Comparison Never Overrides Contradictory Identifiers", () => {
  it("computes structured artwork/frame/symbol/footer similarity and refuses to override collector number conflict", async () => {
    const cardSvg = `<svg width="400" height="560" xmlns="http://www.w3.org/2000/svg">
      <rect width="400" height="560" fill="#1d4ed8"/>
      <rect x="40" y="70" width="320" height="220" fill="#facc15"/>
      <rect x="40" y="320" width="320" height="180" fill="#f8fafc"/>
    </svg>`;
    const buf = await sharp(Buffer.from(cardSvg)).png().toBuffer();
    const sig = await computePerceptualSignature(buf);
    const breakdown = compareImageSignaturesDetailed(sig, sig);

    expect(breakdown).not.toBeNull();
    expect(breakdown!.overall).toBe(1);
    expect(breakdown!.artwork).toBe(1);
    expect(breakdown!.frame).toBe(1);

    // Identical artwork signature, but WRONG collector number -> MUST NOT auto-match!
    const decision = evaluateRecognitionDecision(
      makeExtraction({
        cardName: "Pikachu",
        cardNumber: "062/193",
        setCode: "PAL",
        imageSignature: sig,
      }),
      [
        makeCard({
          externalId: "sv2-99",
          cardName: "Pikachu",
          cardNumber: "99/193",
          setCode: "SV2",
          setName: "Paldea Evolved",
          imageSignature: sig,
        }),
      ],
      "tcgdex"
    );

    expect(decision.status).toBe("needs_review");
    expect(decision.verificationTier).not.toBe("verified_match");
    expect(decision.bestMatch).toBeNull();
  });
});

describe("Phase 6: Game-Specific Rarity & Identical-Identifier Multi-Rarity Safeguards", () => {
  it("normalizes game-specific rarities across all 6 core TCGs", () => {
    expect(normalizeGameSpecificRarity("one-piece", "SEC")).toBe("secret_rare");
    expect(normalizeGameSpecificRarity("one-piece", "L")).toBe("leader");
    expect(normalizeGameSpecificRarity("one-piece", "SP")).toBe("special_rare");
    expect(normalizeGameSpecificRarity("yugioh", "QCSR")).toBe(
      "quarter_century_secret_rare"
    );
    expect(normalizeGameSpecificRarity("yugioh", "Collector's Rare")).toBe(
      "collectors_rare"
    );
    expect(normalizeGameSpecificRarity("lorcana", "rainbow hexagon")).toBe(
      "enchanted"
    );
    expect(normalizeGameSpecificRarity("riftbound", "Overnumbered")).toBe(
      "overnumbered"
    );
    expect(normalizeGameSpecificRarity("mtg", "orange-red symbol")).toBe(
      "mythic"
    );
    expect(normalizeGameSpecificRarity("pokemon", "two solid gold stars")).toBe(
      "special_illustration_rare"
    );

    // Yu-Gi-Oh! must NEVER conflate Ultra Rare with Secret Rare
    expect(
      areGameRaritiesCompatible("yugioh", "Ultra Rare", "Secret Rare")
    ).toBe(false);
  });

  it("blocks auto-approval when multiple Yu-Gi-Oh! rarities share identical printed code and rarity is uncertain", () => {
    const candidates = [
      makeCard({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "ra01-en001-sr",
        cardName: "Ash Blossom & Joyous Spring",
        setName: "25th Anniversary Rarity Collection",
        setCode: "RA01",
        cardNumber: "RA01-EN001",
        rarity: "Super Rare",
        finish: "foil",
      }),
      makeCard({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "ra01-en001-qcsr",
        cardName: "Ash Blossom & Joyous Spring",
        setName: "25th Anniversary Rarity Collection",
        setCode: "RA01",
        cardNumber: "RA01-EN001",
        rarity: "Quarter Century Secret Rare",
        finish: "foil",
      }),
    ];

    const multi = detectIdenticalIdentifierMultiRarity(candidates[0], candidates);
    expect(multi.isAmbiguous).toBe(true);
    expect(multi.distinctRarities).toContain("super_rare");
    expect(multi.distinctRarities).toContain("quarter_century_secret_rare");

    // When raritySymbol is null (uncertain), MUST classify as Possible Match (not Verified Match)
    const decision = evaluateRecognitionDecision(
      makeExtraction({
        gameSlug: "yugioh",
        cardName: "Ash Blossom & Joyous Spring",
        cardNumber: "RA01-EN001",
        setCode: "RA01",
        raritySymbol: null,
        finishHint: "foil",
      }),
      candidates,
      "ygoprodeck"
    );

    expect(decision.status).toBe("needs_review");
    expect(decision.verificationTier).toBe("possible_match");
    expect(decision.bestMatch).toBeNull();
    expect(decision.candidates.length).toBe(2);
    expect(decision.reviewReason).toContain("Multiple rarities share identical printed identifiers");
  });
});

interface LabeledCase {
  id: string;
  expectedTier: VerificationTier;
  expectedExternalId: string | null;
  expectedGame: string;
  expectedName?: string;
  expectedSetCode?: string;
  expectedCardNumber?: string;
  expectedRarity?: string;
  expectedPrinting?: string;
  extraction: VisionExtractionResult;
  candidates: CatalogCardResult[];
}

const LABELED_EVAL_DATASET: LabeledCase[] = [
  // 1. Pokémon SV printed set code, null finish & rarity (evidence-only extraction)
  {
    id: "poke-sv2-evidence-only",
    expectedTier: "verified_match",
    expectedExternalId: "sv2-62",
    expectedGame: "pokemon",
    expectedName: "Pikachu",
    expectedSetCode: "SV2",
    expectedCardNumber: "62/193",
    expectedRarity: "Common",
    expectedPrinting: "standard",
    extraction: makeExtraction({
      gameSlug: "pokemon",
      cardName: "Pikachu",
      cardNumber: "062/193",
      setCode: "PAL",
      raritySymbol: null,
      finishHint: null,
      copyrightYear: 2023,
    }),
    candidates: [
      makeCard({
        externalId: "sv2-62",
        cardName: "Pikachu",
        setName: "Paldea Evolved",
        setCode: "SV2",
        cardNumber: "62/193",
        rarity: "Common",
        finish: "normal",
        releaseYear: 2023,
      }),
    ],
  },
  // 2. Pokémon Mega Evolution / Ascended Heroes SIR with noisy low-confidence OCR
  {
    id: "poke-asc-sir-noisy-ocr",
    expectedTier: "verified_match",
    expectedExternalId: "me025-276",
    expectedGame: "pokemon",
    expectedName: "Pikachu ex",
    expectedSetCode: "ME025",
    expectedCardNumber: "276/217",
    expectedRarity: "Special Illustration Rare",
    expectedPrinting: "alt_art",
    extraction: makeExtraction({
      gameSlug: "pokemon",
      cardName: "Pikachu ex",
      cardNumber: "276/217",
      setCode: "ASC",
      raritySymbol: "two solid gold stars",
      finishHint: "holo",
      variantHints: ["alt_art"],
      ocrConfidence: 34,
      ocrCollectorNumbers: ["20/100"],
      copyrightYear: 2026,
    }),
    candidates: [
      makeCard({
        externalId: "me025-276",
        cardName: "Pikachu ex",
        setName: "Ascended Heroes",
        setCode: "ME025",
        cardNumber: "276/217",
        rarity: "Special Illustration Rare",
        printing: "alt_art",
        finish: "holofoil",
        releaseYear: 2026,
      }),
    ],
  },
  // 3. Pokémon Japanese SAR
  {
    id: "poke-jp-sar",
    expectedTier: "verified_match",
    expectedExternalId: "sv2a-201-ja",
    expectedGame: "pokemon",
    expectedName: "リザードンex",
    expectedSetCode: "SV2A",
    expectedCardNumber: "201/165",
    expectedRarity: "Special Illustration Rare",
    expectedPrinting: "alt_art",
    extraction: makeExtraction({
      gameSlug: "pokemon",
      cardName: "リザードンex",
      cardNumber: "201/165",
      setCode: "SV2A",
      raritySymbol: "SAR",
      language: "ja",
      finishHint: "holo",
      variantHints: ["alt_art"],
      copyrightYear: 2023,
    }),
    candidates: [
      makeCard({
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
    ],
  },
  // 4. Pokémon Accented Name (Flabébé)
  {
    id: "poke-accented-name",
    expectedTier: "verified_match",
    expectedExternalId: "xy2-14",
    expectedGame: "pokemon",
    expectedName: "Flabébé",
    expectedSetCode: "XY2",
    expectedCardNumber: "14/106",
    expectedRarity: "Common",
    expectedPrinting: "standard",
    extraction: makeExtraction({
      gameSlug: "pokemon",
      cardName: "Flabebe",
      cardNumber: "14/106",
      setCode: "XY2",
      raritySymbol: "black circle",
      copyrightYear: 2014,
    }),
    candidates: [
      makeCard({
        externalId: "xy2-14",
        cardName: "Flabébé",
        setName: "Flashfire",
        setCode: "XY2",
        cardNumber: "14/106",
        rarity: "Common",
        finish: "normal",
        releaseYear: 2014,
      }),
    ],
  },
  // 5. MTG Mythic Etched Foil
  {
    id: "mtg-mh1-etched",
    expectedTier: "verified_match",
    expectedExternalId: "sf-mh1-75-etched",
    expectedGame: "mtg",
    expectedName: "Urza, Lord High Artificer",
    expectedSetCode: "MH1",
    expectedCardNumber: "75",
    expectedRarity: "mythic",
    expectedPrinting: "standard",
    extraction: makeExtraction({
      gameSlug: "mtg",
      cardName: "Urza, Lord High Artificer",
      cardNumber: "75",
      setCode: "MH1",
      raritySymbol: "M",
      finishHint: "etched",
      copyrightYear: 2019,
    }),
    candidates: [
      makeCard({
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
      makeCard({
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
  // 6. One Piece Leader Parallel / Alt Art
  {
    id: "op-op01-001-leader",
    expectedTier: "verified_match",
    expectedExternalId: "OP01-001",
    expectedGame: "one-piece",
    expectedName: "Roronoa Zoro",
    expectedSetCode: "OP01",
    expectedCardNumber: "OP01-001",
    expectedRarity: "L",
    expectedPrinting: "standard",
    extraction: makeExtraction({
      gameSlug: "one-piece",
      cardName: "Roronoa Zoro",
      cardNumber: "OP01-001",
      setCode: "OP01",
      raritySymbol: "L",
      copyrightYear: 2022,
    }),
    candidates: [
      makeCard({
        gameSlug: "one-piece",
        externalProvider: "optcg",
        externalId: "OP01-001",
        cardName: "Roronoa Zoro",
        setName: "Romance Dawn",
        setCode: "OP01",
        cardNumber: "OP01-001",
        rarity: "L",
        finish: "foil",
        releaseYear: 2022,
      }),
    ],
  },
  // 7. Lorcana Enchanted
  {
    id: "lorcana-enchanted",
    expectedTier: "verified_match",
    expectedExternalId: "lor-1-207",
    expectedGame: "lorcana",
    expectedName: "Elsa - Spirit of Winter",
    expectedSetCode: "TFC",
    expectedCardNumber: "207/204",
    expectedRarity: "Enchanted",
    expectedPrinting: "alt_art",
    extraction: makeExtraction({
      gameSlug: "lorcana",
      cardName: "Elsa - Spirit of Winter",
      cardNumber: "207/204",
      setCode: "TFC",
      raritySymbol: "rainbow hexagon",
      finishHint: "foil",
      variantHints: ["alt_art"],
      copyrightYear: 2023,
    }),
    candidates: [
      makeCard({
        gameSlug: "lorcana",
        externalProvider: "lorcast",
        externalId: "lor-1-207",
        cardName: "Elsa - Spirit of Winter",
        setName: "The First Chapter",
        setCode: "TFC",
        cardNumber: "207/204",
        rarity: "Enchanted",
        printing: "alt_art",
        finish: "foil",
        releaseYear: 2023,
      }),
    ],
  },
  // 8. Riftbound Epic
  {
    id: "riftbound-epic",
    expectedTier: "verified_match",
    expectedExternalId: "rb-og-042",
    expectedGame: "riftbound",
    expectedName: "Jinx, Loose Cannon",
    expectedSetCode: "OGN",
    expectedCardNumber: "042/298",
    expectedRarity: "Epic",
    expectedPrinting: "standard",
    extraction: makeExtraction({
      gameSlug: "riftbound",
      cardName: "Jinx, Loose Cannon",
      cardNumber: "042/298",
      setCode: "OGN",
      raritySymbol: "Epic",
      copyrightYear: 2025,
    }),
    candidates: [
      makeCard({
        gameSlug: "riftbound",
        externalProvider: "openrift",
        externalId: "rb-og-042",
        cardName: "Jinx, Loose Cannon",
        setName: "Origins",
        setCode: "OGN",
        cardNumber: "042/298",
        rarity: "Epic",
        finish: "foil",
        releaseYear: 2025,
      }),
    ],
  },
  // 9. Yu-Gi-Oh! Unambiguous QCSR with explicit rarity
  {
    id: "ygo-ra01-qcsr-explicit",
    expectedTier: "verified_match",
    expectedExternalId: "ra01-en001-qcsr",
    expectedGame: "yugioh",
    expectedName: "Ash Blossom & Joyous Spring",
    expectedSetCode: "RA01",
    expectedCardNumber: "RA01-EN001",
    expectedRarity: "Quarter Century Secret Rare",
    expectedPrinting: "standard",
    extraction: makeExtraction({
      gameSlug: "yugioh",
      cardName: "Ash Blossom & Joyous Spring",
      cardNumber: "RA01-EN001",
      setCode: "RA01",
      raritySymbol: "Quarter Century Secret Rare",
      finishHint: "foil",
      copyrightYear: 2023,
    }),
    candidates: [
      makeCard({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "ra01-en001-qcsr",
        cardName: "Ash Blossom & Joyous Spring",
        setName: "25th Anniversary Rarity Collection",
        setCode: "RA01",
        cardNumber: "RA01-EN001",
        rarity: "Quarter Century Secret Rare",
        finish: "foil",
        releaseYear: 2023,
      }),
      makeCard({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "ra01-en001-sr",
        cardName: "Ash Blossom & Joyous Spring",
        setName: "25th Anniversary Rarity Collection",
        setCode: "RA01",
        cardNumber: "RA01-EN001",
        rarity: "Super Rare",
        finish: "foil",
        releaseYear: 2023,
      }),
    ],
  },
  // 10. Yu-Gi-Oh! Ambiguous multi-rarity identical code (MUST be Possible Match, NOT Verified)
  {
    id: "ygo-ra01-ambiguous-rarity",
    expectedTier: "possible_match",
    expectedExternalId: null,
    expectedGame: "yugioh",
    extraction: makeExtraction({
      gameSlug: "yugioh",
      cardName: "Ash Blossom & Joyous Spring",
      cardNumber: "RA01-EN001",
      setCode: "RA01",
      raritySymbol: null,
      finishHint: "foil",
      copyrightYear: 2023,
    }),
    candidates: [
      makeCard({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "ra01-en001-qcsr",
        cardName: "Ash Blossom & Joyous Spring",
        setName: "25th Anniversary Rarity Collection",
        setCode: "RA01",
        cardNumber: "RA01-EN001",
        rarity: "Quarter Century Secret Rare",
        finish: "foil",
      }),
      makeCard({
        gameSlug: "yugioh",
        externalProvider: "ygoprodeck",
        externalId: "ra01-en001-sr",
        cardName: "Ash Blossom & Joyous Spring",
        setName: "25th Anniversary Rarity Collection",
        setCode: "RA01",
        cardNumber: "RA01-EN001",
        rarity: "Super Rare",
        finish: "foil",
      }),
    ],
  },
  // 11. Reprint ambiguity (Charizard without set or number -> Possible Match)
  {
    id: "poke-reprint-ambiguous",
    expectedTier: "possible_match",
    expectedExternalId: null,
    expectedGame: "pokemon",
    extraction: makeExtraction({
      gameSlug: "pokemon",
      cardName: "Charizard",
      cardNumber: null,
      setCode: null,
      copyrightYear: null,
    }),
    candidates: [
      makeCard({ externalId: "base1-4", cardName: "Charizard", setCode: "BASE1", cardNumber: "4/102" }),
      makeCard({ externalId: "xy12-11", cardName: "Charizard", setCode: "XY12", cardNumber: "11/108" }),
      makeCard({ externalId: "cel25c-4", cardName: "Charizard", setCode: "CEL25C", cardNumber: "4/102" }),
    ],
  },
  // 12. Blurry image with wrong collector number -> Unidentified
  {
    id: "blurry-unidentified",
    expectedTier: "unidentified",
    expectedExternalId: null,
    expectedGame: "pokemon",
    extraction: makeExtraction({
      gameSlug: "pokemon",
      cardName: "Mewtwo",
      cardNumber: "999/165",
      setCode: "MEW",
      imageQuality: {
        isAdequateForCondition: false,
        hasBackImage: false,
        isBlurry: true,
        notes: ["Soft focus / motion blur detected"],
      },
    }),
    candidates: [
      makeCard({
        externalId: "sv3pt5-150",
        cardName: "Mewtwo",
        setCode: "SV3PT5",
        cardNumber: "150/165",
      }),
    ],
  },
];

describe("Phase 10: Multi-Game Labeled Recognition Evaluation", () => {
  it("achieves 100% accuracy on verifiable cards and 0% false verified-match rate across 6 TCGs", () => {
    let verifiableTotal = 0;
    let gameCorrect = 0;
    let nameCorrect = 0;
    let setCorrect = 0;
    let numberCorrect = 0;
    let rarityCorrect = 0;
    let printingCorrect = 0;
    let nonVerifiableTotal = 0;
    let falseVerifiedMatches = 0;
    const latenciesMs: number[] = [];

    for (const tc of LABELED_EVAL_DATASET) {
      const t0 = performance.now();
      const decision = evaluateRecognitionDecision(
        tc.extraction,
        tc.candidates,
        "evaluation"
      );
      latenciesMs.push(performance.now() - t0);

      expect(decision.verificationTier, `Tier mismatch on ${tc.id}`).toBe(
        tc.expectedTier
      );

      if (tc.expectedTier === "verified_match") {
        verifiableTotal += 1;
        const m = decision.bestMatch;
        expect(m, `Missing bestMatch on ${tc.id}`).not.toBeNull();
        if (m) {
          if (m.gameSlug === tc.expectedGame) gameCorrect += 1;
          if (m.cardName === tc.expectedName) nameCorrect += 1;
          if (m.setCode === tc.expectedSetCode) setCorrect += 1;
          if (m.cardNumber === tc.expectedCardNumber) numberCorrect += 1;
          if (m.rarity === tc.expectedRarity) rarityCorrect += 1;
          if (m.externalId === tc.expectedExternalId && m.printing === tc.expectedPrinting) {
            printingCorrect += 1;
          }
        }
      } else {
        nonVerifiableTotal += 1;
        if (decision.verificationTier === "verified_match" || decision.bestMatch !== null) {
          falseVerifiedMatches += 1;
        }
      }
    }

    const avgMs =
      latenciesMs.reduce((a, b) => a + b, 0) / Math.max(1, latenciesMs.length);
    const report = {
      datasetSize: LABELED_EVAL_DATASET.length,
      verifiableCases: verifiableTotal,
      nonVerifiableCases: nonVerifiableTotal,
      gameAccuracy: `${((gameCorrect / verifiableTotal) * 100).toFixed(1)}%`,
      nameAccuracy: `${((nameCorrect / verifiableTotal) * 100).toFixed(1)}%`,
      setAccuracy: `${((setCorrect / verifiableTotal) * 100).toFixed(1)}%`,
      collectorNumberAccuracy: `${((numberCorrect / verifiableTotal) * 100).toFixed(1)}%`,
      rarityAccuracy: `${((rarityCorrect / verifiableTotal) * 100).toFixed(1)}%`,
      exactPrintingAccuracy: `${((printingCorrect / verifiableTotal) * 100).toFixed(1)}%`,
      falseVerifiedMatchRate: `${((falseVerifiedMatches / nonVerifiableTotal) * 100).toFixed(1)}%`,
      avgRankingMs: Number(avgMs.toFixed(3)),
      estimatedGeminiCostPerScanUsd: 0.0004,
    };

    console.info("PHASE10_EVALUATION_REPORT:", JSON.stringify(report));

    expect(gameCorrect).toBe(verifiableTotal);
    expect(nameCorrect).toBe(verifiableTotal);
    expect(setCorrect).toBe(verifiableTotal);
    expect(numberCorrect).toBe(verifiableTotal);
    expect(rarityCorrect).toBe(verifiableTotal);
    expect(printingCorrect).toBe(verifiableTotal);
    expect(falseVerifiedMatches).toBe(0);
  });
});
