import { describe, expect, it } from "vitest";
import {
  evaluateRecognitionDecision,
  scoreCandidate,
} from "@/lib/scanning/ranker";
import type {
  CatalogCardResult,
  VisionExtractionResult,
} from "@/lib/scanning/types";
import { buildScanResultsCsv } from "@/components/scanning/types";
import { extractDeterministicOcrSignals } from "@/lib/scanning/ocr-signals";
import { inferTcgdexPrinting } from "@/lib/scanning/catalog-adapters";

function makeCard(overrides: Partial<CatalogCardResult> = {}): CatalogCardResult {
  return {
    gameSlug: "pokemon",
    externalProvider: "pokemontcg",
    externalId: "base1-4",
    cardName: "Charizard",
    setName: "Base Set",
    setCode: "BASE1",
    setSymbolUrl: null,
    cardNumber: "4/102",
    rarity: "Rare Holo",
    raritySymbol: null,
    language: "en",
    printing: "standard",
    finish: "holo",
    edition: null,
    imageUrl: "https://images.pokemontcg.io/base1/4.png",
    marketValue: 325.0,
    currency: "USD",
    priceSource: "Pokémon TCG API (TCGplayer)",
    priceRetrievedAt: "2026-12-20T00:00:00.000Z",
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
    cardName: "Charizard",
    cardNumber: "4/102",
    setName: "Base Set",
    setCode: "BASE1",
    language: "en",
    finishHint: "holo",
    editionHint: null,
    isGraded: false,
    ocrLines: ["Charizard", "4/102"],
    conditionEstimate: "near_mint",
    imageQuality: {
      isAdequateForCondition: true,
      hasBackImage: true,
      notes: [],
    },
    ...overrides,
  };
}

