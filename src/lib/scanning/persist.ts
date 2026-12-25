import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type {
  CatalogCardResult,
  RecognitionDecision,
} from "@/lib/scanning/types";
import { positivePrice } from "@/lib/pricing/effective-price";
import { normalizeFinishLabel } from "@/lib/scanning/finish";
import { resolveEffectiveLanguage } from "@/lib/scanning/language";

export async function upsertCatalogCard(
  _supabase: SupabaseClient,
  card: CatalogCardResult
): Promise<string | null> {
  // Shared reference catalog tables are read-only for user clients. Catalog
  // cache writes run through the service-role client only.
  const catalogClient = createSupabaseAdminClient();
  if (!catalogClient) return null;
  const { data, error } = await catalogClient
    .from("card_catalog")
    .upsert(
      {
        game_slug: card.gameSlug,
        external_provider: card.externalProvider,
        external_id: card.externalId,
        card_name: card.cardName,
        set_name: card.setName,
        set_code: card.setCode,
        set_symbol_url: card.setSymbolUrl,
        card_number: card.cardNumber,
        rarity: card.rarity,
        rarity_symbol: card.raritySymbol,
        language: card.language || "en",
        printing: card.printing,
        finish: card.finish,
        edition: card.edition,
        image_url: card.imageUrl,
        metadata: card.metadata ?? {},
      },
      { onConflict: "game_slug,external_provider,external_id" }
    )
    .select("id")
    .single();

  if (error || !data) {
    return null;
  }

  if (card.marketValue !== null && card.currency && card.priceSource) {
    await catalogClient.from("market_prices").insert({
      card_catalog_id: data.id,
      printing: card.printing || "standard",
      finish: card.finish || "non-foil",
      condition: "near_mint",
      language: card.language || "en",
      currency: card.currency,
      price_source: card.priceSource,
      market_value: card.marketValue,
      retrieved_at: card.priceRetrievedAt || new Date().toISOString(),
    });
  }

  return data.id;
}

