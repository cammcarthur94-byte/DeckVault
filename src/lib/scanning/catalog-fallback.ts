import type {
  CatalogCardResult,
  RecognitionDecision,
  VisionExtractionResult,
} from "@/lib/scanning/types";
import {
  searchCatalogByGame,
  type CatalogSearchParams,
} from "@/lib/scanning/catalog-adapters";
import {
  evaluateRecognitionDecision,
  scoreCandidate,
} from "@/lib/scanning/ranker";
import { areSetCodesEquivalent } from "@/lib/scanning/symbol-catalog";

export type CatalogFallbackTier = 1 | 2 | 3;

export interface CatalogFallbackResult {
  decision: RecognitionDecision;
  tier: CatalogFallbackTier;
}

/**
 * Normalizes a collector number for matching: strips punctuation differences,
 * "#", and leading zeros in every numeric token (OGN 042/298 == OGN-042/298).
 */
export function normalizeCardNumberForMatch(
  value: string | null | undefined
): string {
  const raw = (value ?? "").trim().toLowerCase().replace(/#/g, "");
  if (!raw) return "";
  return raw
    .split("/")
    .map((part) =>
      part
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((token) =>
          token.replace(/\d+/g, (digits) => digits.replace(/^0+(?=\d)/, ""))
        )
        .join("")
    )
    .join("/");
}

export function cardNumberDenominator(
  value: string | null | undefined
): number | null {
  const normalized = normalizeCardNumberForMatch(value);
  const slashIndex = normalized.indexOf("/");
  if (slashIndex < 0) return null;
  const denominatorPart = normalized.slice(slashIndex + 1);
  const match = denominatorPart.match(/(\d{1,4})$/);
  if (!match) return null;
  const n = Number.parseInt(match[1], 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function normalizeLoose(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function nameSimilarity(
  a: string | null | undefined,
  b: string | null | undefined
): number {
  const na = normalizeLoose(a);
  const nb = normalizeLoose(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.9;

  const tokensA = new Set(na.split(" ").filter(Boolean));
  const tokensB = new Set(nb.split(" ").filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap += 1;
  }
  return overlap / Math.max(tokensA.size, tokensB.size);
}

function sportsCatalogFields(
  extraction: VisionExtractionResult
): Partial<CatalogSearchParams> {
  const s = extraction.sportsMetadata;
  if (!s) return {};
  return {
    playerName: s.player_name ?? extraction.cardName ?? undefined,
    brand: s.brand ?? undefined,
    parallelColor: s.parallel_color ?? undefined,
    serialNumber: s.serial_number ?? undefined,
    releaseYear: s.year ?? extraction.copyrightYear ?? undefined,
  };
}

function dedupeCards(cards: CatalogCardResult[]): CatalogCardResult[] {
  const map = new Map<string, CatalogCardResult>();
  for (const c of cards) {
    const key = `${c.externalProvider}:${c.externalId}:${c.finish ?? ""}`;
    if (!map.has(key)) map.set(key, c);
  }
  return Array.from(map.values());
}

function numberMatches(card: CatalogCardResult, normalizedNumber: string): boolean {
  return (
    Boolean(normalizedNumber) &&
    normalizeCardNumberForMatch(card.cardNumber) === normalizedNumber
  );
}

function setMatchesTier1(
  gameSlug: string,
  card: CatalogCardResult,
  setCode: string | null,
  setName: string | null
): boolean {
  const codeOk =
    Boolean(setCode && card.setCode) &&
    (normalizeLoose(setCode) === normalizeLoose(card.setCode) ||
      areSetCodesEquivalent(gameSlug, setCode, card.setCode));
  const nameOk =
    Boolean(setName && card.setName) &&
    (nameSimilarity(setName, card.setName) >= 0.9 ||
      normalizeLoose(card.setName).includes(normalizeLoose(setName)) ||
      normalizeLoose(setName).includes(normalizeLoose(card.setName)));
  return codeOk || nameOk;
}

function hpDigits(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const digits = String(value).replace(/[^\d]/g, "");
  return digits || null;
}

/**
 * Tier 1: exact match on set_code (or set_name) + normalized card_number.
 */
export async function findTier1Cards(params: {
  extraction: VisionExtractionResult;
  gameSlug: string;
  setCode: string | null;
  setName: string | null;
  existingCards?: CatalogCardResult[];
}): Promise<{ cards: CatalogCardResult[]; provider: string }> {
  const { extraction, gameSlug, setCode, setName } = params;
  const normalizedNumber = normalizeCardNumberForMatch(extraction.cardNumber);
  if (!normalizedNumber) return { cards: [], provider: "none" };

  const existing = (params.existingCards ?? []).filter(
    (c) =>
      numberMatches(c, normalizedNumber) &&
      setMatchesTier1(gameSlug, c, setCode, setName)
  );

  const attempts: CatalogSearchParams[] = [];
  const name = extraction.cardName?.trim() || "";
  if (setCode || setName) {
    const sportsFields = sportsCatalogFields(extraction);
    attempts.push({
      gameSlug,
      query: name,
      cardNumber: normalizedNumber,
      setCode,
      setName,
      language: extraction.language ?? undefined,
      ...sportsFields,
      limit: 12,
    });
    attempts.push({
      gameSlug,
      query: "",
      cardNumber: normalizedNumber,
      setCode,
      setName,
      language: extraction.language ?? undefined,
      ...sportsFields,
      limit: 12,
    });
  }

  const found: CatalogCardResult[] = [...existing];
  let provider = "none";

  for (const attempt of attempts) {
    const res = await searchCatalogByGame(attempt);
    if (res.providerStatus === "ok" && res.provider !== "none") {
      provider = res.provider;
    }
    for (const c of res.cards) {
      if (
        numberMatches(c, normalizedNumber) &&
        setMatchesTier1(gameSlug, c, setCode, setName)
      ) {
        found.push(c);
      }
    }
    if (dedupeCards(found).length > 0) break;
  }

  return { cards: dedupeCards(found).slice(0, 12), provider };
}

/**
 * Tier 2: match on card_name + card_number (or collector denominator) across sets.
 * Fixes cases where the set symbol or set code was misread.
 */
export async function findTier2Cards(params: {
  extraction: VisionExtractionResult;
  gameSlug: string;
  existingCards?: CatalogCardResult[];
}): Promise<{ cards: CatalogCardResult[]; provider: string }> {
  const { extraction, gameSlug } = params;
  const isSports = gameSlug === "sports";
  const name = isSports
    ? extraction.sportsMetadata?.player_name?.trim() ||
      extraction.cardName?.trim() ||
      ""
    : extraction.cardName?.trim() || "";
  const normalizedNumber = normalizeCardNumberForMatch(extraction.cardNumber);
  const denominator = cardNumberDenominator(extraction.cardNumber);
  if (!name || (!normalizedNumber && denominator === null)) {
    return { cards: [], provider: "none" };
  }

  const matches = (c: CatalogCardResult) => {
    const cardName = isSports
      ? typeof c.metadata?.playerName === "string"
        ? c.metadata.playerName
        : c.cardName
      : c.cardName;
    if (nameSimilarity(name, cardName) < 0.5) return false;
    const cardNumber = normalizeCardNumberForMatch(c.cardNumber);
    const numberMatch =
      Boolean(normalizedNumber) && cardNumber === normalizedNumber;
    const denominatorMatch =
      denominator !== null && cardNumberDenominator(c.cardNumber) === denominator;
    return numberMatch || denominatorMatch;
  };

  const found: CatalogCardResult[] = (params.existingCards ?? []).filter(matches);
  let provider = "none";

  if (found.length === 0) {
    const attempts: CatalogSearchParams[] = [];
    const sportsFields = sportsCatalogFields(extraction);
    if (normalizedNumber) {
      attempts.push({
        gameSlug,
        query: name,
        cardNumber: normalizedNumber,
        language: extraction.language ?? undefined,
        ...sportsFields,
        limit: 50,
      });
    }
    attempts.push({
      gameSlug,
      query: name,
      language: extraction.language ?? undefined,
      ...sportsFields,
      limit: 50,
    });
    attempts.push({
      gameSlug,
      query: name,
      fuzzy: true,
      language: extraction.language ?? undefined,
      ...sportsFields,
      limit: 50,
    });
    for (const attempt of attempts) {
      const res = await searchCatalogByGame(attempt);
      if (res.providerStatus === "ok" && res.provider !== "none") {
        provider = res.provider;
      }
      for (const c of res.cards) {
        if (matches(c)) found.push(c);
      }
      if (dedupeCards(found).length > 0) break;
    }
  }

  // If multiple sets share the number/denominator, keep the strongest name matches first.
  const cards = dedupeCards(found)
    .sort(
      (a, b) =>
        nameSimilarity(name, b.cardName) - nameSimilarity(name, a.cardName)
    )
    .slice(0, 6);
  return { cards, provider };
}

/**
 * Tier 3: fuzzy match on card_name + set_name, returning up to 3 candidates.
 * Sports uses player_name + year + brand instead of TCG set names.
 */
export async function findTier3Cards(params: {
  extraction: VisionExtractionResult;
  gameSlug: string;
  setName: string | null;
}): Promise<{ cards: CatalogCardResult[]; provider: string }> {
  const { extraction, gameSlug, setName } = params;
  const isSports = gameSlug === "sports";
  const sportsName = extraction.sportsMetadata?.player_name?.trim() || "";
  const name = isSports
    ? sportsName || extraction.cardName?.trim() || ""
    : extraction.cardName?.trim() || "";
  if (!name) return { cards: [], provider: "none" };

  const extractedHp = hpDigits(extraction.hp);
  const sportsYear =
    extraction.sportsMetadata?.year ?? extraction.copyrightYear ?? null;
  const sportsBrand = extraction.sportsMetadata?.brand?.trim() || null;
  const attempts: CatalogSearchParams[] = [];
  const sportsFields = sportsCatalogFields(extraction);
  if (setName?.trim()) {
    attempts.push({
      gameSlug,
      query: name,
      setName: setName.trim(),
      fuzzy: true,
      language: extraction.language ?? undefined,
      ...sportsFields,
      limit: 12,
    });
  }
  attempts.push({
    gameSlug,
    query: name,
    fuzzy: true,
    language: extraction.language ?? undefined,
    ...sportsFields,
    limit: 12,
  });
  attempts.push({
    gameSlug,
    query: name,
    language: extraction.language ?? undefined,
    ...sportsFields,
    limit: 12,
  });

  const scored = new Map<string, { card: CatalogCardResult; score: number }>();
  let provider = "none";

  for (const attempt of attempts) {
    const res = await searchCatalogByGame(attempt);
    if (res.providerStatus === "ok" && res.provider !== "none") {
      provider = res.provider;
    }
    for (const c of res.cards) {
      if (isSports) {
        const cardPlayer =
          typeof c.metadata?.playerName === "string"
            ? c.metadata.playerName
            : c.cardName;
        const nameSim = nameSimilarity(name, cardPlayer);
        if (nameSim < 0.34) continue;
        const cardYear =
          c.releaseYear ??
          (typeof c.metadata?.year === "number" ? c.metadata.year : null);
        const yearMatch = Boolean(
          sportsYear && cardYear && Math.abs(sportsYear - cardYear) <= 1
        );
        const cardBrand =
          typeof c.metadata?.brand === "string"
            ? c.metadata.brand
            : c.setName;
        const brandSim = sportsBrand ? nameSimilarity(sportsBrand, cardBrand) : 0;
        const composite = nameSim * 0.65 + (yearMatch ? 0.2 : 0) + brandSim * 0.15;
        const key = `${c.externalProvider}:${c.externalId}:${c.finish ?? ""}`;
        const previous = scored.get(key);
        if (!previous || composite > previous.score) {
          scored.set(key, { card: c, score: composite });
        }
        continue;
      }

      const nameSim = nameSimilarity(name, c.cardName);
      if (nameSim < 0.34) continue;
      const cardHp = hpDigits(c.metadata?.hp);
      const hpMatch = Boolean(extractedHp && cardHp && extractedHp === cardHp);
      const setSim = setName ? nameSimilarity(setName, c.setName) : 0;
      const composite = nameSim * 0.6 + setSim * 0.25 + (hpMatch ? 0.15 : 0);
      const key = `${c.externalProvider}:${c.externalId}:${c.finish ?? ""}`;
      const previous = scored.get(key);
      if (!previous || composite > previous.score) {
        scored.set(key, { card: c, score: composite });
      }
    }
    if (scored.size >= 3) break;
  }

  const cards = Array.from(scored.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((s) => s.card);
  return { cards, provider };
}

function buildFallbackDecision(params: {
  extraction: VisionExtractionResult;
  cards: CatalogCardResult[];
  provider: string;
  reason: string;
  conditionEstimate: RecognitionDecision["conditionEstimate"];
  maxCandidates: number;
}): RecognitionDecision | null {
  const ranked = params.cards
    .map((card) => scoreCandidate(params.extraction, card))
    .sort((a, b) => b.confidenceScore - a.confidenceScore)
    .slice(0, params.maxCandidates);
  if (ranked.length === 0) return null;
  const top = ranked[0];
  const conditionEstimate = params.extraction.imageQuality.isAdequateForCondition
    ? params.conditionEstimate
    : "review_required";

  return {
    status: "needs_review",
    verificationTier: "possible_match",
    confidenceScore: top.confidenceScore,
    confidenceBreakdown: top.confidenceBreakdown,
    bestMatch: null,
    candidates: ranked,
    conditionEstimate,
    imageQualityNotes: params.extraction.imageQuality.notes.join("; "),
    reviewReason: params.reason,
    uncertainFields: Array.from(
      new Set([...(params.extraction.evidence?.uncertainFields ?? []), "set"])
    ),
    extraction: params.extraction,
    catalogProvider: params.provider,
  };
}

/**
 * 3-tier catalog fallback run before a card is marked "Unidentified Card":
 * Tier 1 exact set + normalized number; Tier 2 name + denominator across sets;
 * Tier 3 fuzzy name + HP/set name (top 3 candidates).
 */
export async function runThreeTierCatalogFallback(params: {
  extraction: VisionExtractionResult;
  gameSlug: string;
  setCode: string | null;
  setName: string | null;
  conditionEstimate: RecognitionDecision["conditionEstimate"];
  existingCards?: CatalogCardResult[];
  baseProvider?: string;
}): Promise<CatalogFallbackResult | null> {
  const { extraction, gameSlug } = params;
  const baseProvider = params.baseProvider ?? "none";

  // -------- Tier 1 --------
  const tier1 = await findTier1Cards({
    extraction,
    gameSlug,
    setCode: params.setCode,
    setName: params.setName,
    existingCards: params.existingCards,
  });
  if (tier1.cards.length > 0) {
    const provider = tier1.provider !== "none" ? tier1.provider : baseProvider;
    const evaluated = evaluateRecognitionDecision(extraction, tier1.cards, provider);
    if (evaluated.status === "matched") {
      return { decision: evaluated, tier: 1 };
    }
    if (evaluated.candidates.length > 0) {
      return { decision: evaluated, tier: 1 };
    }
    const relaxed = buildFallbackDecision({
      extraction,
      cards: tier1.cards,
      provider,
      reason:
        "Tier 1 fallback: exact set + collector number match — confirm the card details.",
      conditionEstimate: params.conditionEstimate,
      maxCandidates: 3,
    });
    if (relaxed) return { decision: relaxed, tier: 1 };
  }

  // -------- Tier 2 --------
  const tier2 = await findTier2Cards({
    extraction,
    gameSlug,
    existingCards: params.existingCards,
  });
  if (tier2.cards.length > 0) {
    const provider = tier2.provider !== "none" ? tier2.provider : baseProvider;
    const denominator = cardNumberDenominator(extraction.cardNumber);
    const decision = buildFallbackDecision({
      extraction,
      cards: tier2.cards,
      provider,
      reason: `Tier 2 fallback: matched card name + collector number ${denominator ? `/${denominator}` : extraction.cardNumber ?? ""} across sets — confirm the set.`,
      conditionEstimate: params.conditionEstimate,
      maxCandidates: 3,
    });
    if (decision) return { decision, tier: 2 };
  }

  // -------- Tier 3 --------
  const tier3 = await findTier3Cards({
    extraction,
    gameSlug,
    setName: params.setName,
  });
  if (tier3.cards.length > 0) {
    const provider = tier3.provider !== "none" ? tier3.provider : baseProvider;
    const decision = buildFallbackDecision({
      extraction,
      cards: tier3.cards,
      provider,
      reason:
        "Tier 3 fallback: fuzzy card name match — pick the correct card from the top candidates.",
      conditionEstimate: params.conditionEstimate,
      maxCandidates: 3,
    });
    if (decision) return { decision, tier: 3 };
  }

  return null;
}
