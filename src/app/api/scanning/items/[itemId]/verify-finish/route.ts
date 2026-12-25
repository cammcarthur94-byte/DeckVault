import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import {
  analyzeMultiAngleFoilFrames,
  classifyCardFinish,
} from "@/lib/scanning/foil-detection";
import { getSessionUploadBlock } from "@/lib/scanning/session-policy";
import type { CatalogCardResult } from "@/lib/scanning/types";

export const maxDuration = 30;

/**
 * Phase 6: Multi-Angle Mobile Finish Verification Endpoint.
 * Accepts 2-5 tilt frames captured from the mobile live camera viewfinder,
 * analyzes reflection shifts across the 5 card regions locally via Sharp (zero AI cost),
 * validates against the card's catalog-supported finishes, and updates the scan item
 * with the verified finish + exact variant market price.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const { itemId } = await context.params;
  const formData = await request.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json(
      { error: "Multipart form data with tilt frames is required." },
      { status: 400 }
    );
  }

  const qrToken = formData.get("qrToken")
    ? String(formData.get("qrToken")).trim()
    : null;

  let supabase = await createSupabaseServerClient();
  let businessId: string | null = null;
  let qrSessionId: string | null = null;
  let rateUserId: string | null = null;
  let rateBucketSuffix: string | undefined;

  if (qrToken && qrToken.length >= 32) {
    const admin = createSupabaseAdminClient();
    if (admin) {
      const { data: session } = await admin
        .from("scan_sessions")
        .select("id, business_id, status, created_at, updated_at")
        .eq("qr_token", qrToken)
        .maybeSingle();
      if (session) {
        const block = getSessionUploadBlock(session);
        if (block) {
          return NextResponse.json(
            { error: block.message },
            { status: block.status }
          );
        }
        supabase = admin;
        businessId = session.business_id;
        qrSessionId = session.id;
        rateBucketSuffix = `qr:${createHash("sha256")
          .update(qrToken)
          .digest("hex")
          .slice(0, 16)}`;
      }
    }
  }

  if (!businessId) {
    const tenant = await getTenantContext();
    if (tenant.status !== "ready" || !tenant.activeBusiness) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!canMutateOperationalData(tenant.activeRole)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    businessId = tenant.activeBusiness.id;
    rateUserId = tenant.user?.id ?? null;
  }

  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured." },
      { status: 503 }
    );
  }

  const rate = await enforceRateLimit(request, supabase, {
    scope: "finish_verify",
    businessId,
    userId: rateUserId,
    bucketSuffix: rateBucketSuffix,
  });
  if (rate.blocked) return rate.blocked;

  let itemQuery = supabase
    .from("scan_items")
    .select("*, card_catalog:matched_catalog_id(*)")
    .eq("id", itemId)
    .eq("business_id", businessId);
  if (qrSessionId) {
    // A QR token is scoped to one scanning session; only items from that
    // session may be updated through the mobile token path.
    itemQuery = itemQuery.eq("session_id", qrSessionId);
  }
  const { data: item, error: itemErr } = await itemQuery.maybeSingle();

  if (itemErr || !item) {
    return NextResponse.json({ error: "Scan item not found." }, { status: 404 });
  }

  const manualFinish = formData.get("manualFinish")
    ? String(formData.get("manualFinish")).trim()
    : null;

  const frameEntries = formData.getAll("frames");
  const frameBuffers: Buffer[] = [];
  if (!manualFinish) {
    for (const entry of frameEntries.slice(0, 5)) {
      if (entry instanceof File && entry.size > 0 && entry.size <= 5 * 1024 * 1024) {
        frameBuffers.push(Buffer.from(await entry.arrayBuffer()));
      }
    }

    if (frameBuffers.length < 2) {
      return NextResponse.json(
        { error: "At least 2 tilt frames are required for multi-angle finish verification." },
        { status: 400 }
      );
    }
  }

  const catRow = item.card_catalog as Record<string, unknown> | null;
  const gameSlug = String(
    catRow?.game_slug || item.vision_raw?.gameSlug || item.game_hint || "pokemon"
  );

  const catalogCard: CatalogCardResult | null = catRow
    ? {
        gameSlug,
        externalProvider: String(catRow.external_provider ?? "catalog"),
        externalId: String(catRow.external_id ?? ""),
        cardName: String(catRow.card_name ?? ""),
        setName: String(catRow.set_name ?? ""),
        setCode: typeof catRow.set_code === "string" ? catRow.set_code : null,
        setSymbolUrl: null,
        cardNumber:
          typeof catRow.card_number === "string" ? catRow.card_number : null,
        rarity: typeof catRow.rarity === "string" ? catRow.rarity : null,
        raritySymbol: null,
        language: String(catRow.language ?? "en"),
        printing: typeof catRow.printing === "string" ? catRow.printing : null,
        finish: typeof catRow.finish === "string" ? catRow.finish : null,
        edition: typeof catRow.edition === "string" ? catRow.edition : null,
        imageUrl: typeof catRow.image_url === "string" ? catRow.image_url : null,
        marketValue: item.market_price_snapshot ?? null,
        currency: item.currency ?? null,
        priceSource: item.price_source ?? null,
        priceRetrievedAt: item.price_retrieved_at ?? null,
        metadata:
          catRow.metadata && typeof catRow.metadata === "object"
            ? (catRow.metadata as Record<string, unknown>)
            : {},
      }
    : null;

  const existingVision =
    item.vision_raw && typeof item.vision_raw === "object"
      ? (item.vision_raw as Record<string, unknown>)
      : {};

  if (manualFinish) {
    if (manualFinish.length > 64) {
      return NextResponse.json(
        { error: "Selected finish value is invalid." },
        { status: 400 }
      );
    }
    const prevFoil =
      existingVision.foilDetection &&
      typeof existingVision.foilDetection === "object"
        ? (existingVision.foilDetection as Record<string, unknown>)
        : {};
    const visionFinishes = Array.isArray(prevFoil.available_finishes)
      ? (prevFoil.available_finishes as unknown[]).filter(
          (v): v is string => typeof v === "string" && v.length > 0
        )
      : [];
    const catalogMetaFinishes = Array.isArray(
      catalogCard?.metadata?.availableFinishes
    )
      ? (catalogCard!.metadata.availableFinishes as unknown[]).filter(
          (v): v is string => typeof v === "string" && v.length > 0
        )
      : [];
    const catalogFinish =
      typeof catalogCard?.finish === "string" && catalogCard.finish
        ? [catalogCard.finish]
        : [];
    const availableFinishes = Array.from(
      new Set([...visionFinishes, ...catalogMetaFinishes, ...catalogFinish])
    );
    const allowedFinishes =
      availableFinishes.length > 0
        ? availableFinishes
        : ["normal", "holofoil", "reverseHolofoil"];
    if (!allowedFinishes.includes(manualFinish)) {
      return NextResponse.json(
        { error: "Selected finish is not valid for this card." },
        { status: 400 }
      );
    }
    const prevFoilForUpdate =
      existingVision.foilDetection &&
      typeof existingVision.foilDetection === "object"
        ? (existingVision.foilDetection as Record<string, unknown>)
        : {};
    const updates: Record<string, unknown> = {
      finish_override: manualFinish,
      vision_raw: {
        ...existingVision,
        foilDetection: {
          ...prevFoilForUpdate,
          catalog_finish_label: manualFinish,
          finish_confidence: 1,
          verification_status: "verified",
          requires_multi_angle_hint: false,
          finish_evidence: [`Manually selected on mobile: ${manualFinish}`],
        },
      },
    };
    const finishPrices =
      catalogCard?.metadata?.finishPrices &&
      typeof catalogCard.metadata.finishPrices === "object"
        ? (catalogCard.metadata.finishPrices as Record<string, number | null>)
        : null;
    const exactPrice = finishPrices?.[manualFinish];
    if (typeof exactPrice === "number" && exactPrice > 0) {
      updates.market_price_snapshot = exactPrice;
      const refRange = existingVision.referencePriceRange as
        | { currency?: string; source?: string | null }
        | undefined;
      if (refRange?.currency) updates.currency = refRange.currency;
      if (refRange?.source) updates.price_source = refRange.source;
      updates.price_retrieved_at = new Date().toISOString();
    }
    const { error: manualUpdateErr } = await supabase
      .from("scan_items")
      .update(updates)
      .eq("id", itemId)
      .eq("business_id", businessId);

    if (manualUpdateErr) {
      return NextResponse.json(
        { error: manualUpdateErr.message || "Could not save the verified finish." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      verified: true,
      finish: manualFinish,
      marketPriceSnapshot: updates.market_price_snapshot ?? null,
    });
  }

  const multiAngleDelta = await analyzeMultiAngleFoilFrames(
    frameBuffers,
    gameSlug
  );

  const foilDetection = classifyCardFinish({
    gameSlug,
    catalogCard,
    multiAngleDelta,
    isSingleImage: false,
  });

  const updates: Record<string, unknown> = {
    vision_raw: {
      ...existingVision,
      foilDetection: {
        finish_type: foilDetection.finish_type,
        catalog_finish_label: foilDetection.catalog_finish_label,
        finish_confidence: foilDetection.finish_confidence,
        finish_evidence: foilDetection.finish_evidence,
        verification_status: foilDetection.verification_status,
        available_finishes: foilDetection.available_finishes,
        catalog_coverage_complete: foilDetection.catalog_coverage_complete,
        requires_multi_angle_hint: foilDetection.requires_multi_angle_hint,
        multi_angle_delta: foilDetection.multi_angle_delta ?? null,
      },
    },
  };

  if (
    foilDetection.verification_status === "verified" &&
    foilDetection.catalog_finish_label
  ) {
    updates.finish_override = foilDetection.catalog_finish_label;
    const finishPrices =
      catalogCard?.metadata?.finishPrices &&
      typeof catalogCard.metadata.finishPrices === "object"
        ? (catalogCard.metadata.finishPrices as Record<string, number | null>)
        : null;
    const exactPrice = finishPrices?.[foilDetection.catalog_finish_label];
    if (typeof exactPrice === "number" && exactPrice > 0) {
      updates.market_price_snapshot = exactPrice;
      const refRange = existingVision.referencePriceRange as
        | { currency?: string; source?: string | null }
        | undefined;
      if (refRange?.currency) updates.currency = refRange.currency;
      if (refRange?.source) updates.price_source = refRange.source;
      updates.price_retrieved_at = new Date().toISOString();
    }
  }

  const { error: foilUpdateErr } = await supabase
    .from("scan_items")
    .update(updates)
    .eq("id", itemId)
    .eq("business_id", businessId);

  if (foilUpdateErr) {
    return NextResponse.json(
      { error: foilUpdateErr.message || "Could not save the verified finish." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    foilDetection,
    verified: foilDetection.verification_status === "verified",
    finish: foilDetection.catalog_finish_label,
    marketPriceSnapshot: updates.market_price_snapshot ?? null,
  });
}
