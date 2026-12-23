import { createHash, randomUUID } from "crypto";
import { NextResponse, after } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  enqueueScanRecognitionJob,
  processQueuedScanJobs,
} from "@/lib/scanning/job-queue";
import { recomputeSessionCounters } from "@/lib/scanning/persist";
import {
  ALLOWED_SCAN_UPLOAD_MIME,
  getSessionReadBlock,
  getSessionUploadBlock,
  MAX_SCAN_UPLOAD_BYTES,
  scanUploadFileExtension,
  shouldReprocessUpload,
} from "@/lib/scanning/session-policy";
import { SUPPORTED_GAME_SLUGS } from "@/lib/config/games";
import { getPreferencesForBusiness } from "@/lib/settings/preferences";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";
import {
  consumeScanUsage,
  scanQuotaExceededMessage,
} from "@/lib/entitlements";
import {
  logEvent,
  recordBackgroundJobFailure,
  recordOperationalError,
} from "@/lib/monitoring/logger";

export const maxDuration = 60;

async function resolveMobileClient(token: string) {
  // Prefer passwordless QR-token pairing when SUPABASE_SECRET_KEY is configured
  // (qr_token is a 256-bit unguessable token scoped strictly to one active session).
  if (token.trim().length >= 32) {
    const admin = createSupabaseAdminClient();
    if (admin) {
      return { supabase: admin, user: null, viaQrToken: true as const };
    }
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { supabase: null, user: null, viaQrToken: false as const };
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user, viaQrToken: false as const };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const { supabase, user, viaQrToken } = await resolveMobileClient(token);
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  if (!viaQrToken && !user) {
    return NextResponse.json(
      { error: "Sign in on your mobile device to pair with this scanning session." },
      { status: 401 }
    );
  }

  const { data: session, error } = await supabase
    .from("scan_sessions")
    .select(
      "id, business_id, name, status, total_items, processed_items, needs_review_items, created_at, updated_at"
    )
    .eq("qr_token", token)
    .maybeSingle();

  if (error || !session) {
    return NextResponse.json(
      { error: "Scanning session not found or you do not have access." },
      { status: 404 }
    );
  }

  const readBlock = getSessionReadBlock(session);
  if (readBlock) {
    return NextResponse.json({ error: readBlock.message }, { status: readBlock.status });
  }

  // Return recent scan items with live recognition status + any pending finish prompt
  const { data: recentItems } = await supabase
    .from("scan_items")
    .select(
      "id, status, confidence_score, review_reason, finish_override, vision_raw, created_at, card_catalog:matched_catalog_id(card_name, set_name, card_number, rarity, finish)"
    )
    .eq("session_id", session.id)
    .order("created_at", { ascending: false })
    .limit(15);

  let pendingFinishItem: {
    id: string;
    cardName: string;
    availableFinishes: string[];
  } | null = null;

  const recentSummaries: Array<{
    id: string;
    status: string;
    cardName: string | null;
    setName: string | null;
    cardNumber: string | null;
    rarity: string | null;
    finish: string | null;
    confidenceScore: number | null;
    verificationTier: string | null;
    reviewReason: string | null;
    createdAt: string;
  }> = [];

  for (const row of recentItems ?? []) {
    const vr =
      row.vision_raw && typeof row.vision_raw === "object"
        ? (row.vision_raw as Record<string, unknown>)
        : null;
    const fd =
      vr?.foilDetection && typeof vr.foilDetection === "object"
        ? (vr.foilDetection as Record<string, unknown>)
        : null;
    const catObj = row.card_catalog as {
      card_name?: string;
      set_name?: string;
      card_number?: string;
      rarity?: string;
      finish?: string;
    } | null;

    if (!pendingFinishItem && !row.finish_override && fd?.requires_multi_angle_hint === true) {
      pendingFinishItem = {
        id: row.id,
        cardName:
          catObj?.card_name ||
          (typeof vr?.cardName === "string" ? vr.cardName : "Scanned Card"),
        availableFinishes: Array.isArray(fd.available_finishes)
          ? (fd.available_finishes as string[])
          : ["normal", "holofoil", "reverseHolofoil"],
      };
    }

    recentSummaries.push({
      id: row.id,
      status: row.status,
      cardName:
        catObj?.card_name ||
        (typeof vr?.cardName === "string" ? vr.cardName : null),
      setName:
        catObj?.set_name ||
        (typeof vr?.setName === "string" ? vr.setName : null),
      cardNumber:
        catObj?.card_number ||
        (typeof vr?.cardNumber === "string" ? vr.cardNumber : null),
      rarity: catObj?.rarity ?? null,
      finish: row.finish_override ?? catObj?.finish ?? null,
      confidenceScore: row.confidence_score ?? null,
      verificationTier:
        typeof vr?.verificationTier === "string" ? vr.verificationTier : null,
      reviewReason: row.review_reason ?? null,
      createdAt: row.created_at,
    });
  }

  return NextResponse.json({
    session: {
      ...session,
      can_upload: session.status === "active" || session.status === "processing",
    },
    pendingFinishItem,
    recentItems: recentSummaries,
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const { supabase, user, viaQrToken } = await resolveMobileClient(token);
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  if (!viaQrToken && !user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { data: session } = await supabase
    .from("scan_sessions")
    .select("id, business_id, status, created_at, updated_at")
    .eq("qr_token", token)
    .maybeSingle();

  if (!session) {
    return NextResponse.json({ error: "Invalid or unauthorized QR session." }, { status: 404 });
  }

  const sessionBlock = getSessionUploadBlock(session);
  if (sessionBlock) {
    return NextResponse.json(
      { error: sessionBlock.message },
      { status: sessionBlock.status }
    );
  }

  const rate = await enforceRateLimit(request, supabase, {
    scope: "scan_upload",
    businessId: String(session.business_id),
    userId: user?.id ?? null,
    bucketSuffix:
      user?.id ??
      `qr:${createHash("sha256").update(token).digest("hex").slice(0, 16)}`,
  });
  if (rate.blocked) return rate.blocked;
  const requestId = rate.requestId;

  const formData = await request.formData();
  const frontFile = formData.get("front");
  const backFile = formData.get("back");
  const gameHintRaw = formData.get("gameHint")
    ? String(formData.get("gameHint")).trim().toLowerCase()
    : null;
  const clientScanId = formData.get("clientScanId")
    ? String(formData.get("clientScanId")).trim().slice(0, 80)
    : null;
  const captureMethod = formData.get("captureMethod")
    ? String(formData.get("captureMethod")).trim().slice(0, 40)
    : null;
  const captureDimensions = formData.get("captureDimensions")
    ? String(formData.get("captureDimensions")).trim().slice(0, 40)
    : null;

  if (!(frontFile instanceof File) || frontFile.size === 0) {
    return NextResponse.json({ error: "Card photo is required." }, { status: 400 });
  }
  if (frontFile.size > MAX_SCAN_UPLOAD_BYTES) {
    return NextResponse.json({ error: "Image exceeds 15 MB limit." }, { status: 400 });
  }

  const frontMime = frontFile.type || "image/jpeg";
  if (!ALLOWED_SCAN_UPLOAD_MIME.has(frontMime)) {
    return NextResponse.json(
      { error: `Unsupported image type: ${frontMime}` },
      { status: 400 }
    );
  }

  const frontBuffer = Buffer.from(await frontFile.arrayBuffer());
  const contentHash = createHash("sha256")
    .update(session.id)
    .update(frontBuffer)
    .digest("hex");

  const { data: existing } = await supabase
    .from("scan_items")
    .select("id, status, created_at, front_image_path, back_image_path")
    .eq("business_id", session.business_id)
    .eq("idempotency_key", contentHash)
    .maybeSingle();

  const shouldReprocess = shouldReprocessUpload(existing);

  if (existing && !shouldReprocess) {
    return NextResponse.json({
      duplicate: true,
      scanItemId: existing.id,
      status: existing.status,
      message:
        existing.status === "processing" || existing.status === "queued"
          ? "This image is already being processed."
          : "Duplicate image already processed in this session.",
    });
  }

  const quota = await consumeScanUsage(supabase, {
    businessId: String(session.business_id),
    userId: user?.id ?? null,
    sessionId: String(session.id),
    scanItemId: existing?.id ?? null,
    sourceType: "mobile_qr",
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
          businessId: String(session.business_id),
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

  const itemId = existing?.id ?? randomUUID();
  const retryTag = existing ? `${Date.now()}-${randomUUID().slice(0, 8)}` : null;
  const frontExt = scanUploadFileExtension(frontMime);
  const frontPath = `${session.business_id}/${session.id}/${itemId}${
    retryTag ? `-${retryTag}` : ""
  }-front.${frontExt}`;

  const { error: uploadErr } = await supabase.storage
    .from("card-scans")
    .upload(frontPath, frontBuffer, { contentType: frontMime, upsert: false });

  if (uploadErr) {
    return NextResponse.json(
      { error: `Storage upload failed: ${uploadErr.message}` },
      { status: 500 }
    );
  }

  let backPath: string | null = existing?.back_image_path ?? null;
  let backBuffer: Buffer | null = null;
  let backMime: string | null = null;

  if (backFile instanceof File && backFile.size > 0) {
    if (backFile.size > MAX_SCAN_UPLOAD_BYTES) {
      return NextResponse.json({ error: "Back image exceeds 15 MB limit." }, { status: 400 });
    }
    backMime = backFile.type || "image/jpeg";
    if (!ALLOWED_SCAN_UPLOAD_MIME.has(backMime)) {
      return NextResponse.json(
        { error: `Unsupported back image type: ${backMime}` },
        { status: 400 }
      );
    }
    backBuffer = Buffer.from(await backFile.arrayBuffer());
    const backExt = scanUploadFileExtension(backMime);
    backPath = `${session.business_id}/${session.id}/${itemId}${
      retryTag ? `-${retryTag}` : ""
    }-back.${backExt}`;
    const { error: backUploadErr } = await supabase.storage
      .from("card-scans")
      .upload(backPath, backBuffer, { contentType: backMime, upsert: false });
    if (backUploadErr) {
      return NextResponse.json(
        { error: `Back image upload failed: ${backUploadErr.message}` },
        { status: 500 }
      );
    }
  }

  const gameHint =
    gameHintRaw && SUPPORTED_GAME_SLUGS.has(gameHintRaw) ? gameHintRaw : null;

  if (existing) {
    const { error: updateErr } = await supabase
      .from("scan_items")
      .update({
        source_type: "mobile_qr",
        front_image_path: frontPath,
        back_image_path: backPath,
        status: "queued",
        game_hint: gameHint,
        error_message: null,
        review_reason: null,
        confidence_score: null,
      })
      .eq("id", itemId)
      .eq("business_id", session.business_id);

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }
  } else {
    const { error: insertErr } = await supabase.from("scan_items").insert({
      id: itemId,
      business_id: session.business_id,
      session_id: session.id,
      source_type: "mobile_qr",
      front_image_path: frontPath,
      back_image_path: backPath,
      status: "queued",
      game_hint: gameHint,
      idempotency_key: contentHash,
    });

    if (insertErr) {
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }
  }

  const preferences = getPreferencesForBusiness(
    user?.user_metadata,
    session.business_id
  );

  const job = await enqueueScanRecognitionJob(supabase, {
    businessId: session.business_id,
    payload: {
      scanItemId: itemId,
      sessionId: session.id,
      frontImagePath: frontPath,
      backImagePath: backPath,
      gameHint,
      languageHint:
        preferences.defaultLanguage === "auto"
          ? null
          : preferences.defaultLanguage,
      conditionMode: preferences.conditionMode,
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
      .eq("id", itemId)
      .eq("business_id", session.business_id);
    await recordBackgroundJobFailure(
      {
        event: "mobile_scan_enqueue_failed",
        businessId: String(session.business_id),
        message: "Could not queue recognition job.",
        service: "scanning",
        metadata: { scanItemId: itemId, requestId },
      },
      supabase
    );
    return NextResponse.json(
      {
        error: "Could not queue recognition job. Please retry.",
        scanItemId: itemId,
        requestId,
      },
      { status: 500 }
    );
  }

  await recomputeSessionCounters(supabase, session.id);

  logEvent("info", "mobile_scan_uploaded", {
    requestId,
    businessId: String(session.business_id),
    scanItemId: itemId,
    clientScanId,
    captureMethod,
    captureDimensions,
    uploadBytes: frontBuffer.length,
    mimeType: frontMime,
    reprocessed: Boolean(existing),
  });

  // Respond immediately with the upload acknowledgment, then process the queue
  // after the response has been sent.
  after(async () => {
    try {
      await processQueuedScanJobs(supabase, {
        businessId: session.business_id,
        limit: 4,
        concurrency: 1,
      });
    } catch (err) {
      await recordBackgroundJobFailure(
        {
          event: "mobile_scan_queue_processing_failed",
          businessId: String(session.business_id),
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
      reprocessed: Boolean(existing),
      requestId,
    },
    { status: 202, headers: rate.headers }
  );
}
