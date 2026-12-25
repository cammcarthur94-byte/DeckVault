import type { SupabaseClient } from "@supabase/supabase-js";
import { runHybridRecognitionPipeline } from "@/lib/scanning/pipeline";
import {
  persistRecognitionResult,
  recomputeSessionCounters,
} from "@/lib/scanning/persist";
import { logStructuredEvent } from "@/lib/reliability/retry";
import { recordBackgroundJobFailure } from "@/lib/monitoring/logger";
import type { ConditionMode } from "@/lib/settings/preferences";
import { attachCardIdentification } from "@/lib/scanning/game-identification";

export const SCAN_JOB_TYPE = "scan_recognition";

export interface ScanJobPayload {
  scanItemId: string;
  sessionId: string;
  frontImagePath: string;
  backImagePath?: string | null;
  gameHint?: string | null;
  languageHint?: string | null;
  conditionMode?: ConditionMode;
  devicePlatform?: string | null;
}

export async function enqueueScanRecognitionJob(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    payload: ScanJobPayload;
    idempotencyKey: string;
  }
) {
  const { data, error } = await supabase
    .from("background_jobs")
    .upsert(
      {
        business_id: params.businessId,
        job_type: SCAN_JOB_TYPE,
        status: "queued",
        payload: params.payload,
        attempts: 0,
        max_attempts: 3,
        run_after: new Date().toISOString(),
        last_error: null,
        idempotency_key: params.idempotencyKey,
      },
      { onConflict: "business_id,idempotency_key" }
    )
    .select("id, status")
    .single();

  if (error) {
    logStructuredEvent("warn", "scan_job_enqueue_failed", {
      businessId: params.businessId,
      error: error.message,
    });
    return null;
  }
  return data;
}

