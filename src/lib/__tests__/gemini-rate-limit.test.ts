import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const telemetryMocks = vi.hoisted(() => ({
  events: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/scanning/telemetry", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanning/telemetry")>();
  return {
    ...actual,
    recordScanTelemetry: vi.fn(
      async (_supabase: unknown, event: Record<string, unknown>) => {
        telemetryMocks.events.push(event);
      }
    ),
  };
});

vi.mock("@/lib/scanning/local-ocr", () => ({
  runLocalOcr: vi.fn(async () => null),
}));

import { extractCardWithVision } from "@/lib/scanning/vision";
import {
  parseGemini429Error,
  parseRetryAfterHeaderMs,
} from "@/lib/scanning/gemini-rate-limit";
import { routeScanGame } from "@/lib/scanning/game-router";
import { evaluateRecognitionDecision } from "@/lib/scanning/ranker";

const ORIGINAL_GEMINI_KEY = process.env.GEMINI_API_KEY;
const ORIGINAL_OPENAI_KEY = process.env.OPENAI_API_KEY;
const ORIGINAL_GEMINI_MODEL = process.env.GEMINI_VISION_MODEL;
const GEMINI_KEY = "secret-gemini-key-for-test";
const OPENAI_KEY = "secret-openai-key-for-test";

beforeEach(() => {
  process.env.GEMINI_API_KEY = GEMINI_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_VISION_MODEL;
  telemetryMocks.events.length = 0;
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
  if (ORIGINAL_GEMINI_MODEL === undefined) {
    delete process.env.GEMINI_VISION_MODEL;
  } else {
    process.env.GEMINI_VISION_MODEL = ORIGINAL_GEMINI_MODEL;
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function geminiSuccessResponse() {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  gameSlug: "mtg",
                  cardName: "Lightning Bolt",
                  cardNumber: "146",
                  setName: "Foundations",
                  setCode: "FDN",
                  raritySymbol: "C",
                  language: "en",
                  finishHint: "foil",
                  editionHint: null,
                  isGraded: false,
                  uncertainFields: [],
                  identifierLines: [],
                  isAdequateForCondition: true,
                  conditionEstimate: "near_mint",
                  qualityNotes: [],
                }),
              },
            ],
          },
        },
      ],
    }),
    { status: 200 }
  );
}

function openAiSuccessResponse() {
  return new Response(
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
              raritySymbol: "C",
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
      usage: { prompt_tokens: 100, completion_tokens: 20 },
    }),
    { status: 200 }
  );
}

function burst429Response(message: string, retryDelay?: string) {
  return new Response(
    JSON.stringify({
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message,
        details: retryDelay
          ? [
              {
                "@type": "type.googleapis.com/google.rpc.RetryInfo",
                retryDelay,
              },
            ]
          : [],
      },
    }),
    { status: 429 }
  );
}

function hardQuota429Response() {
  return new Response(
    JSON.stringify({
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message:
          "You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric generate_content, limit: 0",
      },
    }),
    { status: 429 }
  );
}

function telemetrySerialized(): string {
  return JSON.stringify(telemetryMocks.events);
}

