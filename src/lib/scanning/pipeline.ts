import type { SupabaseClient } from "@supabase/supabase-js";
import {
  searchCatalogByGame,
  type CatalogSearchParams,
} from "@/lib/scanning/catalog-adapters";
import { lookupLocalCatalogCache } from "@/lib/scanning/catalog-cache";
import { evaluateRecognitionDecision } from "@/lib/scanning/ranker";
import { extractCardWithVision } from "@/lib/scanning/vision";
import {
  detectGameFromSignals,
  normalizeGameSlug,
} from "@/lib/scanning/game-detection";
import { resolveSetFromSymbols } from "@/lib/scanning/symbol-catalog";
import { runThreeTierCatalogFallback } from "@/lib/scanning/catalog-fallback";
import {
  computePerceptualSignature,
  fetchRemoteImageSignature,
} from "@/lib/scanning/image-compare";
import { preprocessCardImageForRecognition } from "@/lib/scanning/image-preprocess";
import {
  analyzeCardRegionsForFoil,
  classifyCardFinish,
} from "@/lib/scanning/foil-detection";
import type {
  CatalogCardResult,
  RecognitionDecision,
  VisionExtractionResult,
} from "@/lib/scanning/types";
import { attachCardIdentification } from "@/lib/scanning/game-identification";
import { routeScanGame } from "@/lib/scanning/game-router";
import { fillKnownCardFields } from "@/lib/scanning/known-cards";
import { cropGameRois, getGameCropSpecs } from "@/lib/scanning/game-roi";
import type { VisionGameCrop } from "@/lib/scanning/vision";
import {
  CATALOG_MISS_REASON,
  getMissingRequiredFieldsReason,
  getVisionDiagnosticReason,
  lowConfidenceReason,
} from "@/lib/scanning/diagnostic-reason";

async function searchCatalogInPriorityOrder(
  gameSlug: string,
  extraction: VisionExtractionResult,
  setCode: string | null,
  setName: string | null
) {
  const sports = extraction.sportsMetadata ?? null;
  const base: Omit<CatalogSearchParams, "query"> = {
    gameSlug,
    cardNumber: extraction.cardNumber,
    setCode,
    setName,
    language: extraction.language ?? undefined,
    releaseYear: sports?.year ?? extraction.copyrightYear ?? undefined,
    playerName: sports?.player_name ?? undefined,
    brand: sports?.brand ?? undefined,
    parallelColor: sports?.parallel_color ?? undefined,
    serialNumber: sports?.serial_number ?? undefined,
    limit: 12,
  };

  const attempts: CatalogSearchParams[] = [];
  // Phase 4 Catalog-First Priority Order:
  // 1. Game + Collector Number + Set + Name (highest precision)
  if (extraction.cardName && extraction.cardNumber && (setCode || setName)) {
    attempts.push({ ...base, query: extraction.cardName });
  }
  // 2. Game + Collector Number + Set (recovers if Vision misread a stylized/non-EN name)
  if (extraction.cardNumber && (setCode || setName)) {
    attempts.push({ ...base, query: "" });
  }
  // 3. Game + Card Name + Collector Number across all sets (recovers if set code/symbol was misread)
  if (extraction.cardName && extraction.cardNumber) {
    attempts.push({
      ...base,
      query: extraction.cardName,
      setCode: null,
      setName: null,
    });
  }
  // 4. Game + Card Name + Set (recovers if Vision misread collector number)
  if (extraction.cardName && (setCode || setName)) {
    attempts.push({ ...base, query: extraction.cardName, cardNumber: null });
  }
  // 5. Game + Normalized Card Name
  if (extraction.cardName) {
    attempts.push({
      ...base,
      query: extraction.cardName,
      cardNumber: null,
      setCode: null,
      setName: null,
    });
  }
  // 6. Fuzzy Name Search
  if (extraction.cardName) {
    attempts.push({
      ...base,
      query: extraction.cardName,
      cardNumber: null,
      setCode: null,
      setName: null,
      fuzzy: true,
    });
  }
  // 7. Bare Collector Number only when no card name was extracted at all
  if (!extraction.cardName && extraction.cardNumber) {
    attempts.push({ ...base, query: "", setCode: null, setName: null });
  }

  let lastResponse: Awaited<ReturnType<typeof searchCatalogByGame>> | null = null;
  const mergedMap = new Map<string, CatalogCardResult>();
  let primaryProvider = "none";

  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    const response = await searchCatalogByGame(attempt);
    lastResponse = response;
    if (response.providerStatus !== "ok") {
      // Do not hammer a rate-limited or unavailable provider with more queries.
      if (mergedMap.size > 0) break;
      return response;
    }
    if (response.cards.length > 0) {
      if (primaryProvider === "none") primaryProvider = response.provider;
      for (const c of response.cards) {
        const key = `${c.externalProvider}:${c.externalId}:${c.finish ?? ""}:${c.edition ?? ""}`;
        if (!mergedMap.has(key)) mergedMap.set(key, c);
      }
      // Stop early only when at least one returned card shares a name token with
      // the extracted card name (prevents a wrong-name collector-number hit like
      // "01/30 -> Exeggcute" from blocking the name-based fallback for "Pikachu").
      const extTokens = (extraction.cardName ?? "")
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 2);
      const hasNameAlignedCandidate =
        extTokens.length === 0 ||
        Array.from(mergedMap.values()).some((c) => {
          const cn = c.cardName.toLowerCase();
          return extTokens.some((t) => cn.includes(t));
        });

      if (mergedMap.size >= 1 && hasNameAlignedCandidate) {
        return {
          ...response,
          provider: primaryProvider,
          cards: Array.from(mergedMap.values()).slice(0, 15),
          totalCount: mergedMap.size,
        };
      }
    }
  }

  return (
    lastResponse ?? {
      gameSlug,
      provider: "none",
      providerStatus: "ok" as const,
      cards: [],
      totalCount: 0,
    }
  );
}

