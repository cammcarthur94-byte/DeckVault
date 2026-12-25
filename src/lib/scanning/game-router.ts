import { GAME_CONFIG_LIST, getGameConfig, getGameConfigId } from "@/config/games";
import { isSupportedGameSlug, type SupportedGameSlug } from "@/lib/config/games";
import {
  orderGeminiModelsForAttempt,
  resolveGeminiVisionModels,
} from "@/lib/scanning/gemini-models";
import {
  detectGameFromSignals,
  normalizeGameSlug,
} from "@/lib/scanning/game-detection";
import {
  GAME_REGISTRY,
  buildGameRouterPrompt,
} from "@/lib/scanning/game-registry";
import { withGeminiConcurrency } from "@/lib/scanning/gemini-concurrency";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordScanTelemetry } from "@/lib/scanning/telemetry";

export type GameRouteSource = "filter" | "image" | "signals" | "none";

export interface GameRouteResult {
  gameSlug: SupportedGameSlug | null;
  source: GameRouteSource;
}

export function normalizeRouteGameSlug(
  value: string | null | undefined
): SupportedGameSlug | null {
  if (!value) return null;
  const raw = value.trim().toLowerCase();
  if (isSupportedGameSlug(raw)) return raw;
  const configured = getGameConfigId(raw);
  if (configured) return configured;
  for (const config of GAME_CONFIG_LIST) {
    if (
      config.routerLabel.toLowerCase() === raw ||
      config.displayName.toLowerCase() === raw
    ) {
      return config.id;
    }
  }
  for (const def of Object.values(GAME_REGISTRY)) {
    if (def.label.toLowerCase() === raw) return def.id;
  }
  const normalized = normalizeGameSlug(raw);
  if (normalized && isSupportedGameSlug(normalized)) return normalized;
  const signalSlug = detectGameFromSignals({ text: value });
  return signalSlug && isSupportedGameSlug(signalSlug) ? signalSlug : null;
}

export const GAME_ROUTER_PROMPT = buildGameRouterPrompt();

export function mapRouterLabelToGameId(
  value: string | null | undefined
): SupportedGameSlug | null {
  if (!value) return null;
  const raw = value.trim().toLowerCase();
  const direct = normalizeRouteGameSlug(raw);
  if (direct) return direct;
  for (const config of GAME_CONFIG_LIST) {
    if (config.routerLabel.toLowerCase() === raw) return config.id;
    if (config.displayName.toLowerCase() === raw) return config.id;
  }
  for (const def of Object.values(GAME_REGISTRY)) {
    if (def.label.toLowerCase() === raw) return def.id;
  }
  const signalSlug = detectGameFromSignals({ text: value });
  return signalSlug && isSupportedGameSlug(signalSlug) ? signalSlug : null;
}

