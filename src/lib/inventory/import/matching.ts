import {
  searchCatalogByGame,
  type CatalogSearchParams,
} from "@/lib/scanning/catalog-adapters";
import { evaluateRecognitionDecision, scoreCandidate } from "@/lib/scanning/ranker";
import { resolveSetFromSymbols } from "@/lib/scanning/symbol-catalog";
import type {
  CatalogCardResult,
  VisionExtractionResult,
} from "@/lib/scanning/types";
import type {
  ImportCandidate,
  ImportRowMatch,
  NormalizedImportRow,
} from "@/lib/inventory/import/types";

function variantHintsFor(row: NormalizedImportRow): string[] {
  const hints = new Set<string>();
  const printing = (row.printing ?? "").toLowerCase();
  const edition = (row.edition ?? "").toLowerCase();
  const finish = (row.finish ?? "").toLowerCase();
  if (printing.includes("alt")) hints.add("alt_art");
  if (printing.includes("full")) hints.add("full_art");
  if (printing.includes("borderless")) hints.add("borderless");
  if (printing.includes("showcase")) hints.add("showcase");
  if (printing.includes("extended")) hints.add("extended_art");
  if (printing.includes("promo") || edition.includes("promo")) hints.add("promo");
  if (edition.includes("1st") || edition.includes("first")) hints.add("first_edition");
  if (finish.includes("reverse")) hints.add("reverse_holo");
  if (finish.includes("etched")) hints.add("etched");
  return Array.from(hints);
}

function toExtraction(
  row: NormalizedImportRow,
  overrides?: { gameSlug?: string; language?: string }
): VisionExtractionResult {
  return {
    provider: "import",
    gameSlug: overrides?.gameSlug ?? row.gameSlug,
    cardName: row.cardName,
    cardNumber: row.collectorNumber,
    setName: row.setName,
    setCode: row.setCode,
    setSymbolDescription: null,
    raritySymbol: row.rarity,
    language: overrides?.language ?? row.language,
    finishHint: row.finish,
    editionHint: row.edition,
    variantHints: variantHintsFor(row),
    isGraded: false,
    ocrLines: [],
    conditionEstimate: "near_mint",
    imageQuality: {
      isAdequateForCondition: true,
      hasBackImage: false,
      notes: [],
    },
  };
}

function toCandidates(
  ranked: Array<{
    card: CatalogCardResult;
    confidenceScore: number;
    confidenceBreakdown?: ImportCandidate["confidenceBreakdown"];
    matchedSignals: string[];
    conflicts: string[];
    uncertainties?: string[];
    distinguishingNotes: string;
  }>
): ImportCandidate[] {
  return ranked.slice(0, 5).map((candidate) => ({
    card: candidate.card,
    confidenceScore: candidate.confidenceScore,
    confidenceBreakdown: candidate.confidenceBreakdown,
    matchedSignals: candidate.matchedSignals,
    conflicts: candidate.conflicts,
    uncertainties: candidate.uncertainties,
    distinguishingNotes: candidate.distinguishingNotes,
  }));
}

function manualMatch(
  row: NormalizedImportRow,
  candidate: CatalogCardResult,
  reason: string
): ImportRowMatch {
  const extraction = toExtraction(row);
  const scored = scoreCandidate(extraction, candidate);
  return {
    status: "matched",
    confidenceScore: 0.99,
    confidenceBreakdown: {
      cardIdentityConfidence: 0.99,
      setConfidence: 0.95,
      exactVariantConfidence: 0.95,
      finishConfidence: row.finish ? 0.95 : null,
      conditionConfidence: row.condition ? 0.65 : null,
    },
    matchMethod: "manual",
    reason,
    bestMatch: candidate,
    candidates: [toCandidates([scored])[0]],
  };
}

/**
 * Matches an imported row against the existing free catalog system.
 * Priority: provider ID (Scryfall) -> game+set+number -> game+set+name+language
 * -> game+name -> fuzzy name. Contradictory variants are never auto-approved.
 */
