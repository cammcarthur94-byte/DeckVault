import {
  GAME_CONFIG_LIST,
  getGameConfig,
  getGameConfigId,
  type GameConfigId,
} from "@/config/games";
import {
  orderGeminiModelsForAttempt,
  resolveGeminiVisionModels,
} from "@/lib/scanning/gemini-models";
import { detectGameFromSignals } from "@/lib/scanning/game-detection";
import { withGeminiConcurrency } from "@/lib/scanning/gemini-concurrency";

export type GameRouteSource = "filter" | "image" | "signals" | "none";

export interface GameRouteResult {
  gameSlug: GameConfigId | null;
  source: GameRouteSource;
}

export function normalizeRouteGameSlug(
  value: string | null | undefined
): GameConfigId | null {
  return getGameConfigId(value) ?? null;
}

export const GAME_ROUTER_PROMPT = `Classify this trading card image into exactly one game category.
Allowed values: "pokemon", "mtg", "yugioh", "lorcana", "riftbound", "one-piece", "dragon-ball-super", "sports".
Classify ONLY by card frame, layout, game icons, and bottom copyright line:
- pokemon: Pokemon card frame, HP and Energy symbols, Pokemon copyright line
- mtg: Magic: The Gathering frame, mana symbols, power/toughness, Wizards of the Coast copyright
- yugioh: Yu-Gi-Oh! frame, Level/Rank stars, ATK/DEF, Konami copyright
- lorcana: Disney Lorcana frame, ink symbols, Disney/Lorcana copyright
- riftbound: Riftbound frame, game icons, Riot Games copyright
- one-piece: One Piece Card Game frame, DON!! and power icons, Bandai copyright
- dragon-ball-super: Dragon Ball Super (Masters or Fusion World) frame and game icons
- sports: NBA, NFL, MLB, NHL, or soccer cards (Topps, Panini, Upper Deck, slab labels)
NEVER use crossover franchise or IP names to choose the game.
Crossover IPs such as Universes Beyond, Star Trek, Fallout, Final Fantasy, and Doctor Who belong in the set field, not the game field. Example: a Magic: The Gathering Universes Beyond card keeps gameSlug "mtg" and its crossover franchise is part of the set.
Return ONLY valid JSON: {"gameSlug": "<allowed value>"}`;

export function mapRouterLabelToGameId(
  value: string | null | undefined
): GameConfigId | null {
  if (!value) return null;
  const raw = value.trim().toLowerCase();
  const direct = getGameConfigId(raw);
  if (direct) return direct;
  for (const config of GAME_CONFIG_LIST) {
    if (config.routerLabel.toLowerCase() === raw) return config.id;
    if (config.displayName.toLowerCase() === raw) return config.id;
  }
  const signalSlug = detectGameFromSignals({ text: value });
  return getGameConfigId(signalSlug);
}

async function classifyGameFromImageWithGemini(input: {
  imageBase64: string;
  mimeType: string;
}): Promise<GameConfigId | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const models = orderGeminiModelsForAttempt(
    resolveGeminiVisionModels(process.env.GEMINI_VISION_MODEL),
    new Map<string, number>(),
    Date.now()
  );

  for (const model of models.slice(0, 2)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await withGeminiConcurrency(() =>
        fetch(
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
        )
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) continue;
      const cleaned = text
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/```\s*$/i, "")
        .trim();
      const parsed = JSON.parse(cleaned) as { gameSlug?: string | null };
      const gameSlug = mapRouterLabelToGameId(parsed.gameSlug);
      if (gameSlug) return gameSlug;
    } catch {
      // Fast router failures fall through to deterministic signals.
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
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
}): Promise<GameRouteResult> {
  const hint = normalizeRouteGameSlug(input.gameHint);
  if (hint) {
    return { gameSlug: hint, source: "filter" };
  }

  if (input.classifyImage !== false && input.imageBase64) {
    const imageGame = await classifyGameFromImageWithGemini({
      imageBase64: input.imageBase64,
      mimeType: input.mimeType || "image/jpeg",
    });
    if (imageGame) {
      return { gameSlug: imageGame, source: "image" };
    }
  }

  const signalGame = normalizeRouteGameSlug(
    detectGameFromSignals({
      text: input.text,
      cardNumber: input.cardNumber,
      setCode: input.setCode,
    })
  );
  if (signalGame) {
    return { gameSlug: signalGame, source: "signals" };
  }

  return { gameSlug: null, source: "none" };
}

export function getRouteGameConfig(value: string | null | undefined) {
  const id = normalizeRouteGameSlug(value);
  return id ? getGameConfig(id) : null;
}
