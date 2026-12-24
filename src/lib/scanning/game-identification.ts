import {
  getGameConfig,
  getGameConfigId,
  type CardIdentification,
  type CardIdentificationCandidate,
  type GameConfig,
  type SportsMetadata,
} from "@/config/games";
import type {
  CatalogCardResult,
  ConditionEstimate,
  RankedCandidate,
  RecognitionDecision,
  VisionExtractionResult,
} from "@/lib/scanning/types";
import { buildPokemonIdentification } from "@/lib/scanning/pokemon-recognition";
import {
  normalizeGameRarity,
  resolveSportsRarity,
} from "@/lib/scanning/game-rarity";
import {
  expandSetCodeToName,
  inferSetCodeFromCardNumber,
} from "@/lib/scanning/set-code-expansion";

const CONDITION_MAP: Record<Exclude<ConditionEstimate, "review_required">, string> = {
  near_mint: "NM",
  lightly_played: "LP",
  moderately_played: "MP",
  heavily_played: "HP",
  damaged: "DMG",
};

export interface BuildCardIdentificationInput {
  extraction: VisionExtractionResult;
  matchedCard?: CatalogCardResult | null;
  topCandidate?: CatalogCardResult | null;
  candidates?: Array<Pick<RankedCandidate, "card" | "confidenceScore">>;
  foilDetection?: RecognitionDecision["foilDetection"];
  conditionEstimate?: ConditionEstimate | null;
  decisionConfidence?: number | null;
}

function clampConfidence(value: number): number {
  return Number(Math.max(0, Math.min(1, value)).toFixed(3));
}

function evidenceText(extraction: VisionExtractionResult): string {
  return [
    extraction.cardName,
    extraction.setName,
    extraction.setCode,
    extraction.cardNumber,
    extraction.setSymbolDescription,
    extraction.raritySymbol,
    ...(extraction.variantHints ?? []),
    ...extraction.ocrLines,
    ...(extraction.independentOcrLines ?? []),
    extraction.evidence?.visibleCollectorNumber,
    extraction.evidence?.visibleSetCode,
    extraction.evidence?.visibleRaritySymbol,
    extraction.sportsMetadata
      ? Object.values(extraction.sportsMetadata)
          .filter((v) => v !== null && v !== undefined)
          .map(String)
          .join(" ")
      : null,
  ]
    .filter((v): v is string => Boolean(v && String(v).trim()))
    .join(" \n ");
}

function firstMatch(text: string, regex: RegExp | undefined): RegExpMatchArray | null {
  if (!regex) return null;
  const flags = regex.flags.includes("g") ? regex.flags : `${regex.flags}g`;
  const global = new RegExp(regex.source, flags);
  return global.exec(text);
}

function findIdentifierInText(
  text: string,
  regex: RegExp | undefined
): string | null {
  if (!regex) return null;
  const direct = firstMatch(text, regex);
  if (direct) return direct[0];
  for (const token of text.split(/[\s,;]+/)) {
    if (matchesRegex(token, regex)) return token;
  }
  return null;
}

function matchesRegex(value: string | null | undefined, regex: RegExp | undefined): boolean {
  if (!value || !regex) return false;
  const flags = regex.flags.replace("g", "");
  return new RegExp(`^(?:${regex.source})$`, flags).test(value.trim());
}

function compactCardNumber(value: string): string {
  return value.replace(/\s+/g, " ").replace(/\s*([-/])\s*/g, "$1").trim();
}

function normalizeFinishLabel(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  const lower = raw.toLowerCase().replace(/[_-]+/g, " ");
  if (lower.includes("reverse")) return "Reverse Holo";
  if (lower.includes("etched") || lower.includes("textured")) return "Etched / Textured";
  if (lower.includes("non foil") || lower.includes("nonfoil") || lower.includes("non holo")) {
    return "Non-Foil";
  }
  if (lower.includes("holo") || lower.includes("foil")) return "Foil";
  return raw;
}

