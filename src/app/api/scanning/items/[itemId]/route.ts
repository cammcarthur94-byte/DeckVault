import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  persistRecognitionResult,
  recomputeSessionCounters,
  upsertCatalogCard,
} from "@/lib/scanning/persist";
import { runHybridRecognitionPipeline } from "@/lib/scanning/pipeline";
import { rememberKnownCard } from "@/lib/scanning/known-cards";
import type { CatalogCardResult } from "@/lib/scanning/types";
import { GAME_CONFIG_LIST } from "@/config/games";
import { marketPricePatch } from "@/lib/pricing/effective-price";

const catalogCardSchema = z.object({
  gameSlug: z.string().min(1),
  externalProvider: z.string().min(1),
  externalId: z.string().min(1),
  cardName: z.string().min(1),
  setName: z.string().min(1),
  setCode: z.string().nullable().optional(),
  setSymbolUrl: z.string().nullable().optional(),
  cardNumber: z.string().nullable().optional(),
  rarity: z.string().nullable().optional(),
  raritySymbol: z.string().nullable().optional(),
  language: z.string().default("en"),
  printing: z.string().nullable().optional(),
  finish: z.string().nullable().optional(),
  edition: z.string().nullable().optional(),
  imageUrl: z.string().nullable().optional(),
  marketValue: z.number().nullable().optional(),
  currency: z.string().nullable().optional(),
  priceSource: z.string().nullable().optional(),
  priceRetrievedAt: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const manualOverridesSchema = z
  .object({
    cardName: z.string().trim().max(180).nullable().optional(),
    gameSlug: z.string().trim().max(64).nullable().optional(),
    setName: z.string().trim().max(180).nullable().optional(),
    cardNumber: z.string().trim().max(64).nullable().optional(),
    rarity: z.string().trim().max(80).nullable().optional(),
    quantity: z.number().int().min(1).max(9999).nullable().optional(),
    acquisitionCost: z.number().min(0).max(999999).nullable().optional(),
  })
  .nullable();

const IDENTITY_OVERRIDE_KEYS = [
  "cardName",
  "gameSlug",
  "setName",
  "cardNumber",
  "rarity",
] as const;

/** Keeps quantity/cost overrides, but lets the selected catalog card win identity fields. */
function clearIdentityOverrides(
  vision: Record<string, unknown>
): Record<string, unknown> {
  const existing = vision.manualOverrides;
  if (!existing || typeof existing !== "object") return vision;
  const next = { ...(existing as Record<string, unknown>) };
  for (const key of IDENTITY_OVERRIDE_KEYS) delete next[key];
  const result = { ...vision };
  if (Object.keys(next).length > 0) result.manualOverrides = next;
  else delete result.manualOverrides;
  return result;
}

function gameDisplayName(slug: string | null | undefined): string | undefined {
  if (!slug) return undefined;
  return GAME_CONFIG_LIST.find((game) => game.slug === slug)?.displayName ?? slug;
}

function mergeConfirmedIdentification(
  vision: Record<string, unknown>,
  fields: {
    game?: string | null;
    name?: string | null;
    set?: string | null;
    cardNumber?: string | null;
    setCode?: string | null;
    rarity?: string | null;
    finish?: string | null;
  }
): Record<string, unknown> {
  const current = vision.cardIdentification;
  if (!current || typeof current !== "object") return vision;
  return {
    ...vision,
    cardIdentification: {
      ...(current as Record<string, unknown>),
      ...(fields.game !== undefined ? { game: fields.game } : {}),
      ...(fields.name !== undefined ? { name: fields.name } : {}),
      ...(fields.set !== undefined ? { set: fields.set } : {}),
      ...(fields.cardNumber !== undefined ? { card_number: fields.cardNumber } : {}),
      ...(fields.setCode !== undefined ? { set_code: fields.setCode } : {}),
      ...(fields.rarity !== undefined ? { rarity: fields.rarity } : {}),
      ...(fields.finish !== undefined ? { finish: fields.finish } : {}),
      needs_manual_review: false,
      review_reason: null,
    },
  };
}

const patchItemSchema = z.object({
  action: z.enum(["update", "retry"]).default("update"),
  matchedCatalogId: z.string().uuid().optional(),
  selectedCatalogCard: catalogCardSchema.optional(),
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
  gameHint: z.string().max(64).nullable().optional(),
  targetLocationId: z.string().uuid().nullable().optional(),
  manualOverrides: manualOverridesSchema.optional(),
  correctionReason: z.string().trim().max(240).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const { itemId } = await context.params;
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

  const { data: existingItem, error: fetchErr } = await supabase
    .from("scan_items")
    .select("*")
    .eq("id", itemId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (fetchErr || !existingItem) {
    return NextResponse.json({ error: "Scan item not found." }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid update payload", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  if (parsed.data.action === "retry") {
    const { data: frontBlob, error: dlErr } = await supabase.storage
      .from("card-scans")
      .download(existingItem.front_image_path);

    if (dlErr || !frontBlob) {
      return NextResponse.json(
        { error: "Could not download stored card image for retry." },
        { status: 500 }
      );
    }

    const frontBuffer = Buffer.from(await frontBlob.arrayBuffer());
    let backBuffer: Buffer | null = null;
    let backMime: string | null = null;
    if (existingItem.back_image_path) {
      const { data: backBlob } = await supabase.storage
        .from("card-scans")
        .download(existingItem.back_image_path);
      if (backBlob) {
        backBuffer = Buffer.from(await backBlob.arrayBuffer());
        backMime = backBlob.type || "image/jpeg";
      }
    }

    const decision = await runHybridRecognitionPipeline({
      frontImageBase64: frontBuffer.toString("base64"),
      frontMimeType: frontBlob.type || "image/jpeg",
      backImageBase64: backBuffer ? backBuffer.toString("base64") : null,
      backMimeType: backMime,
      gameHint: parsed.data.gameHint ?? existingItem.game_hint,
      supabase,
    });

    await persistRecognitionResult(supabase, {
      businessId: tenant.activeBusiness.id,
      sessionId: existingItem.session_id,
      scanItemId: itemId,
      decision,
    });

    return NextResponse.json({
      retried: true,
      status: decision.status,
      diagnosticReason: decision.diagnosticReason ?? null,
    });
  }

  const updates: Record<string, unknown> = {};
  let learnedCard: {
    gameSlug: string | null;
    cardName: string | null;
    cardNumber: string | null;
    setName: string | null;
    rarity: string | null;
  } | null = null;

  if (parsed.data.conditionOverride !== undefined) {
    updates.condition_override = parsed.data.conditionOverride;
  }
  if (parsed.data.finishOverride !== undefined) {
    updates.finish_override = parsed.data.finishOverride;
    if (parsed.data.finishOverride) {
      const existingVision =
        (updates.vision_raw as Record<string, unknown> | undefined) ??
        (existingItem.vision_raw && typeof existingItem.vision_raw === "object"
          ? (existingItem.vision_raw as Record<string, unknown>)
          : {});
      const prevFoil =
        existingVision.foilDetection &&
        typeof existingVision.foilDetection === "object"
          ? (existingVision.foilDetection as Record<string, unknown>)
          : {};
      updates.vision_raw = {
        ...existingVision,
        foilDetection: {
          ...prevFoil,
          catalog_finish_label: parsed.data.finishOverride,
          finish_confidence: 1,
          verification_status: "verified",
          status: "verified",
          requires_multi_angle_hint: false,
          finish_evidence: [
            ...(Array.isArray(prevFoil.finish_evidence)
              ? (prevFoil.finish_evidence as string[])
              : []),
            `Manually confirmed finish: ${parsed.data.finishOverride}`,
          ].slice(-4),
        },
      };

      // Phase 9: Unlock exact variant price for the confirmed finish from catalog metadata
      if (existingItem.matched_catalog_id) {
        const { data: catCard } = await supabase
          .from("card_catalog")
          .select("metadata")
          .eq("id", existingItem.matched_catalog_id)
          .maybeSingle();
        const meta =
          catCard?.metadata && typeof catCard.metadata === "object"
            ? (catCard.metadata as Record<string, unknown>)
            : null;
        const finishPrices =
          meta?.finishPrices && typeof meta.finishPrices === "object"
            ? (meta.finishPrices as Record<string, number | null>)
            : null;
        const exactPrice = finishPrices?.[parsed.data.finishOverride];
        if (typeof exactPrice === "number" && exactPrice > 0) {
          updates.market_price_snapshot = exactPrice;
          Object.assign(updates, marketPricePatch(exactPrice));
          const refRange = existingVision.referencePriceRange as
            | { currency?: string; source?: string | null }
            | undefined;
          if (refRange?.currency && !existingItem.currency) {
            updates.currency = refRange.currency;
          }
          if (refRange?.source && !existingItem.price_source) {
            updates.price_source = refRange.source;
          }
          updates.price_retrieved_at = new Date().toISOString();
        }
      }
    }
  }
  if (parsed.data.languageOverride !== undefined) {
    updates.language_override = parsed.data.languageOverride;
  }
  if (parsed.data.targetLocationId !== undefined) {
    updates.target_location_id = parsed.data.targetLocationId;
  }
  if (parsed.data.manualOverrides !== undefined) {
    const existingVision =
      existingItem.vision_raw && typeof existingItem.vision_raw === "object"
        ? (existingItem.vision_raw as Record<string, unknown>)
        : {};
    if (parsed.data.manualOverrides === null) {
      const nextVision = { ...existingVision };
      delete nextVision.manualOverrides;
      updates.vision_raw = nextVision;
    } else {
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
      updates.vision_raw = {
        ...existingVision,
        manualOverrides: mergedManual,
      };
    }
  }

  if (parsed.data.selectedCatalogCard) {
    const c = parsed.data.selectedCatalogCard;
    const card: CatalogCardResult = {
      gameSlug: c.gameSlug,
      externalProvider: c.externalProvider,
      externalId: c.externalId,
      cardName: c.cardName,
      setName: c.setName,
      setCode: c.setCode ?? null,
      setSymbolUrl: c.setSymbolUrl ?? null,
      cardNumber: c.cardNumber ?? null,
      rarity: c.rarity ?? null,
      raritySymbol: c.raritySymbol ?? null,
      language: c.language || "en",
      printing: c.printing ?? null,
      finish: c.finish ?? null,
      edition: c.edition ?? null,
      imageUrl: c.imageUrl ?? null,
      marketValue: c.marketValue ?? null,
      currency: c.currency ?? null,
      priceSource: c.priceSource ?? null,
      priceRetrievedAt: c.priceRetrievedAt ?? null,
      metadata: c.metadata ?? {},
    };
    const catalogId = await upsertCatalogCard(supabase, card);
    if (!catalogId) {
      return NextResponse.json(
        { error: "Failed to save catalog match." },
        { status: 500 }
      );
    }
    updates.matched_catalog_id = catalogId;
    updates.status = "matched";
    updates.finish_override = null;
    // Keep the original AI confidence separate from user confirmation.
    updates.review_reason = null;
    learnedCard = {
      gameSlug: card.gameSlug,
      cardName: card.cardName,
      cardNumber: card.cardNumber,
      setName: card.setName,
      rarity: card.rarity,
    };
    updates.market_price_snapshot = card.marketValue;
    updates.currency = card.currency;
    updates.price_source = card.priceSource;
    updates.price_retrieved_at =
      card.priceRetrievedAt ??
      (card.marketValue !== null ? new Date().toISOString() : null);
    Object.assign(
      updates,
      marketPricePatch(
        card.marketValue,
        card.priceRetrievedAt ?? (card.marketValue !== null ? new Date().toISOString() : undefined)
      )
    );

    // Phase 9: Record structured user correction with field-level diff & recognition evidence
    // (stored for validated benchmark creation only — never auto-retrains models).
    const existingVision =
      (updates.vision_raw as Record<string, unknown> | undefined) ??
      (existingItem.vision_raw && typeof existingItem.vision_raw === "object"
        ? (existingItem.vision_raw as Record<string, unknown>)
        : {});
    const prevCorrections = Array.isArray(existingVision.corrections)
      ? existingVision.corrections
      : [];
    const confirmedAt = new Date().toISOString();
    const originalPrediction = {
      gameSlug: typeof existingVision.gameSlug === "string" ? existingVision.gameSlug : null,
      cardName: typeof existingVision.cardName === "string" ? existingVision.cardName : null,
      cardNumber: typeof existingVision.cardNumber === "string" ? existingVision.cardNumber : null,
      setCode: typeof existingVision.setCode === "string" ? existingVision.setCode : null,
      setName: typeof existingVision.setName === "string" ? existingVision.setName : null,
      raritySymbol: typeof existingVision.raritySymbol === "string" ? existingVision.raritySymbol : null,
      finishHint: typeof existingVision.finishHint === "string" ? existingVision.finishHint : null,
      language: typeof existingVision.language === "string" ? existingVision.language : null,
    };
    const actualSelectedCard = {
      gameSlug: card.gameSlug,
      cardName: card.cardName,
      cardNumber: card.cardNumber,
      setCode: card.setCode,
      setName: card.setName,
      rarity: card.rarity,
      finish: card.finish,
      printing: card.printing,
      edition: card.edition,
      language: card.language,
      externalProvider: card.externalProvider,
      externalId: card.externalId,
    };
    const normCmp = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
    const incorrectFields: string[] = [];
    if (normCmp(originalPrediction.gameSlug) !== normCmp(actualSelectedCard.gameSlug)) {
      incorrectFields.push("gameSlug");
    }
    if (normCmp(originalPrediction.cardName) !== normCmp(actualSelectedCard.cardName)) {
      incorrectFields.push("cardName");
    }
    if (normCmp(originalPrediction.cardNumber) !== normCmp(actualSelectedCard.cardNumber)) {
      incorrectFields.push("cardNumber");
    }
    if (
      normCmp(originalPrediction.setCode) !== normCmp(actualSelectedCard.setCode) &&
      normCmp(originalPrediction.setName) !== normCmp(actualSelectedCard.setName)
    ) {
      incorrectFields.push("set");
    }
    if (
      originalPrediction.raritySymbol &&
      actualSelectedCard.rarity &&
      normCmp(originalPrediction.raritySymbol) !== normCmp(actualSelectedCard.rarity)
    ) {
      incorrectFields.push("rarity");
    }
    if (
      originalPrediction.finishHint &&
      actualSelectedCard.finish &&
      normCmp(originalPrediction.finishHint) !== normCmp(actualSelectedCard.finish)
    ) {
      incorrectFields.push("finish");
    }

    const confirmedVision = mergeConfirmedIdentification(
      clearIdentityOverrides(existingVision),
      {
        game: gameDisplayName(card.gameSlug),
        name: card.cardName,
        set: card.setName,
        cardNumber: card.cardNumber,
        setCode: card.setCode,
        rarity: card.rarity,
        finish: card.finish,
      }
    );
    updates.vision_raw = {
      ...confirmedVision,
      userConfirmed: {
        catalogId,
        confirmedAt,
        confirmedBy: tenant.user?.id ?? null,
        originalAiConfidence: existingItem.confidence_score ?? null,
      },
      corrections: [
        ...prevCorrections,
        {
          originalPrediction,
          actualSelectedCard,
          incorrectFields,
          originalCatalogId: existingItem.matched_catalog_id ?? null,
          originalConfidence: existingItem.confidence_score ?? null,
          correctCardName: card.cardName,
          correctCatalogId: catalogId,
          imageReference: existingItem.front_image_path ?? null,
          recognitionEvidence: {
            verificationTier: existingVision.verificationTier ?? null,
            confidenceBreakdown: existingVision.confidenceBreakdown ?? null,
            uncertainFields: existingVision.uncertainFields ?? [],
            evidence: existingVision.evidence ?? null,
            reviewReason: existingItem.review_reason ?? null,
          },
          correctionReason:
            parsed.data.correctionReason || "Manual catalog selection",
          validatedForBenchmark: false,
          correctedAt: confirmedAt,
          correctedBy: tenant.user?.id ?? null,
        },
      ],
    };
  } else if (parsed.data.matchedCatalogId) {
    updates.matched_catalog_id = parsed.data.matchedCatalogId;
    updates.status = "matched";
    updates.finish_override = null;
    // Do not overwrite AI confidence with 100% after manual confirmation.
    updates.review_reason = null;

    const { data: correctedCard } = await supabase
      .from("card_catalog")
      .select("game_slug, card_name, card_number, set_code, set_name, rarity, finish, printing, edition, language, external_provider, external_id")
      .eq("id", parsed.data.matchedCatalogId)
      .maybeSingle();

    const existingVision =
      (updates.vision_raw as Record<string, unknown> | undefined) ??
      (existingItem.vision_raw && typeof existingItem.vision_raw === "object"
        ? (existingItem.vision_raw as Record<string, unknown>)
        : {});
    const prevCorrections = Array.isArray(existingVision.corrections)
      ? existingVision.corrections
      : [];
    const confirmedAt = new Date().toISOString();
    const originalPrediction = {
      gameSlug: typeof existingVision.gameSlug === "string" ? existingVision.gameSlug : null,
      cardName: typeof existingVision.cardName === "string" ? existingVision.cardName : null,
      cardNumber: typeof existingVision.cardNumber === "string" ? existingVision.cardNumber : null,
      setCode: typeof existingVision.setCode === "string" ? existingVision.setCode : null,
      setName: typeof existingVision.setName === "string" ? existingVision.setName : null,
      raritySymbol: typeof existingVision.raritySymbol === "string" ? existingVision.raritySymbol : null,
      finishHint: typeof existingVision.finishHint === "string" ? existingVision.finishHint : null,
      language: typeof existingVision.language === "string" ? existingVision.language : null,
    };
    const normCmp = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
    const incorrectFields: string[] = [];
    if (correctedCard) {
      if (normCmp(originalPrediction.gameSlug) !== normCmp(correctedCard.game_slug)) {
        incorrectFields.push("gameSlug");
      }
      if (normCmp(originalPrediction.cardName) !== normCmp(correctedCard.card_name)) {
        incorrectFields.push("cardName");
      }
      if (normCmp(originalPrediction.cardNumber) !== normCmp(correctedCard.card_number)) {
        incorrectFields.push("cardNumber");
      }
      if (
        normCmp(originalPrediction.setCode) !== normCmp(correctedCard.set_code) &&
        normCmp(originalPrediction.setName) !== normCmp(correctedCard.set_name)
      ) {
        incorrectFields.push("set");
      }
      if (
        originalPrediction.raritySymbol &&
        correctedCard.rarity &&
        normCmp(originalPrediction.raritySymbol) !== normCmp(correctedCard.rarity)
      ) {
        incorrectFields.push("rarity");
      }
    }
    const confirmedVision = mergeConfirmedIdentification(
      clearIdentityOverrides(existingVision),
      {
        game: gameDisplayName(correctedCard?.game_slug),
        name: correctedCard?.card_name,
        set: correctedCard?.set_name,
        cardNumber: correctedCard?.card_number,
        setCode: correctedCard?.set_code,
        rarity: correctedCard?.rarity,
        finish: correctedCard?.finish,
      }
    );
    updates.vision_raw = {
      ...confirmedVision,
      userConfirmed: {
        catalogId: parsed.data.matchedCatalogId,
        confirmedAt,
        confirmedBy: tenant.user?.id ?? null,
        originalAiConfidence: existingItem.confidence_score ?? null,
      },
      corrections: [
        ...prevCorrections,
        {
          originalPrediction,
          actualSelectedCard: correctedCard ?? null,
          incorrectFields,
          originalCatalogId: existingItem.matched_catalog_id ?? null,
          originalConfidence: existingItem.confidence_score ?? null,
          correctCardName: correctedCard?.card_name ?? null,
          correctCatalogId: parsed.data.matchedCatalogId,
          imageReference: existingItem.front_image_path ?? null,
          recognitionEvidence: {
            verificationTier: existingVision.verificationTier ?? null,
            confidenceBreakdown: existingVision.confidenceBreakdown ?? null,
            uncertainFields: existingVision.uncertainFields ?? [],
            evidence: existingVision.evidence ?? null,
            reviewReason: existingItem.review_reason ?? null,
          },
          correctionReason:
            parsed.data.correctionReason || "Confirmed candidate match",
          validatedForBenchmark: false,
          correctedAt: confirmedAt,
          correctedBy: tenant.user?.id ?? null,
        },
      ],
    };

    if (correctedCard) {
      learnedCard = {
        gameSlug: correctedCard.game_slug,
        cardName: correctedCard.card_name,
        cardNumber: correctedCard.card_number,
        setName: correctedCard.set_name,
        rarity: correctedCard.rarity,
      };
    }

    // Fetch latest price snapshot if available
    const { data: latestPrice } = await supabase
      .from("market_prices")
      .select("market_value, currency, price_source, retrieved_at")
      .eq("card_catalog_id", parsed.data.matchedCatalogId)
      .order("retrieved_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    updates.market_price_snapshot = latestPrice?.market_value ?? null;
    updates.currency = latestPrice?.currency ?? null;
    updates.price_source = latestPrice?.price_source ?? null;
    updates.price_retrieved_at = latestPrice?.retrieved_at ?? null;
    Object.assign(
      updates,
      marketPricePatch(latestPrice?.market_value ?? null, latestPrice?.retrieved_at ?? undefined)
    );
  }

  const { data: updated, error: updateErr } = await supabase
    .from("scan_items")
    .update(updates)
    .eq("id", itemId)
    .eq("business_id", tenant.activeBusiness.id)
    .select("*")
    .single();

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  // Learn from manual identity fixes on Needs Review cards.
  const patchIdentity = parsed.data.manualOverrides ?? null;
  const identityTouched =
    Boolean(parsed.data.selectedCatalogCard || parsed.data.matchedCatalogId) ||
    IDENTITY_OVERRIDE_KEYS.some((key) => {
      const value = patchIdentity?.[key];
      return typeof value === "string" && value.trim().length > 0;
    });
  if (existingItem.status === "needs_review" && identityTouched) {
    const baseVision =
      existingItem.vision_raw && typeof existingItem.vision_raw === "object"
        ? (existingItem.vision_raw as Record<string, unknown>)
        : {};
    const existingManual =
      baseVision.manualOverrides &&
      typeof baseVision.manualOverrides === "object"
        ? (baseVision.manualOverrides as Record<string, unknown>)
        : {};
    const patchManual = parsed.data.manualOverrides ?? {};
    const pick = (key: keyof typeof patchManual, visionKey: string) => {
      const patched = patchManual[key];
      if (typeof patched === "string" && patched.trim()) return patched.trim();
      const existing = existingManual[key];
      if (typeof existing === "string" && existing.trim()) {
        return existing.trim();
      }
      const visionValue = baseVision[visionKey];
      return typeof visionValue === "string" && visionValue.trim()
        ? visionValue.trim()
        : null;
    };
    await rememberKnownCard(supabase, {
      gameSlug: learnedCard
        ? learnedCard.gameSlug
        : pick("gameSlug", "gameSlug"),
      cardName: learnedCard
        ? learnedCard.cardName
        : pick("cardName", "cardName"),
      cardNumber: learnedCard
        ? learnedCard.cardNumber
        : pick("cardNumber", "cardNumber"),
      setName: learnedCard
        ? learnedCard.setName
        : pick("setName", "setName"),
      rarity: learnedCard ? learnedCard.rarity : pick("rarity", "raritySymbol"),
    });
  }

  await recomputeSessionCounters(supabase, existingItem.session_id);

  return NextResponse.json({ item: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const { itemId } = await context.params;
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

  const { data: existing } = await supabase
    .from("scan_items")
    .select("session_id")
    .eq("id", itemId)
    .eq("business_id", tenant.activeBusiness.id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Scan item not found." }, { status: 404 });
  }

  const { error } = await supabase
    .from("scan_items")
    .delete()
    .eq("id", itemId)
    .eq("business_id", tenant.activeBusiness.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await recomputeSessionCounters(supabase, existing.session_id);
  return NextResponse.json({ deleted: true });
}
