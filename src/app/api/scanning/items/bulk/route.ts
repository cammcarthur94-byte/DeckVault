import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { recomputeSessionCounters } from "@/lib/scanning/persist";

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
      .select("id, vision_raw")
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

    const skuToken = randomBytes(3).toString("hex").toUpperCase();
    const gameCode = String(effectiveGameSlug || "TCG")
      .slice(0, 3)
      .toUpperCase();
    const sku = `${prefix}-${gameCode}-${skuToken}`;

    const foilDet =
      visionObj.foilDetection && typeof visionObj.foilDetection === "object"
        ? (visionObj.foilDetection as Record<string, unknown>)
        : null;
    const finishUnconfirmed =
      !item.finish_override &&
      (foilDet?.verification_status === "needs_review" ||
        foilDet?.verification_status === "unknown" ||
        foilDet?.verification_status === "likely");

    const { data: invItem, error: invErr } = await supabase
      .from("inventory_items")
      .insert({
        business_id: tenant.activeBusiness.id,
        sku,
        card_catalog_id: card.id,
        card_name: effectiveCardName,
        game_slug: effectiveGameSlug,
        set_name: effectiveSetName,
        card_number: effectiveCardNumber,
        printing: card.printing,
        language: item.language_override || card.language || "en",
        rarity: effectiveRarity,
        finish: item.finish_override || (finishUnconfirmed ? "unknown" : card.finish),
        condition: effectiveCondition,
        quantity: effectiveQuantity,
        reserved_quantity: 0,
        acquisition_cost: effectiveAcquisitionCost,
        estimated_market_value: finishUnconfirmed
          ? null
          : item.market_price_snapshot,
        currency: item.currency || tenant.activeBusiness.base_currency || "USD",
        location_id: effectiveLocationId,
        listing_status: "unlisted",
        image_url: card.image_url ?? null,
      })
      .select("id")
      .single();

    if (invErr || !invItem) {
      failed.push({
        id: item.id,
        cardName: effectiveCardName,
        reason: invErr?.message || "Failed to create inventory record",
      });
      continue;
    }

    await supabase.from("inventory_movements").insert({
      business_id: tenant.activeBusiness.id,
      inventory_item_id: invItem.id,
      to_location_id: effectiveLocationId,
      quantity_delta: effectiveQuantity,
      movement_type: "scan_in",
      reference_type: "scan_item",
      reference_id: item.id,
      notes: finishUnconfirmed
        ? `Added from scan session ${item.session_id} (Finish needs confirmation — exact variant pricing paused)`
        : `Added from scan session ${item.session_id}`,
      performed_by: tenant.user.id,
    });

    await supabase
      .from("scan_items")
      .update({
        status: "added_to_inventory",
        ...(effectiveLocationId ? { target_location_id: effectiveLocationId } : {}),
      })
      .eq("id", item.id)
      .eq("business_id", tenant.activeBusiness.id);

    succeeded.push({
      id: item.id,
      cardName: effectiveCardName,
      sku,
      quantity: effectiveQuantity,
    });
    touchedSessions.add(item.session_id);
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
