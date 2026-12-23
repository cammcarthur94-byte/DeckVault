import { NextResponse, after } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { rollbackInventoryImport } from "@/lib/inventory/import/rollback";
import { processInventoryImportJob } from "@/lib/inventory/import/processor";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";
import { recordBackgroundJobFailure } from "@/lib/monitoring/logger";
import { buildPaginationMeta, parsePagination } from "@/lib/api/pagination";

const actionSchema = z.object({
  action: z.enum(["rollback", "retry"]),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ importId: string }> }
) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { importId } = await context.params;
  if (!z.string().uuid().safeParse(importId).success) {
    return NextResponse.json({ error: "Invalid import id." }, { status: 400 });
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  const businessId = tenant.activeBusiness.id;
  const pagination = parsePagination(new URL(request.url), {
    defaultPageSize: 200,
    maxPageSize: 1000,
  });

  const [{ data: importRecord, error: importError }, { data: rows, error: rowsError, count: rowCount }] =
    await Promise.all([
      supabase
        .from("inventory_imports")
        .select("*")
        .eq("id", importId)
        .eq("business_id", businessId)
        .single(),
      supabase
        .from("inventory_import_rows")
        .select(
          "id, row_index, status, raw_row, normalized_row, match_result, match_status, match_confidence, match_method, duplicate_info, planned_action, errors, warnings, applied_item_id, applied_action, before_snapshot, after_snapshot, review_reason, created_at, updated_at",
          { count: "exact" }
        )
        .eq("import_id", importId)
        .eq("business_id", businessId)
        .order("row_index", { ascending: true })
        .range(pagination.from, pagination.to),
    ]);
  if (importError || !importRecord) {
    return NextResponse.json(
      { error: importError?.message || "Import record not found." },
      { status: 404 }
    );
  }
  if (rowsError) {
    return NextResponse.json({ error: rowsError.message }, { status: 500 });
  }
  const rowList = rows ?? [];
  return NextResponse.json({
    import: importRecord,
    rows: rowList,
    pagination: buildPaginationMeta({
      page: pagination.page,
      pageSize: pagination.pageSize,
      total: rowCount ?? null,
      rowCount: rowList.length,
    }),
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ importId: string }> }
) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { importId } = await context.params;
  if (!z.string().uuid().safeParse(importId).success) {
    return NextResponse.json({ error: "Invalid import id." }, { status: 400 });
  }
  const body = await request.json().catch(() => null);
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid action." }, { status: 400 });
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  const businessId = tenant.activeBusiness.id;
  const userId = tenant.user.id;
  const rate = await enforceRateLimit(request, supabase, {
    scope: "import",
    businessId,
    userId,
  });
  if (rate.blocked) return rate.blocked;

  if (parsed.data.action === "rollback") {
    if (tenant.activeRole !== "owner" && tenant.activeRole !== "admin") {
      return NextResponse.json(
        { error: "Only owners and admins can roll back imports." },
        { status: 403 }
      );
    }
    try {
      const result = await rollbackInventoryImport(supabase, {
        businessId,
        importId,
        userId,
      });
      return NextResponse.json({ ok: true, rollback: result });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Rollback failed." },
        { status: 400 }
      );
    }
  }

  // Retry: requeue failed/pending rows only. Applied rows are never re-applied.
  const { data: importRecord, error: importError } = await supabase
    .from("inventory_imports")
    .select("id, status, created_by")
    .eq("id", importId)
    .eq("business_id", businessId)
    .single();
  if (importError || !importRecord) {
    return NextResponse.json({ error: "Import record not found." }, { status: 404 });
  }
  const status = (importRecord as { status: string }).status;
  if (status === "queued" || status === "processing") {
    return NextResponse.json(
      { error: "This import is already queued or processing." },
      { status: 409 }
    );
  }
  if (status === "rolled_back") {
    return NextResponse.json(
      { error: "Rolled-back imports cannot be retried." },
      { status: 400 }
    );
  }

  const { data: failedRows, error: failedError } = await supabase
    .from("inventory_import_rows")
    .select("id")
    .eq("import_id", importId)
    .eq("business_id", businessId)
    .eq("status", "failed");
  if (failedError) {
    return NextResponse.json({ error: failedError.message }, { status: 500 });
  }
  const failedIds = (failedRows ?? []).map((row) => (row as { id: string }).id);
  for (let i = 0; i < failedIds.length; i += 200) {
    const chunk = failedIds.slice(i, i + 200);
    const { error: resetError } = await supabase
      .from("inventory_import_rows")
      .update({ status: "pending", review_reason: null })
      .in("id", chunk)
      .eq("business_id", businessId);
    if (resetError) {
      return NextResponse.json({ error: resetError.message }, { status: 500 });
    }
  }

  const { data: job, error: jobError } = await supabase
    .from("background_jobs")
    .upsert(
      {
        business_id: businessId,
        job_type: "inventory_csv_import",
        status: "queued",
        payload: {
          importId,
          businessId,
          userId,
        },
        attempts: 0,
        max_attempts: 3,
        run_after: new Date().toISOString(),
        last_error: null,
        idempotency_key: `inventory_import_retry:${importId}:${Date.now()}`,
      },
      { onConflict: "business_id,idempotency_key" }
    )
    .select("id")
    .single();
  if (jobError || !job) {
    return NextResponse.json(
      { error: jobError?.message || "Could not queue retry." },
      { status: 500 }
    );
  }
  const jobId = (job as { id: string }).id;
  await supabase
    .from("inventory_imports")
    .update({ status: "queued", error_message: null, completed_at: null })
    .eq("id", importId)
    .eq("business_id", businessId);

  after(async () => {
    try {
      await processInventoryImportJob(supabase, {
        businessId,
        importId,
        jobId,
        userId,
      });
    } catch (err) {
      await recordBackgroundJobFailure(
        {
          event: "inventory_import_retry_failed",
          businessId,
          jobId,
          message: err instanceof Error ? err.message : String(err),
          service: "inventory_import",
          metadata: { importId, requestId: rate.requestId },
        },
        supabase
      );
    }
  });

  return NextResponse.json(
    {
      ok: true,
      queued: true,
      importId,
      jobId,
      resetFailedRows: failedIds.length,
      requestId: rate.requestId,
    },
    { status: 202, headers: rate.headers }
  );
}
