import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/scanning/catalog-adapters", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanning/catalog-adapters")>();
  return { ...actual, searchCatalogByGame: vi.fn() };
});

import { searchCatalogByGame } from "@/lib/scanning/catalog-adapters";
import {
  cardNumberDenominator,
  normalizeCardNumberForMatch,
  runThreeTierCatalogFallback,
} from "@/lib/scanning/catalog-fallback";
import {
  coercePokemonRarity,
  isOfficialPokemonRarity,
  POKEMON_RARITY_ENUM,
} from "@/lib/scanning/pokemon-rarity";
import {
  fetchWithRetry,
  UploadTimeoutError,
} from "@/lib/scanning/batch-upload";
import {
  orderGeminiModelsForAttempt,
  resolveGeminiVisionModels,
} from "@/lib/scanning/gemini-models";
import {
  mergeScanItemsWithLocal,
  sortScanItemsByBatchOrder,
} from "@/lib/scanning/batch-order";
import {
  BATCH_UPLOAD_JPEG_QUALITY,
  BATCH_UPLOAD_MAX_DIMENSION,
  RECOGNITION_JPEG_QUALITY,
  RECOGNITION_MAX_DIMENSION,
} from "@/lib/scanning/client-image";
import type { ScanItemRecord } from "@/components/scanning/types";
import type {
  CatalogCardResult,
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

function makeCard(
  overrides: Partial<CatalogCardResult> = {}
): CatalogCardResult {
  return {
    gameSlug: "pokemon",
    externalProvider: "tcgdex",
    externalId: "en:sv:65",
    cardName: "Pikachu",
    setName: "Scarlet & Violet",
    setCode: "SVI",
    setSymbolUrl: null,
    cardNumber: "065/165",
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

function makeScanItem(
  overrides: Partial<ScanItemRecord> = {}
): ScanItemRecord {
  return {
    id: "item-1",
    session_id: "session-1",
    source_type: "desktop_upload",
    front_image_path: "",
    back_image_path: null,
    front_signed_url: null,
    back_signed_url: null,
    status: "queued",
    matched_catalog_id: null,
    matched_card: null,
    candidates: [],
    confidence_score: null,
    condition_estimate: null,
    condition_override: null,
    finish_override: null,
    language_override: null,
    game_hint: null,
    market_price_snapshot: null,
    currency: null,
    price_source: null,
    price_retrieved_at: null,
    image_quality_notes: null,
    review_reason: null,
    error_message: null,
    batch_index: null,
    vision_raw: null,
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("strict Pokémon rarity enum", () => {
  it("locks values to the 15 official English rarities", () => {
    expect(POKEMON_RARITY_ENUM).toEqual([
      "Common",
      "Uncommon",
      "Rare",
      "Double Rare",
      "ACE SPEC Rare",
      "Shiny Rare",
      "Shiny Ultra Rare",
      "Ultra Rare",
      "Mega Attack Rare",
      "Illustration Rare",
      "Special Illustration Rare",
      "Hyper Rare",
      "Black White Rare",
      "Mega Hyper Rare",
      "Promo",
    ]);
    for (const rarity of POKEMON_RARITY_ENUM) {
      expect(coercePokemonRarity(rarity)).toBe(rarity);
      expect(isOfficialPokemonRarity(rarity)).toBe(true);
    }
  });

  it("coerces invented rarity labels to the nearest official tier", () => {
    expect(coercePokemonRarity("Pikachu Rare")).toBe("Rare");
    expect(coercePokemonRarity("Secret Rare")).toBe("Hyper Rare");
    expect(coercePokemonRarity("Black Star Promo")).toBe("Promo");
    expect(coercePokemonRarity("totally made up")).toBeNull();
    expect(isOfficialPokemonRarity("Pikachu Rare")).toBe(false);
  });
});

describe("3-tier catalog fallback", () => {
  beforeEach(() => {
    vi.mocked(searchCatalogByGame).mockReset();
  });

  it("strips leading zeros and matches collector denominators", () => {
    expect(normalizeCardNumberForMatch("065/165")).toBe("65/165");
    expect(normalizeCardNumberForMatch("#0065/165")).toBe("65/165");
    expect(cardNumberDenominator("065/165")).toBe(165);
    expect(cardNumberDenominator("TG05/TG30")).toBe(30);
  });

  it("Tier 1 matches exact set code + normalized card number", async () => {
    const card = makeCard({ externalId: "svi-65", cardNumber: "065/165" });
    vi.mocked(searchCatalogByGame).mockResolvedValue({
      gameSlug: "pokemon",
      provider: "tcgdex",
      providerStatus: "ok",
      cards: [card],
      totalCount: 1,
      message: undefined,
    });
    const result = await runThreeTierCatalogFallback({
      extraction: makeExtraction({
        cardName: "Pikachu",
        setCode: "SVI",
        setName: "Scarlet & Violet",
        cardNumber: "65/165",
      }),
      gameSlug: "pokemon",
      setCode: "SVI",
      setName: "Scarlet & Violet",
      conditionEstimate: "near_mint",
    });
    expect(result?.tier).toBe(1);
    expect(result?.decision.candidates[0]?.card.externalId).toBe("svi-65");
  });

  it("Tier 2 matches card name + denominator across sets when set was misread", async () => {
    vi.mocked(searchCatalogByGame).mockImplementation(async (params) => {
      if (params.cardNumber) {
        return {
          gameSlug: "pokemon",
          provider: "tcgdex",
          providerStatus: "ok",
          cards: [],
          totalCount: 0,
          message: undefined,
        };
      }
      return {
        gameSlug: "pokemon",
        provider: "tcgdex",
        providerStatus: "ok",
        cards: [
          makeCard({
            externalId: "svi-65",
            cardName: "Pikachu",
            setName: "Scarlet & Violet",
            setCode: "SVI",
            cardNumber: "065/165",
          }),
        ],
        totalCount: 1,
        message: undefined,
      };
    });
    const result = await runThreeTierCatalogFallback({
      extraction: makeExtraction({
        cardName: "Pikachu",
        cardNumber: "65/165",
        setCode: "ZZZ",
        setName: "Wrong Set",
      }),
      gameSlug: "pokemon",
      setCode: "ZZZ",
      setName: "Wrong Set",
      conditionEstimate: "near_mint",
    });
    expect(result?.tier).toBe(2);
    expect(result?.decision.candidates[0]?.card.externalId).toBe("svi-65");
    expect(result?.decision.reviewReason).toContain("/165");
  });

  it("Tier 3 fuzzy matches name + HP/set and returns at most top 3", async () => {
    const cards = [
      makeCard({
        externalId: "low-hp",
        cardName: "Pikachu ex",
        setName: "Surging Sparks",
        setCode: "SSP",
        cardNumber: "057/191",
        metadata: { hp: "120" },
      }),
      makeCard({
        externalId: "best",
        cardName: "Pikachu ex",
        setName: "Surging Sparks",
        setCode: "SSP",
        cardNumber: "057/191",
        metadata: { hp: "220" },
      }),
      makeCard({
        externalId: "wrong-set",
        cardName: "Pikachu ex",
        setName: "Scarlet & Violet",
        setCode: "SVI",
        cardNumber: "065/165",
        metadata: { hp: "220" },
      }),
      makeCard({
        externalId: "other-hp",
        cardName: "Pikachu ex",
        setName: "Surging Sparks",
        setCode: "SSP",
        cardNumber: "058/191",
        metadata: { hp: "330" },
      }),
    ];
    vi.mocked(searchCatalogByGame).mockResolvedValue({
      gameSlug: "pokemon",
      provider: "tcgdex",
      providerStatus: "ok",
      cards,
      totalCount: cards.length,
      message: undefined,
    });
    const result = await runThreeTierCatalogFallback({
      extraction: makeExtraction({
        cardName: "Pikachu ex",
        cardNumber: null,
        hp: "220",
        setName: "Surging Sparks",
      }),
      gameSlug: "pokemon",
      setCode: null,
      setName: "Surging Sparks",
      conditionEstimate: "near_mint",
    });
    expect(result?.tier).toBe(3);
    expect(result?.decision.candidates.length).toBeLessThanOrEqual(3);
    expect(result?.decision.candidates[0]?.card.externalId).toBe("best");
  });
});

describe("batch upload timeout and retry", () => {
  it("retries 429 and 5xx up to 2 times with backoff", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(new Response("server error", { status: 503 }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    const sleeps: number[] = [];
    const res = await fetchWithRetry(
      "https://example.test/upload",
      {},
      {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleepImpl: async (ms) => {
          sleeps.push(ms);
        },
      }
    );
    expect(res.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleeps).toHaveLength(2);
    expect(sleeps[1]).toBeGreaterThan(sleeps[0]);
  });

  it("fails with UploadTimeoutError without retrying a stuck request", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(
      Object.assign(new Error("aborted"), { name: "AbortError" })
    );
    const sleeps: number[] = [];
    await expect(
      fetchWithRetry(
        "https://example.test/upload",
        {},
        {
          timeoutMs: 20_000,
          fetchImpl: fetchImpl as unknown as typeof fetch,
          sleepImpl: async (ms) => {
            sleeps.push(ms);
          },
        }
      )
    ).rejects.toBeInstanceOf(UploadTimeoutError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleeps).toHaveLength(0);
  });
});

describe("batch ordering and local row preservation", () => {
  it("sorts placeholder and completed rows by batch_index, not completion time", () => {
    const items = [
      makeScanItem({ id: "done-2", batch_index: 2, created_at: "2026-01-01T00:00:03Z" }),
      makeScanItem({ id: "pending-0", batch_index: 0, created_at: "2026-01-01T00:00:04Z" }),
      makeScanItem({ id: "done-1", batch_index: 1, created_at: "2026-01-01T00:00:01Z" }),
    ];
    expect(sortScanItemsByBatchOrder(items).map((i) => i.id)).toEqual([
      "pending-0",
      "done-1",
      "done-2",
    ]);
  });

  it("removes a pending row once its server row exists but keeps failed local cards", () => {
    const server = [
      makeScanItem({
        id: "server-0",
        status: "matched",
        batch_index: 0,
      }),
    ];
    const previous = [
      makeScanItem({ id: "pending-session-1-0", batch_index: 0 }),
      makeScanItem({
        id: "local-session-1-1",
        status: "failed",
        batch_index: 1,
        error_message: "Timed out after 20s",
      }),
    ];
    const merged = mergeScanItemsWithLocal(server, previous, "session-1");
    expect(merged.map((i) => i.id)).toEqual(["server-0", "local-session-1-1"]);
    expect(merged[1]?.error_message).toBe("Timed out after 20s");
  });
});

describe("Gemini vision model fallback", () => {
  it("never calls the retired gemini-2.5-flash model, even from config", () => {
    const models = resolveGeminiVisionModels("gemini-2.5-flash");
    expect(models).not.toContain("gemini-2.5-flash");
    expect(models[0]).toBe("gemini-3-flash-preview");
    expect(models).toContain("gemini-3.5-flash-lite");
  });

  it("tries cooled healthy models last instead of dropping them", () => {
    const models = [
      "gemini-3-flash-preview",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
    ];
    const cooldown = new Map<string, number>([
      ["gemini-3-flash-preview", 10_000],
      ["gemini-3.5-flash-lite", 10_000],
    ]);
    expect(orderGeminiModelsForAttempt(models, cooldown, 5_000)).toEqual([
      "gemini-3.1-flash-lite",
      "gemini-3-flash-preview",
      "gemini-3.5-flash-lite",
    ]);
  });
});

describe("client image compression constants", () => {
  it("uses 1024px / 84% JPEG for desktop batches while keeping mobile constants", () => {
    expect(BATCH_UPLOAD_MAX_DIMENSION).toBe(1024);
    expect(BATCH_UPLOAD_JPEG_QUALITY).toBeGreaterThanOrEqual(0.8);
    expect(BATCH_UPLOAD_JPEG_QUALITY).toBeLessThanOrEqual(0.85);
    expect(RECOGNITION_MAX_DIMENSION).toBe(2048);
    expect(RECOGNITION_JPEG_QUALITY).toBeGreaterThanOrEqual(0.9);
  });
});
