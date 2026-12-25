import { createHash, randomUUID } from "crypto";
import { NextResponse, after } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { runHybridRecognitionPipeline } from "@/lib/scanning/pipeline";
import { detectDevicePlatform } from "@/lib/scanning/telemetry";
import { persistRecognitionResult, recomputeSessionCounters } from "@/lib/scanning/persist";
import {
  enqueueScanRecognitionJob,
  processQueuedScanJobs,
} from "@/lib/scanning/job-queue";
import {
  ALLOWED_SCAN_UPLOAD_MIME,
  getSessionUploadBlock,
  MAX_SCAN_UPLOAD_BYTES,
  scanUploadFileExtension,
  shouldReprocessUpload,
} from "@/lib/scanning/session-policy";
import { SUPPORTED_GAME_SLUGS } from "@/lib/config/games";
import type { RecognitionDecision } from "@/lib/scanning/types";
import { attachCardIdentification } from "@/lib/scanning/game-identification";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";
import {
  consumeScanUsage,
  scanQuotaExceededMessage,
} from "@/lib/entitlements";
import {
  checkBusinessFeature,
  featureGatePayload,
} from "@/lib/billing/features";
import {
  recordBackgroundJobFailure,
  recordOperationalError,
} from "@/lib/monitoring/logger";

