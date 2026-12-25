import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type RateLimitScope =
  | "scan_upload"
  | "scan_jobs"
  | "import"
  | "publish"
  | "upload"
  | "session"
  | "client_error"
  | "finish_verify"
  | "catalog_image"
  | "catalog_search"
  | "bulk";

export interface RateLimitConfig {
  limit: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  resetAt?: string | null;
  persisted: boolean;
}

const memoryBuckets = new Map<
  string,
  { count: number; expiresAt: number }
>();
const MAX_MEMORY_BUCKETS = 5000;

function parseEnvInt(name: string, fallback: number, minimum = 1): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(minimum, Math.floor(num));
}

export function getRateLimitConfig(scope: RateLimitScope): RateLimitConfig {
  switch (scope) {
    case "scan_upload":
      // Auto-capture runs at a 2200ms minimum gap (~27/min), so leave headroom
      // for manual captures and retries.
      return {
        limit: parseEnvInt("RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE", 60),
        windowSeconds: 60,
      };
    case "scan_jobs":
      return {
        limit: parseEnvInt("RATE_LIMIT_SCAN_JOBS_PER_MINUTE", 60),
        windowSeconds: 60,
      };
    case "import":
      return {
        limit: parseEnvInt("RATE_LIMIT_IMPORTS_PER_10_MINUTES", 10),
        windowSeconds: 600,
      };
    case "publish":
      return {
        limit: parseEnvInt("RATE_LIMIT_PUBLISH_PER_MINUTE", 20),
        windowSeconds: 60,
      };
    case "upload":
      return {
        limit: parseEnvInt("RATE_LIMIT_UPLOADS_PER_MINUTE", 30),
        windowSeconds: 60,
      };
    case "session":
      return {
        limit: parseEnvInt("RATE_LIMIT_SESSIONS_PER_MINUTE", 60),
        windowSeconds: 60,
      };
    case "client_error":
      return {
        limit: parseEnvInt("RATE_LIMIT_CLIENT_ERRORS_PER_MINUTE", 30),
        windowSeconds: 60,
      };
    case "finish_verify":
      return {
        limit: parseEnvInt("RATE_LIMIT_FINISH_VERIFY_PER_MINUTE", 30),
        windowSeconds: 60,
      };
    case "catalog_image":
      return {
        limit: parseEnvInt("RATE_LIMIT_CATALOG_IMAGES_PER_MINUTE", 120),
        windowSeconds: 60,
      };
    case "catalog_search":
      return {
        limit: parseEnvInt("RATE_LIMIT_CATALOG_SEARCH_PER_MINUTE", 60),
        windowSeconds: 60,
      };
    case "bulk":
      return {
        limit: parseEnvInt("RATE_LIMIT_BULK_OPERATIONS_PER_MINUTE", 20),
        windowSeconds: 60,
      };
  }
}

export function buildRateLimitBucketKey(params: {
  scope: string;
  businessId: string;
  userId?: string | null;
}): string {
  return `${params.scope}:${params.businessId}:${params.userId ?? "anonymous"}`;
}

function consumeMemory(bucketKey: string, config: RateLimitConfig): RateLimitResult {
  const now = Date.now();
  if (memoryBuckets.size > MAX_MEMORY_BUCKETS) {
    for (const [key, entry] of memoryBuckets.entries()) {
      if (entry.expiresAt <= now) memoryBuckets.delete(key);
    }
    if (memoryBuckets.size > MAX_MEMORY_BUCKETS) memoryBuckets.clear();
  }
  const existing = memoryBuckets.get(bucketKey);
  if (!existing || existing.expiresAt <= now) {
    const expiresAt = now + config.windowSeconds * 1000;
    memoryBuckets.set(bucketKey, { count: 1, expiresAt });
    return {
      allowed: true,
      limit: config.limit,
      remaining: Math.max(0, config.limit - 1),
      retryAfterSeconds: 0,
      resetAt: new Date(expiresAt).toISOString(),
      persisted: false,
    };
  }
  if (existing.count >= config.limit) {
    return {
      allowed: false,
      limit: config.limit,
      remaining: 0,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((existing.expiresAt - now) / 1000)
      ),
      resetAt: new Date(existing.expiresAt).toISOString(),
      persisted: false,
    };
  }
  existing.count += 1;
  return {
    allowed: true,
    limit: config.limit,
    remaining: Math.max(0, config.limit - existing.count),
    retryAfterSeconds: 0,
    resetAt: new Date(existing.expiresAt).toISOString(),
    persisted: false,
  };
}

/**
 * Consumes one rate-limit token for a user/business scope. The database RPC is
 * atomic across server instances. When the RPC is unavailable (for example
 * before migration 0015 is applied), an in-memory fallback still protects the
 * local server process.
 */
export async function consumeRateLimit(
  supabase: SupabaseClient | null,
  params: {
    scope: RateLimitScope;
    businessId: string;
    userId?: string | null;
    override?: Partial<RateLimitConfig>;
    bucketSuffix?: string;
  }
): Promise<RateLimitResult> {
  const base = getRateLimitConfig(params.scope);
  const config: RateLimitConfig = {
    limit: Math.max(1, Math.floor(params.override?.limit ?? base.limit)),
    windowSeconds: Math.max(1, Math.floor(params.override?.windowSeconds ?? base.windowSeconds)),
  };
  const bucketKey = buildRateLimitBucketKey({
    scope: params.scope,
    businessId: params.businessId,
    userId: params.bucketSuffix ?? params.userId,
  });

  // consume_rate_limit is service-role only. Use the server admin client when
  // configured; otherwise fall back to the local limiter.
  const rpcClient = createSupabaseAdminClient() ?? supabase;
  if (rpcClient) {
    try {
      const { data, error } = await rpcClient.rpc("consume_rate_limit", {
        p_bucket_key: bucketKey,
        p_limit: config.limit,
        p_window_seconds: config.windowSeconds,
      });
      if (!error) {
        const row = Array.isArray(data) ? data[0] : data;
        if (row && typeof row.allowed === "boolean") {
          return {
            allowed: row.allowed,
            limit: config.limit,
            remaining: Math.max(0, Number(row.remaining ?? 0)),
            retryAfterSeconds: Math.max(0, Number(row.retry_after_seconds ?? 0)),
            resetAt: row.reset_at ? String(row.reset_at) : null,
            persisted: true,
          };
        }
      }
    } catch {
      // Fall through to the local limiter.
    }
  }

  return consumeMemory(bucketKey, config);
}

export function rateLimitResponseHeaders(result: RateLimitResult): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    ...(result.retryAfterSeconds > 0
      ? { "Retry-After": String(result.retryAfterSeconds) }
      : {}),
  };
}

export function resetRateLimitMemoryForTests() {
  memoryBuckets.clear();
}
