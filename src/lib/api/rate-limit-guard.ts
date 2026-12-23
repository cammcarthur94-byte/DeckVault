import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  consumeRateLimit,
  rateLimitResponseHeaders,
  type RateLimitConfig,
  type RateLimitScope,
} from "@/lib/rate-limit";
import { resolveRequestId } from "@/lib/monitoring/request-id";

export async function enforceRateLimit(
  request: Request,
  supabase: SupabaseClient | null,
  params: {
    scope: RateLimitScope;
    businessId: string;
    userId?: string | null;
    override?: Partial<RateLimitConfig>;
    bucketSuffix?: string;
  }
): Promise<{ blocked: NextResponse | null; headers: Record<string, string>; requestId: string }> {
  const requestId = resolveRequestId(request);
  const result = await consumeRateLimit(supabase, {
    scope: params.scope,
    businessId: params.businessId,
    userId: params.userId,
    override: params.override,
    bucketSuffix: params.bucketSuffix,
  });
  const headers = {
    ...rateLimitResponseHeaders(result),
    "x-request-id": requestId,
  };
  if (result.allowed) {
    return { blocked: null, headers, requestId };
  }
  return {
    blocked: NextResponse.json(
      {
        error: `Too many requests. Please wait ${result.retryAfterSeconds} second${result.retryAfterSeconds === 1 ? "" : "s"} and try again.`,
        code: "RATE_LIMITED",
        retryAfterSeconds: result.retryAfterSeconds,
        limit: result.limit,
        requestId,
      },
      { status: 429, headers }
    ),
    headers,
    requestId,
  };
}
