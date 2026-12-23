import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { processQueuedScanJobs } from "@/lib/scanning/job-queue";
import { recordBackgroundJobFailure } from "@/lib/monitoring/logger";
import { resolveRequestId } from "@/lib/monitoring/request-id";

/**
 * Scheduled worker for queued and abandoned scan recognition jobs.
 * Protected by CRON_SECRET header or Bearer token (Vercel Cron sends Bearer).
 */
async function runScanJobs(request: Request) {
  const requestId = resolveRequestId(request);
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization") || "";
  const headerSecret = request.headers.get("x-cron-secret") || "";

  if (!cronSecret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured on this server.", requestId },
      { status: 503 }
    );
  }
  if (authHeader !== `Bearer ${cronSecret}` && headerSecret !== cronSecret) {
    return NextResponse.json({ error: "Unauthorized", requestId }, { status: 401 });
  }

  const supabase = createSupabaseAdminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase service key not configured.", requestId },
      { status: 503 }
    );
  }

  const { data: jobs, error } = await supabase
    .from("background_jobs")
    .select("business_id")
    .eq("job_type", "scan_recognition")
    .in("status", ["queued", "running"])
    .order("created_at", { ascending: true })
    .limit(200);

  if (error) {
    await recordBackgroundJobFailure(
      {
        event: "scan_jobs_cron_query_failed",
        message: error.message,
        service: "scanning",
        metadata: { requestId },
      },
      supabase
    );
    return NextResponse.json(
      { error: "Could not load scan job queue.", requestId },
      { status: 500 }
    );
  }

  const businessIds = Array.from(
    new Set((jobs ?? []).map((row) => String(row.business_id)))
  ).slice(0, 50);

  const results: Array<{
    businessId: string;
    processed: number;
    failed: number;
    remaining: number;
    error?: string;
  }> = [];

  for (const businessId of businessIds) {
    try {
      const result = await processQueuedScanJobs(supabase, {
        businessId,
        limit: 8,
        concurrency: 3,
      });
      results.push({ businessId, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await recordBackgroundJobFailure(
        {
          event: "scan_jobs_cron_business_failed",
          businessId,
          message,
          service: "scanning",
          metadata: { requestId },
        },
        supabase
      );
      results.push({ businessId, processed: 0, failed: 0, remaining: 0, error: message });
    }
  }

  return NextResponse.json(
    {
      ok: true,
      businesses: businessIds.length,
      results,
      requestId,
    },
    { headers: { "x-request-id": requestId, "cache-control": "no-store" } }
  );
}

export async function GET(request: Request) {
  return runScanJobs(request);
}

export async function POST(request: Request) {
  return runScanJobs(request);
}
