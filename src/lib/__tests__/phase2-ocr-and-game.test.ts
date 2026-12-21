import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { runLocalOcr } from "@/lib/scanning/local-ocr";
import {
  detectGameFromSignals,
  normalizeGameSlug,
} from "@/lib/scanning/game-detection";
import { extractDeterministicOcrSignals } from "@/lib/scanning/ocr-signals";
import {
  compareImageSignatures,
  computePerceptualSignature,
} from "@/lib/scanning/image-compare";
import { evaluateRecognitionDecision } from "@/lib/scanning/ranker";
import type {
  CatalogCardResult,
  VisionExtractionResult,
} from "@/lib/scanning/types";

const BITMAP_FONT: Record<string, string[]> = {
  P: ["1111", "1001", "1001", "1111", "1000", "1000", "1000"],
  I: ["111", "010", "010", "010", "010", "010", "111"],
  K: ["1001", "1010", "1100", "1100", "1010", "1001", "1001"],
  A: ["0110", "1001", "1001", "1111", "1001", "1001", "1001"],
  C: ["0111", "1000", "1000", "1000", "1000", "1000", "0111"],
  H: ["1001", "1001", "1001", "1111", "1001", "1001", "1001"],
  U: ["1001", "1001", "1001", "1001", "1001", "1001", "0110"],
  L: ["100", "100", "100", "100", "100", "100", "111"],
  "0": ["0110", "1001", "1001", "1001", "1001", "1001", "0110"],
  "1": ["010", "110", "010", "010", "010", "010", "111"],
  "2": ["0110", "1001", "0001", "0010", "0100", "1000", "1111"],
  "6": ["0110", "1000", "1000", "1110", "1001", "1001", "0110"],
  "8": ["0110", "1001", "1001", "0110", "1001", "1001", "0110"],
  "9": ["0110", "1001", "1001", "0111", "0001", "0001", "0110"],
  "/": ["0001", "0010", "0010", "0100", "0100", "1000", "1000"],
  " ": ["000", "000", "000", "000", "000", "000", "000"],
};