export async function processQueuedScanJobs(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    limit?: number;
    concurrency?: number;
  }
): Promise<{ processed: number; failed: number; remaining: number }> {
  const limit = Math.min(20, Math.max(1, params.limit ?? 8));
  // Gemini Vision allows at most 3 in-flight requests. The vision client also
  // enforces this cap globally across overlapping queue passes.
  const concurrency = Math.min(3, Math.max(1, params.concurrency ?? 3));

  // Recover jobs abandoned in "running" after a process interruption.
  const staleBefore = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const { data: staleJobs } = await supabase
    .from("background_jobs")
    .select("id, attempts, max_attempts, payload")
    .eq("business_id", params.businessId)
    .eq("job_type", SCAN_JOB_TYPE)
    .eq("status", "running")
    .lt("updated_at", staleBefore);

  for (const stale of staleJobs ?? []) {
    const attempts = stale.attempts ?? 0;
    const maxAttempts = stale.max_attempts ?? 3;
    const canRetry = attempts < maxAttempts;
    const staleError = canRetry
      ? "Recovered abandoned scan job"
      : "Scan job exceeded attempts after interruption";
    await supabase
      .from("background_jobs")
      .update({
        status: canRetry ? "queued" : "failed",
        last_error: staleError,
        run_after: canRetry ? new Date().toISOString() : undefined,
      })
      .eq("id", stale.id)
      .eq("status", "running");

    if (!canRetry) {
      await recordBackgroundJobFailure(
        {
          event: "scan_job_stale_failed",
          jobId: stale.id,
          businessId: params.businessId,
          message: staleError,
          service: "scanning",
        },
        supabase
      );
      const payload = stale.payload as ScanJobPayload | null;
      if (payload?.scanItemId) {
        await supabase
          .from("scan_items")
          .update({
            status: "failed",
            error_message: staleError,
            review_reason: staleError,
            diagnostic_reason: staleError,
          })
          .eq("id", payload.scanItemId)
          .eq("business_id", params.businessId);
        if (payload.sessionId) {
          await recomputeSessionCounters(supabase, payload.sessionId);
        }
      }
    }
  }

  const { data: jobs } = await supabase
    .from("background_jobs")
    .select("*")
    .eq("business_id", params.businessId)
    .eq("job_type", SCAN_JOB_TYPE)
    .eq("status", "queued")
    .lte("run_after", new Date().toISOString())
    .order("created_at", { ascending: true })
    .limit(limit);

  const queue = [...(jobs ?? [])];
  if (queue.length === 0) {
    return { processed: 0, failed: 0, remaining: 0 };
  }

  let processed = 0;
  let failed = 0;

  async function worker() {
    while (queue.length > 0) {
      const job = queue.shift();
      if (!job) break;
      const payload = job.payload as ScanJobPayload;

      // Atomic claim: only one worker can move this job from queued to running.
      const { data: claimed } = await supabase
        .from("background_jobs")
        .update({ status: "running", attempts: (job.attempts ?? 0) + 1 })
        .eq("id", job.id)
        .eq("status", "queued")
        .select("id");
      if (!claimed || claimed.length === 0) continue;

      await supabase
        .from("scan_items")
        .update({ status: "processing", error_message: null })
        .eq("id", payload.scanItemId)
        .eq("business_id", params.businessId);

      try {
        const { data: frontBlob, error: dlErr } = await supabase.storage
          .from("card-scans")
          .download(payload.frontImagePath);

        if (dlErr || !frontBlob) {
          throw new Error(dlErr?.message || "Failed to download front scan");
        }

        const frontBuf = Buffer.from(await frontBlob.arrayBuffer());
        let backBuf: Buffer | null = null;
        let backMime: string | null = null;

        if (payload.backImagePath) {
          const { data: backBlob } = await supabase.storage
            .from("card-scans")
            .download(payload.backImagePath);
          if (backBlob) {
            backBuf = Buffer.from(await backBlob.arrayBuffer());
            backMime = backBlob.type || "image/jpeg";
          }
        }

        const decision = await runHybridRecognitionPipeline({
          scanItemId: payload.scanItemId,
          sessionId: payload.sessionId,
          devicePlatform: payload.devicePlatform ?? null,
          frontImageBase64: frontBuf.toString("base64"),
          frontMimeType: frontBlob.type || "image/jpeg",
          backImageBase64: backBuf ? backBuf.toString("base64") : null,
          backMimeType: backMime,
          gameHint: payload.gameHint ?? null,
          languageHint: payload.languageHint ?? null,
          supabase,
        });

        if (payload.conditionMode === "manual_confirmation") {
          decision.conditionEstimate = "review_required";
          attachCardIdentification(decision);
        }

        // Retryable vision failures (for example hard Gemini quota exhaustion)
        // are thrown so the job queue backs off and retries instead of marking
        // the scan permanently completed as failed.
        if (decision.status === "failed" && decision.retryable) {
          const retryError = new Error(
            decision.diagnosticReason || "Retryable vision failure"
          ) as Error & { diagnosticReason?: string };
          retryError.diagnosticReason = decision.diagnosticReason;
          throw retryError;
        }

        await persistRecognitionResult(supabase, {
          businessId: params.businessId,
          sessionId: payload.sessionId,
          scanItemId: payload.scanItemId,
          decision,
        });

        await supabase
          .from("background_jobs")
          .update({ status: "completed", last_error: null })
          .eq("id", job.id);

        processed += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Job processing error";
        const diagnosticCode =
          err &&
          typeof err === "object" &&
          typeof (err as { diagnosticReason?: unknown }).diagnosticReason === "string"
            ? (err as { diagnosticReason: string }).diagnosticReason
            : null;
        const attempts = (job.attempts ?? 0) + 1;
        const maxAttempts = job.max_attempts ?? 3;
        const shouldRetry = attempts < maxAttempts;
        const backoffMs = Math.pow(2, attempts) * 5000;

        await supabase
          .from("background_jobs")
          .update({
            status: shouldRetry ? "queued" : "failed",
            last_error: msg,
            run_after: shouldRetry
              ? new Date(Date.now() + backoffMs).toISOString()
              : undefined,
          })
          .eq("id", job.id);

        if (!shouldRetry) {
          await recordBackgroundJobFailure(
            {
              event: "scan_job_failed",
              jobId: job.id,
              businessId: params.businessId,
              message: msg,
              service: "scanning",
              metadata: { attempts, scanItemId: payload.scanItemId },
            },
            supabase
          );
          await supabase
            .from("scan_items")
            .update({
              status: "failed",
              error_message: msg,
              review_reason: msg,
              diagnostic_reason: diagnosticCode ?? msg,
            })
            .eq("id", payload.scanItemId)
            .eq("business_id", params.businessId);
          await recomputeSessionCounters(supabase, payload.sessionId);
        } else if (diagnosticCode === "gemini_quota_exhausted") {
          await supabase
            .from("scan_items")
            .update({
              status: "queued",
              error_message: msg,
              diagnostic_reason: diagnosticCode,
            })
            .eq("id", payload.scanItemId)
            .eq("business_id", params.businessId);
        }

        logStructuredEvent("error", "scan_job_failed", {
          jobId: job.id,
          attempts,
          willRetry: shouldRetry,
          error: msg,
        });
        failed += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const { count } = await supabase
    .from("background_jobs")
    .select("id", { count: "exact", head: true })
    .eq("business_id", params.businessId)
    .eq("job_type", SCAN_JOB_TYPE)
    .eq("status", "queued");

  return { processed, failed, remaining: count ?? 0 };
}