async function classifyGameFromImageWithGemini(input: {
  imageBase64: string;
  mimeType: string;
}): Promise<{
  game: SupportedGameSlug | null;
  apiCalls: number;
  inputTokens: number | null;
  outputTokens: number | null;
}> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return { game: null, apiCalls: 0, inputTokens: null, outputTokens: null };
  }

  const models = orderGeminiModelsForAttempt(
    resolveGeminiVisionModels(process.env.GEMINI_VISION_MODEL),
    new Map<string, number>(),
    Date.now()
  );

  let apiCalls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let hasUsage = false;

  for (const model of models.slice(0, 2)) {
    try {
      apiCalls += 1;
      // Start the abort timer inside the concurrency callback so queued calls
      // never time out while waiting for a slot.
      const res = await withGeminiConcurrency(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10_000);
        try {
          return await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: controller.signal,
              body: JSON.stringify({
                contents: [
                  {
                    parts: [
                      { text: GAME_ROUTER_PROMPT },
                      {
                        inlineData: {
                          mimeType: input.mimeType,
                          data: input.imageBase64,
                        },
                      },
                    ],
                  },
                ],
                generationConfig: {
                  responseMimeType: "application/json",
                  temperature: 0,
                },
              }),
            }
          );
        } finally {
          clearTimeout(timer);
        }
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
        };
      };
      const usageMetadata = data.usageMetadata;
      if (usageMetadata) {
        hasUsage = true;
        if (typeof usageMetadata.promptTokenCount === "number") {
          inputTokens += usageMetadata.promptTokenCount;
        }
        if (typeof usageMetadata.candidatesTokenCount === "number") {
          outputTokens += usageMetadata.candidatesTokenCount;
        }
      }
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) continue;
      const cleaned = text
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/```\s*$/i, "")
        .trim();
      const parsed = JSON.parse(cleaned) as {
        game?: string | null;
        gameSlug?: string | null;
      };
      const gameSlug = mapRouterLabelToGameId(parsed.game ?? parsed.gameSlug);
      if (gameSlug) {
        return {
          game: gameSlug,
          apiCalls,
          inputTokens: hasUsage ? inputTokens : null,
          outputTokens: hasUsage ? outputTokens : null,
        };
      }
    } catch {
      // Fast router failures fall through to deterministic signals.
    }
  }
  return {
    game: null,
    apiCalls,
    inputTokens: hasUsage ? inputTokens : null,
    outputTokens: hasUsage ? outputTokens : null,
  };
}

/**
 * Step 0 game router. A selected game filter bypasses detection. Otherwise it
 * classifies the full resized image, then falls back to text/collector signals.
 */
export async function routeScanGame(input: {
  imageBase64?: string | null;
  mimeType?: string | null;
  gameHint?: string | null;
  text?: string | null;
  cardNumber?: string | null;
  setCode?: string | null;
  classifyImage?: boolean;
  supabase?: SupabaseClient | null;
  sessionId?: string | null;
  scanItemId?: string | null;
  devicePlatform?: string | null;
}): Promise<GameRouteResult> {
  const startedAt = performance.now();
  const finishRoute = (
    result: GameRouteResult,
    outcome: "ok" | "skipped" | "error",
    apiCalls: number,
    extras?: {
      inputTokens?: number | null;
      outputTokens?: number | null;
      errorCode?: string;
    }
  ): GameRouteResult => {
    void recordScanTelemetry(input.supabase ?? null, {
      sessionId: input.sessionId,
      scanItemId: input.scanItemId,
      stage: "game_router",
      outcome,
      durationMs: performance.now() - startedAt,
      apiCalls,
      inputTokens: extras?.inputTokens ?? undefined,
      outputTokens: extras?.outputTokens ?? undefined,
      detectedGame: result.gameSlug,
      devicePlatform: input.devicePlatform,
      errorCode: extras?.errorCode ?? null,
      meta: { source: result.source },
    });
    return result;
  };

  const hint = normalizeRouteGameSlug(input.gameHint);
  if (hint) {
    return finishRoute({ gameSlug: hint, source: "filter" }, "skipped", 0);
  }
  // A provided game hint always skips the extra Gemini image-router call,
  // even if the hint text itself cannot be mapped.
  const hasProvidedGameHint = Boolean(input.gameHint?.trim());

  let routerApiCalls = 0;
  let routerInputTokens: number | null = null;
  let routerOutputTokens: number | null = null;
  if (!hasProvidedGameHint && input.classifyImage !== false && input.imageBase64) {
    const imageResult = await classifyGameFromImageWithGemini({
      imageBase64: input.imageBase64,
      mimeType: input.mimeType || "image/jpeg",
    });
    routerApiCalls = imageResult.apiCalls;
    routerInputTokens = imageResult.inputTokens;
    routerOutputTokens = imageResult.outputTokens;
    if (imageResult.game) {
      return finishRoute({ gameSlug: imageResult.game, source: "image" }, "ok", routerApiCalls, {
        inputTokens: routerInputTokens,
        outputTokens: routerOutputTokens,
      });
    }
  }

  const tokenExtras = {
    inputTokens: routerInputTokens,
    outputTokens: routerOutputTokens,
  };
  const signalGame = normalizeRouteGameSlug(
    detectGameFromSignals({
      text: input.text,
      cardNumber: input.cardNumber,
      setCode: input.setCode,
    })
  );
  if (signalGame) {
    return finishRoute(
      { gameSlug: signalGame, source: "signals" },
      "ok",
      routerApiCalls,
      tokenExtras
    );
  }

  return finishRoute(
    { gameSlug: null, source: "none" },
    "skipped",
    routerApiCalls,
    {
      ...tokenExtras,
      errorCode: routerApiCalls > 0 ? "unmapped" : undefined,
    }
  );
}

export function getRouteGameConfig(value: string | null | undefined) {
  const id = normalizeRouteGameSlug(value);
  return id ? getGameConfig(id) : null;
}
