import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { recomputeSessionCounters } from "@/lib/scanning/persist";
import {
  findExactInventoryVariantMatch,
  type MergeInventoryRecord,
} from "@/lib/inventory/merge";
import { normalizeCondition } from "@/lib/inventory/attributes";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";
import {
  classifyMobileScanItemForSave,
  getMobileSessionMutationBlock,
} from "@/lib/scanning/mobile-safety";
import {
  buildSessionVariantKey,
  isFinishUnconfirmed,
  resolveEffectiveFinish,
  resolveEffectiveLanguage,
} from "@/lib/scanning/finish";
import {
  detectDevicePlatform,
  recordScanTelemetry,
} from "@/lib/scanning/telemetry";

export const maxDuration = 60;

const saveSchema = z.object({
  scanItemIds: z.array(z.string().uuid()).min(1).max(25).optional(),
  allowDuplicateInSession: z.boolean().optional(),
  discardScanItemIds: z.array(z.string().uuid()).min(1).max(25).optional(),
  undoScanItemId: z.string().uuid().optional(),
});

const INVENTORY_CONDITIONS = new Set([
  "near_mint",
  "lightly_played",
  "moderately_played",
  "heavily_played",
  "damaged",
]);

interface MatchedCard {
  id: string;
  card_name: string;
  game_slug: string;
  set_code?: string | null;
  set_name: string | null;
  card_number: string | null;
  rarity: string | null;
  finish: string | null;
  printing?: string | null;
  language?: string | null;
  language_source?: "provider_verified" | "provider_default" | "unknown" | null;
  image_url?: string | null;
}

function firstRel<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

function makeScanSku(prefix: string, gameSlug: string): string {
  const token = randomBytes(3).toString("hex").toUpperCase();
  const gameCode = String(gameSlug || "TCG").slice(0, 3).toUpperCase();
  return `${prefix}-${gameCode}-${token}`;
}

async function resolveMobileClient(token: string) {
  if (token.trim().length >= 32) {
    const admin = createSupabaseAdminClient();
    if (admin) return { supabase: admin, user: null, viaQrToken: true as const };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { supabase: null, user: null, viaQrToken: false as const };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user, viaQrToken: false as const };
}