export async function matchImportRow(
  row: NormalizedImportRow
): Promise<ImportRowMatch> {
  if (row.manualConfirmed && row.manualCandidate) {
    if (row.gameSlug && row.manualCandidate.gameSlug !== row.gameSlug) {
      return {
        status: "needs_review",
        confidenceScore: null,
        matchMethod: "manual",
        reason: `Manual selection is for ${row.manualCandidate.gameSlug}, not ${row.gameSlug}`,
        bestMatch: null,
        candidates: [],
      };
    }
    return manualMatch(row, row.manualCandidate, "Candidate manually confirmed by user");
  }

  const extraction = toExtraction(row);

  if (row.scryfallId && row.gameSlug && row.gameSlug !== "mtg") {
    return {
      status: "needs_review",
      confidenceScore: null,
      matchMethod: "scryfall_id",
      reason: `Scryfall ID is a Magic identifier but the row game is ${row.gameSlug}`,
      bestMatch: null,
      candidates: [],
    };
  }

  if (row.scryfallId && row.gameSlug === "mtg") {
    const byId = await searchCatalogByGame({
      gameSlug: "mtg",
      query: "",
      externalId: row.scryfallId,
      limit: 1,
    });
    if (byId.providerStatus !== "ok") {
      return {
        status: "needs_review",
        confidenceScore: null,
        matchMethod: "scryfall_id",
        reason: byId.message || "Scryfall lookup failed; retry or select manually",
        bestMatch: null,
        candidates: [],
      };
    }
    const card = byId.cards[0];
    if (!card) {
      return {
        status: "unmatched",
        confidenceScore: null,
        matchMethod: "scryfall_id",
        reason: `Scryfall ID ${row.scryfallId} did not resolve to a card`,
        bestMatch: null,
        candidates: [],
      };
    }
    const scored = scoreCandidate(extraction, card);
    if (scored.conflicts.length > 0) {
      return {
        status: "needs_review",
        confidenceScore: scored.confidenceScore,
        confidenceBreakdown: scored.confidenceBreakdown,
        matchMethod: "scryfall_id",
        reason: `Scryfall ID resolved to ${card.cardName} ${card.setCode ?? ""} #${card.cardNumber ?? "?"}, but imported fields conflict: ${scored.conflicts.join(", ")}`,
        bestMatch: null,
        candidates: toCandidates([scored]),
      };
    }
    return {
      status: "matched",
      confidenceScore: 0.99,
      confidenceBreakdown: scored.confidenceBreakdown,
      matchMethod: "scryfall_id",
      reason: null,
      bestMatch: card,
      candidates: toCandidates([scored]),
    };
  }

  if (!row.gameSlug) {
    return {
      status: "unmatched",
      confidenceScore: null,
      matchMethod: "none",
      reason: "Game is missing; choose a game or search the catalog manually",
      bestMatch: null,
      candidates: [],
    };
  }

  const resolvedSet = resolveSetFromSymbols({
    gameSlug: row.gameSlug,
    setCode: row.setCode,
    setName: row.setName,
    setSymbolDescription: null,
  });
  const setCode = resolvedSet.canonicalSetCode || row.setCode;
  const setName = resolvedSet.canonicalSetName || row.setName;

  const base: Omit<CatalogSearchParams, "query" | "fuzzy"> = {
    gameSlug: row.gameSlug,
    cardNumber: row.collectorNumber,
    setCode,
    setName,
    language: row.language,
    limit: 12,
  };
  const attempts: Array<{ params: CatalogSearchParams; method: ImportRowMatch["matchMethod"] }> = [];
  if (row.collectorNumber && (setCode || setName)) {
    attempts.push({ params: { ...base, query: "" }, method: "game_set_number" });
  }
  if (row.collectorNumber) {
    attempts.push({
      params: { ...base, query: "", setCode: null, setName: null },
      method: "game_set_number",
    });
  }
  if (row.cardName && (setCode || setName)) {
    attempts.push({
      params: { ...base, query: row.cardName, cardNumber: null },
      method: "game_set_name_language",
    });
  }
  if (row.cardName) {
    attempts.push({
      params: {
        ...base,
        query: row.cardName,
        cardNumber: null,
        setCode: null,
        setName: null,
      },
      method: "game_name_printing",
    });
    attempts.push({
      params: {
        ...base,
        query: row.cardName,
        cardNumber: null,
        setCode: null,
        setName: null,
        fuzzy: true,
      },
      method: "fuzzy_name",
    });
  }

  let chosen: { response: Awaited<ReturnType<typeof searchCatalogByGame>>; method: ImportRowMatch["matchMethod"] } | null = null;
  for (const attempt of attempts) {
    const response = await searchCatalogByGame(attempt.params);
    if (response.providerStatus !== "ok") {
      return {
        status: "needs_review",
        confidenceScore: null,
        matchMethod: attempt.method,
        reason: response.message || "Catalog provider is unavailable; retry or match manually",
        bestMatch: null,
        candidates: [],
      };
    }
    if (response.cards.length > 0) {
      chosen = { response, method: attempt.method };
      break;
    }
  }

  if (!chosen) {
    return {
      status: "unmatched",
      confidenceScore: null,
      matchMethod: "none",
      reason: "No matching card found in trusted free catalogs",
      bestMatch: null,
      candidates: [],
    };
  }

  const decision = evaluateRecognitionDecision(
    extraction,
    chosen.response.cards,
    chosen.response.provider
  );
  if (decision.status === "matched" && decision.bestMatch) {
    return {
      status: "matched",
      confidenceScore: decision.confidenceScore,
      confidenceBreakdown: decision.confidenceBreakdown,
      matchMethod: chosen.method,
      reason: null,
      bestMatch: decision.bestMatch,
      candidates: toCandidates(decision.candidates),
    };
  }

  const candidates = toCandidates(decision.candidates);
  if (candidates.length > 0) {
    if (row.manualConfirmed && row.selectedCandidate) {
      const selected = candidates.find(
        (candidate) =>
          candidate.card.externalProvider === row.selectedCandidate?.externalProvider &&
          candidate.card.externalId === row.selectedCandidate?.externalId
      );
      if (selected) {
        return manualMatch(
          row,
          selected.card,
          "Selected catalog candidate confirmed by user"
        );
      }
      return {
        status: "needs_review",
        confidenceScore: decision.confidenceScore,
        confidenceBreakdown: decision.confidenceBreakdown,
        matchMethod: chosen.method,
        reason: "Selected candidate no longer appears in catalog results. Recheck the match.",
        bestMatch: null,
        candidates,
      };
    }
    return {
      status: "needs_review",
      confidenceScore: decision.confidenceScore,
      confidenceBreakdown: decision.confidenceBreakdown,
      matchMethod: chosen.method,
      reason: decision.reviewReason || "Multiple or uncertain catalog matches",
      bestMatch: null,
      candidates,
    };
  }

  return {
    status: "unmatched",
    confidenceScore: decision.confidenceScore,
    confidenceBreakdown: decision.confidenceBreakdown,
    matchMethod: chosen.method,
    reason: decision.reviewReason || "No reliable match after conflict checks",
    bestMatch: null,
    candidates: [],
  };
}
