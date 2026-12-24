import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FREE_CATALOG_PROVIDERS,
  searchCatalogByGame,
} from "@/lib/scanning/catalog-adapters";
import {
  evaluateRecognitionDecision,
  MAX_SUGGESTION_CANDIDATES,
} from "@/lib/scanning/ranker";
import type {
  CatalogCardResult,
  VisionExtractionResult,
} from "@/lib/scanning/types";

function makeCard(
  id: string,
  name: string,
  setName: string,
  setCode: string,
  cardNumber: string,
  finish = "non-foil"
): CatalogCardResult {
  return {
    gameSlug: "one-piece",
    externalProvider: "optcg",
    externalId: id,
    cardName: name,
    setName,
    setCode,
    setSymbolUrl: null,
    cardNumber,
    rarity: "SR",
    raritySymbol: "SR",
    language: "en",
    printing: "standard",
    finish,
    edition: null,
    imageUrl: `https://optcgapi.com/media/static/Card_Images/${id}.jpg`,
    marketValue: 1.08,
    currency: "USD",
    priceSource: "OPTCG API (Market)",
    priceRetrievedAt: "2026-12-20T00:00:00Z",
    metadata: {},
  };
}

describe("Free Catalog Providers & 4-Axis Confidence / Top-5 Suggestions", () => {
  it("registers verified free catalog providers plus the configured sports provider", () => {
    const slugs = FREE_CATALOG_PROVIDERS.map((p) => p.gameSlug);
    expect(slugs).toEqual(
      expect.arrayContaining([
        "pokemon",
        "mtg",
        "yugioh",
        "lorcana",
        "one-piece",
        "riftbound",
        "flesh-and-blood",
        "digimon",
        "star-wars-unlimited",
        "dragon-ball-super",
        "sports",
      ])
    );
    for (const p of FREE_CATALOG_PROVIDERS) {
      expect(p.active).toBe(true);
      if (p.gameSlug !== "sports") {
        expect(p.freeAccess).toBe(true);
      }
      expect(p.cacheTtlHours).toBeGreaterThanOrEqual(24);
    }
    expect(
      FREE_CATALOG_PROVIDERS.find((p) => p.gameSlug === "sports")?.freeAccess
    ).toBe(false);
  });

  it("returns honest not_connected status for unsupported game slugs", async () => {
    const res = await searchCatalogByGame({ gameSlug: "naruto", query: "Test" });
    expect(res.providerStatus).toBe("not_connected");
    expect(res.cards).toEqual([]);
  });

  it("marks the remaining Lorcana, Riftbound, Dragon Ball Super, and Sports adapters active", () => {
    for (const gameSlug of ["lorcana", "riftbound", "dragon-ball-super", "sports"]) {
      const provider = FREE_CATALOG_PROVIDERS.find(
        (p) => p.gameSlug === gameSlug
      );
      expect(provider?.active).toBe(true);
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("retries OPTCG with the final name token when punctuation does not match", async () => {
    const card = {
      card_name: "Monkey.D.Luffy (024)",
      set_name: "Romance Dawn",
      set_id: "OP-01",
      card_set_id: "OP01-024",
      rarity: "L",
      card_image: "https://optcgapi.com/media/static/Card_Images/OP01-024.jpg",
      market_price: 1.08,
    };
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("card_name=Monkey%20D.%20Luffy")) {
        return new Response(
          JSON.stringify({ error: "Card was not found in the set card name view!" }),
          { status: 404, headers: { "content-type": "application/json" } }
        );
      }
      if (url.includes("card_name=Luffy")) {
        return new Response(JSON.stringify([card]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("[]", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await searchCatalogByGame({
      gameSlug: "one-piece",
      query: "Monkey D. Luffy",
      limit: 5,
    });

    expect(res.providerStatus).toBe("ok");
    expect(res.cards[0]?.cardName).toBe("Monkey.D.Luffy");
    expect(res.cards[0]?.cardNumber).toBe("OP01-024");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns up to 5 legitimate candidates and excludes unrelated low-score cards", () => {
    const extraction: VisionExtractionResult = {
      provider: "gemini",
      gameSlug: "one-piece",
      cardName: "Monkey.D.Luffy",
      cardNumber: null,
      setName: null,
      setCode: null,
      language: "en",
      finishHint: null,
      editionHint: null,
      isGraded: false,
      ocrLines: ["Monkey.D.Luffy"],
      conditionEstimate: "near_mint",
      imageQuality: {
        isAdequateForCondition: true,
        hasBackImage: false,
        notes: [],
      },
    };

    const cards = [
      makeCard("OP01-024", "Monkey.D.Luffy", "Romance Dawn", "OP-01", "OP01-024"),
      makeCard("OP02-041", "Monkey.D.Luffy", "Paramount War", "OP-02", "OP02-041"),
      makeCard("OP05-060", "Monkey.D.Luffy", "Awakening", "OP-05", "OP05-060"),
      makeCard("OP07-109", "Monkey.D.Luffy", "500 Years", "OP-07", "OP07-109"),
      makeCard("OP09-119", "Monkey.D.Luffy", "Emperors", "OP-09", "OP09-119"),
      makeCard("OP10-001", "Monkey.D.Luffy", "Royal Blood", "OP-10", "OP10-001"),
      makeCard("OP01-077", "Perona", "Romance Dawn", "OP-01", "OP01-077"), // unrelated
    ];

    const decision = evaluateRecognitionDecision(extraction, cards, "optcg");
    expect(decision.status).toBe("needs_review");
    expect(decision.candidates.length).toBe(MAX_SUGGESTION_CANDIDATES);
    expect(decision.candidates.every((c) => c.card.cardName === "Monkey.D.Luffy")).toBe(true);
    expect(decision.confidenceBreakdown).toBeDefined();
    expect(decision.confidenceBreakdown!.cardIdentityConfidence).toBeGreaterThan(0.8);
    expect(decision.confidenceBreakdown!.setConfidence).toBeNull();
    expect(decision.confidenceBreakdown!.exactVariantConfidence).toBeNull();
    expect(decision.confidenceBreakdown!.conditionConfidence).toBeCloseTo(0.65, 2);
  });
});
