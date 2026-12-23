import type { SupabaseClient } from "@supabase/supabase-js";

export interface MarketplaceSyncJobRow {
  id: string;
  business_id: string;
  connection_id: string;
  provider: string;
  job_type: string;
  status: string;
  started_at?: string | null;
  completed_at?: string | null;
  summary?: Record<string, unknown> | null;
  error_message?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface StartSyncJobResult {
  ok: boolean;
  jobId?: string;
  inProgress?: boolean;
  activeJob?: MarketplaceSyncJobRow | null;
  staleRecovered?: number;
  error?: string;
}

const DEFAULT_STALE_AFTER_MS = 10 * 60 * 1000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Marketplace sync job error.";
}

function isMissingSyncJobsTable(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  const msg = (err?.message || "").toLowerCase();
  return (
    err?.code === "42P01" ||
    err?.code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    (msg.includes("relation") && msg.includes("marketplace_sync_jobs"))
  );
}

function isUniqueViolation(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  const msg = (err?.message || "").toLowerCase();
  return err?.code === "23505" || msg.includes("duplicate key") || msg.includes("unique");
}

function firstRow(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) return (value[0] as Record<string, unknown>) ?? null;
  if (value && typeof value === "object") return value as Record<string, unknown>;
  return null;
}

/**
 * Recovers stale running jobs, rejects parallel runs for the same connection,
 * and records a running job. A failed insert is returned to the caller and is
 * never silently ignored.
 */
export async function startMarketplaceSyncJob(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connectionId: string;
    provider: string;
    jobType: string;
    idempotencyKey?: string | null;
    staleAfterMs?: number;
  }
): Promise<StartSyncJobResult> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const staleAfterMs = Math.max(
    60_000,
    Number(params.staleAfterMs) || DEFAULT_STALE_AFTER_MS
  );
  const staleBefore = new Date(nowMs - staleAfterMs).toISOString();

  // Recover jobs that were interrupted before they could complete. This is a
  // single conditional update, so parallel callers cannot both own recovery.
  const { data: staleRows, error: staleErr } = await supabase
    .from("marketplace_sync_jobs")
    .update({
      status: "failed",
      completed_at: nowIso,
      updated_at: nowIso,
      error_message:
        "Sync job was stale and was recovered safely. Run the sync again.",
      summary: { staleRecovered: true },
    })
    .eq("business_id", params.businessId)
    .eq("connection_id", params.connectionId)
    .eq("status", "running")
    .lte("started_at", staleBefore)
    .select("id");

  if (staleErr) {
    if (isMissingSyncJobsTable(staleErr)) {
      return {
        ok: false,
        error:
          "Marketplace sync jobs table is not available until migration 0014 is applied.",
      };
    }
    return { ok: false, error: staleErr.message || errorMessage(staleErr) };
  }
  const staleRecovered = Array.isArray(staleRows) ? staleRows.length : 0;

  const { data: activeJob, error: activeErr } = await supabase
    .from("marketplace_sync_jobs")
    .select("id, business_id, connection_id, provider, job_type, status, started_at")
    .eq("business_id", params.businessId)
    .eq("connection_id", params.connectionId)
    .eq("status", "running")
    .limit(1)
    .maybeSingle();

  if (activeErr) {
    return { ok: false, error: activeErr.message || errorMessage(activeErr) };
  }
  if (activeJob) {
    return {
      ok: false,
      inProgress: true,
      activeJob: activeJob as unknown as MarketplaceSyncJobRow,
      staleRecovered,
      error: `A ${params.provider} ${String((activeJob as { job_type?: string }).job_type ?? "sync")} sync is already running for this connection. Wait and retry.`,
    };
  }

  const { data: inserted, error: insertErr } = await supabase
    .from("marketplace_sync_jobs")
    .insert({
      business_id: params.businessId,
      connection_id: params.connectionId,
      provider: params.provider,
      job_type: params.jobType,
      status: "running",
      attempts: 1,
      started_at: nowIso,
      idempotency_key: params.idempotencyKey ?? null,
    })
    .select("id")
    .single();

  if (insertErr) {
    if (isUniqueViolation(insertErr)) {
      // Another request won the running-job race. Re-read the winner instead
      // of starting a second sync.
      const { data: raced } = await supabase
        .from("marketplace_sync_jobs")
        .select("id, business_id, connection_id, provider, job_type, status, started_at")
        .eq("business_id", params.businessId)
        .eq("connection_id", params.connectionId)
        .eq("status", "running")
        .limit(1)
        .maybeSingle();
      return {
        ok: false,
        inProgress: true,
        activeJob: (raced as unknown as MarketplaceSyncJobRow) ?? null,
        staleRecovered,
        error: `A ${params.provider} sync is already running for this connection. Wait and retry.`,
      };
    }
    if (isMissingSyncJobsTable(insertErr)) {
      return {
        ok: false,
        staleRecovered,
        error:
          "Marketplace sync jobs table is not available until migration 0014 is applied.",
      };
    }
    return {
      ok: false,
      staleRecovered,
      error: insertErr.message || "Could not create the marketplace sync job.",
    };
  }

  const row = firstRow(inserted);
  const jobId = typeof row?.id === "string" ? row.id : undefined;
  if (!jobId) {
    return {
      ok: false,
      staleRecovered,
      error: "Marketplace sync job insert did not return a job ID.",
    };
  }
  return { ok: true, jobId, staleRecovered };
}

export async function finishMarketplaceSyncJob(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    jobId: string;
    status: "completed" | "failed";
    summary?: Record<string, unknown>;
    errorMessage?: string | null;
  }
): Promise<{ ok: boolean; error?: string }> {
  const nowIso = new Date().toISOString();
  try {
    const { data, error } = await supabase
      .from("marketplace_sync_jobs")
      .update({
        status: params.status,
        summary: params.summary ?? {},
        error_message: params.errorMessage ?? null,
        completed_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", params.jobId)
      .eq("business_id", params.businessId)
      .select("id");
    if (error) {
      return { ok: false, error: error.message || "Could not update sync job." };
    }
    const row = firstRow(data);
    if (!row?.id) {
      return { ok: false, error: "Sync job update did not match a job row." };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

/**
 * Records a sync attempt and advances last_successful_sync_at only when the
 * sync completed without errors. Missing migration columns are reported but do
 * not throw.
 */
export async function recordMarketplaceSyncOutcome(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connectionId: string;
    ok: boolean;
    at?: string;
  }
): Promise<{ ok: boolean; error?: string }> {
  const nowIso = params.at ?? new Date().toISOString();
  try {
    const { error } = await supabase
      .from("marketplace_connections")
      .update({
        last_sync_attempt_at: nowIso,
        ...(params.ok ? { last_successful_sync_at: nowIso } : {}),
      })
      .eq("id", params.connectionId)
      .eq("business_id", params.businessId);
    if (error) return { ok: false, error: error.message || "Could not record sync outcome." };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