describe("Gemini 429 error parsing", () => {
  it("classifies RPM and TPM burst limits as burst and reads retryDelay", () => {
    const rpm = parseGemini429Error(
      JSON.stringify({
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          message:
            "Quota exceeded for metric: generate_content_free_tier_requests, limit: 15, requests per minute",
          details: [{ retryDelay: "7s" }],
        },
      })
    );
    expect(rpm.classification).toBe("burst");
    expect(rpm.retryDelayMs).toBe(7000);

    const tpm = parseGemini429Error(
      JSON.stringify({
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          message: "Token limit exceeded: tokens per minute (TPM)",
        },
      })
    );
    expect(tpm.classification).toBe("burst");
  });

  it("classifies billing/quota exhaustion and limit: 0 as hard quota", () => {
    const billing = parseGemini429Error(
      JSON.stringify({
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          message:
            "You exceeded your current quota, please check your plan and billing details.",
        },
      })
    );
    expect(billing.classification).toBe("quota_exhausted");

    const zeroLimit = parseGemini429Error(
      JSON.stringify({
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          message: "Quota exceeded for metric: generate_content, limit: 0",
        },
      })
    );
    expect(zeroLimit.classification).toBe("quota_exhausted");
  });

  it("parses Retry-After as seconds and takes it over JSON retryDelay", () => {
    expect(parseRetryAfterHeaderMs("3")).toBe(3000);
    const parsed = parseGemini429Error(
      JSON.stringify({
        error: {
          code: 429,
          message: "Rate limit exceeded: requests per minute",
          details: [{ retryDelay: "9s" }],
        },
      }),
      {
        get: (name) => (name.toLowerCase() === "retry-after" ? "2" : null),
      }
    );
    expect(parsed.classification).toBe("burst");
    expect(parsed.retryDelayMs).toBe(2000);
  });
});

describe("Gemini burst 429 retry recovery", () => {
  it("retries with the JSON retryDelay and records HTTP_429 retry telemetry", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return burst429Response(
          "Rate limit exceeded: requests per minute (RPM)",
          "2s"
        );
      }
      return geminiSuccessResponse();
    });
    vi.stubGlobal("fetch", fetchMock);

    const pending = extractCardWithVision({
      frontImageBase64: Buffer.from("fake-card").toString("base64"),
      frontMimeType: "image/jpeg",
      telemetry: {
        supabase: null,
        sessionId: "sess-1",
        scanItemId: "item-1",
        devicePlatform: "desktop",
      },
    });
    await vi.runAllTimersAsync();
    const extraction = await pending;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(extraction.provider).toBe("gemini");
    expect(extraction.cardName).toBe("Lightning Bolt");
    expect(extraction.error).toBeUndefined();
    expect(extraction.rateLimitTelemetry).toEqual({
      http429Count: 1,
      retryCount: 1,
      quotaExhausted: false,
      fallbackProvider: null,
    });

    const retryEvent = telemetryMocks.events.find(
      (event) =>
        (event.meta as Record<string, unknown> | undefined)?.event ===
        "gemini_429_retry"
    );
    expect(retryEvent).toBeDefined();
    expect(retryEvent?.outcome).toBe("retry");
    expect(retryEvent?.errorCode).toBe("HTTP_429");
    expect(retryEvent?.meta).toMatchObject({
      rateLimitKind: "burst",
      retryAttempt: 1,
      retryDelayMs: 2000,
      usedRetryAfter: true,
    });
    expect(telemetrySerialized()).not.toContain(GEMINI_KEY);
  });

  it("retries a burst 429 using the Retry-After header", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(
          JSON.stringify({
            error: {
              code: 429,
              message: "Rate limit exceeded: requests per minute",
            },
          }),
          { status: 429, headers: { "Retry-After": "1" } }
        );
      }
      return geminiSuccessResponse();
    });
    vi.stubGlobal("fetch", fetchMock);

    const pending = extractCardWithVision({
      frontImageBase64: Buffer.from("fake-card").toString("base64"),
      frontMimeType: "image/jpeg",
      telemetry: { supabase: null, sessionId: "s", scanItemId: "i" },
    });
    await vi.runAllTimersAsync();
    const extraction = await pending;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(extraction.cardName).toBe("Lightning Bolt");
    const retryEvent = telemetryMocks.events.find(
      (event) =>
        (event.meta as Record<string, unknown> | undefined)?.event ===
        "gemini_429_retry"
    );
    expect(retryEvent?.meta).toMatchObject({
      retryDelayMs: 1000,
      usedRetryAfter: true,
    });
  });
});