export async function persistRecognitionResult(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    sessionId: string;
    scanItemId: string;
    decision: RecognitionDecision;
  }
) {
  const { businessId, sessionId, scanItemId, decision } = params;

  // Deduplicate catalog upserts across bestMatch & candidates (eliminates redundant DB writes)
  const uniqueCards = new Map<string, CatalogCardResult>();
  const cardKey = (c: CatalogCardResult) =>
    `${c.gameSlug}:${c.externalProvider}:${c.externalId}`;

  if (decision.bestMatch) {
    uniqueCards.set(cardKey(decision.bestMatch), decision.bestMatch);
  }
  for (const cand of decision.candidates) {
    uniqueCards.set(cardKey(cand.card), cand.card);
  }

  const resolvedIds = new Map<string, string>();
  await Promise.all(
    Array.from(uniqueCards.entries()).map(async ([k, c]) => {
      const id = await upsertCatalogCard(supabase, c);
      if (id) resolvedIds.set(k, id);
    })
  );

  const matchedCatalogId = decision.bestMatch
    ? resolvedIds.get(cardKey(decision.bestMatch)) ?? null
    : null;

  const candidateRows = decision.candidates
    .map((candidate, idx) => {
      const catalogId = resolvedIds.get(cardKey(candidate.card));
      if (!catalogId) return null;
      return {
        business_id: businessId,
        scan_item_id: scanItemId,
        card_catalog_id: catalogId,
        rank: idx + 1,
        confidence_score: candidate.confidenceScore,
        distinguishing_notes: candidate.distinguishingNotes,
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  const priceCard = decision.bestMatch ?? decision.candidates[0]?.card ?? null;
  const finishVerified =
    !decision.foilDetection ||
    decision.foilDetection.verification_status === "verified";
  const setVerified =
    decision.confidenceBreakdown?.setConfidence === null ||
    decision.confidenceBreakdown?.setConfidence === undefined ||
    decision.confidenceBreakdown.setConfidence >= 0.8;
  const rarityVerified =
    decision.confidenceBreakdown?.rarityConfidence === null ||
    decision.confidenceBreakdown?.rarityConfidence === undefined ||
    decision.confidenceBreakdown.rarityConfidence >= 0.7;
  const hasCriticalUncertainField = (decision.uncertainFields ?? []).some((f) =>
    ["set", "rarity", "printing"].includes(f.toLowerCase())
  );
  const allowExactPrice =
    decision.status === "matched" &&
    decision.verificationTier !== "possible_match" &&
    decision.verificationTier !== "unidentified" &&
    finishVerified &&
    setVerified &&
    rarityVerified &&
    !hasCriticalUncertainField;

  const diagnosticReason =
    decision.diagnosticReason ?? decision.extraction.diagnosticReason ?? null;
  // A missing, failed, or zero price is saved as null (never $0.00) so the
  // scanned card keeps its name, set, number, rarity, and finish.
  const marketPrice = allowExactPrice ? positivePrice(priceCard?.marketValue) : null;
  const priceUpdatedAt = allowExactPrice
    ? priceCard?.priceRetrievedAt ??
      (marketPrice !== null ? new Date().toISOString() : null)
    : null;
  const normalizedVerifiedFinish =
    decision.foilDetection?.verification_status === "verified"
      ? normalizeFinishLabel(decision.foilDetection.catalog_finish_label)
      : null;
  const languageCard =
    decision.bestMatch ?? decision.candidates[0]?.card ?? null;
  const languageResolution = resolveEffectiveLanguage(
    { vision_raw: { language: decision.extraction.language } },
    languageCard
  );
  const scanItemUpdate = {
    status: decision.status,
    matched_catalog_id: matchedCatalogId,
    confidence_score: decision.confidenceScore,
    condition_estimate: decision.conditionEstimate,
    market_price_snapshot: marketPrice,
    market_price: marketPrice,
    price_status: marketPrice !== null ? "market" : "unavailable",
    price_updated_at: priceUpdatedAt,
    currency: allowExactPrice ? priceCard?.currency ?? null : null,
    price_source: allowExactPrice ? priceCard?.priceSource ?? null : null,
    price_retrieved_at: allowExactPrice
      ? priceCard?.priceRetrievedAt ?? null
      : null,
    ocr_raw: decision.extraction.ocrLines,
    diagnostic_reason: diagnosticReason,
    vision_raw: {
          provider: decision.extraction.provider,
          verificationTier:
            decision.verificationTier ??
            (decision.status === "matched"
              ? "verified_match"
              : decision.candidates.length > 0
                ? "possible_match"
                : "unidentified"),
          uncertainFields: decision.uncertainFields ?? [],
          evidence: decision.extraction.evidence ?? null,
          pokemonIdentification: decision.pokemonIdentification ?? null,
          cardIdentification: decision.cardIdentification ?? null,
          sportsMetadata: decision.extraction.sportsMetadata ?? null,
          verifiedFinish: normalizedVerifiedFinish,
          foilDetection: decision.foilDetection
            ? {
                finish_type: decision.foilDetection.finish_type,
                catalog_finish_label: normalizedVerifiedFinish,
                finish_confidence: decision.foilDetection.finish_confidence,
                finish_evidence: decision.foilDetection.finish_evidence,
                verification_status: decision.foilDetection.verification_status,
                available_finishes: decision.foilDetection.available_finishes,
                catalog_coverage_complete:
                  decision.foilDetection.catalog_coverage_complete,
                requires_multi_angle_hint:
                  decision.foilDetection.requires_multi_angle_hint,
              }
            : null,
          referencePriceRange: decision.referencePriceRange ?? null,
          gameSlug: decision.extraction.gameSlug,
          cardName: decision.extraction.cardName,
          cardNumber: decision.extraction.cardNumber,
          setName: decision.extraction.setName,
          setCode: decision.extraction.setCode,
          setSymbolDescription: decision.extraction.setSymbolDescription ?? null,
          raritySymbol: decision.extraction.raritySymbol ?? null,
          language: decision.extraction.language,
          catalogLanguage: languageCard?.language ?? null,
          catalogLanguageSource: languageCard?.language_source ?? null,
          languageConflict: languageResolution.conflict ?? null,
          finishHint: decision.extraction.finishHint,
          editionHint: decision.extraction.editionHint ?? null,
          variantHints: decision.extraction.variantHints ?? [],
          copyrightYear: decision.extraction.copyrightYear ?? null,
          confidenceBreakdown: decision.confidenceBreakdown ?? null,
          catalogProvider: decision.catalogProvider,
          error: decision.extraction.error ?? null,
          diagnosticReason,
          processingTimeMs: decision.processingTimeMs ?? null,
        },
        image_quality_notes: decision.imageQualityNotes || null,
        review_reason: decision.reviewReason,
        error_message:
          decision.status === "failed" ? decision.reviewReason : null,
  };

  // Run scan_items update and candidate replacement in parallel
  await Promise.all([
    supabase
      .from("scan_candidates")
      .delete()
      .eq("scan_item_id", scanItemId)
      .then(async () => {
        if (candidateRows.length > 0) {
          await supabase.from("scan_candidates").insert(candidateRows);
        }
      }),
    (async () => {
      let updateResult = await supabase
        .from("scan_items")
        .update(scanItemUpdate)
        .eq("id", scanItemId);
      // Tolerate a database where migration 0032 has not been applied yet.
      if (updateResult.error && /diagnostic_reason/i.test(updateResult.error.message)) {
        const legacyUpdate: Record<string, unknown> = { ...scanItemUpdate };
        delete legacyUpdate.diagnostic_reason;
        updateResult = await supabase
          .from("scan_items")
          .update(legacyUpdate)
          .eq("id", scanItemId);
      }
    })(),
  ]);

  await recomputeSessionCounters(supabase, sessionId);
}

export async function recomputeSessionCounters(
  supabase: SupabaseClient,
  sessionId: string
) {
  const { data: items } = await supabase
    .from("scan_items")
    .select("status")
    .eq("session_id", sessionId);

  const list = items ?? [];
  const total = list.length;
  const processed = list.filter(
    (i) => i.status !== "queued" && i.status !== "processing"
  ).length;
  const needsReview = list.filter((i) => i.status === "needs_review").length;

  await supabase
    .from("scan_sessions")
    .update({
      total_items: total,
      processed_items: processed,
      needs_review_items: needsReview,
    })
    .eq("id", sessionId);
}
