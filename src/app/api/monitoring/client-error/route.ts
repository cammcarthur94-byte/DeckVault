import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";
import { recordOperationalError } from "@/lib/monitoring/logger";

const payloadSchema = z.object({
  message: z.string().trim().min(1).max(1000),
  digest: z.string().trim().max(160).nullable().optional(),
  path: z.string().trim().max(300).nullable().optional(),
  stack: z.string().max(4000).nullable().optional(),
});

export async function POST(request: Request) {
  const forwardedFor =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    request.headers.get("x-real-ip") ??
    "unknown";
  const bucketSuffix = createHash("sha256")
    .update(forwardedFor)
    .digest("hex")
    .slice(0, 16);

  const rate = await enforceRateLimit(request, null, {
    scope: "client_error",
    businessId: "client-monitoring",
    bucketSuffix,
    override: { limit: 20, windowSeconds: 60 },
  });
  if (rate.blocked) return rate.blocked;

  const json = await request.json().catch(() => null);
  const parsed = payloadSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid client error payload.", requestId: rate.requestId },
      { status: 400 }
    );
  }

  await recordOperationalError({
    category: "client",
    event: "client_render_error",
    message: parsed.data.message,
    requestId: rate.requestId,
    metadata: {
      digest: parsed.data.digest ?? undefined,
      path: parsed.data.path ?? undefined,
      stack: parsed.data.stack ?? undefined,
      userAgent: request.headers.get("user-agent")?.slice(0, 200) ?? undefined,
    },
  });

  return NextResponse.json(
    { ok: true, requestId: rate.requestId },
    { status: 202, headers: rate.headers }
  );
}