describe("Gemini hard quota 429 fast-fail and fallback", () => {
  it("fails fast without retry loops and marks the result retryable with gemini_quota_exhausted", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => hardQuota429Response());
    vi.stubGlobal("fetch", fetchMock);

    const pending = extractCardWithVision({
      frontImageBase64: Buffer.from("fake-card").toString("base64"),
      frontMimeType: "image/jpeg",
      telemetry: {
        supabase: null,
        sessionId: "sess-1",
        scanItemId: "item-1",
      },
    });
    await vi.runAllTimersAsync();
    const extraction = await pending;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(extraction.error).toBeDefined();
    expect(extraction.diagnosticReason).toBe("gemini_quota_exhausted");
    expect(extraction.retryable).toBe(true);
    expect(extraction.rateLimitTelemetry).toMatchObject({
      http429Count: 1,
      retryCount: 0,
      quotaExhausted: true,
      fallbackProvider: null,
    });

    const decision = evaluateRecognitionDecision(extraction, [], "none");
    expect(decision.status).toBe("failed");
    expect(decision.retryable).toBe(true);
    expect(decision.diagnosticReason).toBe("gemini_quota_exhausted");

    const quotaEvent = telemetryMocks.events.find(
      (event) =>
        (event.meta as Record<string, unknown> | undefined)?.event ===
        "gemini_429"
    );
    expect(quotaEvent?.errorCode).toBe("HTTP_429");
    expect(quotaEvent?.meta).toMatchObject({
      rateLimitKind: "quota_exhausted",
      retries: 0,
      fallbackConfigured: false,
    });
    expect(telemetrySerialized()).not.toContain(GEMINI_KEY);
    expect(telemetrySerialized()).not.toContain(OPENAI_KEY);
  });

  it("falls back to OpenAI Vision once on hard quota and records fallback telemetry", async () => {
    process.env.OPENAI_API_KEY = OPENAI_KEY;
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url).includes("generativelanguage.googleapis.com")) {
        return hardQuota429Response();
      }
      return openAiSuccessResponse();
    });
    vi.stubGlobal("fetch", fetchMock);

    const extraction = await extractCardWithVision({
      frontImageBase64: Buffer.from("fake-card").toString("base64"),
      frontMimeType: "image/jpeg",
      telemetry: {
        supabase: null,
        sessionId: "sess-1",
        scanItemId: "item-1",
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "generativelanguage.googleapis.com"
    );
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("api.openai.com");
    expect(extraction.provider).toBe("openai");
    expect(extraction.cardName).toBe("Lightning Bolt");
    expect(extraction.error).toBeUndefined();
    expect(extraction.rateLimitTelemetry).toEqual({
      http429Count: 1,
      retryCount: 0,
      quotaExhausted: true,
      fallbackProvider: "openai",
    });

    const fallbackEvent = telemetryMocks.events.find(
      (event) =>
        (event.meta as Record<string, unknown> | undefined)?.event ===
        "vision_provider_fallback"
    );
    expect(fallbackEvent).toBeDefined();
    expect(fallbackEvent?.errorCode).toBe("HTTP_429");
    expect(fallbackEvent?.meta).toMatchObject({
      from: "gemini",
      to: "openai",
      quotaExhausted: true,
    });
    expect(telemetrySerialized()).not.toContain(GEMINI_KEY);
    expect(telemetrySerialized()).not.toContain(OPENAI_KEY);
  });
});

describe("Game router skips Gemini when a game hint is provided", () => {
  it("makes no Gemini request for a recognizable or unrecognizable game hint", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const known = await routeScanGame({
      gameHint: "One Piece Card Game",
      imageBase64: Buffer.from("fake-card").toString("base64"),
      mimeType: "image/jpeg",
      classifyImage: true,
      supabase: null,
      sessionId: "sess-1",
      scanItemId: "item-1",
    });
    expect(known).toEqual({ gameSlug: "one-piece", source: "filter" });
    expect(fetchMock).not.toHaveBeenCalled();

    const unknown = await routeScanGame({
      gameHint: "custom unknown game",
      imageBase64: Buffer.from("fake-card").toString("base64"),
      mimeType: "image/jpeg",
      classifyImage: true,
      supabase: null,
    });
    expect(unknown.source).not.toBe("image");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
