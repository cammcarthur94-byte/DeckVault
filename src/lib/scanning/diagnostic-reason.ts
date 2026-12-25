import type { VisionExtractionResult } from "@/lib/scanning/types";

export const CATALOG_MISS_REASON = "Catalog miss — verify set/number";

export type MissingRequiredField = "set" | "rarity" | "cardNumber";

/** Returns required extraction fields that Vision left empty after parsing. */
export function getMissingRequiredFields(
  extraction: Pick<
    VisionExtractionResult,
    "setName" | "setCode" | "raritySymbol" | "cardNumber" | "sportsMetadata"
  >
): MissingRequiredField[] {
  const sports = extraction.sportsMetadata;
  const hasSet = Boolean(
    extraction.setName?.trim() ||
      extraction.setCode?.trim() ||
      sports?.set_name?.trim() ||
      sports?.brand?.trim()
  );
  const hasRarity = Boolean(
    extraction.raritySymbol?.trim() ||
      sports?.parallel_color?.trim() ||
      sports?.serial_number?.trim() ||
      sports?.is_rookie === true ||
      sports?.is_autograph === true
  );
  const hasCardNumber = Boolean(
    extraction.cardNumber?.trim() || sports?.card_number?.trim()
  );

  const missing: MissingRequiredField[] = [];
  if (!hasSet) missing.push("set");
  if (!hasRarity) missing.push("rarity");
  if (!hasCardNumber) missing.push("cardNumber");
  return missing;
}

export function getMissingRequiredFieldsReason(
  extraction: Pick<
    VisionExtractionResult,
    "setName" | "setCode" | "raritySymbol" | "cardNumber" | "sportsMetadata"
  >
): string | null {
  const missing = getMissingRequiredFields(extraction);
  return missing.length > 0
    ? `Missing from image: ${missing.join(", ")}`
    : null;
}

export class VisionDiagnosticError extends Error {
  diagnosticReason: string;
  status?: number;
  retryable: boolean;
  errorCode?: string;
  rateLimitKind?: "burst" | "quota_exhausted";
  retryAfterMs?: number | null;
  quotaExhausted?: boolean;

  constructor(
    message: string,
    options: {
      diagnosticReason: string;
      status?: number;
      retryable?: boolean;
      errorCode?: string;
      rateLimitKind?: "burst" | "quota_exhausted";
      retryAfterMs?: number | null;
      quotaExhausted?: boolean;
    }
  ) {
    super(message);
    this.name = "VisionDiagnosticError";
    this.diagnosticReason = options.diagnosticReason;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
    this.errorCode = options.errorCode;
    this.rateLimitKind = options.rateLimitKind;
    this.retryAfterMs = options.retryAfterMs;
    this.quotaExhausted = options.quotaExhausted;
  }
}

export function lowConfidenceReason(score: number | null | undefined): string {
  const pct =
    typeof score === "number" && Number.isFinite(score)
      ? Math.round(score * 100)
      : 0;
  return `Low confidence (${pct}%)`;
}

export function classifyVisionErrorMessage(message: string): string {
  const lower = message.toLowerCase();
  if (
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("aborted") ||
    lower.includes("abort")
  ) {
    return "Vision timeout";
  }
  if (
    lower.includes("429") ||
    lower.includes("rate limit") ||
    lower.includes("resource_exhausted")
  ) {
    return "Rate limited (429)";
  }
  if (lower.includes("json")) return "Invalid JSON";
  if (lower.includes("network") || lower.includes("fetch failed")) {
    return "Vision network error";
  }
  return "Vision error";
}

export function getVisionDiagnosticReason(error: unknown): string {
  if (error && typeof error === "object") {
    const explicit = (error as { diagnosticReason?: unknown }).diagnosticReason;
    if (typeof explicit === "string" && explicit.trim()) return explicit;
  }
  if (error instanceof SyntaxError) return "Invalid JSON";
  const message = error instanceof Error ? error.message : String(error ?? "");
  return classifyVisionErrorMessage(message);
}
