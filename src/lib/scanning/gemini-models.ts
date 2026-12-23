export const DEFAULT_GEMINI_VISION_MODEL = "gemini-3-flash-preview";
export const GEMINI_VISION_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
] as const;

/**
 * Models that Google has retired and that must never be called, even if an
 * environment variable still points at them.
 */
export const RETIRED_GEMINI_VISION_MODELS = new Set([
  "gemini-2.5-flash",
  "gemini-2.5-pro",
]);

/** Builds the ordered Gemini model list, ignoring retired/blank config values. */
export function resolveGeminiVisionModels(
  configuredPrimary?: string | null
): string[] {
  const configured = configuredPrimary?.trim() || "";
  const primary =
    configured && !RETIRED_GEMINI_VISION_MODELS.has(configured)
      ? configured
      : DEFAULT_GEMINI_VISION_MODEL;
  return Array.from(
    new Set<string>([
      primary,
      ...GEMINI_VISION_FALLBACK_MODELS,
      // If a retired model somehow appears in fallbacks, never include it.
    ])
  ).filter((model) => !RETIRED_GEMINI_VISION_MODELS.has(model));
}

/**
 * Places models outside cooldown first, then cooled models as last-resort
 * attempts. This prevents a burst of 429s from leaving a batch with no model.
 */
export function orderGeminiModelsForAttempt(
  models: string[],
  cooldownUntil: Map<string, number>,
  nowMs: number
): string[] {
  const notCooled = models.filter(
    (model) => (cooldownUntil.get(model) ?? 0) <= nowMs
  );
  const cooled = models.filter(
    (model) => (cooldownUntil.get(model) ?? 0) > nowMs
  );
  return [...notCooled, ...cooled];
}
