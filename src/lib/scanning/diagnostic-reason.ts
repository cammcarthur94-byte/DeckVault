export const CATALOG_MISS_REASON = "Catalog miss — verify set/number";

export class VisionDiagnosticError extends Error {
  diagnosticReason: string;
  status?: number;
  retryable: boolean;

  constructor(
    message: string,
    options: { diagnosticReason: string; status?: number; retryable?: boolean }
  ) {
    super(message);
    this.name = "VisionDiagnosticError";
    this.diagnosticReason = options.diagnosticReason;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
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