function isMissingScanRpcError(message: string | undefined): boolean {
  const msg = (message || "").toLowerCase();
  return (
    msg.includes("could not find the function") ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  );
}

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const saveStartedAt = performance.now();
  const devicePlatform = detectDevicePlatform(request.headers.get("user-agent"));
  const { token } = await context.params;
  const { supabase, user, viaQrToken } = await resolveMobileClient(token);
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!viaQrToken && !user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = saveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Provide at least one scan item to save." },
      { status: 400 }
    );
  }
  if (
    !parsed.data.scanItemIds &&
    !parsed.data.discardScanItemIds &&
    !parsed.data.undoScanItemId
  ) {
    return NextResponse.json(
      { error: "Provide at least one scan item to save or discard." },
      { status: 400 }
    );
  }

  const { data: session } = await supabase
    .from("scan_sessions")
    .select("id, business_id, status, created_at, updated_at, created_by")
    .eq("qr_token", token)
    .maybeSingle();

  if (!session) {
    return NextResponse.json(
      { error: "Invalid or unauthorized QR session." },
      { status: 404 }
    );
  }

  const sessionBlock = getMobileSessionMutationBlock(session);
  if (sessionBlock) {
    void recordScanTelemetry(supabase, {
      sessionId: session.id,
      stage: "inventory_save",
      outcome: session.status === "completed" ? "skipped" : "error",
      durationMs: performance.now() - saveStartedAt,
      detectedGame: null,
      devicePlatform,
      errorCode:
        session.status === "completed" ? "session_completed" : "session_blocked",
      meta: { sessionStatus: session.status ?? "unknown", itemCount: 0 },
    });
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
      `qr-save:${session.id}`,
  });
  if (rate.blocked) return rate.blocked;

  if (parsed.data.undoScanItemId) {
    const rpcResult = await supabase.rpc("undo_scan_item_inventory_add", {
      p_business_id: session.business_id,
      p_scan_item_id: parsed.data.undoScanItemId,
    });
    if (rpcResult.error) {
      if (isMissingScanRpcError(rpcResult.error.message)) {
        return NextResponse.json(
          {
            error:
              "Undo requires the latest database migration. No inventory changes were made.",
            code: "INVENTORY_MIGRATION_REQUIRED",
          },
          { status: 503, headers: rate.headers }
        );
      }
      return NextResponse.json(
        { error: rpcResult.error.message || "Could not undo this scan save." },
        { status: 500, headers: rate.headers }
      );
    }
    const rpcData =
      rpcResult.data && typeof rpcResult.data === "object"
        ? (rpcResult.data as Record<string, unknown>)
        : null;
    const rpcStatus = String(rpcData?.status || "failed");
    if (rpcStatus !== "undone") {
      const statusCode =
        rpcStatus === "forbidden" ? 403 : rpcStatus === "not_found" ? 404 : 409;
      return NextResponse.json(
        {
          error:
            String(rpcData?.error || "") ||
            "Could not undo this scan save.",
          code: "UNDO_FAILED",
        },
        { status: statusCode, headers: rate.headers }
      );
    }
    await recomputeSessionCounters(supabase, session.id);
    revalidatePath("/inventory");
    revalidatePath("/dashboard");
    return NextResponse.json(
      {
        undo: {
          scanItemId: parsed.data.undoScanItemId,
          status: "undone",
          inventoryItemId:
            typeof rpcData?.inventory_item_id === "string"
              ? rpcData.inventory_item_id
              : null,
          quantity:
            typeof rpcData?.quantity === "number" ? rpcData.quantity : null,
        },
      },
      { headers: rate.headers }
    );
  }

  if (parsed.data.discardScanItemIds) {
    const discardIds = Array.from(new Set(parsed.data.discardScanItemIds));
    const { data: discardedRows, error: discardErr } = await supabase
      .from("scan_items")
      .update({
        status: "needs_review",
        review_reason: "Duplicate capture discarded during mobile scan.",
      })
      .eq("business_id", session.business_id)
      .eq("session_id", session.id)
      .in("id", discardIds)
      .eq("status", "matched")
      .select("id");
    if (discardErr) {
      return NextResponse.json(
        { error: discardErr.message || "Could not discard the duplicate scan." },
        { status: 500, headers: rate.headers }
      );
    }
    await recomputeSessionCounters(supabase, session.id);
    return NextResponse.json(
      {
        discarded: Array.isArray(discardedRows) ? discardedRows.length : 0,
        discardedIds: Array.isArray(discardedRows)
          ? discardedRows.map((row) => row.id)
          : [],
      },
      { headers: rate.headers }
    );
  }

  const uniqueIds = Array.from(new Set(parsed.data.scanItemIds ?? []));

  const [{ data: business }, { data: items, error: fetchErr }] = await Promise.all([
    supabase
      .from("businesses")
      .select("id, base_currency, sku_prefix")
      .eq("id", session.business_id)
      .maybeSingle(),
    supabase
      .from("scan_items")
      .select("*, matched_card:card_catalog(*)")
      .eq("business_id", session.business_id)
      .eq("session_id", session.id)
      .in("id", uniqueIds),
  ]);

  if (fetchErr || !items) {
    void recordScanTelemetry(supabase, {
      sessionId: session.id,
      stage: "inventory_save",
      outcome: "error",
      durationMs: performance.now() - saveStartedAt,
      detectedGame: null,
      devicePlatform,
      errorCode: "LOAD_SCAN_ITEMS_FAILED",
      meta: { itemCount: uniqueIds.length },
    });
    return NextResponse.json(
      { error: fetchErr?.message || "Failed to load scan items." },
      { status: 500 }
    );
  }

  const results: Array<{
    scanItemId: string;
    status:
      | "added"
      | "already_added"
      | "needs_review"
      | "duplicate_blocked"
      | "failed";
    inventoryItemId?: string | null;
    error?: string;
    variantKey?: string | null;
  }> = [];

  let duplicateBlock: {
    error: string;
    scanItemId: string;
    existingScanItemId: string | undefined;
    variantKey: string | null;
  } | null = null;

  const prefix = (business?.sku_prefix as string | null) || "DL";
  const baseCurrency = (business?.base_currency as string | null) || "USD";
  const itemsById = new Map(items.map((row) => [row.id, row]));

  // Session-level duplicate backstop: another scan item in this session that
  // already saved the same card/finish/language must be confirmed explicitly.
  const { data: addedRows } = await supabase
    .from("scan_items")
    .select(
      "id, matched_catalog_id, finish_override, language_override, vision_raw, matched_card:card_catalog(id, finish, language)"
    )
    .eq("business_id", session.business_id)
    .eq("session_id", session.id)
    .eq("status", "added_to_inventory");
  const savedSessionVariants = new Map<string, string>();
  for (const row of addedRows ?? []) {
    const rowCard = firstRel(
      row.matched_card as MatchedCard | MatchedCard[] | null
    );
    const rowVision =
      row.vision_raw && typeof row.vision_raw === "object"
        ? (row.vision_raw as Record<string, unknown>)
        : {};
    const rowLanguageSource =
      rowCard?.language_source ??
      (rowVision.catalogLanguageSource === "provider_verified" ||
      rowVision.catalogLanguageSource === "provider_default" ||
      rowVision.catalogLanguageSource === "unknown"
        ? rowVision.catalogLanguageSource
        : undefined);
    const key = buildSessionVariantKey(
      row,
      rowCard
        ? {
            id: rowCard.id,
            finish: rowCard.finish,
            language: rowCard.language,
            language_source: rowLanguageSource,
          }
        : {
            id: (row.matched_catalog_id as string | null) ?? null,
            finish: null,
            language: null,
          },
      (row.matched_catalog_id as string | null) ?? null
    );
    if (key) savedSessionVariants.set(key, String(row.id));
  }

  for (const id of uniqueIds) {
    const item = itemsById.get(id);
    if (!item) {
      results.push({
        scanItemId: id,
        status: "failed",
        error: "Scan item was not found in this session.",
      });
      continue;
    }

    const card = firstRel(
      item.matched_card as MatchedCard | MatchedCard[] | null
    );

    const visionObj =
      item.vision_raw && typeof item.vision_raw === "object"
        ? (item.vision_raw as Record<string, unknown>)
        : {};
    const classification = classifyMobileScanItemForSave({
      status: item.status,
      verificationTier:
        typeof visionObj.verificationTier === "string"
          ? visionObj.verificationTier
          : null,
      hasMatchedCard: Boolean(card),
    });

    if (classification.outcome === "already_added") {
      results.push({
        scanItemId: id,
        status: "already_added",
        inventoryItemId: (item.inventory_item_id as string | null) ?? null,
      });
      continue;
    }

    if (classification.outcome === "needs_review") {
      results.push({
        scanItemId: id,
        status: "needs_review",
        error:
          item.status === "needs_review" && item.review_reason
            ? item.review_reason
            : classification.reason,
      });
      continue;
    }
    if (!card) continue;

    const manual =
      visionObj.manualOverrides && typeof visionObj.manualOverrides === "object"
        ? (visionObj.manualOverrides as Record<string, unknown>)
        : {};

    const rawCondition =
      item.condition_override ||
      (item.condition_estimate && item.condition_estimate !== "review_required"
        ? item.condition_estimate
        : "near_mint");
    const normalizedCondition = normalizeCondition(rawCondition);
    const effectiveCondition = INVENTORY_CONDITIONS.has(normalizedCondition)
      ? normalizedCondition
      : "near_mint";

    const effectiveCardName =
      (typeof manual.cardName === "string" && manual.cardName.trim()) ||
      card.card_name;
    const effectiveGameSlug =
      (typeof manual.gameSlug === "string" && manual.gameSlug.trim()) ||
      card.game_slug;
    const effectiveSetName =
      (typeof manual.setName === "string" && manual.setName.trim()) ||
      card.set_name;
    const effectiveCardNumber =
      (typeof manual.cardNumber === "string" && manual.cardNumber.trim()) ||
      card.card_number;
    const effectiveRarity =
      (typeof manual.rarity === "string" && manual.rarity.trim()) ||
      card.rarity;
    const effectiveQuantity =
      typeof manual.quantity === "number" &&
      Number.isInteger(manual.quantity) &&
      manual.quantity >= 1
        ? manual.quantity
        : 1;
    const effectiveAcquisitionCost =
      typeof manual.acquisitionCost === "number" &&
      Number.isFinite(manual.acquisitionCost) &&
      manual.acquisitionCost >= 0
        ? manual.acquisitionCost
        : null;
    const effectiveLocationId =
      (item.target_location_id as string | null) ?? null;

    const finishUnconfirmed = isFinishUnconfirmed(item);
    const effectiveFinish = resolveEffectiveFinish(item, card);
    const cardLanguageSource =
      card.language_source ??
      (visionObj.catalogLanguageSource === "provider_verified" ||
      visionObj.catalogLanguageSource === "provider_default" ||
      visionObj.catalogLanguageSource === "unknown"
        ? visionObj.catalogLanguageSource
        : undefined);
    const cardForLanguage = {
      id: card.id,
      finish: card.finish,
      language: card.language,
      language_source: cardLanguageSource,
    };
    const languageResolution = resolveEffectiveLanguage(item, cardForLanguage);
    const effectiveLanguage = languageResolution.language;
    const variantKey = buildSessionVariantKey(
      item,
      cardForLanguage,
      card.id
    );
    if (languageResolution.needsReview && languageResolution.conflict) {
      const conflictMessage = `Language conflict: vision detected ${languageResolution.conflict.vision.toUpperCase()} but catalog language is ${languageResolution.conflict.catalog.toUpperCase()}. Confirm the card language.`;
      await supabase
        .from("scan_items")
        .update({ status: "needs_review", review_reason: conflictMessage })
        .eq("id", id)
        .eq("business_id", session.business_id);
      results.push({
        scanItemId: id,
        status: "needs_review",
        error: conflictMessage,
        variantKey,
      });
      continue;
    }
    const effectiveCurrency =
      (item.currency as string | null) || baseCurrency;

    if (
      parsed.data.allowDuplicateInSession !== true &&
      variantKey &&
      savedSessionVariants.has(variantKey) &&
      savedSessionVariants.get(variantKey) !== item.id
    ) {
      void recordScanTelemetry(supabase, {
        sessionId: session.id,
        scanItemId: id,
        stage: "inventory_save",
        outcome: "skipped",
        durationMs: performance.now() - saveStartedAt,
        detectedGame: effectiveGameSlug,
        devicePlatform,
        errorCode: "DUPLICATE_IN_SESSION",
        meta: { itemCount: uniqueIds.length, variantKey },
      });
      duplicateBlock = {
        error: "Already scanned this card in this session.",
        scanItemId: id,
        existingScanItemId: savedSessionVariants.get(variantKey),
        variantKey,
      };
      results.push({
        scanItemId: id,
        status: "duplicate_blocked",
        error: "Already scanned this card in this session.",
        variantKey,
      });
      break;
    }

    // Reuse an existing canonical inventory item only on an exact variant match,
    // so rapid or repeated mobile scans never create duplicate stock rows.
    const mergeCandidate: MergeInventoryRecord = {
      id: "__scan_candidate__",
      sku: "",
      card_name: effectiveCardName,
      game_slug: effectiveGameSlug,
      card_catalog_id: card.id,
      set_code: card.set_code ?? null,
      set_name: effectiveSetName,
      card_number: effectiveCardNumber,
      rarity: effectiveRarity,
      finish: effectiveFinish,
      printing: card.printing ?? null,
      edition: null,
      language: effectiveLanguage,
      condition: effectiveCondition,
      grading_status: null,
      grading_company: null,
      grade_value: null,
      currency: effectiveCurrency,
      quantity: effectiveQuantity,
      reserved_quantity: 0,
    };
    const { data: existingCandidates } = await supabase
      .from("inventory_items")
      .select(
        "id, sku, card_name, game_slug, card_catalog_id, set_code, set_name, card_number, rarity, finish, printing, edition, language, condition, grading_status, grading_company, grade_value, currency, quantity, reserved_quantity, archived_at, merged_into_item_id"
      )
      .eq("business_id", session.business_id)
      .eq("card_catalog_id", card.id)
      .is("archived_at", null)
      .is("merged_into_item_id", null)
      .limit(25);
    const matchedExisting = findExactInventoryVariantMatch(
      ((existingCandidates ?? []) as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        sku: String(row.sku ?? ""),
        card_name: String(row.card_name ?? ""),
        game_slug: String(row.game_slug ?? ""),
        card_catalog_id: (row.card_catalog_id as string | null) ?? null,
        set_code: (row.set_code as string | null) ?? null,
        set_name: (row.set_name as string | null) ?? null,
        card_number: (row.card_number as string | null) ?? null,
        rarity: (row.rarity as string | null) ?? null,
        finish: (row.finish as string | null) ?? null,
        printing: (row.printing as string | null) ?? null,
        edition: (row.edition as string | null) ?? null,
        language: (row.language as string | null) ?? null,
        condition: (row.condition as string | null) ?? null,
        grading_status: (row.grading_status as string | null) ?? null,
        grading_company: (row.grading_company as string | null) ?? null,
        grade_value: (row.grade_value as string | null) ?? null,
        currency: (row.currency as string | null) ?? null,
        quantity: Number(row.quantity ?? 0),
        reserved_quantity: Number(row.reserved_quantity ?? 0),
      })),
      mergeCandidate
    );

    const scanNotes = matchedExisting
      ? `Added from mobile scan session ${session.id} (matched existing inventory item ${matchedExisting.sku})`
      : finishUnconfirmed
        ? `Added from mobile scan session ${session.id} (Finish needs confirmation — exact variant pricing paused)`
        : `Added from mobile scan session ${session.id}`;

    const rpcResult = await supabase.rpc("add_scan_item_to_inventory_guarded", {
      p_business_id: session.business_id,
      p_user_id:
        (session.created_by as string | null | undefined) ?? null,
      p_scan_item_id: item.id,
      p_variant_key: variantKey ?? null,
      p_allow_duplicate: parsed.data.allowDuplicateInSession === true,
      p_existing_inventory_item_id: matchedExisting?.id ?? null,
      p_new_item: matchedExisting
        ? null
        : {
            sku: makeScanSku(prefix, effectiveGameSlug),
            card_catalog_id: card.id,
            card_name: effectiveCardName,
            game_slug: effectiveGameSlug,
            set_name: effectiveSetName,
            card_number: effectiveCardNumber,
            printing: card.printing ?? null,
            language: effectiveLanguage,
            rarity: effectiveRarity,
            finish: effectiveFinish,
            condition: effectiveCondition,
            acquisition_cost: effectiveAcquisitionCost,
            estimated_market_value: finishUnconfirmed
              ? null
              : item.market_price_snapshot,
            currency: effectiveCurrency,
            image_url: card.image_url ?? null,
          },
      p_quantity: effectiveQuantity,
      p_location_id: effectiveLocationId,
      p_notes: scanNotes,
    });

    if (rpcResult.error) {
      if (isMissingScanRpcError(rpcResult.error.message)) {
        void recordScanTelemetry(supabase, {
          sessionId: session.id,
          scanItemId: id,
          stage: "inventory_save",
          outcome: "error",
          durationMs: performance.now() - saveStartedAt,
          detectedGame: effectiveGameSlug,
          devicePlatform,
          errorCode: "INVENTORY_MIGRATION_REQUIRED",
          meta: { itemCount: uniqueIds.length },
        });
        return NextResponse.json(
          {
            error:
              "The inventory database update is required before cards can be saved. Apply the latest migration and retry. No inventory changes were made.",
            code: "INVENTORY_MIGRATION_REQUIRED",
            results,
          },
          { status: 503 }
        );
      }
      results.push({
        scanItemId: id,
        status: "failed",
        error:
          rpcResult.error.message ||
          "Failed to add card to inventory. No inventory changes were made.",
      });
      continue;
    }

    const rpcData =
      rpcResult.data && typeof rpcResult.data === "object"
        ? (rpcResult.data as Record<string, unknown>)
        : null;
    const rpcStatus = String(rpcData?.status || "failed");
    if (rpcStatus === "duplicate_blocked") {
      const blockedVariantKey =
        (typeof rpcData?.variant_key === "string"
          ? rpcData.variant_key
          : variantKey) ?? null;
      const existingScanItemId =
        typeof rpcData?.existing_scan_item_id === "string"
          ? rpcData.existing_scan_item_id
          : variantKey
            ? savedSessionVariants.get(variantKey)
            : undefined;
      duplicateBlock = {
        error: "Already scanned this card in this session.",
        scanItemId: id,
        existingScanItemId,
        variantKey: blockedVariantKey,
      };
      results.push({
        scanItemId: id,
        status: "duplicate_blocked",
        error: duplicateBlock.error,
        variantKey: blockedVariantKey,
      });
      void recordScanTelemetry(supabase, {
        sessionId: session.id,
        scanItemId: id,
        stage: "inventory_save",
        outcome: "skipped",
        durationMs: performance.now() - saveStartedAt,
        detectedGame: effectiveGameSlug,
        devicePlatform,
        errorCode: "DUPLICATE_IN_SESSION",
        meta: { itemCount: uniqueIds.length, variantKey: blockedVariantKey },
      });
      break;
    }
    if (rpcStatus === "added" || rpcStatus === "already_added") {
      if (rpcStatus === "added" && variantKey) {
        savedSessionVariants.set(variantKey, item.id as string);
      }
      results.push({
        scanItemId: id,
        status: rpcStatus === "added" ? "added" : "already_added",
        inventoryItemId:
          typeof rpcData?.inventory_item_id === "string"
            ? rpcData.inventory_item_id
            : matchedExisting?.id ?? null,
        variantKey,
      });
    } else {
      results.push({
        scanItemId: id,
        status: "failed",
        error:
          String(rpcData?.error || "") ||
          "Failed to add card to inventory. No inventory changes were made.",
      });
    }
  }

  await recomputeSessionCounters(supabase, session.id);
  revalidatePath("/inventory");
  revalidatePath("/dashboard");

  if (duplicateBlock) {
    return NextResponse.json(
      {
        ...duplicateBlock,
        code: "DUPLICATE_IN_SESSION",
        results,
      },
      { status: 409, headers: rate.headers }
    );
  }

  const addedCount = results.filter(
    (result) => result.status === "added" || result.status === "already_added"
  ).length;
  const failedCount = results.filter((result) => result.status === "failed").length;
  const allFailed = results.length > 0 && failedCount === results.length;
  void recordScanTelemetry(supabase, {
    sessionId: session.id,
    stage: "inventory_save",
    outcome: allFailed ? "error" : addedCount > 0 ? "ok" : "skipped",
    durationMs: performance.now() - saveStartedAt,
    detectedGame: null,
    devicePlatform,
    errorCode: allFailed ? "SAVE_FAILED" : null,
    meta: {
      itemCount: uniqueIds.length,
      addedCount,
      failedCount,
      needsReviewCount: results.filter((r) => r.status === "needs_review").length,
    },
  });

  return NextResponse.json({ results }, { headers: rate.headers });
}