function parseDenominator(value: string | null | undefined): number | null {
  const match = (value ?? "").match(/\/\s*0*(\d{1,4})/);
  if (!match) return null;
  const n = Number.parseInt(match[1], 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function parseNumerator(value: string | null | undefined): number | null {
  const match = (value ?? "").match(/(\d{1,4})\s*\//);
  if (!match) return null;
  const n = Number.parseInt(match[1], 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function mapCondition(
  extraction: VisionExtractionResult,
  conditionEstimate: ConditionEstimate | null | undefined
): string | null {
  const estimate = conditionEstimate ?? extraction.conditionEstimate;
  if (estimate && estimate !== "review_required") return CONDITION_MAP[estimate];
  return extraction.imageQuality.isAdequateForCondition ? "NM" : null;
}

function isGlareOrBlur(extraction: VisionExtractionResult): boolean {
  const q = extraction.imageQuality;
  return Boolean(
    q.isGlared ||
      q.isBlurry === true ||
      (q.glareRatio ?? 0) > 0.28 ||
      (q.sharpnessScore ?? 20) < 20 ||
      extraction.conditionEstimate === "review_required"
  );
}

function buildSportsMetadata(
  extraction: VisionExtractionResult,
  text: string
): SportsMetadata {
  const raw = extraction.sportsMetadata ?? null;
  const slabMatch = text.match(/\b(PSA|BGS|SGC|CGC)\b(?:\s*(?:GEM\s*MT\s*)?(\d{1,2}(?:\.\d)?))?/i);
  const serialMatch =
    raw?.serial_number?.match(/\d{1,4}\s*\/\s*\d{1,4}/)?.[0] ??
    text.match(/#?\s*(\d{1,4}\s*\/\s*\d{1,4})\b/)?.[1] ??
    null;
  const yearFromText = text.match(/\b(19\d{2}|20[0-2]\d)\b/)?.[1];
  const brandFromText = text.match(
    /\b(Topps(?:\s+Chrome|\s+Finest|\s+Heritage|\s+Series\s*[12])?|Panini(?:\s+Prizm|\s+Optic|\s+Select|\s+Mosaic|\s+Donruss|\s+Chronicles)?|Upper\s+Deck(?:\s+Young\s+Guns)?|Bowman|Donruss|Score|Select|Mosaic|Prizm|Optic|Fleer)\b/i
  )?.[1];
  const sportFromText = text.match(
    /\b(NBA|NFL|MLB|NHL|Soccer|Basketball|Baseball|Football|Hockey)\b/i
  )?.[1];

  const yearCandidate =
    raw?.year ??
    extraction.copyrightYear ??
    (yearFromText ? Number.parseInt(yearFromText, 10) : null);
  const year =
    yearCandidate && Number.isInteger(yearCandidate) ? yearCandidate : null;

  return {
    player_name: raw?.player_name?.trim() || extraction.cardName?.trim() || null,
    sport: raw?.sport?.trim() || sportFromText || null,
    team: raw?.team?.trim() || null,
    brand: raw?.brand?.trim() || brandFromText || null,
    set_name: raw?.set_name?.trim() || extraction.setName?.trim() || null,
    year,
    card_number:
      raw?.card_number?.trim() ||
      extraction.cardNumber?.trim().replace(/^#/, "") ||
      null,
    parallel_color: raw?.parallel_color?.trim() || null,
    serial_number: serialMatch ? serialMatch.replace(/\s+/g, "") : null,
    is_rookie:
      raw?.is_rookie !== null && raw?.is_rookie !== undefined
        ? raw.is_rookie
        : /\brookie\b|\brc\s+shield\b|\brc\b/i.test(text)
          ? true
          : null,
    is_autograph:
      raw?.is_autograph !== null && raw?.is_autograph !== undefined
        ? raw.is_autograph
        : /\bautograph\b|\bauto\b/i.test(text)
          ? true
          : null,
    is_graded:
      raw?.is_graded !== null && raw?.is_graded !== undefined
        ? raw.is_graded
        : extraction.isGraded || Boolean(slabMatch),
    slab_company:
      raw?.slab_company?.trim() || slabMatch?.[1]?.toUpperCase() || null,
    slab_grade: raw?.slab_grade?.trim() || slabMatch?.[2] || null,
  };
}

interface ResolvedGameFields {
  name: string | null;
  cardNumber: string | null;
  setName: string | null;
  setCode: string | null;
  rarity: string | null;
  year: number | null;
  finish: string | null;
  subGame: string | null;
  sportsMetadata: SportsMetadata | null;
  reviewReasons: string[];
}

function resolveGameFields(
  config: GameConfig,
  extraction: VisionExtractionResult,
  card: CatalogCardResult | null
): ResolvedGameFields {
  const text = evidenceText(extraction);
  const reviewReasons: string[] = [];
  const extractionUncertain = extraction.evidence?.uncertainFields ?? [];
  const glareOrBlur = isGlareOrBlur(extraction);

  let name = (extraction.cardName ?? card?.cardName ?? "").replace(/\s+/g, " ").trim() || null;
  let cardNumber = extraction.cardNumber?.trim() || card?.cardNumber || null;
  let setName = extraction.setName?.trim() || card?.setName || null;
  let setCode = extraction.setCode?.trim() || card?.setCode || null;
  let year =
    extraction.copyrightYear && Number.isInteger(extraction.copyrightYear)
      ? extraction.copyrightYear
      : card?.releaseYear ?? null;
  let finish = normalizeFinishLabel(extraction.finishHint) ?? card?.finish ?? null;
  let subGame: string | null = null;
  let sportsMetadata: SportsMetadata | null = null;

  const rawRarity =
    (config.id === "mtg" ? extraction.raritySymbol?.replace(/[★•]/g, "").trim() : null) ??
    extraction.raritySymbol ??
    card?.rarity ??
    null;
  let rarity = normalizeGameRarity(config.id, rawRarity);

  if (config.id === "mtg") {
    if (/★/.test(text) || /★/.test(extraction.cardNumber ?? "")) {
      finish = "Foil";
    } else if (/•/.test(text) || /•/.test(extraction.cardNumber ?? "")) {
      finish = "Non-Foil";
    }
    if (extraction.setCode && !matchesRegex(extraction.setCode, config.regexes.setCode)) {
      reviewReasons.push("MTG set code does not match the 3-4 character set regex");
    }
    if (extraction.cardNumber && !/\d{3,4}/.test(extraction.cardNumber)) {
      reviewReasons.push("MTG collector number is not a 3-4 digit number");
    }
  }

  if (config.id === "yugioh") {
    // Always extract the SET-EN### code first, even when Vision put a passcode in cardNumber.
    const codeMatch = text.match(
      /[A-Z0-9]{2,6}-(?:EN|DE|FR|IT|SP|ES|PT|JP|KR|AE|TC|SC)\d{2,4}/i
    );
    if (codeMatch) {
      cardNumber = codeMatch[0].toUpperCase();
      setCode = cardNumber.split("-")[0] ?? setCode;
    } else if (extraction.cardNumber && !matchesRegex(extraction.cardNumber, config.regexes.cardNumber)) {
      reviewReasons.push("Yu-Gi-Oh! SET-EN### code not found in the expected format");
    }
    if (glareOrBlur || !rarity || extractionUncertain.includes("raritySymbol")) {
      reviewReasons.push(
        "Glare or unclear foil/lettering may obscure the Yu-Gi-Oh! rarity"
      );
    }
  }

  if (config.id === "lorcana") {
    const footer = text.match(
      /\b(\d{1,3}\s*\/\s*\d{2,3})\s*[·•|]\s*([A-Za-z]{2})\s*[·•|]\s*(\d{1,2})\b/
    );
    if (footer) {
      cardNumber = footer[1].replace(/\s+/g, "");
      setCode = footer[3];
    }
    if (cardNumber) cardNumber = cardNumber.replace(/\s+/g, "");
    if (setCode && !/^\d{1,2}$/.test(setCode) && !matchesRegex(setCode, config.regexes.setCode)) {
      reviewReasons.push("Lorcana set number not verified");
    }
    if (!rarity) {
      reviewReasons.push("Lorcana rarity gem could not be mapped to the strict enum");
    }
  }

  if (config.id === "riftbound") {
    const codeMatch = findIdentifierInText(text, config.regexes.cardNumber);
    if (codeMatch) {
      cardNumber = codeMatch.toUpperCase().replace(/\s+/g, " ");
    }
    if (cardNumber) cardNumber = compactCardNumber(cardNumber);
    const setMatch = (cardNumber ?? "").match(config.regexes.setCode!);
    if (setMatch) setCode = setMatch[0].toUpperCase();
    const withoutDenominator = (cardNumber ?? "").replace(/\/\s*\d+\s*$/, "");
    const suffix = withoutDenominator.match(/(SP|[A-Za-z]|\*)$/)?.[1] ?? null;
    const numerator = parseNumerator(cardNumber);
    const denominator = parseDenominator(cardNumber);
    const overnumbered = Boolean(
      numerator && denominator && numerator > denominator
    );
    let variant: string | null = null;
    if (suffix === "*") {
      variant = "Signature Overnumbered";
    } else if (suffix?.toLowerCase() === "a") {
      variant = "Alternate Art";
    } else if (suffix?.toUpperCase() === "SP") {
      variant = "Special Art";
    } else if (overnumbered) {
      variant = "Overnumbered";
    }
    if (variant) rarity = variant;
    if (!rarity) {
      reviewReasons.push("Riftbound collector suffix/gem did not map to the strict enum");
    }
  }

  if (config.id === "one-piece") {
    const idRaw =
      cardNumber && matchesRegex(cardNumber, config.regexes.cardNumber)
        ? cardNumber
        : findIdentifierInText(text, config.regexes.cardNumber);
    if (idRaw) {
      cardNumber = idRaw.toUpperCase();
      const prefix =
        cardNumber.match(/^([A-Z]+\d*)-/)?.[1] ??
        (cardNumber.startsWith("P-") ? "P" : setCode) ??
        inferSetCodeFromCardNumber(config.id, cardNumber);
      if (prefix) setCode = prefix;
    }
    if (setCode) {
      const expanded = expandSetCodeToName(config.id, setCode);
      if (expanded) setName = expanded;
      if (setCode === "P" && !rarity) {
        rarity = normalizeGameRarity(config.id, "P");
      }
    }
    const hasParallelStar =
      /★/.test(extraction.raritySymbol ?? "") ||
      /★/.test(extraction.cardNumber ?? "") ||
      (extraction.variantHints ?? []).some((h) => /parallel|alt[_\s-]?art/i.test(h)) ||
      /parallel/i.test(text);
    if (hasParallelStar) {
      const base = finish && finish !== "Non-Foil" ? finish : "Foil";
      finish = `${base} / Parallel / Alternate Art`;
    }
    if (!rarity) {
      reviewReasons.push("One Piece rarity box did not map to the strict enum");
    }
  }

  if (config.id === "dragon-ball-super") {
    const idRaw =
      cardNumber && matchesRegex(cardNumber, config.regexes.cardNumber)
        ? cardNumber
        : findIdentifierInText(text, config.regexes.cardNumber);
    if (idRaw) {
      cardNumber = idRaw.toUpperCase();
      const prefix = cardNumber.split("-")[0] ?? setCode;
      if (prefix) setCode = prefix;
      if (/^(?:FB|FS)\d{2}$/.test(prefix)) subGame = "Fusion World";
      else if (/^(?:BT|SD|EX)\d{2}$/.test(prefix)) subGame = "Masters";
    }
    if (!rarity) {
      reviewReasons.push("Dragon Ball Super rarity code did not map to the strict enum");
    }
    if (glareOrBlur) {
      reviewReasons.push("Glare or blur may hide the Dragon Ball Super rarity code or ★ marker");
    }
  }

  if (config.id === "sports") {
    sportsMetadata = buildSportsMetadata(extraction, text);
    name = sportsMetadata.player_name ?? name;
    cardNumber = sportsMetadata.card_number ?? cardNumber;
    setName = sportsMetadata.set_name ?? setName;
    year = sportsMetadata.year ?? year;
    finish =
      sportsMetadata.is_autograph === true
        ? "Autograph"
        : sportsMetadata.parallel_color
          ? `Parallel (${sportsMetadata.parallel_color})`
          : finish ?? "Base";
    rarity = resolveSportsRarity(
      extraction.raritySymbol,
      sportsMetadata,
      extraction.variantHints
    );
    if (
      !extraction.imageQuality.hasBackImage &&
      (!cardNumber || !year)
    ) {
      reviewReasons.push(
        "Front photo only and card number or year is missing — check the back or slab label"
      );
    }
    if (!rarity) {
      reviewReasons.push("Sports variant/rarity did not map to the strict enum");
    }
    if (card && card.metadata?.exactCatalogId === false) {
      reviewReasons.push(
        "No exact sports catalog ID found — choose the correct card from the top candidates"
      );
    }
  }

  if (
    cardNumber &&
    config.regexes.cardNumber &&
    config.id !== "sports" &&
    !matchesRegex(cardNumber, config.regexes.cardNumber) &&
    config.id !== "lorcana" &&
    config.id !== "riftbound" &&
    config.id !== "one-piece" &&
    config.id !== "dragon-ball-super" &&
    config.id !== "yugioh"
  ) {
    reviewReasons.push(`${config.displayName} card number format not verified`);
  }

  if (config.id !== "sports") {
    const inferredCode =
      setCode ?? inferSetCodeFromCardNumber(config.id, cardNumber);
    if (inferredCode && !setCode) setCode = inferredCode;
    const expanded = expandSetCodeToName(config.id, setCode);
    if (expanded && (!setName || (config.id === "one-piece" && setCode === "P"))) {
      setName = expanded;
    } else if (
      !setName &&
      setCode &&
      (config.id === "mtg" ||
        config.id === "one-piece" ||
        config.id === "riftbound" ||
        config.id === "yugioh")
    ) {
      setName = setCode;
    }
  }

  if (glareOrBlur) {
    reviewReasons.push("Glare or blur reduces identification confidence");
  }
  if (extractionUncertain.includes("raritySymbol") && !rarity) {
    reviewReasons.push("Rarity is unreadable");
  }

  return {
    name,
    cardNumber,
    setName,
    setCode,
    rarity,
    year,
    finish,
    subGame,
    sportsMetadata,
    reviewReasons: Array.from(new Set(reviewReasons)),
  };
}

function toCandidateSummary(
  config: GameConfig,
  card: CatalogCardResult,
  confidenceScore: number | null
): CardIdentificationCandidate {
  return {
    game: config.displayName,
    name: card.cardName,
    card_number: card.cardNumber,
    set: card.setName,
    set_code: card.setCode,
    rarity: normalizeGameRarity(config.id, card.rarity) ?? card.rarity,
    year: card.releaseYear ?? null,
    finish: card.finish ?? null,
    confidence_score:
      typeof confidenceScore === "number" ? clampConfidence(confidenceScore) : null,
    market_value: card.marketValue,
    currency: card.currency,
    price_source: card.priceSource,
    external_provider: card.externalProvider,
    external_id: card.externalId,
    image_url: card.imageUrl,
  };
}

function buildTopCandidates(
  config: GameConfig,
  input: BuildCardIdentificationInput,
  fallbackCard: CatalogCardResult | null
): CardIdentificationCandidate[] {
  const candidates = input.candidates ?? [];
  const mapped = candidates.slice(0, 3).map((candidate) =>
    toCandidateSummary(config, candidate.card, candidate.confidenceScore)
  );
  if (mapped.length > 0) return mapped;
  if (fallbackCard) {
    return [
      toCandidateSummary(
        config,
        fallbackCard,
        typeof input.decisionConfidence === "number" ? input.decisionConfidence : null
      ),
    ];
  }
  return [];
}

/**
 * Builds the unified identification response for every configured game.
 * Pokémon uses the existing strict builder first, then wraps it in this schema.
 */
export function buildCardIdentification(
  input: BuildCardIdentificationInput
): CardIdentification | null {
  const gameId = getGameConfigId(input.extraction.gameSlug);
  if (!gameId) return null;
  const config = getGameConfig(gameId);
  if (!config) return null;
  const card = input.matchedCard ?? input.topCandidate ?? null;

  if (gameId === "pokemon") {
    const pokemon = buildPokemonIdentification(input);
    if (!pokemon) return null;
    return {
      game: pokemon.game,
      name: pokemon.name,
      card_number: pokemon.card_number,
      set: pokemon.set,
      set_code: pokemon.set_code,
      rarity: pokemon.rarity,
      year: pokemon.year,
      finish: pokemon.finish,
      condition: pokemon.condition,
      confidence_score: pokemon.confidence_score,
      needs_manual_review: pokemon.needs_manual_review,
      review_reason: pokemon.review_reason,
      top_candidates: buildTopCandidates(config, input, card),
    };
  }

  const fields = resolveGameFields(config, input.extraction, card);
  const reviewReasons = [...fields.reviewReasons];
  const glareOrBlur = isGlareOrBlur(input.extraction);

  const baseConfidence =
    typeof input.decisionConfidence === "number" &&
    Number.isFinite(input.decisionConfidence)
      ? input.decisionConfidence
      : card
        ? 0.86
        : 0.5;

  let confidence = baseConfidence;
  if (glareOrBlur) confidence = Math.min(confidence, 0.8);
  if (reviewReasons.length > 0) confidence = Math.min(confidence, 0.84);
  if (confidence < 0.85 && reviewReasons.length === 0) {
    reviewReasons.push("Low confidence (<85%) — verify card details");
  }
  if (!card && !input.topCandidate) {
    reviewReasons.push("Catalog match not confirmed");
  }
  confidence = clampConfidence(confidence);

  const needsManualReview = reviewReasons.length > 0;
  const reviewReason = needsManualReview
    ? reviewReasons.join("; ").slice(0, 240)
    : null;

  return {
    game: config.displayName,
    name: fields.name,
    card_number: fields.cardNumber,
    set: fields.setName,
    set_code: fields.setCode,
    rarity: fields.rarity,
    year: fields.year,
    finish: fields.finish,
    condition: mapCondition(input.extraction, input.conditionEstimate),
    confidence_score: confidence,
    needs_manual_review: needsManualReview,
    review_reason: reviewReason,
    top_candidates: buildTopCandidates(config, input, card),
    sports_metadata: fields.sportsMetadata,
    sub_game: fields.subGame,
  };
}

/** Recomputes the unified identification (and legacy Pokémon block) on a decision. */
export function attachCardIdentification(
  decision: RecognitionDecision
): RecognitionDecision {
  const input: BuildCardIdentificationInput = {
    extraction: decision.extraction,
    matchedCard: decision.bestMatch,
    topCandidate: decision.candidates[0]?.card ?? null,
    candidates: decision.candidates,
    foilDetection: decision.foilDetection ?? null,
    conditionEstimate: decision.conditionEstimate,
    decisionConfidence: decision.confidenceScore,
  };
  decision.cardIdentification = buildCardIdentification(input);
  if (getGameConfigId(decision.extraction.gameSlug) === "pokemon") {
    decision.pokemonIdentification = buildPokemonIdentification(input);
  } else {
    decision.pokemonIdentification = null;
  }
  return decision;
}
