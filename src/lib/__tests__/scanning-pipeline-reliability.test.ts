import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/scanning/local-ocr", () => ({
  runLocalOcr: vi.fn().mockResolvedValue(null),
}));

import { evaluateRecognitionDecision } from "@/lib/scanning/ranker";
import {
  extractCardWithVision,
  sanitizeJsonResponseText,
} from "@/lib/scanning/vision";
import { GAME_ROUTER_PROMPT } from "@/lib/scanning/game-router";
import type { VisionExtractionResult } from "@/lib/scanning/types";

function makeExtraction(
  overrides: Partial<VisionExtractionResult> = {}
): VisionExtractionResult {
  return {
    provider: "gemini",
    gameSlug: "mtg",
    cardName: "Lightning Bolt",
    cardNumber: "146",
    setName: "Foundations",
    setCode: "FDN",
    setSymbolDescription: "M15",
    raritySymbol: "C",
    language: "en",
    finishHint: "foil",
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

const ORIGINAL_GEMINI_KEY = process.env.GEMINI_API_KEY;
const ORIGINAL_OPENAI_KEY = process.env.OPENAI_API_KEY;

beforeEach(() => {
  process.env.GEMINI_API_KEY = "test-gemini-key";
});

afterEach(() => {
  if (ORIGINAL_GEMINI_KEY === undefined) {
    delete process.env.GEMINI_API_KEY;
  } else {
    process.env.GEMINI_API_KEY = ORIGINAL_GEMINI_KEY;
  }
  if (ORIGINAL_OPENAI_KEY === undefined) {
    delete process.env.OPENAI_API_KEY;
  } else {
    process.env.OPENAI_API_KEY = ORIGINAL_OPENAI_KEY;
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("catalog misses preserve raw Gemini extraction", () => {
  it("keeps extracted fields and routes the card to Needs Review with a catalog-miss reason", () => {
    const extraction = makeExtraction();
    const decision = evaluateRecognitionDecision(extraction, [], "scryfall");

    expect(decision.status).toBe("needs_review");
    expect(decision.verificationTier).toBe("possible_match");
    expect(decision.confidenceScore).toBeNull();
    expect(decision.diagnosticReason).toBe("Catalog miss — verify set/number");
    expect(decision.extraction.cardName).toBe("Lightning Bolt");
    expect(decision.extraction.gameSlug).toBe("mtg");
    expect(decision.extraction.setName).toBe("Foundations");
    expect(decision.extraction.cardNumber).toBe("146");
    expect(decision.extraction.raritySymbol).toBe("C");
    expect(decision.extraction.finishHint).toBe("foil");
  });

  it("sets an exact missing-fields diagnostic reason for a partial extraction", () => {
    const extraction = makeExtraction({
      setName: null,
      setCode: null,
      raritySymbol: null,
      cardNumber: "146",
    });
    const decision = evaluateRecognitionDecision(extraction, [], "scryfall");

    expect(decision.status).toBe("needs_review");
    expect(decision.diagnosticReason).toBe("Missing from image: set, rarity");
  });
});

describe("Gemini JSON parsing", () => {
  it("strips fenced markdown and parses a malformed fenced Gemini response cleanly", async () => {
    expect(sanitizeJsonResponseText('```json\n{"gameSlug":"mtg"}\n```')).toBe(
      '{"gameSlug":"mtg"}'
    );

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '```json\n{"gameSlug":"mtg","cardName":"Lightning Bolt","cardNumber":"146","setName":"Foundations","setCode":"FDN","raritySymbol":"C","finishHint":"foil","language":"en","uncertainFields":[],"identifierLines":[],"isGraded":false,"isAdequateForCondition":true,"conditionEstimate":"near_mint","qualityNotes":[]}\n```',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const extraction = await extractCardWithVision({
      frontImageBase64: Buffer.from("fake-card").toString("base64"),
      frontMimeType: "image/jpeg",
    });

    expect(extraction.provider).toBe("gemini");
    expect(extraction.cardName).toBe("Lightning Bolt");
    expect(extraction.cardNumber).toBe("146");
    expect(extraction.gameSlug).toBe("mtg");
    expect(extraction.diagnosticReason).toBeUndefined();

    const requestBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(requestBody.generationConfig.responseMimeType).toBe("application/json");
  });
});

describe("Gemini retry failures", () => {
  it("marks repeated 429 responses as failed with a rate-limit diagnostic reason", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation(async () => {
      return new Response("rate limited", { status: 429 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const pending = extractCardWithVision({
      frontImageBase64: Buffer.from("fake-card").toString("base64"),
      frontMimeType: "image/jpeg",
    });
    await vi.runAllTimersAsync();
    const extraction = await pending;

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(extraction.diagnosticReason).toBe("Rate limited (429)");
    const decision = evaluateRecognitionDecision(extraction, [], "none");
    expect(decision.status).toBe("failed");
    expect(decision.diagnosticReason).toBe("Rate limited (429)");
  });

  it("marks repeated request timeouts as failed with a timeout diagnostic reason", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockRejectedValue(
      Object.assign(new Error("aborted"), { name: "AbortError" })
    );
    vi.stubGlobal("fetch", fetchMock);

    const pending = extractCardWithVision({
      frontImageBase64: Buffer.from("fake-card").toString("base64"),
      frontMimeType: "image/jpeg",
    });
    await vi.runAllTimersAsync();
    const extraction = await pending;

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(extraction.diagnosticReason).toBe("Vision timeout");
    const decision = evaluateRecognitionDecision(extraction, [], "none");
    expect(decision.status).toBe("failed");
    expect(decision.diagnosticReason).toBe("Vision timeout");
  });
});

describe("OpenAI Vision fallback usage", () => {
  it("returns API call count and token usage from the OpenAI response", async () => {
    delete process.env.GEMINI_API_KEY;
    process.env.OPENAI_API_KEY = "test-openai-key";
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  gameSlug: "mtg",
                  cardName: "Lightning Bolt",
                  cardNumber: "146",
                  setName: "Foundations",
                  setCode: "FDN",
                  language: "en",
                  uncertainFields: [],
                  identifierLines: [],
                  isGraded: false,
                  isAdequateForCondition: true,
                  conditionEstimate: "near_mint",
                }),
              },
            },
          ],
          usage: { prompt_tokens: 321, completion_tokens: 45 },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const extraction = await extractCardWithVision({
      frontImageBase64: Buffer.from("fake-card").toString("base64"),
      frontMimeType: "image/jpeg",
    });

    expect(extraction.provider).toBe("openai");
    expect(extraction.cardName).toBe("Lightning Bolt");
    expect(extraction.apiCalls).toBe(1);
    expect(extraction.usage).toEqual({ inputTokens: 321, outputTokens: 45 });
  });
});

describe("Step 0 game routing prompt", () => {
  it("classifies by card frame and icons and keeps crossover IPs in the set field", () => {
    expect(GAME_ROUTER_PROMPT).toContain("frame");
    expect(GAME_ROUTER_PROMPT).toContain("mana symbols");
    expect(GAME_ROUTER_PROMPT).toContain("bottom copyright line");
    expect(GAME_ROUTER_PROMPT).toContain("Universes Beyond");
    expect(GAME_ROUTER_PROMPT).toContain("Star Trek");
    expect(GAME_ROUTER_PROMPT).toContain("Fallout");
    expect(GAME_ROUTER_PROMPT).toContain("Final Fantasy");
    expect(GAME_ROUTER_PROMPT).toContain("belong in the set field");
  });
});