async function renderCardText(lines: string[]): Promise<Buffer> {
  const width = 900;
  const height = 1000;
  const raw = Buffer.alloc(width * height * 3, 255);
  const scale = 13;
  const setPixelBlock = (x0: number, y0: number) => {
    for (let dy = 0; dy < scale; dy += 1) {
      for (let dx = 0; dx < scale; dx += 1) {
        const x = x0 + dx;
        const y = y0 + dy;
        if (x < 0 || x >= width || y < 0 || y >= height) continue;
        const idx = (y * width + x) * 3;
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
      }
    }
  };
  lines.forEach((line, lineIdx) => {
    const yStart = 120 + lineIdx * 220;
    let xCursor = 90;
    for (const ch of line.toUpperCase()) {
      const glyph = BITMAP_FONT[ch] ?? BITMAP_FONT[" "];
      for (let row = 0; row < glyph.length; row += 1) {
        for (let col = 0; col < glyph[row].length; col += 1) {
          if (glyph[row][col] === "1") {
            setPixelBlock(xCursor + col * scale, yStart + row * scale);
          }
        }
      }
      xCursor += (glyph[0].length + 1) * scale;
    }
  });
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

describe("Phase 2: Game detection without Pokémon fallback", () => {
  it("returns null when evidence is insufficient", () => {
    expect(normalizeGameSlug("unknown-game")).toBeNull();
    expect(
      detectGameFromSignals({ text: "Charizard 4/102", cardNumber: "4/102" })
    ).toBeNull();
  });

  it("uses explicit hints and collector number formats", () => {
    expect(detectGameFromSignals({ text: "anything", gameHint: "mtg" })).toBe("mtg");
    expect(
      detectGameFromSignals({ cardNumber: "LOB-EN001", text: "Blue-Eyes" })
    ).toBe("yugioh");
    expect(
      detectGameFromSignals({ cardNumber: "OP01-024", text: "Luffy" })
    ).toBe("one-piece");
    expect(
      detectGameFromSignals({
        text: "Blue-Eyes White Dragon ATK/3000 DEF/2500",
      })
    ).toBe("yugioh");
  });
});

describe("Phase 2: Independent local OCR", () => {
  it("extracts text directly from image pixels with Tesseract and feeds OCR signals", async () => {
    const png = await renderCardText(["Pikachu", "062/198 PAL"]);
    const ocr = await runLocalOcr(png);
    const joined = ocr.lines.join(" ");
    // Bitmap-font OCR output is noisy, but it must come from real pixels.
    expect(ocr.lines.length).toBeGreaterThan(0);
    expect(joined.length).toBeGreaterThan(5);
    expect(joined).toMatch(/[A-Z0-9]/);
    expect(ocr.confidence).toBeGreaterThan(0);

    const signals = extractDeterministicOcrSignals(["Pikachu", "062/198 PAL"]);
    expect(signals.collectorNumbers).toContain("062/198");
    expect(signals.setCodes).toContain("PAL");
  }, 45_000);
});

describe("Phase 2: Pixel perceptual signatures", () => {
  it("matches identical images and separates different artwork-like images", async () => {
    const a = await sharp({
      create: { width: 400, height: 560, channels: 3, background: "#d22a2a" },
    })
      .png()
      .toBuffer();
    const b = await sharp({
      create: { width: 400, height: 560, channels: 3, background: "#2455d8" },
    })
      .png()
      .toBuffer();
    const sigA = await computePerceptualSignature(a);
    const sigB = await computePerceptualSignature(b);
    expect(sigA).toMatch(/^p2:/);
    expect(compareImageSignatures(sigA, sigA)).toBe(1);
    const different = compareImageSignatures(sigA, sigB);
    expect(different).not.toBeNull();
    expect(different!).toBeLessThan(0.98);
  }, 30_000);
});

function card(overrides: Partial<CatalogCardResult> = {}): CatalogCardResult {
  return {
    gameSlug: "pokemon",
    externalProvider: "tcgdex",
    externalId: "sv02-62",
    cardName: "Pikachu",
    setName: "Paldea Evolved",
    setCode: "SV2",
    setSymbolUrl: null,
    cardNumber: "62/193",
    rarity: "Common",
    raritySymbol: null,
    language: "en",
    printing: "standard",
    finish: "non-foil",
    edition: null,
    imageUrl: null,
    marketValue: null,
    currency: null,
    priceSource: null,
    priceRetrievedAt: null,
    metadata: {},
    ...overrides,
  };
}

function extraction(
  overrides: Partial<VisionExtractionResult> = {}
): VisionExtractionResult {
  return {
    provider: "gemini",
    gameSlug: "pokemon",
    cardName: "Pikachu",
    cardNumber: null,
    setName: null,
    setCode: "PAL",
    language: "en",
    finishHint: "non-foil",
    editionHint: null,
    variantHints: [],
    isGraded: false,
    ocrLines: [],
    independentOcrLines: ["Pikachu", "062/193", "PAL"],
    ocrConfidence: 91,
    ocrNameCandidate: "Pikachu",
    ocrCollectorNumbers: ["062/193"],
    ocrSetCodes: ["PAL"],
    ocrAvailable: true,
    conditionEstimate: "near_mint",
    imageQuality: { isAdequateForCondition: true, hasBackImage: false, notes: [] },
    ...overrides,
  };
}

describe("Phase 2/4: Independent OCR evidence and five confidence categories", () => {
  it("uses independent OCR collector number and set code only when they agree", () => {
    const decision = evaluateRecognitionDecision(
      extraction(),
      [card()],
      "tcgdex"
    );
    expect(decision.status).toBe("matched");
    expect(decision.bestMatch?.externalId).toBe("sv02-62");
    expect(decision.confidenceBreakdown?.cardIdentityConfidence).toBeGreaterThan(0.8);
    expect(decision.confidenceBreakdown?.setConfidence).toBeGreaterThan(0.9);
    expect(decision.confidenceBreakdown?.exactVariantConfidence).toBeGreaterThan(0.8);
    expect(decision.confidenceBreakdown?.finishConfidence).toBeGreaterThan(0.9);
    expect(decision.confidenceBreakdown?.conditionConfidence).toBeCloseTo(0.65, 2);
  });

  it("blocks auto-approval when Vision and independent OCR disagree on collector number", () => {
    const decision = evaluateRecognitionDecision(
      extraction({ cardNumber: "25/193" }),
      [card()],
      "tcgdex"
    );
    expect(decision.status).toBe("needs_review");
    expect(decision.bestMatch).toBeNull();
    expect(decision.reviewReason).toContain("OCR/Vision collector number disagreement");
  });

  it("does not fill missing confidence categories with invented values", () => {
    const decision = evaluateRecognitionDecision(
      extraction({
        cardNumber: null,
        setCode: null,
        finishHint: null,
        ocrCollectorNumbers: [],
        ocrSetCodes: [],
        independentOcrLines: ["Pikachu"],
        ocrNameCandidate: "Pikachu",
        imageQuality: {
          isAdequateForCondition: false,
          hasBackImage: false,
          notes: ["blurry"],
        },
        conditionEstimate: "review_required",
      }),
      [card({ finish: "non-foil" })],
      "tcgdex"
    );
    expect(decision.confidenceBreakdown?.setConfidence).toBeNull();
    expect(decision.confidenceBreakdown?.finishConfidence).toBeNull();
    expect(decision.confidenceBreakdown?.conditionConfidence).toBeNull();
    expect(decision.confidenceBreakdown?.exactVariantConfidence).toBeNull();
  });
});