export const maxDuration = 60;

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await context.params;
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const businessId = tenant.activeBusiness.id;
  const rate = await enforceRateLimit(request, supabase, {
    scope: "scan_upload",
    businessId,
    userId: tenant.user?.id ?? null,
  });
  if (rate.blocked) return rate.blocked;
  const requestId = rate.requestId;

  const { data: session } = await supabase
    .from("scan_sessions")
    .select("id, status, created_at, updated_at")
    .eq("id", sessionId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (!session) {
    return NextResponse.json(
      { error: "Scanning session not found." },
      { status: 404 }
    );
  }
  const sessionBlock = getSessionUploadBlock(session);
  if (sessionBlock) {
    return NextResponse.json(
      { error: sessionBlock.message },
      { status: sessionBlock.status }
    );
  }

  const formData = await request.formData();
  const frontFile = formData.get("front");
  const backFile = formData.get("back");
  const sourceTypeRaw = String(formData.get("sourceType") || "desktop_upload");
  const gameHintRaw = formData.get("gameHint")
    ? String(formData.get("gameHint")).trim().toLowerCase()
    : null;
  const batchIndexRaw = formData.get("batchIndex");
  const parsedBatchIndex =
    batchIndexRaw === null || String(batchIndexRaw).trim() === ""
      ? null
      : Number(batchIndexRaw);
  const batchIndex =
    parsedBatchIndex !== null &&
    Number.isInteger(parsedBatchIndex) &&
    parsedBatchIndex >= 0 &&
    parsedBatchIndex <= 1_000_000
      ? parsedBatchIndex
      : null;

  // Desktop folder uploads are a Pro Seller feature. Single, gallery, and
  // mobile scans stay available on every plan.
  const uploadSourceRaw = String(formData.get("uploadSource") || "").trim();
  if (uploadSourceRaw === "folder") {
    const gate = await checkBusinessFeature(
      supabase,
      businessId,
      "desktop_folder_upload"
    );
    if (!gate.allowed) {
      return NextResponse.json(featureGatePayload(gate), { status: 403 });
    }
  }

  if (!(frontFile instanceof File)) {
    return NextResponse.json(
      { error: "Front card image is required." },
      { status: 400 }
    );
  }
  if (frontFile.size > MAX_SCAN_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: "Front image exceeds 15 MB limit." },
      { status: 400 }
    );
  }
  const frontMime = frontFile.type || "image/jpeg";
  if (!ALLOWED_SCAN_UPLOAD_MIME.has(frontMime)) {
    return NextResponse.json(
      { error: `Unsupported image type: ${frontMime}` },
      { status: 400 }
    );
  }

  const sourceType =
    sourceTypeRaw === "mobile_qr" ||
    sourceTypeRaw === "mobile_upload" ||
    sourceTypeRaw === "desktop_upload"
      ? sourceTypeRaw
      : "desktop_upload";

  const gameHint =
    gameHintRaw && SUPPORTED_GAME_SLUGS.has(gameHintRaw) ? gameHintRaw : null;

  const frontBuffer = Buffer.from(await frontFile.arrayBuffer());
  const contentHash = createHash("sha256")
    .update(sessionId)
    .update(frontBuffer)
    .digest("hex");

  // Prevent duplicate processing within the same session, but allow retries for
  // failed or stale-processing images (same behavior as mobile uploads).
  const { data: existing } = await supabase
    .from("scan_items")
    .select("id, status, created_at, updated_at, back_image_path, batch_index")
    .eq("business_id", tenant.activeBusiness.id)
    .eq("idempotency_key", contentHash)
    .maybeSingle();

  const shouldReprocess = shouldReprocessUpload(existing);

  if (existing && !shouldReprocess) {
    return NextResponse.json(
      {
        duplicate: true,
        scanItemId: existing.id,
        status: existing.status,
        message:
          existing.status === "processing" || existing.status === "queued"
            ? "This image is already being processed."
            : "Duplicate image already processed in this session.",
      },
      { status: 200 }
    );
  }

  const quota = await consumeScanUsage(supabase, {
    businessId,
    userId: tenant.user?.id ?? null,
    sessionId,
    scanItemId: existing?.id ?? null,
    sourceType,
    idempotencyKey: `scan:${contentHash}`,
  });
  if (!quota.allowed) {
    if (quota.error) {
      await recordOperationalError(
        {
          category: "application",
          event: "scan_quota_check_failed",
          message: quota.error,
          requestId,
          businessId,
        },
        supabase
      );
      return NextResponse.json(
        {
          error: quota.error,
          code: "SCAN_USAGE_UNAVAILABLE",
          requestId,
        },
        { status: quota.error.includes("migration 0015") ? 503 : 500 }
      );
    }
    return NextResponse.json(
      {
        error: scanQuotaExceededMessage(quota),
        code: "SCAN_QUOTA_EXCEEDED",
        quota,
        requestId,
      },
      { status: 429, headers: rate.headers }
    );
  }

  const url = new URL(request.url);
  const asyncMode = url.searchParams.get("async") === "true";

  const itemId = existing?.id ?? randomUUID();
  const retryTag = existing ? `${Date.now()}-${randomUUID().slice(0, 8)}` : null;
  const frontExt = scanUploadFileExtension(frontMime);
  const frontPath = `${tenant.activeBusiness.id}/${sessionId}/${itemId}${
    retryTag ? `-${retryTag}` : ""
  }-front.${frontExt}`;

  const { error: uploadFrontErr } = await supabase.storage
    .from("card-scans")
    .upload(frontPath, frontBuffer, {
      contentType: frontMime,
      upsert: false,
    });

  if (uploadFrontErr) {
    return NextResponse.json(
      {
        error: `Storage upload failed: ${uploadFrontErr.message}. Ensure migration 0002_storage_and_scanning.sql has been applied.`,
      },
      { status: 500 }
    );
  }

  let backPath: string | null = existing?.back_image_path ?? null;
  let backBuffer: Buffer | null = null;
  let backMime: string | null = null;

  if (backFile instanceof File && backFile.size > 0) {
    if (backFile.size > MAX_SCAN_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: "Back image exceeds 15 MB limit." },
        { status: 400 }
      );
    }
    backMime = backFile.type || "image/jpeg";
    if (ALLOWED_SCAN_UPLOAD_MIME.has(backMime)) {
      backBuffer = Buffer.from(await backFile.arrayBuffer());
      const backExt = scanUploadFileExtension(backMime);
      backPath = `${tenant.activeBusiness.id}/${sessionId}/${itemId}${
        retryTag ? `-${retryTag}` : ""
      }-back.${backExt}`;
      await supabase.storage.from("card-scans").upload(backPath, backBuffer, {
        contentType: backMime,
        upsert: false,
      });
    }
  }

  if (existing) {
    const baseUpdate = {
      source_type: sourceType,
      front_image_path: frontPath,
      back_image_path: backPath,
      status: asyncMode ? "queued" : "processing",
      game_hint: gameHint,
      error_message: null,
      review_reason: null,
      diagnostic_reason: null,
      confidence_score: null,
      matched_catalog_id: null,
      condition_estimate: null,
      market_price_snapshot: null,
      market_price: null,
      manual_price: null,
      price_status: "unavailable",
      price_updated_at: null,
      currency: null,
      price_source: null,
      price_retrieved_at: null,
    };
    const effectiveBatchIndex =
      batchIndex ??
      (typeof existing.batch_index === "number" ? existing.batch_index : null);
    let updateResult = await supabase
      .from("scan_items")
      .update({ ...baseUpdate, batch_index: effectiveBatchIndex })
      .eq("id", itemId)
      .eq("business_id", tenant.activeBusiness.id);
    // Tolerate a database where new scan_items columns are not applied yet.
    if (
      updateResult.error &&
      /batch_index|diagnostic_reason/i.test(updateResult.error.message)
    ) {
      const retryPayload: Record<string, unknown> = {
        ...baseUpdate,
        batch_index: effectiveBatchIndex,
      };
      if (/batch_index/i.test(updateResult.error.message)) {
        delete retryPayload.batch_index;
      }
      if (/diagnostic_reason/i.test(updateResult.error.message)) {
        delete retryPayload.diagnostic_reason;
      }
      updateResult = await supabase
        .from("scan_items")
        .update(retryPayload)
        .eq("id", itemId)
        .eq("business_id", tenant.activeBusiness.id);
    }

    if (updateResult.error) {
      return NextResponse.json(
        { error: updateResult.error.message },
        { status: 500 }
      );
    }
  } else {
    const baseInsert = {
      id: itemId,
      business_id: tenant.activeBusiness.id,
      session_id: sessionId,
      source_type: sourceType,
      front_image_path: frontPath,
      back_image_path: backPath,
      status: asyncMode ? "queued" : "processing",
      game_hint: gameHint,
      idempotency_key: contentHash,
    };
    const insertPayload = (
      batchIndex !== null
        ? { ...baseInsert, batch_index: batchIndex }
        : baseInsert
    ) as unknown as typeof baseInsert;
    let insertResult = await supabase.from("scan_items").insert(insertPayload);
    // Tolerate a database where migration 0031 has not been applied yet.
    if (insertResult.error && /batch_index/i.test(insertResult.error.message)) {
      insertResult = await supabase.from("scan_items").insert(baseInsert);
    }

    if (insertResult.error) {
      return NextResponse.json(
        { error: insertResult.error.message },
        { status: 500 }
      );
    }
  }

  if (asyncMode) {
    const job = await enqueueScanRecognitionJob(supabase, {
      businessId,
      payload: {
        scanItemId: itemId,
        sessionId,
        frontImagePath: frontPath,
        backImagePath: backPath,
        gameHint,
        languageHint:
          tenant.user?.preferences.defaultLanguage === "auto"
            ? null
            : tenant.user?.preferences.defaultLanguage ?? null,
        conditionMode: tenant.user?.preferences.conditionMode,
        devicePlatform: detectDevicePlatform(request.headers.get("user-agent")),
      },
      idempotencyKey: contentHash,
    });
    if (!job) {
      await supabase
        .from("scan_items")
        .update({
          status: "failed",
          error_message: "Could not queue recognition job.",
          review_reason: "Could not queue recognition job.",
        })
        .eq("id", itemId);
      await recordBackgroundJobFailure(
        {
          event: "scan_enqueue_failed",
          businessId,
          message: "Could not queue recognition job.",
          service: "scanning",
          metadata: { scanItemId: itemId, requestId },
        },
        supabase
      );
      return NextResponse.json(
        {
          error: "Could not queue recognition job. Please retry.",
          requestId,
        },
        { status: 500 }
      );
    }
    await recomputeSessionCounters(supabase, sessionId);
    after(async () => {
      try {
        await processQueuedScanJobs(supabase, {
          businessId,
          limit: 6,
          concurrency: 3,
        });
      } catch (err) {
        await recordBackgroundJobFailure(
          {
            event: "scan_queue_processing_failed",
            businessId,
            message: err instanceof Error ? err.message : String(err),
            service: "scanning",
            metadata: { requestId },
          },
          supabase
        );
      }
    });
    return NextResponse.json(
      {
        scanItemId: itemId,
        status: "queued",
        queued: true,
        batchIndex,
        requestId,
      },
      { status: 202, headers: rate.headers }
    );
  }

  // Run hybrid OCR + Vision + Catalog validation pipeline (with shared Supabase catalog cache)
  let decision: RecognitionDecision;
  try {
    decision = await runHybridRecognitionPipeline({
      scanItemId: itemId,
      sessionId,
      devicePlatform: detectDevicePlatform(request.headers.get("user-agent")),
      frontImageBase64: frontBuffer.toString("base64"),
      frontMimeType: frontMime,
      backImageBase64: backBuffer ? backBuffer.toString("base64") : null,
      backMimeType: backMime,
      gameHint,
      languageHint:
        tenant.user?.preferences.defaultLanguage === "auto"
          ? null
          : tenant.user?.preferences.defaultLanguage ?? null,
      supabase,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Card recognition failed.";
    await recordOperationalError(
      {
        category: "application",
        event: "scan_recognition_failed",
        message,
        requestId,
        businessId,
        metadata: { scanItemId: itemId, sessionId },
      },
      supabase
    );
    return NextResponse.json(
      { error: "Card recognition failed. The image is saved; retry processing.", requestId },
      { status: 500, headers: rate.headers }
    );
  }

  if (tenant.user?.preferences.conditionMode === "manual_confirmation") {
    decision.conditionEstimate = "review_required";
    attachCardIdentification(decision);
  }

  const identification = decision.cardIdentification ?? null;
  const pokemon = decision.pokemonIdentification ?? null;

  await persistRecognitionResult(supabase, {
    businessId,
    sessionId,
    scanItemId: itemId,
    decision,
  });

  return NextResponse.json(
    {
      scanItemId: itemId,
      status: decision.status,
      confidenceScore: decision.confidenceScore,
      reviewReason: decision.reviewReason,
      candidateCount: decision.candidates.length,
      processingTimeMs: decision.processingTimeMs ?? null,
      requestId,
      cardIdentification: identification,
      pokemonIdentification: pokemon,
      ...(identification
        ? {
            game: identification.game,
            name: identification.name,
            card_number: identification.card_number,
            set: identification.set,
            set_code: identification.set_code,
            rarity: identification.rarity,
            year: identification.year,
            finish: identification.finish,
            condition: identification.condition,
            confidence_score: identification.confidence_score,
            needs_manual_review: identification.needs_manual_review,
            review_reason: identification.review_reason,
            top_candidates: identification.top_candidates,
            ...(identification.sports_metadata
              ? { sports_metadata: identification.sports_metadata }
              : {}),
            ...(identification.sub_game
              ? { sub_game: identification.sub_game }
              : {}),
          }
        : {}),
    },
    { status: 201, headers: rate.headers }
  );
}
