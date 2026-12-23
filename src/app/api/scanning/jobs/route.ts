import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { processQueuedScanJobs } from "@/lib/scanning/job-queue";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";
import { recordOperationalError } from "@/lib/monitoring/logger";

export const maxDuration = 60;

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const rate = await enforceRateLimit(request, supabase, {
    scope: "scan_jobs",
    businessId: tenant.activeBusiness.id,
    userId: tenant.user?.id ?? null,
  });
  if (rate.blocked) return rate.blocked;

  const body = await request.json().catch(() => ({}));
  const requestedLimit =
    typeof body?.limit === "number" && Number.isFinite(body.limit)
      ? Math.floor(body.limit)
      : 8;
  const requestedConcurrency =
    typeof body?.concurrency === "number" && Number.isFinite(body.concurrency)
      ? Math.floor(body.concurrency)
      : 3;
  const limit = Math.min(25, Math.max(1, requestedLimit));
  const concurrency = Math.min(5, Math.max(1, requestedConcurrency));

  try {
    const result = await processQueuedScanJobs(supabase, {
      businessId: tenant.activeBusiness.id,
      limit,
      concurrency,
    });
    return NextResponse.json(
      { ...result, requestId: rate.requestId },
      { headers: rate.headers }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Could not process scan jobs.";
    await recordOperationalError(
      {
        category: "background_job",
        event: "scan_job_processing_request_failed",
        message,
        businessId: tenant.activeBusiness.id,
        requestId: rate.requestId,
        metadata: { limit, concurrency },
      },
      supabase
    );
    return NextResponse.json(
      { error: "Could not process scan jobs. Please retry.", requestId: rate.requestId },
      { status: 500 }
    );
  }
}
