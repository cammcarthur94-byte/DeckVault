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
import {
  computePerceptualSignature,
  fetchRemoteImageSignature,
} from "@/lib/scanning/image-compare";
import type {
  RecognitionDecision,
  VisionExtractionResult,
} from "@/lib/scanning/types";

async function searchCatalogInPriorityOrder(
  gameSlug: string,
  extraction: VisionExtractionResult,
  setCode: string | null,
  setName: string | null
) {
  const base: Omit<CatalogSearchParams, "query"> = {
    gameSlug,
    cardNumber: extraction.cardNumber,
    setCode,
    setName,
    language: extraction.language ?? undefined,
    limit: 12,
  };

  const attempts: CatalogSearchParams[] = [];
  // 1. Game + Card Name + Collector Number + Set (most precise)
  if (extraction.cardName && extraction.cardNumber && (setCode || setName)) {
    attempts.push({ ...base, query: extraction.cardName });
  }
  // 2. Game + Card Name + Collector Number (recovers if Vision misread the set)
  if (extraction.cardName && extraction.cardNumber) {
    attempts.push({
      ...base,
      query: extraction.cardName,
      setCode: null,
      setName: null,
    });
  }
  // 3. Game + Collector Number + Set (recovers if Vision misread a stylized/non-EN card name)
  if (extraction.cardNumber && (setCode || setName)) {
    attempts.push({ ...base, query: "" });
  }
  // 4. Game + Card Name + Set (recovers if Vision misread the collector number)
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
  for (const attempt of attempts) {
    const response = await searchCatalogByGame(attempt);
    lastResponse = response;
    if (response.providerStatus !== "ok") {
      // Do not hammer a rate-limited or unavailable provider with more queries.
      return response;
    }
    if (response.cards.length > 0) return response;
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
  frontImageBase64: string;
  frontMimeType: string;
  backImageBase64?: string | null;
  backMimeType?: string | null;
  gameHint?: string | null;
  languageHint?: string | null;
  supabase?: SupabaseClient | null;
}): Promise<RecognitionDecision> {
  const startMs = Date.now();

  // 1: Pixel-based perceptual signature of the scanned front image.
  let scanSignature: string | null = null;
  try {
    scanSignature = await computePerceptualSignature(
      Buffer.from(input.frontImageBase64, "base64")
    );
  } catch {
    scanSignature = null;
  }

  // 2: Vision extraction + independent local OCR cross-check.
  const extraction = await extractCardWithVision(input);
  if (scanSignature) extraction.imageSignature = scanSignature;

  if (extraction.provider === "none" || (!extraction.cardName && !extraction.cardNumber)) {
    const decision = evaluateRecognitionDecision(extraction, [], "none");
    decision.processingTimeMs = Date.now() - startMs;
    return decision;
  }

  // 3: Game-aware detection. Never default unknown cards to Pokémon.
  const gameSlug =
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
    decision.processingTimeMs = Date.now() - startMs;
    return decision;
  }
  extraction.gameSlug = gameSlug;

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
      if (
        cachedDecision.status === "matched" &&
        cachedDecision.bestMatch?.marketValue !== null
      ) {
        cachedDecision.processingTimeMs = Date.now() - startMs;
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

  // 6: Adaptive perceptual artwork comparison only when candidates need disambiguation.
  if (
    decision.status === "needs_review" &&
    decision.candidates.length >= 2 &&
    decision.candidates.length <= 5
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

  decision.processingTimeMs = Date.now() - startMs;
  console.info(
    JSON.stringify({
      event: "scan_recognition_result",
      status: decision.status,
      gameSlug,
      cardName: extraction.cardName,
      cardNumber: extraction.cardNumber,
      setCode,
      raritySymbol: extraction.raritySymbol ?? null,
      finishHint: extraction.finishHint ?? null,
      confidence: decision.confidenceScore,
      candidateCount: decision.candidates.length,
      catalogProvider: decision.catalogProvider,
      reviewReason: decision.reviewReason,
      processingTimeMs: decision.processingTimeMs,
    })
  );
  return decision;
}