export async function runHybridRecognitionPipeline(input: {
  scanItemId?: string | null;
  frontImageBase64: string;
  frontMimeType: string;
  backImageBase64?: string | null;
  backMimeType?: string | null;
  gameHint?: string | null;
  languageHint?: string | null;
  supabase?: SupabaseClient | null;
}): Promise<RecognitionDecision> {
  const startMs = Date.now();

  // 1: Phase 2 Image Preprocessing (orientation, card boundary trim, quality validation, enlarged crops).
  const rawFrontBuffer = Buffer.from(input.frontImageBase64, "base64");
  let preprocessed: Awaited<
    ReturnType<typeof preprocessCardImageForRecognition>
  > | null = null;
  try {
    preprocessed = await preprocessCardImageForRecognition(rawFrontBuffer, {
      skipGameRois: true,
    });
  } catch {
    preprocessed = null;
  }

  // 1B: Pixel-based perceptual signature computed on the normalized, desk-trimmed card image.
  let scanSignature: string | null = null;
  try {
    scanSignature = await computePerceptualSignature(
      preprocessed ? preprocessed.normalizedBuffer : rawFrontBuffer
    );
  } catch {
    scanSignature = null;
  }

  // 2: Step 0 game router runs on the full resized card before game ROI crops.
  // A selected game filter bypasses image classification.
  const processingImageBase64 = preprocessed
    ? preprocessed.recognitionBase64
    : input.frontImageBase64;
  const processingMimeType = preprocessed
    ? preprocessed.recognitionMimeType
    : input.frontMimeType;
  const route = await routeScanGame({
    imageBase64: processingImageBase64,
    mimeType: processingMimeType,
    gameHint: input.gameHint,
  });
  const routedGameSlug = route.gameSlug;

  // 3: Game-specific ROI crops (front, plus optional sports back crops).
  const gameCrops: VisionGameCrop[] = [];
  if (routedGameSlug && preprocessed) {
    const frontCrops = await cropGameRois(
      preprocessed.recognitionBuffer,
      routedGameSlug,
      "front"
    );
    for (const crop of frontCrops?.crops ?? []) {
      gameCrops.push({
        name: crop.name,
        label: crop.label,
        base64: crop.base64,
      });
    }
    if (input.backImageBase64 && getGameCropSpecs(routedGameSlug, "back").length > 0) {
      const backCrops = await cropGameRois(
        Buffer.from(input.backImageBase64, "base64"),
        routedGameSlug,
        "back"
      );
      for (const crop of backCrops?.crops ?? []) {
        gameCrops.push({
          name: crop.name,
          label: crop.label,
          base64: crop.base64,
        });
      }
    }
  }

  // 4: Vision extraction. Gemini receives the full uncropped recognition
  // image plus that game's ROI crops, and the same image feeds local OCR.
  const extraction = await extractCardWithVision({
    frontImageBase64: processingImageBase64,
    frontMimeType: processingMimeType,
    backImageBase64: input.backImageBase64,
    backMimeType: input.backMimeType,
    headerCropBase64: preprocessed?.headerCropBase64 ?? null,
    footerCropBase64: preprocessed?.footerCropBase64 ?? null,
    midRightSymbolCropBase64: preprocessed?.midRightSymbolCropBase64 ?? null,
    pokemonCrops: null,
    gameCrops,
    preprocessQuality: preprocessed?.quality ?? null,
    gameHint: routedGameSlug ?? input.gameHint,
    languageHint: input.languageHint,
  });
  if (scanSignature) extraction.imageSignature = scanSignature;
  if (routedGameSlug) extraction.gameSlug = routedGameSlug;

  if (extraction.provider === "none" || (!extraction.cardName && !extraction.cardNumber)) {
    const decision = evaluateRecognitionDecision(extraction, [], "none");
    decision.processingTimeMs = Date.now() - startMs;
    return attachCardIdentification(decision);
  }

  // 5: Game-aware detection. Never default unknown cards to Pokémon.
  const gameSlug =
    routedGameSlug ||
    normalizeGameSlug(extraction.gameSlug) ||
    normalizeGameSlug(input.gameHint) ||
    detectGameFromSignals({
      text: [
        extraction.cardName,
        extraction.setName,
        ...extraction.ocrLines,
        ...(extraction.independentOcrLines ?? []),
      ]
        .filter(Boolean)
        .join(" "),
      cardNumber: extraction.cardNumber,
      setCode: extraction.setCode,
      gameHint: input.gameHint,
    });

  if (!gameSlug) {
    const decision = evaluateRecognitionDecision(extraction, [], "none");
    decision.status = "needs_review";
    decision.bestMatch = null;
    decision.candidates = [];
    decision.confidenceScore = null;
    decision.reviewReason =
      "Game could not be determined confidently from the card layout, text, collector number, or a game hint. Please select the game or search the catalog manually.";
    decision.diagnosticReason = `Unmapped game: ${extraction.gameSlug?.trim() || "unknown"}`;
    decision.processingTimeMs = Date.now() - startMs;
    return attachCardIdentification(decision);
  }
  extraction.gameSlug = gameSlug;

  // Auto-fill set/rarity that Vision left empty from earlier manual corrections.
  if (input.supabase) {
    await fillKnownCardFields(input.supabase, extraction);
  }

  // Normalize printed set codes to provider identifiers before searching.
  const resolvedSet = resolveSetFromSymbols({
    gameSlug,
    setCode: extraction.setCode,
    setName: extraction.setName,
    setSymbolDescription: extraction.setSymbolDescription,
  });
  const setCode = resolvedSet.canonicalSetCode || extraction.setCode;
  const setName = resolvedSet.canonicalSetName || extraction.setName;

  // 4A: Shared Supabase card_catalog cache lookup first.
  if (input.supabase) {
    const cachedCards = await lookupLocalCatalogCache(input.supabase, {
      gameSlug,
      cardName: extraction.cardName,
      cardNumber: extraction.cardNumber,
      setCode,
      language: extraction.language,
      limit: 10,
    });

    if (cachedCards.length > 0) {
      const cachedDecision = evaluateRecognitionDecision(
        extraction,
        cachedCards,
        `supabase_cache:${cachedCards[0].externalProvider}`
      );
      if (cachedDecision.status === "matched" && cachedDecision.bestMatch?.marketValue !== null) {
        cachedDecision.processingTimeMs = Date.now() - startMs;
        attachCardIdentification(cachedDecision);
        return cachedDecision;
      }
    }
  }

  // 4B: Trusted external free catalog lookup in required priority order.
  let catalogResponse = await searchCatalogInPriorityOrder(
    gameSlug,
    extraction,
    setCode,
    setName
  );

  // 5: First-pass ranking without extra network calls.
  let decision = evaluateRecognitionDecision(
    extraction,
    catalogResponse.cards,
    catalogResponse.provider
  );

  // 5B: If a narrow search (with set/number) returned cards that all failed ranking,
  // retry once with a broader name-only search so the user still gets accurate candidates.
  let catalogFallbackTier: number | null = null;
  if (
    decision.status !== "matched" &&
    decision.candidates.length === 0 &&
    catalogResponse.providerStatus === "ok" &&
    extraction.cardName &&
    (extraction.cardNumber || setCode || setName)
  ) {
    const broader = await searchCatalogByGame({
      gameSlug,
      query: extraction.cardName,
      language: extraction.language ?? undefined,
      limit: 12,
    });
    if (broader.providerStatus === "ok" && broader.cards.length > 0) {
      const broaderDecision = evaluateRecognitionDecision(
        extraction,
        broader.cards,
        broader.provider
      );
      if (
        broaderDecision.status === "matched" ||
        broaderDecision.candidates.length > decision.candidates.length
      ) {
        catalogResponse = broader;
        decision = broaderDecision;
      }
    }
  }

  // 5C: 3-tier catalog fallback before marking a card as "Unidentified Card".
  // Tier 1 exact set + normalized number, Tier 2 name + denominator across sets,
  // Tier 3 fuzzy name + HP/set name (top 3 candidates for one-click pick).
  if (
    decision.status !== "matched" &&
    decision.candidates.length === 0 &&
    (extraction.cardName || extraction.cardNumber)
  ) {
    const fallback = await runThreeTierCatalogFallback({
      extraction,
      gameSlug,
      setCode,
      setName,
      conditionEstimate: decision.conditionEstimate,
      existingCards: catalogResponse.cards,
      baseProvider: catalogResponse.provider,
    });
    if (fallback) {
      decision = fallback.decision;
      catalogFallbackTier = fallback.tier;
      catalogResponse = {
        ...catalogResponse,
        provider: fallback.decision.catalogProvider,
        providerStatus: "ok",
        cards: fallback.decision.candidates.map((c) => c.card),
        totalCount: fallback.decision.candidates.length,
      };
    }
  }

  // 6: Phase 5 Perceptual artwork & layout comparison on genuine catalog reference images.
  // Runs for candidate disambiguation (2..5) AND whenever set certainty is low or setCode is absent.
  if (
    decision.candidates.length >= 1 &&
    decision.candidates.length <= 5 &&
    (decision.status === "needs_review" ||
      (decision.confidenceBreakdown?.setConfidence ?? 0) < 0.9 ||
      (!setCode && decision.candidates.length > 1))
  ) {
    const enrichedCards = await Promise.all(
      decision.candidates.map(async (c) => {
        const sourceImage =
          typeof c.card.metadata?.sourceImageUrl === "string"
            ? c.card.metadata.sourceImageUrl
            : c.card.imageUrl;
        if (c.card.imageSignature || !sourceImage) return c.card;
        const sig = await fetchRemoteImageSignature(sourceImage, 2500);
        return { ...c.card, imageSignature: sig };
      })
    );
    decision = evaluateRecognitionDecision(
      extraction,
      enrichedCards,
      catalogResponse.provider
    );
  }

  if (
    catalogResponse.providerStatus !== "ok" &&
    catalogResponse.message &&
    !decision.reviewReason
  ) {
    decision.reviewReason = catalogResponse.message;
  }

  // 7: Dedicated Foil & Finish Analysis (decoupled from card identity).
  // Runs local 5-region CV analysis at zero extra AI cost, combined with Vision regional cues
  // and catalog-verified available finishes.
  const targetCardForFoil =
    decision.bestMatch ?? decision.candidates[0]?.card ?? null;
  if (targetCardForFoil) {
    let regionalAnalysis = null;
    try {
      regionalAnalysis = await analyzeCardRegionsForFoil(
        preprocessed ? preprocessed.normalizedBuffer : rawFrontBuffer,
        gameSlug
      );
    } catch {
      regionalAnalysis = null;
    }

    const foilDetection = classifyCardFinish({
      gameSlug,
      catalogCard: targetCardForFoil,
      regionalAnalysis,
      visionCues: extraction.foilCues ?? { finishHint: extraction.finishHint },
      isSingleImage: true,
    });
    decision.foilDetection = foilDetection;

    // Compute separate reference price range across all known finishes for display only
    const finishPricesMap =
      targetCardForFoil.metadata?.finishPrices &&
      typeof targetCardForFoil.metadata.finishPrices === "object"
        ? (targetCardForFoil.metadata.finishPrices as Record<string, number | null>)
        : null;
    const allPrices = finishPricesMap
      ? Object.values(finishPricesMap).filter(
          (v): v is number => typeof v === "number" && v > 0
        )
      : targetCardForFoil.marketValue && targetCardForFoil.marketValue > 0
        ? [targetCardForFoil.marketValue]
        : [];
    if (allPrices.length > 0 && targetCardForFoil.currency) {
      decision.referencePriceRange = {
        min: Math.min(...allPrices),
        max: Math.max(...allPrices),
        currency: targetCardForFoil.currency,
        source: targetCardForFoil.priceSource,
      };
    }

    // If finish is verified and maps to a catalog finish label, promote its exact variant price
    if (
      decision.bestMatch &&
      foilDetection.verification_status === "verified" &&
      foilDetection.catalog_finish_label
    ) {
      const exactPrice = finishPricesMap?.[foilDetection.catalog_finish_label];
      decision.bestMatch = {
        ...decision.bestMatch,
        finish: foilDetection.catalog_finish_label,
        marketValue:
          typeof exactPrice === "number" && exactPrice > 0
            ? exactPrice
            : decision.bestMatch.marketValue,
      };
    }

    // Update finishConfidence in breakdown from dedicated analyzer
    if (decision.confidenceBreakdown) {
      decision.confidenceBreakdown = {
        ...decision.confidenceBreakdown,
        finishConfidence:
          foilDetection.verification_status === "unknown"
            ? null
            : foilDetection.finish_confidence,
      };
    }
  }

  // Sports cards may auto-match only on an exact catalog ID. Otherwise keep
  // the row in review so the top candidates are selectable in the UI.
  if (
    gameSlug === "sports" &&
    decision.status === "matched" &&
    decision.bestMatch?.metadata?.exactCatalogId !== true
  ) {
    decision.status = "needs_review";
    decision.verificationTier = "possible_match";
    decision.bestMatch = null;
    decision.reviewReason =
      "No exact sports catalog ID found. Pick the correct card from the top candidates.";
  }

  if (!decision.diagnosticReason) {
    if (decision.status === "failed") {
      decision.diagnosticReason = extraction.diagnosticReason ??
        getVisionDiagnosticReason(
          new Error(extraction.error ?? decision.reviewReason ?? "Vision error")
        );
    } else if (decision.status === "needs_review") {
      const missingReason = getMissingRequiredFieldsReason(extraction);
      if (missingReason) {
        decision.diagnosticReason = missingReason;
      } else if (
        decision.reviewReason === CATALOG_MISS_REASON ||
        decision.reviewReason?.startsWith("No matching card found")
      ) {
        decision.diagnosticReason = CATALOG_MISS_REASON;
      } else if (typeof decision.confidenceScore === "number") {
        decision.diagnosticReason = lowConfidenceReason(decision.confidenceScore);
      } else {
        decision.diagnosticReason =
          decision.reviewReason?.split(".")[0]?.slice(0, 100) || "Needs review";
      }
    }
  }

  attachCardIdentification(decision);
  decision.processingTimeMs = Date.now() - startMs;
  console.info(
    JSON.stringify({
      event: "scan_recognition_result",
      scanItemId: input.scanItemId ?? null,
      status: decision.status,
      verificationTier: decision.verificationTier ?? null,
      gameSlug,
      routeSource: route.source,
      gameCrops: gameCrops.map((crop) => crop.name),
      cardName: extraction.cardName,
      cardNumber: extraction.cardNumber,
      setCode,
      raritySymbol: extraction.raritySymbol ?? null,
      finishHint: extraction.finishHint ?? null,
      finishType: decision.foilDetection?.finish_type ?? null,
      finishStatus: decision.foilDetection?.verification_status ?? null,
      confidence: decision.confidenceScore,
      candidateCount: decision.candidates.length,
      catalogFallbackTier,
      catalogProvider: decision.catalogProvider,
      reviewReason: decision.reviewReason,
      originalDimensions: preprocessed
        ? `${preprocessed.diagnostics.originalWidth}x${preprocessed.diagnostics.originalHeight}`
        : null,
      processedDimensions: preprocessed
        ? `${preprocessed.diagnostics.processedWidth}x${preprocessed.diagnostics.processedHeight}`
        : null,
      originalBytes: preprocessed?.diagnostics.originalBytes ?? rawFrontBuffer.length,
      processedBytes: preprocessed?.diagnostics.processedBytes ?? null,
      jpegQuality: preprocessed?.diagnostics.jpegQuality ?? null,
      storedUploadSha256: preprocessed?.diagnostics.originalSha256 ?? null,
      originalCaptureSha256: preprocessed?.diagnostics.originalSha256 ?? null,
      geminiImageSha256: preprocessed?.diagnostics.processedSha256 ?? null,
      geminiImageDimensions: preprocessed
        ? `${preprocessed.diagnostics.processedWidth}x${preprocessed.diagnostics.processedHeight}`
        : null,
      analysisTrimUsed: preprocessed?.diagnostics.wasTrimmedForAnalysis ?? false,
      sharpnessScore: preprocessed?.quality.sharpnessScore ?? null,
      glareRatio: preprocessed?.quality.glareRatio ?? null,
      processingTimeMs: decision.processingTimeMs,
    })
  );
  return decision;
}
