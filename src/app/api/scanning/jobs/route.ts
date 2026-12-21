import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { processQueuedScanJobs } from "@/lib/scanning/job-queue";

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

  const body = await request.json().catch(() => ({}));
  const limit = typeof body?.limit === "number" ? body.limit : 8;
  const concurrency =
    typeof body?.concurrency === "number" ? body.concurrency : 3;

  const result = await processQueuedScanJobs(supabase, {
    businessId: tenant.activeBusiness.id,
    limit,
    concurrency,
  });

  return NextResponse.json(result);
}