describe("Phase 2: Hybrid Recognition Ranking & Safeguards", () => {
  it("auto-matches when card name, collector number, set, and language align with clear margin", () => {
    const extraction = makeExtraction();
    const exact = makeCard();
    const other = makeCard({
      externalId: "xy12-11",
      setName: "Evolutions",
      setCode: "XY12",
      cardNumber: "11/108",
    });

    const decision = evaluateRecognitionDecision(
      extraction,
      [exact, other],
      "pokemontcg"
    );

    expect(decision.status).toBe("matched");
    expect(decision.bestMatch?.externalId).toBe("base1-4");
    expect(decision.confidenceScore).toBeGreaterThanOrEqual(0.85);
    expect(decision.conditionEstimate).toBe("near_mint");
  });

  it("never auto-approves conflicting collector numbers", () => {
    const extraction = makeExtraction({ cardNumber: "11/108" });
    const wrongNumber = makeCard({ cardNumber: "4/102" });

    const scored = scoreCandidate(extraction, wrongNumber);
    expect(scored.conflicts.length).toBeGreaterThan(0);

    const decision = evaluateRecognitionDecision(
      extraction,
      [wrongNumber],
      "pokemontcg"
    );
    expect(decision.status).toBe("needs_review");
    expect(decision.bestMatch).toBeNull();
  });

  it("requires manual review with top-3 candidates when alternate printings score closely", () => {
    const extraction = makeExtraction({
      setCode: null,
      setName: null,
      cardNumber: null,
      ocrLines: ["Charizard"],
    });
    const print1 = makeCard({ externalId: "sv1-1", setName: "Scarlet & Violet", cardNumber: "1/198" });
    const print2 = makeCard({ externalId: "sv2-1", setName: "Paldea Evolved", cardNumber: "1/193" });
    const print3 = makeCard({ externalId: "sv3-1", setName: "Obsidian Flames", cardNumber: "1/197" });

    const decision = evaluateRecognitionDecision(
      extraction,
      [print1, print2, print3],
      "pokemontcg"
    );

    expect(decision.status).toBe("needs_review");
    expect(decision.candidates).toHaveLength(3);
    expect(decision.reviewReason).toBeTruthy();
  });

  it("flags language mismatch and refuses auto-approval", () => {
    const extraction = makeExtraction({ language: "ja" });
    const englishCard = makeCard({ language: "en" });

    const decision = evaluateRecognitionDecision(
      extraction,
      [englishCard],
      "pokemontcg"
    );
    expect(decision.status).toBe("needs_review");
    expect(decision.bestMatch).toBeNull();
    expect(decision.candidates).toHaveLength(0);
    expect(decision.reviewReason).toContain("Language mismatch");
  });

  it("enforces condition safeguard when image quality is insufficient", () => {
    const extraction = makeExtraction({
      conditionEstimate: "near_mint",
      imageQuality: {
        isAdequateForCondition: false,
        hasBackImage: false,
        notes: ["Blurry edges and heavy glare"],
      },
    });
    const decision = evaluateRecognitionDecision(
      extraction,
      [makeCard()],
      "pokemontcg"
    );
    expect(decision.conditionEstimate).toBe("review_required");
  });

  it("handles unconfigured AI Vision honestly without fabricating matches", () => {
    const extraction = makeExtraction({
      provider: "none",
      cardName: null,
      error: "No AI Vision provider configured.",
    });
    const decision = evaluateRecognitionDecision(extraction, [], "none");
    expect(decision.status).toBe("needs_review");
    expect(decision.bestMatch).toBeNull();
    expect(decision.candidates).toHaveLength(0);
  });

  it("ignores impossible OCR collector fractions such as 7/0", () => {
    const signals = extractDeterministicOcrSignals([
      "Lightning Bolt 7/0",
      "146/249",
      "LOB-EN001",
    ]);
    expect(signals.collectorNumbers).not.toContain("7/0");
    expect(signals.collectorNumbers).toContain("146/249");
    expect(signals.collectorNumbers).toContain("LOB-EN001");
  });

  it("keeps a finish-conflict candidate visible but blocks auto-approval", () => {
    const extraction = makeExtraction({ finishHint: "non-foil" });
    const foilCard = makeCard({ finish: "foil" });
    const decision = evaluateRecognitionDecision(
      extraction,
      [foilCard],
      "ygoprodeck"
    );
    expect(decision.status).toBe("needs_review");
    expect(decision.bestMatch).toBeNull();
    expect(decision.candidates).toHaveLength(1);
    expect(decision.candidates[0].conflicts.join(" ")).toContain("Finish conflict");
  });

  it("maps TCGdex rarities to printing metadata instead of always standard", () => {
    expect(inferTcgdexPrinting("Special illustration rare")).toBe("alt_art");
    expect(inferTcgdexPrinting("Illustration rare")).toBe("alt_art");
    expect(inferTcgdexPrinting("Ultra Rare")).toBe("full_art");
    expect(inferTcgdexPrinting("Common")).toBe("standard");
  });

  it("exports scan results to valid CSV with proper quoting", () => {
    const csv = buildScanResultsCsv([
      {
        id: "item-1",
        session_id: "sess-1",
        source_type: "desktop_upload",
        front_image_path: "a/b/c.jpg",
        back_image_path: null,
        front_signed_url: null,
        back_signed_url: null,
        status: "matched",
        matched_catalog_id: "cat-1",
        matched_card: {
          id: "cat-1",
          game_slug: "mtg",
          external_provider: "scryfall",
          external_id: "sf-1",
          cardName: undefined as unknown as string,
          card_name: 'Niv-Mizzet, Parun',
          set_name: "Guilds of Ravnica",
          set_code: "GRN",
          card_number: "192",
          rarity: "rare",
          language: "en",
          printing: "standard",
          finish: "non-foil",
          edition: null,
          image_url: null,
        } as never,
        candidates: [],
        confidence_score: 0.94,
        condition_estimate: "near_mint",
        condition_override: null,
        finish_override: null,
        language_override: null,
        game_hint: "mtg",
        market_price_snapshot: 1.49,
        currency: "USD",
        price_source: "Scryfall (TCGplayer)",
        price_retrieved_at: null,
        image_quality_notes: null,
        review_reason: null,
        error_message: null,
        created_at: "2026-12-20T00:00:00Z",
      },
    ]);

    expect(csv).toContain('"Niv-Mizzet, Parun"');
    expect(csv).toContain("Near Mint,Estimate,1.49,USD");
  });

  it("auto-matches exact card identity even when finishHint and raritySymbol are null", () => {
    const extraction = makeExtraction({
      finishHint: null,
      raritySymbol: null,
    });
    const decision = evaluateRecognitionDecision(
      extraction,
      [makeCard()],
      "tcgdex"
    );
    expect(decision.status).toBe("matched");
    expect(decision.bestMatch?.externalId).toBe("base1-4");
  });

  it("ignores low-confidence Tesseract OCR collector number noise when Vision read cleanly", () => {
    const extraction = makeExtraction({
      ocrConfidence: 38,
      ocrCollectorNumbers: ["90/100"],
      independentOcrLines: ["HP 120 90/100"],
    });
    const decision = evaluateRecognitionDecision(
      extraction,
      [makeCard()],
      "tcgdex"
    );
    expect(decision.status).toBe("matched");
    expect(decision.bestMatch?.externalId).toBe("base1-4");
  });

  it("matches accented card names cleanly (e.g. Flabebe vs Flabébé)", () => {
    const extraction = makeExtraction({
      cardName: "Flabebe",
      cardNumber: "14/106",
      setCode: "XY2",
      setName: "Flashfire",
      finishHint: null,
    });
    const catalogCard = makeCard({
      externalId: "xy2-14",
      cardName: "Flabébé",
      cardNumber: "14/106",
      setCode: "XY2",
      setName: "Flashfire",
      finish: "normal",
    });
    const decision = evaluateRecognitionDecision(
      extraction,
      [catalogCard],
      "tcgdex"
    );
    expect(decision.status).toBe("matched");
    expect(decision.bestMatch?.externalId).toBe("xy2-14");
  });
});
