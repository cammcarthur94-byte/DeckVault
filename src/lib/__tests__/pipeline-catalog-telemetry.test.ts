import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/scanning/image-preprocess", () => ({
  preprocessCardImageForRecognition: vi.fn(async () => ({
    normalizedBuffer: Buffer.from("normalized"),
    normalizedBase64: Buffer.from("normalized").toString("base64"),
    normalizedMimeType: "image/jpeg",
    recognitionBuffer: Buffer.from("recognition"),
    recognitionBase64: Buffer.from("recognition").toString("base64"),
    recognitionMimeType: "image/jpeg",
    footerCropBase64: null,
    headerCropBase64: null,
    midRightSymbolCropBase64: null,
    pokemonCrops: null,
    diagnostics: {
      originalWidth: 100,
      originalHeight: 140,
      originalBytes: 10,
      originalSha256: "a",
      processedWidth: 100,
      processedHeight: 140,
      processedBytes: 10,
      processedSha256: "b",
      jpegQuality: 92,
      wasTrimmedForAnalysis: false,
      perspectiveCorrected: false,
      perspectiveSkew: 0,
      boundaryDetected: false,
      effectiveCardShortEdge: 100,
    },
    quality: {
      width: 100,
      height: 140,
      sharpnessScore: 100,
      meanBrightness: 120,
      glareRatio: 0,
      wasTrimmed: false,
      wasRotatedUpright: false,
      isBlurry: false,
      isGlared: false,
      isTooDark: false,
      isLowResolution: false,
      isAdequateForIdentification: true,
      isAdequateForCondition: true,
      notes: [],
    },
  })),
}));

vi.mock("@/lib/scanning/image-compare", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanning/image-compare")>();
  return {
    ...actual,
    computePerceptualSignature: vi.fn(async () => null),
    fetchRemoteImageSignature: vi.fn(async () => null),
  };
});

vi.mock("@/lib/scanning/game-router", () => ({
  routeScanGame: vi.fn(async () => ({ gameSlug: "pokemon", source: "filter" })),
}));

vi.mock("@/lib/scanning/game-roi", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanning/game-roi")>();
  return { ...actual, cropGameRois: vi.fn(async () => null) };
});

vi.mock("@/lib/scanning/vision", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/scanning/vision")>();
  return {
    ...actual,
    extractCardWithVision: vi.fn(async () => ({
      provider: "gemini",
      gameSlug: "pokemon",
      cardName: "Pikachu",
      cardNumber: "025/165",
      setName: "Scarlet & Violet",
      setCode: "SVI",
      setSymbolDescription: null,
      raritySymbol: "Common",
      language: "en",
      finishHint: null,
      editionHint: null,
      variantHints: [],
      isGraded: false,
      ocrLines: [],
      conditionEstimate: "near_mint",
      imageQuality: {
        isAdequateForCondition: true,
        hasBackImage: false,
        notes: [],
      },
    })),
  };
});

vi.mock("@/lib/scanning/catalog-adapters", () => ({
  searchCatalogByGame: vi.fn(),
}));

import { searchCatalogByGame } from "@/lib/scanning/catalog-adapters";
import { runHybridRecognitionPipeline } from "@/lib/scanning/pipeline";
import type { CatalogCardResult } from "@/lib/scanning/types";

function makeCard(): CatalogCardResult {
  return {
    gameSlug: "pokemon",
    externalProvider: "tcgdex",
    externalId: "en:sv:25",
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
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("catalog_match telemetry covers the full catalog lookup", () => {
  it("includes the retry and 3-tier fallback in one catalog_match timing event", async () => {
    let calls = 0;
    vi.mocked(searchCatalogByGame).mockImplementation(async () => {
      calls += 1;
      // Priority-order searches and the broader retry return no cards.
      if (calls < 8) {
        return {
          gameSlug: "pokemon",
          provider: "tcgdex",
          providerStatus: "ok",
          cards: [],
          totalCount: 0,
        };
      }
      // Tier-1 fallback call is slow, so its delay must be inside the stage.
      await new Promise((resolve) => setTimeout(resolve, 45));
      return {
        gameSlug: "pokemon",
        provider: "tcgdex",
        providerStatus: "ok",
        cards: [makeCard()],
        totalCount: 1,
      };
    });

    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    await runHybridRecognitionPipeline({
      frontImageBase64: Buffer.from("fake-front").toString("base64"),
      frontMimeType: "image/jpeg",
      gameHint: "pokemon",
    });

    const telemetryPayloads = infoSpy.mock.calls
      .filter((args) => args[0] === "[scan_telemetry]")
      .map((args) => JSON.parse(String(args[1])) as Record<string, unknown>);
    const catalogEvents = telemetryPayloads.filter(
      (payload) => payload.stage === "catalog_match"
    );

    expect(catalogEvents).toHaveLength(1);
    expect(catalogEvents[0].outcome).toBe("ok");
    expect(catalogEvents[0].duration_ms).toBeGreaterThanOrEqual(40);
    expect(catalogEvents[0].meta).toMatchObject({ fallbackTier: 1 });
    expect(calls).toBeGreaterThanOrEqual(8);
  });
});
