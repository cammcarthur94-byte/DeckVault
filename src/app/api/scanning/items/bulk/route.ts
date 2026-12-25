import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";
import { recomputeSessionCounters } from "@/lib/scanning/persist";
import { rememberKnownCard } from "@/lib/scanning/known-cards";
import {
  findExactInventoryVariantMatch,
  type MergeInventoryRecord,
} from "@/lib/inventory/merge";
import {
  isFinishUnconfirmed,
  resolveEffectiveFinish,
  resolveEffectiveLanguage,
} from "@/lib/scanning/finish";

const manualOverridesSchema = z.object({
  cardName: z.string().trim().max(180).nullable().optional(),
  gameSlug: z.string().trim().max(64).nullable().optional(),
  setName: z.string().trim().max(180).nullable().optional(),
  cardNumber: z.string().trim().max(64).nullable().optional(),
  rarity: z.string().trim().max(80).nullable().optional(),
  quantity: z.number().int().min(1).max(9999).nullable().optional(),
  acquisitionCost: z.number().min(0).max(999999).nullable().optional(),
});

const bulkEditSchema = z.object({
  itemIds: z.array(z.string().uuid()).min(1).max(1000),
  conditionOverride: z
    .enum([
      "near_mint",
      "lightly_played",
      "moderately_played",
      "heavily_played",
      "damaged",
    ])
    .nullable()
    .optional(),
  finishOverride: z.string().max(64).nullable().optional(),
  languageOverride: z.string().max(16).nullable().optional(),
  targetLocationId: z.string().uuid().nullable().optional(),
  manualOverrides: manualOverridesSchema.optional(),
});

const addToInventorySchema = z.object({
  itemIds: z.array(z.string().uuid()).min(1).max(1000),
  locationId: z.string().uuid().nullable().optional(),
  locationByGame: z.record(z.string(), z.string().uuid().nullable()).optional(),
});

function isMissingScanRpcError(message: string | undefined): boolean {
  const msg = (message || "").toLowerCase();
  return (
    msg.includes("could not find the function") ||
    msg.includes("does not exist") ||
    msg.includes("schema cache") ||
    msg.includes("is not stubbed")
  );
}

