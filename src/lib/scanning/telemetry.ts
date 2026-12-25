import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type TelemetryStage =
  | "upload"
  | "preprocess"
  | "game_router"
  | "card_extraction"
  | "catalog_match"
  | "inventory_save"
  | "poll_sync"
  | "camera_start";

export type TelemetryOutcome = "ok" | "skipped" | "retry" | "error";

export interface ScanTelemetryEvent {
  sessionId?: string | null;
  scanItemId?: string | null;
  stage: TelemetryStage;
  outcome: TelemetryOutcome;
  durationMs: number;
  rawBytes?: number;
  processedBytes?: number;
  apiCalls?: number;
  inputTokens?: number;
  outputTokens?: number;
  detectedGame?: string | null;
  devicePlatform?: string | null;
  errorCode?: string | null;
  meta?: Record<string, string | number | boolean | null>;
}

const TELEMETRY_ENABLED = process.env.SCAN_TELEMETRY_ENABLED !== "false";

export function detectDevicePlatform(
  userAgent: string | null | undefined
): string | null {
  if (!userAgent) return null;
  const ua = userAgent.toLowerCase();
  if (ua.includes("iphone") || ua.includes("ipad") || ua.includes("ipod")) {
    return ua.includes("crios") || ua.includes("chrome")
      ? "ios_chrome"
      : "ios_safari";
  }
  if (ua.includes("android")) {
    return ua.includes("chrome") ? "android_chrome" : "android_browser";
  }
  if (ua.includes("windows") || ua.includes("macintosh") || ua.includes("linux")) {
    return "desktop";
  }
  return null;
}

/**
 * Fires and forgets a telemetry event. Never throws so scan execution stays unaffected.
 */
export async function recordScanTelemetry(
  supabase: SupabaseClient | null,
  event: ScanTelemetryEvent
): Promise<void> {
  if (!TELEMETRY_ENABLED) return;

  const payload = {
    session_id: event.sessionId ?? null,
    scan_item_id: event.scanItemId ?? null,
    stage: event.stage,
    outcome: event.outcome,
    duration_ms: Math.max(0, Math.round(event.durationMs)),
    raw_bytes: event.rawBytes ?? null,
    processed_bytes: event.processedBytes ?? null,
    api_calls: event.apiCalls ?? 0,
    input_tokens: event.inputTokens ?? null,
    output_tokens: event.outputTokens ?? null,
    detected_game: event.detectedGame ?? null,
    device_platform: event.devicePlatform ?? null,
    error_code: event.errorCode ?? null,
    meta: event.meta ?? {},
  };

  // Always emit a compact structured line for server logs / log drains.
  console.info("[scan_telemetry]", JSON.stringify(payload));

  // Telemetry rows are service-role only (migration 0043 blocks user-client
  // inserts). Never fall back to the user client; skip and report instead.
  const adminClient = createSupabaseAdminClient();
  if (!adminClient) {
    if (process.env.NODE_ENV === "production") {
      console.error(
        "[scan_telemetry] SUPABASE_SECRET_KEY is missing in production; telemetry writes skipped (user client blocked by migration 0043)."
      );
    } else {
      console.warn("[scan_telemetry] Admin client unconfigured; skipping DB write.");
    }
    return;
  }

  try {
    const { error } = await adminClient
      .from("scan_telemetry_events")
      .insert(payload);
    if (error) {
      console.warn("[scan_telemetry] insert failed:", error.message);
    }
  } catch (err) {
    console.warn("[scan_telemetry] unexpected error:", err);
  }
}

/**
 * Convenience timer wrapper for async pipeline stages.
 */
export async function measureScanStage<T>(
  supabase: SupabaseClient | null,
  base: Omit<ScanTelemetryEvent, "durationMs" | "outcome">,
  fn: () => Promise<T>,
  extractExtras?: (result: T) => Partial<ScanTelemetryEvent>
): Promise<T> {
  const start = performance.now();
  try {
    const result = await fn();
    const extras = extractExtras ? extractExtras(result) : {};
    void recordScanTelemetry(supabase, {
      ...base,
      ...extras,
      outcome: extras.outcome ?? "ok",
      durationMs: performance.now() - start,
    });
    return result;
  } catch (err) {
    void recordScanTelemetry(supabase, {
      ...base,
      outcome: "error",
      durationMs: performance.now() - start,
      errorCode: err instanceof Error ? err.name : "unknown_error",
    });
    throw err;
  }
}
