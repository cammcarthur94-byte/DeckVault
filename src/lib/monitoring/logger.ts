import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type LogLevel = "info" | "warn" | "error" | "critical";
export type ErrorCategory =
  | "application"
  | "client"
  | "marketplace_api"
  | "background_job"
  | "webhook";

const REDACTED = "[redacted]";
const SENSITIVE_KEY_PATTERN =
  /(authorization|cookie|token|secret|password|passwd|api[_-]?key|private[_-]?key|encrypted|refresh[_-]?token|access[_-]?token|email|phone|address|postal|card_number|payment|credential)/i;
const MAX_LOG_DEPTH = 4;
const MAX_LOG_ARRAY = 25;
const MAX_MESSAGE_LENGTH = 2000;

export function createRequestId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function normalizeRequestId(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(trimmed)) return null;
  return trimmed;
}

export function getRequestId(request: Pick<Request, "headers">): string {
  return normalizeRequestId(request.headers.get("x-request-id")) ?? createRequestId();
}

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > MAX_LOG_DEPTH) return "[truncated]";
  if (typeof value === "string") {
    return redactSensitiveText(value);
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactSensitiveText(value.message),
      ...(typeof (value as { digest?: unknown }).digest === "string"
        ? { digest: String((value as { digest?: string }).digest) }
        : {}),
    };
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_LOG_ARRAY)
      .map((entry) => redactSensitiveData(entry, depth + 1));
  }
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        result[key] = REDACTED;
      } else {
        result[key] = redactSensitiveData(entry, depth + 1);
      }
    }
    return result;
  }
  return String(value);
}

export function redactSensitiveText(message: string): string {
  let output = message;
  // Authorization and bearer tokens
  output = output.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, `$1${REDACTED}`);
  output = output.replace(
    /((?:access_token|refresh_token|token|secret|password|api[_-]?key|authorization)\s*[=:]\s*)([^\s&"']+)/gi,
    `$1${REDACTED}`
  );
  // Email addresses
  output = output.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, REDACTED);
  // Long hex/base64-like blobs (encrypted tokens, signatures)
  output = output.replace(/\b(?:v1:)?[A-Za-z0-9+/=_-]{80,}\b/g, REDACTED);
  return output.slice(0, MAX_MESSAGE_LENGTH);
}

function writeLogLine(entry: Record<string, unknown>) {
  const line = JSON.stringify(redactSensitiveData(entry));
  if (entry.level === "error" || entry.level === "critical") console.error(line);
  else if (entry.level === "warn") console.warn(line);
  else console.info(line);
}

export function logEvent(
  level: LogLevel,
  event: string,
  context: Record<string, unknown> = {}
) {
  writeLogLine({
    timestamp: new Date().toISOString(),
    level,
    event,
    ...context,
  });
}

export async function recordOperationalError(
  params: {
    category: ErrorCategory;
    event: string;
    message?: string | null;
    severity?: LogLevel;
    errorCode?: string | null;
    statusCode?: number | null;
    requestId?: string | null;
    businessId?: string | null;
    connectionId?: string | null;
    provider?: string | null;
    jobId?: string | null;
    metadata?: Record<string, unknown>;
  },
  supabase?: SupabaseClient | null
): Promise<void> {
  const severity = params.severity ?? "error";
  const safeMessage = params.message
    ? redactSensitiveText(params.message)
    : null;
  const safeMetadata = (redactSensitiveData(params.metadata ?? {}) ?? {}) as Record<
    string,
    unknown
  >;

  logEvent(severity, params.event, {
    category: params.category,
    message: safeMessage,
    errorCode: params.errorCode ?? undefined,
    statusCode: params.statusCode ?? undefined,
    requestId: params.requestId ?? undefined,
    businessId: params.businessId ?? undefined,
    connectionId: params.connectionId ?? undefined,
    provider: params.provider ?? undefined,
    jobId: params.jobId ?? undefined,
    ...safeMetadata,
  });

  const client = createSupabaseAdminClient() ?? supabase ?? null;
  if (!client) return;
  try {
    await client.from("application_error_events").insert({
      business_id: params.businessId ?? null,
      connection_id: params.connectionId ?? null,
      provider: params.provider ?? null,
      category: params.category,
      event: params.event.slice(0, 200),
      severity: severity === "info" ? "warn" : severity,
      message: safeMessage,
      error_code: params.errorCode ? params.errorCode.slice(0, 120) : null,
      status_code: params.statusCode ?? null,
      request_id: params.requestId ?? null,
      job_id: params.jobId ? String(params.jobId).slice(0, 120) : null,
      metadata: safeMetadata,
    });
  } catch {
    // Monitoring must never break the main request path.
  }
}

export async function recordMarketplaceApiFailure(
  params: {
    provider: string;
    event: string;
    message?: string | null;
    statusCode?: number | null;
    businessId?: string | null;
    connectionId?: string | null;
    requestId?: string | null;
    metadata?: Record<string, unknown>;
  },
  supabase?: SupabaseClient | null
) {
  await recordOperationalError(
    {
      category: "marketplace_api",
      event: `marketplace_api_${params.event}`,
      message: params.message,
      statusCode: params.statusCode,
      businessId: params.businessId,
      connectionId: params.connectionId,
      provider: params.provider,
      requestId: params.requestId,
      metadata: params.metadata,
    },
    supabase
  );
}

export async function recordBackgroundJobFailure(
  params: {
    event: string;
    jobId?: string | null;
    businessId?: string | null;
    message?: string | null;
    service?: string | null;
    metadata?: Record<string, unknown>;
  },
  supabase?: SupabaseClient | null
) {
  await recordOperationalError(
    {
      category: "background_job",
      event: `background_job_${params.event}`,
      message: params.message,
      businessId: params.businessId,
      jobId: params.jobId,
      requestId: null,
      metadata: {
        service: params.service ?? "background",
        ...(params.metadata ?? {}),
      },
    },
    supabase
  );
}
