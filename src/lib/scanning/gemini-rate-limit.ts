export type Gemini429Classification = "burst" | "quota_exhausted";

export interface ParsedGemini429 {
  classification: Gemini429Classification;
  retryDelayMs: number | null;
  reason: string | null;
  message: string;
}

/** Parses a duration such as "17s", "1.5s", "250ms", or "2m". */
export function parseGeminiRetryDurationMs(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|m)?$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  const unit = (match[2] ?? "s").toLowerCase();
  const ms = unit === "ms" ? amount : unit === "m" ? amount * 60_000 : amount * 1000;
  return Math.max(0, Math.round(ms));
}

/** Parses Retry-After as either delta-seconds or an HTTP date. */
export function parseRetryAfterHeaderMs(
  value: string | null | undefined
): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Math.max(0, Math.round(Number(trimmed) * 1000));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

/** Removes API keys and `key=` query parameters from error text. */
export function redactGeminiSecrets(
  text: string,
  apiKey?: string | null
): string {
  let redacted = text ?? "";
  if (apiKey && apiKey.trim()) {
    redacted = redacted.split(apiKey.trim()).join("[REDACTED]");
  }
  redacted = redacted.replace(/([?&]key=)[^&\s"']+/gi, "$1[REDACTED]");
  redacted = redacted.replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, "[REDACTED]");
  return redacted;
}

/**
 * Distinguishes a burst RPM/TPM limit (temporary) from hard quota/billing
 * exhaustion (stop retrying and fall back or surface `gemini_quota_exhausted`).
 */
export function parseGemini429Error(
  body: string,
  headers?: { get(name: string): string | null } | null
): ParsedGemini429 {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(body);
  } catch {
    parsed = null;
  }

  const root =
    parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  const errorObj =
    root?.error && typeof root.error === "object"
      ? (root.error as Record<string, unknown>)
      : root;

  const message =
    typeof errorObj?.message === "string"
      ? errorObj.message
      : typeof body === "string"
        ? body
        : "";
  const statusText =
    typeof errorObj?.status === "string" ? errorObj.status : "";
  const details = Array.isArray(errorObj?.details) ? errorObj.details : [];

  let retryDelayMs: number | null = null;
  let reason: string | null = null;
  const detailTexts: string[] = [];
  for (const detail of details) {
    if (!detail || typeof detail !== "object") continue;
    const record = detail as Record<string, unknown>;
    if (typeof record.reason === "string" && record.reason.trim()) {
      reason = reason ?? record.reason.trim();
    }
    if (typeof record.retryDelay === "string" && retryDelayMs === null) {
      retryDelayMs = parseGeminiRetryDurationMs(record.retryDelay);
    }
    if (
      record.metadata &&
      typeof record.metadata === "object" &&
      !Array.isArray(record.metadata)
    ) {
      for (const [key, value] of Object.entries(
        record.metadata as Record<string, unknown>
      )) {
        if (typeof value === "string" || typeof value === "number") {
          detailTexts.push(`${key}: ${value}`);
        }
      }
    }
    if (typeof record.quotaId === "string") detailTexts.push(record.quotaId);
    if (typeof record.quotaMetric === "string") detailTexts.push(record.quotaMetric);
    if (typeof record.quotaLimitValue === "string" || typeof record.quotaLimitValue === "number") {
      detailTexts.push(`limit: ${record.quotaLimitValue}`);
    }
  }

  const headerDelay = parseRetryAfterHeaderMs(
    headers?.get("retry-after") ?? null
  );
  if (headerDelay !== null) retryDelayMs = headerDelay;

  const text = [
    message,
    statusText,
    reason ?? "",
    ...detailTexts,
    body && !parsed ? body : "",
  ]
    .join(" ")
    .toLowerCase();

  const hasZeroLimit =
    /\blimit(?:_value)?["'\s]*[:=]\s*["']?0\b/i.test(text) ||
    /\bquota_limit_value["'\s]*[:=]\s*["']?0\b/i.test(text);

  const hasBurstSignal =
    /\bper\s*(?:minute|second)\b/i.test(text) ||
    /\b(?:rpm|tpm)\b/i.test(text) ||
    /\brequests?\s*per\s*(?:minute|second)\b/i.test(text) ||
    /(?:per|_)(?:minute|second)/i.test(text) ||
    /\brate[_ ]?limit(?:ed)?\b/i.test(text) ||
    /\btoo many requests\b/i.test(text) ||
    reason?.toUpperCase() === "RATE_LIMIT_EXCEEDED";

  const hasHardQuotaSignal =
    /\bbilling\b/i.test(text) ||
    /\bhard\s*quota\b/i.test(text) ||
    /\binsufficient[_ ]?quota\b/i.test(text) ||
    /\bquota\s*(?:is\s*)?exhausted\b/i.test(text) ||
    /\bexceeded\s+your\s+current\s+quota\b/i.test(text) ||
    /\bexceeded\s+(?:the\s+|your\s+)?quota\b/i.test(text) ||
    reason?.toUpperCase() === "QUOTA_EXHAUSTED";

  let classification: Gemini429Classification;
  if (hasZeroLimit) {
    classification = "quota_exhausted";
  } else if (hasBurstSignal) {
    classification = "burst";
  } else if (hasHardQuotaSignal) {
    classification = "quota_exhausted";
  } else {
    classification = "burst";
  }

  return {
    classification,
    retryDelayMs,
    reason,
    message,
  };
}