export async function PATCH(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = bulkEditSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid bulk edit payload" },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const rate = await enforceRateLimit(request, supabase, {
    scope: "bulk",
    businessId: tenant.activeBusiness.id,
    userId: tenant.user?.id ?? null,
  });
  if (rate.blocked) return rate.blocked;

  if (parsed.data.targetLocationId) {
    const { data: loc } = await supabase
      .from("inventory_locations")
      .select("id")
      .eq("id", parsed.data.targetLocationId)
      .eq("business_id", tenant.activeBusiness.id)
      .eq("is_archived", false)
      .maybeSingle();

    if (!loc) {
      return NextResponse.json(
        { error: "Selected inventory location was not found or is archived." },
        { status: 400 }
      );
    }
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.conditionOverride !== undefined) {
    updates.condition_override = parsed.data.conditionOverride;
  }
  if (parsed.data.finishOverride !== undefined) {
    updates.finish_override = parsed.data.finishOverride;
  }
  if (parsed.data.languageOverride !== undefined) {
    updates.language_override = parsed.data.languageOverride;
  }
  if (parsed.data.targetLocationId !== undefined) {
    updates.target_location_id = parsed.data.targetLocationId;
  }

  const hasManualOverrides =
    parsed.data.manualOverrides &&
    Object.values(parsed.data.manualOverrides).some((v) => v !== undefined);

  if (Object.keys(updates).length === 0 && !hasManualOverrides) {
    return NextResponse.json(
      { error: "No fields provided to update." },
      { status: 400 }
    );
  }

  if (Object.keys(updates).length > 0) {
    const { error } = await supabase
      .from("scan_items")
      .update(updates)
      .eq("business_id", tenant.activeBusiness.id)
      .in("id", parsed.data.itemIds);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
  }

  if (hasManualOverrides && parsed.data.manualOverrides) {
    const { data: existingRows, error: fetchErr } = await supabase
      .from("scan_items")
      .select("id, status, game_hint, vision_raw")
      .eq("business_id", tenant.activeBusiness.id)
      .in("id", parsed.data.itemIds);

    if (fetchErr) {
      return NextResponse.json({ error: fetchErr.message }, { status: 500 });
    }

    for (const row of existingRows ?? []) {
      const existingVision =
        row.vision_raw && typeof row.vision_raw === "object"
          ? (row.vision_raw as Record<string, unknown>)
          : {};
      const existingManual =
        existingVision.manualOverrides &&
        typeof existingVision.manualOverrides === "object"
          ? (existingVision.manualOverrides as Record<string, unknown>)
          : {};

      const mergedManual: Record<string, unknown> = { ...existingManual };
      for (const [k, v] of Object.entries(parsed.data.manualOverrides)) {
        if (v === undefined) continue;
        if (v === null || v === "") {
          delete mergedManual[k];
        } else {
          mergedManual[k] = v;
        }
      }

      const nextVision = {
        ...existingVision,
        manualOverrides: mergedManual,
      };

      await supabase
        .from("scan_items")
        .update({ vision_raw: nextVision })
        .eq("id", row.id)
        .eq("business_id", tenant.activeBusiness.id);

      const patchManual = parsed.data.manualOverrides;
      const identityTouched = [
        "cardName",
        "gameSlug",
        "setName",
        "cardNumber",
        "rarity",
      ].some((key) => {
        const value = patchManual[key as keyof typeof patchManual];
        return typeof value === "string" && value.trim().length > 0;
      });
      if (row.status === "needs_review" && identityTouched) {
        const text = (value: unknown) =>
          typeof value === "string" && value.trim() ? value.trim() : null;
        await rememberKnownCard(supabase, {
          gameSlug:
            text(mergedManual.gameSlug) ||
            text(existingVision.gameSlug) ||
            text(row.game_hint),
          cardName: text(mergedManual.cardName) || text(existingVision.cardName),
          cardNumber:
            text(mergedManual.cardNumber) || text(existingVision.cardNumber),
          setName: text(mergedManual.setName) || text(existingVision.setName),
          rarity:
            text(mergedManual.rarity) || text(existingVision.raritySymbol),
        });
      }
    }
  }

  return NextResponse.json({ updatedCount: parsed.data.itemIds.length });
}

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = addToInventorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Select at least one verified scan item." },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const rate = await enforceRateLimit(request, supabase, {
    scope: "bulk",
    businessId: tenant.activeBusiness.id,
    userId: tenant.user.id,
  });
  if (rate.blocked) return rate.blocked;

  const requestedLocationId = parsed.data.locationId ?? null;
  const locationByGame = parsed.data.locationByGame ?? null;
  const locIdsToValidate = Array.from(
    new Set(
      [
        requestedLocationId,
        ...(locationByGame ? Object.values(locationByGame) : []),
      ].filter((id): id is string => Boolean(id))
    )
  );
  if (locIdsToValidate.length > 0) {
    const { data: validLocs } = await supabase
      .from("inventory_locations")
      .select("id")
      .eq("business_id", tenant.activeBusiness.id)
      .eq("is_archived", false)
      .in("id", locIdsToValidate);
    if ((validLocs ?? []).length !== locIdsToValidate.length) {
      return NextResponse.json(
        { error: "One or more selected inventory locations were not found or are archived." },
        { status: 400 }
      );
    }
  }

  const uniqueItemIds = Array.from(new Set(parsed.data.itemIds));

  const { data: items, error: fetchErr } = await supabase
    .from("scan_items")
    .select("*, matched_card:card_catalog(*)")
    .eq("business_id", tenant.activeBusiness.id)
    .in("id", uniqueItemIds);

  if (fetchErr || !items) {
    return NextResponse.json(
      { error: fetchErr?.message || "Failed to load scan items." },
      { status: 500 }
    );
  }

  // Guard against duplicate imports even under retries or concurrent clicks
  const { data: existingMovements } = await supabase
    .from("inventory_movements")
    .select("reference_id")
    .eq("business_id", tenant.activeBusiness.id)
    .eq("reference_type", "scan_item")
    .in("reference_id", uniqueItemIds);

  const alreadyImportedIds = new Set(
    (existingMovements ?? [])
      .map((m) => m.reference_id)
      .filter((id): id is string => Boolean(id))
  );

  const succeeded: Array<{
    id: string;
    inventoryItemId?: string | null;
    cardName: string;
    sku: string;
    quantity: number;
  }> = [];
  const failed: Array<{ id: string; cardName: string; reason: string }> = [];
  const skipped: Array<{ id: string; cardName: string; reason: string }> = [];

  const prefix = tenant.activeBusiness.sku_prefix || "DL";
  const touchedSessions = new Set<string>();

  for (const item of items) {
    const card = Array.isArray(item.matched_card)
      ? item.matched_card[0]
      : item.matched_card;

    const visionObj =
      item.vision_raw && typeof item.vision_raw === "object"
        ? (item.vision_raw as Record<string, unknown>)
        : {};
    const manual =
      visionObj.manualOverrides && typeof visionObj.manualOverrides === "object"
        ? (visionObj.manualOverrides as Record<string, unknown>)
        : {};

    const labelName =
      (typeof manual.cardName === "string" && manual.cardName) ||
      card?.card_name ||
      (typeof visionObj.cardName === "string" && visionObj.cardName) ||
      "Unidentified Card";

    if (item.status === "added_to_inventory" || alreadyImportedIds.has(item.id)) {
      if (item.status !== "added_to_inventory") {
        await supabase
          .from("scan_items")
          .update({ status: "added_to_inventory" })
          .eq("id", item.id)
          .eq("business_id", tenant.activeBusiness.id);
        touchedSessions.add(item.session_id);
      }
      skipped.push({
        id: item.id,
        cardName: labelName,
        reason: "Already in inventory",
      });
      continue;
    }

    if (item.status !== "matched" || !card) {
      skipped.push({
        id: item.id,
        cardName: labelName,
        reason:
          item.status === "failed"
            ? "Processing error — retry or review first"
            : "Requires verification before adding to inventory",
      });
      continue;
    }

    const rawCondition =
      item.condition_override ||
      (item.condition_estimate && item.condition_estimate !== "review_required"
        ? item.condition_estimate
        : "near_mint");
    const conditionMap: Record<string, string> = {
      near_mint: "near_mint",
      lightly_played: "lightly_played",
      moderately_played: "moderately_played",
      heavily_played: "heavily_played",
      damaged: "damaged",
      nm: "near_mint",
      lp: "lightly_played",
      mp: "moderately_played",
      hp: "heavily_played",
      dmg: "damaged",
    };
    const effectiveCondition =
      conditionMap[String(rawCondition).toLowerCase().trim()] ?? "near_mint";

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
    const gameSpecificLocation =
      locationByGame && effectiveGameSlug
        ? locationByGame[effectiveGameSlug] ?? null
        : null;
    const effectiveLocationId =
      gameSpecificLocation ?? requestedLocationId ?? item.target_location_id ?? null;

    const finishUnconfirmed = isFinishUnconfirmed(item);
    const effectiveFinish = resolveEffectiveFinish(item, card);
    const cardLanguageSource =
      card.language_source ??
      (visionObj.catalogLanguageSource === "provider_verified" ||
      visionObj.catalogLanguageSource === "provider_default" ||
      visionObj.catalogLanguageSource === "unknown"
        ? visionObj.catalogLanguageSource
        : undefined);
    const languageResolution = resolveEffectiveLanguage(item, {
      language: card.language,
      language_source: cardLanguageSource,
    });
    if (languageResolution.needsReview && languageResolution.conflict) {
      const conflictMessage = `Language conflict: vision detected ${languageResolution.conflict.vision.toUpperCase()} but catalog language is ${languageResolution.conflict.catalog.toUpperCase()}. Confirm the card language.`;
      await supabase
        .from("scan_items")
        .update({ status: "needs_review", review_reason: conflictMessage })
        .eq("id", item.id)
        .eq("business_id", tenant.activeBusiness.id);
      touchedSessions.add(item.session_id);
      skipped.push({
        id: item.id,
        cardName: labelName,
        reason: conflictMessage,
      });
      continue;
    }
    const effectiveLanguage = languageResolution.language;
    const effectiveCurrency =
      item.currency || tenant.activeBusiness.base_currency || "USD";

    // Repeated scans: reuse an existing canonical inventory item only when the
    // verified card identity, condition, finish, language and printing match
    // exactly. Never auto-publish or alter marketplace listing relationships.
    const mergeCandidate: MergeInventoryRecord = {
      id: "__scan_candidate__",
      sku: "",
      card_name: effectiveCardName,
      game_slug: effectiveGameSlug,
      card_catalog_id: card.id,
      set_code: (card as { set_code?: string | null }).set_code ?? null,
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
      .eq("business_id", tenant.activeBusiness.id)
      .eq("card_catalog_id", card.id)
      .is("archived_at", null)
      .is("merged_into_item_id", null)
      .limit(25);
    const matchedExisting = findExactInventoryVariantMatch(
      ((existingCandidates ?? []) as Array<Record<string, unknown>>).map(
        (row) => ({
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
        })
      ),
      mergeCandidate
    );

    const skuToken = randomBytes(3).toString("hex").toUpperCase();
    const gameCode = String(effectiveGameSlug || "TCG")
      .slice(0, 3)
      .toUpperCase();
    const sku = `${prefix}-${gameCode}-${skuToken}`;
    const scanNotes = matchedExisting
      ? `Added from scan session ${item.session_id} (matched existing inventory item ${matchedExisting.sku})`
      : finishUnconfirmed
        ? `Added from scan session ${item.session_id} (Finish needs confirmation — exact variant pricing paused)`
        : `Added from scan session ${item.session_id}`;

    // Atomic, idempotent database path. The scan item row is locked and only one
    // concurrent request can change stock or write the scan movement.
    const rpcResult = await supabase.rpc("add_scan_item_to_inventory", {
      p_business_id: tenant.activeBusiness.id,
      p_user_id: tenant.user.id,
      p_scan_item_id: item.id,
      p_existing_inventory_item_id: matchedExisting?.id ?? null,
      p_new_item: matchedExisting
        ? null
        : {
            sku,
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
        return NextResponse.json(
          {
            error:
              "Inventory migration 0013 is required before scan items can be added to inventory. Apply migration 0013 and retry. No inventory changes were made.",
            code: "INVENTORY_MIGRATION_REQUIRED",
            addedCount: 0,
            skippedCount: skipped.length,
            failedCount: 1,
            succeeded,
            failed: [
              {
                id: item.id,
                cardName: effectiveCardName,
                reason:
                  "Database function add_scan_item_to_inventory is unavailable. The scan item was preserved for retry.",
              },
            ],
            skipped,
          },
          { status: 503 }
        );
      }
      failed.push({
        id: item.id,
        cardName: effectiveCardName,
        reason:
          rpcResult.error.message ||
          "Failed to add scan item to inventory. No inventory changes were made. Retry.",
      });
      continue;
    }

    const rpcData =
      rpcResult.data && typeof rpcResult.data === "object"
        ? (rpcResult.data as Record<string, unknown>)
        : null;
    if (!rpcData) {
      failed.push({
        id: item.id,
        cardName: effectiveCardName,
        reason:
          "Inventory update returned no result. No inventory changes were made. Retry.",
      });
      continue;
    }

    const rpcStatus = String(rpcData.status || "failed");
    if (rpcStatus === "added") {
      succeeded.push({
        id: item.id,
        inventoryItemId:
          typeof rpcData.inventory_item_id === "string"
            ? rpcData.inventory_item_id
            : matchedExisting?.id ?? null,
        cardName: effectiveCardName,
        sku: String(rpcData.sku || matchedExisting?.sku || sku),
        quantity: Number(rpcData.quantity ?? effectiveQuantity) || effectiveQuantity,
      });
      touchedSessions.add(item.session_id);
    } else if (rpcStatus === "already_added") {
      skipped.push({
        id: item.id,
        cardName: effectiveCardName,
        reason: "Already in inventory",
      });
      touchedSessions.add(item.session_id);
    } else {
      failed.push({
        id: item.id,
        cardName: effectiveCardName,
        reason:
          String(rpcData.error || "") ||
          (rpcStatus === "forbidden"
            ? "Forbidden"
            : "Failed to add scan item to inventory. Retry."),
      });
    }
  }

  if (succeeded.length === 0 && failed.length === 0) {
    return NextResponse.json(
      {
        error:
          "No eligible verified cards to add. Confirm uncertain matches or select cards not already in inventory.",
        addedCount: 0,
        skippedCount: skipped.length,
        failedCount: 0,
        succeeded,
        failed,
        skipped,
      },
      { status: 400 }
    );
  }

  for (const sessionId of touchedSessions) {
    await recomputeSessionCounters(supabase, sessionId);
  }

  revalidatePath("/inventory");
  revalidatePath("/dashboard");

  return NextResponse.json({
    addedCount: succeeded.length,
    skippedCount: skipped.length,
    failedCount: failed.length,
    succeeded,
    failed,
    skipped,
  });
}
