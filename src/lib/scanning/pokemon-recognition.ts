import type {
  CatalogCardResult,
  ConditionEstimate,
  PokemonCondition,
  PokemonConditionObservation,
  PokemonFinish,
  PokemonFinishObservation,
  PokemonIdentification,
  PokemonObservations,
  PokemonRarityObservation,
  RecognitionDecision,
  VisionExtractionResult,
} from "@/lib/scanning/types";
import type { FoilDetectionResult } from "@/lib/scanning/foil-detection";
import {
  areRaritiesCompatible,
  normalizeRaritySymbol,
  resolveSetFromSymbols,
} from "@/lib/scanning/symbol-catalog";
import {
  coercePokemonRarity,
  type PokemonRarity,
} from "@/lib/scanning/pokemon-rarity";
import {
  findPokemonSetByCode,
  findPokemonSetByName,
  findPokemonSetsByPrintedTotal,
  findPokemonSetsByReleaseYear,
  normalizePokemonSetCode,
  type PokemonReferenceSet,
} from "@/lib/scanning/pokemon-reference";

export const POKEMON_RARITY_DISPLAY = {
  common: "Common",
  uncommon: "Uncommon",
  rare: "Rare",
  double_rare: "Double Rare",
  ace_spec_rare: "ACE SPEC Rare",
  shiny_rare: "Shiny Rare",
  shiny_ultra_rare: "Shiny Ultra Rare",
  ultra_rare: "Ultra Rare",
  mega_attack_rare: "Mega Attack Rare",
  illustration_rare: "Illustration Rare",
  special_illustration_rare: "Special Illustration Rare",
  hyper_rare: "Hyper Rare",
  black_white_rare: "Black White Rare",
  mega_hyper_rare: "Mega Hyper Rare",
  secret_rare: "Hyper Rare",
  promo: "Promo",
} as const;

const KNOWN_RARITY_BUCKETS = new Set(Object.keys(POKEMON_RARITY_DISPLAY));

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[_\-/]+/g, " ")
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function hasAny(text: string, tokens: string[]): boolean {
  return tokens.some((t) => text.includes(t));
}

function parseCount(value: number | string | null | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const n = Number.parseInt(value.replace(/[^\d]/g, ""), 10);
    if (Number.isInteger(n)) return n;
    if (/\b(one|single)\b/i.test(value)) return 1;
    if (/\b(two|double|pair)\b/i.test(value)) return 2;
    if (/\b(three|triple)\b/i.test(value)) return 3;
  }
  return null;
}

export function mapRarityBucketToDisplay(
  bucket: string | null | undefined
): PokemonRarity | null {
  if (!bucket) return null;
  return coercePokemonRarity(
    POKEMON_RARITY_DISPLAY[bucket as keyof typeof POKEMON_RARITY_DISPLAY] ?? bucket
  );
}

/**
 * Deterministic classification of the 14 modern English Pokémon rarity symbols.
 * Maps the model's observed shape/count/fill/color/outline to the exact tier.
 */
export function classifyPokemonRarityFromObservation(
  obs: PokemonRarityObservation | null | undefined
): PokemonRarity | null {
  if (!obs) return null;

  const shapeRaw = normalizeText(obs.shape);
  const fillRaw = normalizeText(obs.fill);
  const colorRaw = normalizeText(obs.color);
  const outlineRaw = normalizeText(obs.outline);
  const count = parseCount(obs.count);

  if (!shapeRaw && count === null && !fillRaw && !colorRaw) {
    return mapRarityNameToDisplay(obs.mappedRarity);
  }

  const isFourPointed =
    hasAny(shapeRaw, [
      "four pointed",
      "four point",
      "4 pointed",
      "4 point",
      "quad",
      "sparkle",
    ]) ||
    shapeRaw.includes("fourpoint") ||
    (shapeRaw.includes("diamond") && shapeRaw.includes("star"));
  const isCircle = hasAny(shapeRaw, ["circle", "round", "dot"]);
  const isDiamond =
    shapeRaw === "diamond" ||
    (shapeRaw.includes("diamond") && !shapeRaw.includes("star"));
  const isStar =
    shapeRaw.includes("star") && !isFourPointed
      ? true
      : !isCircle && !isDiamond && !isFourPointed && shapeRaw === "";

  const isHollow = hasAny(fillRaw, ["hollow", "outline", "outlined", "open", "empty"]);
  const isMixed = hasAny(fillRaw, ["mixed", "split", "two tone", "duo", "combination"]);
  const isSolid =
    !isHollow &&
    !isMixed &&
    (hasAny(fillRaw, ["solid", "filled", "fill"]) || fillRaw === "");

  const isMagenta = hasAny(colorRaw, ["magenta", "pink", "fuchsia", "rose"]);
  const isPurple = hasAny(colorRaw, ["purple", "violet"]);
  const isGold = hasAny(colorRaw, ["gold", "yellow", "amber"]);
  const isSilver = hasAny(colorRaw, ["silver", "grey", "gray"]);
  const isBlack = hasAny(colorRaw, ["black"]);
  const isWhite = hasAny(colorRaw, ["white"]);
  const hasBlackOutline = hasAny(outlineRaw, ["black"]) && !hasAny(outlineRaw, ["white"]);

  // Mega Hyper Rare: 1 four-pointed yellow/gold diamond star with black outline.
  if (
    isFourPointed &&
    (count === 1 || count === null) &&
    isGold &&
    (hasBlackOutline || !isSilver) &&
    !isHollow
  ) {
    return "Mega Hyper Rare";
  }

  // Hollow-fill tiers.
  if (isHollow && !isMixed) {
    if (count === 2 && isGold) return "Shiny Ultra Rare";
    if (count === 1 && isGold) return "Shiny Rare";
    if (count === 2 && (isBlack || (!isGold && !isSilver && !isMagenta))) {
      return "Double Rare";
    }
  }

  // Mixed two-color tiers.
  if (isMixed || (isMagenta && hasAny(colorRaw, ["green"]))) {
    if (count === 2 || count === null) {
      if ((isMagenta || isPurple) && hasAny(colorRaw, ["green"])) {
        return "Mega Attack Rare";
      }
      if (isBlack && isWhite) return "Black White Rare";
    }
  }

  // Solid-fill tiers.
  if (isSolid || fillRaw === "") {
    if (isFourPointed) {
      if (isGold && (count === 1 || count === null)) return "Mega Hyper Rare";
      return null;
    }

    if (isCircle) {
      if (isBlack && (count === 1 || count === null)) return "Common";
      return null;
    }

    if (isDiamond && !isStar) {
      if (isBlack && (count === 1 || count === null)) return "Uncommon";
      return null;
    }

    if (isStar || shapeRaw === "" || shapeRaw.includes("star")) {
      // ACE SPEC Rare: 1 solid magenta/pink star (white outline).
      if (isMagenta && !hasAny(colorRaw, ["green"]) && (count === 1 || count === null)) {
        return "ACE SPEC Rare";
      }

      if (isGold) {
        if (count === 1) return "Illustration Rare";
        if (count === 2) return "Special Illustration Rare";
        if (count === 3) return "Hyper Rare";
        return null;
      }

      if ((isSilver || isWhite) && count === 2) return "Ultra Rare";
      if (isBlack && (count === 1 || count === null)) return "Rare";

      // Catalog labels such as "Rare Holo" fall back to Rare.
      if (isBlack && count === null) return "Rare";
    }
  }

  return mapRarityNameToDisplay(obs.mappedRarity);
}

export function mapRarityNameToDisplay(
  value: string | null | undefined
): PokemonRarity | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  const exact = coercePokemonRarity(raw);
  if (exact) return exact;
  const bucket = normalizeRaritySymbol(raw);
  if (bucket && KNOWN_RARITY_BUCKETS.has(bucket)) {
    return coercePokemonRarity(
      POKEMON_RARITY_DISPLAY[bucket as keyof typeof POKEMON_RARITY_DISPLAY]
    );
  }
  return null;
}

export interface PokemonSetVerification {
  path: "A" | "B" | "none";
  locked: boolean;
  setCode: string | null;
  setName: string | null;
  year: number | null;
  referenceSet: PokemonReferenceSet | null;
  conflicts: string[];
  notes: string[];
}

function parseCollectorDenominator(cardNumber: string | null | undefined): number | null {
  if (!cardNumber) return null;
  const match = cardNumber.match(/\/\s*0*(\d{1,4})/);
  if (!match) return null;
  const n = Number.parseInt(match[1], 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function yearClose(a: number | null | undefined, b: number | null | undefined): boolean {
  if (!a || !b) return true;
  return Math.abs(a - b) <= 1;
}

/**
 * Two-path Pokémon set & year verification:
 * - Path A (2023-2026 modern): 3-character set code box in bottom_left_crop locks
 *   set and year directly from pokemon_reference.json.
 * - Path B (1999-2023 legacy): no 3-letter box; cross-verify set symbol,
 *   copyright year, and card-number denominator against the reference catalog.
 */
export function verifyPokemonSet(input: {
  setCode?: string | null;
  setName?: string | null;
  setSymbolDescription?: string | null;
  copyrightYear?: number | null;
  cardNumber?: string | null;
  setCodeBoxDetected?: boolean | null;
  catalogSetCode?: string | null;
  catalogSetName?: string | null;
  catalogReleaseYear?: number | null;
}): PokemonSetVerification {
  const conflicts: string[] = [];
  const notes: string[] = [];

  const printedCode = normalizePokemonSetCode(input.setCode) || null;
  const refFromCode = findPokemonSetByCode(printedCode);
  const refFromCatalog =
    findPokemonSetByCode(input.catalogSetCode) ??
    findPokemonSetByName(input.catalogSetName);

  const denominator = parseCollectorDenominator(input.cardNumber);
  const copyrightYear =
    input.copyrightYear && Number.isInteger(input.copyrightYear)
      ? input.copyrightYear
      : null;

  const modernByCode = Boolean(refFromCode && refFromCode.release_year >= 2023);
  const modernByBox = input.setCodeBoxDetected === true && Boolean(printedCode);

  // -------- Path A: 2023-2026 modern set code box --------
  if (modernByCode || modernByBox) {
    const ref = refFromCode ?? refFromCatalog ?? null;

    if (refFromCode) {
      if (refFromCatalog && refFromCatalog.set_code !== refFromCode.set_code) {
        conflicts.push(
          `Catalog set ${refFromCatalog.set_name} does not match set code ${printedCode}`
        );
      }
      if (!yearClose(input.catalogReleaseYear, refFromCode.release_year)) {
        conflicts.push(
          `Catalog year ${input.catalogReleaseYear} does not match ${refFromCode.set_name} (${refFromCode.release_year})`
        );
      }
      if (copyrightYear && !yearClose(copyrightYear, refFromCode.release_year)) {
        conflicts.push(
          `Printed copyright ${copyrightYear} does not match ${refFromCode.set_name} (${refFromCode.release_year})`
        );
      }
      if (
        denominator &&
        refFromCode.printed_total > 0 &&
        denominator !== refFromCode.printed_total
      ) {
        // Some modern sets print a larger denominator than the reference total
        // (e.g. special/alternate numbering), so record it without hard-failing.
        notes.push(
          `Card denominator /${denominator} differs from reference total ${refFromCode.printed_total}`
        );
      }
      return {
        path: "A",
        locked: conflicts.length === 0,
        setCode: refFromCode.set_code,
        setName: refFromCode.set_name,
        year: refFromCode.release_year,
        referenceSet: refFromCode,
        conflicts,
        notes,
      };
    }

    if (modernByBox && printedCode) {
      conflicts.push(`Unrecognized modern set code box: ${printedCode}`);
    }
    return {
      path: "A",
      locked: false,
      setCode: printedCode,
      setName: input.setName?.trim() || input.catalogSetName?.trim() || null,
      year:
        (input.catalogReleaseYear && Number.isInteger(input.catalogReleaseYear)
          ? input.catalogReleaseYear
          : null) ?? copyrightYear,
      referenceSet: ref,
      conflicts,
      notes,
    };
  }

  // -------- Path B: 1999-2023 legacy cross-verification --------
  const symbolResolved = resolveSetFromSymbols({
    gameSlug: "pokemon",
    setCode: printedCode,
    setName: input.setName,
    setSymbolDescription: input.setSymbolDescription,
  });
  const refFromSymbol =
    findPokemonSetByCode(symbolResolved.canonicalSetCode) ??
    findPokemonSetByName(symbolResolved.canonicalSetName);

  const byYear = findPokemonSetsByReleaseYear(copyrightYear);
  const byTotal = findPokemonSetsByPrintedTotal(denominator);
  const intersection = byYear.filter((s) => byTotal.includes(s));

  let ref: PokemonReferenceSet | null =
    refFromCatalog ?? refFromSymbol ?? null;
  if (!ref) {
    if (intersection.length === 1) ref = intersection[0];
    else if (byTotal.length === 1) ref = byTotal[0];
    else if (byYear.length === 1) ref = byYear[0];
  }

  if (!ref && printedCode) {
    notes.push(`Unrecognized legacy set code/symbol: ${printedCode}`);
  }

  let symbolMatch = false;
  let yearMatch = false;
  let totalMatch = false;

  if (ref) {
    symbolMatch =
      (refFromCatalog?.set_code === ref.set_code) ||
      (refFromSymbol?.set_code === ref.set_code);

    if (byYear.length > 0) {
      if (byYear.some((s) => s.set_code === ref.set_code)) {
        yearMatch = true;
      } else {
        yearMatch = false;
      }
    }

    if (denominator && ref.printed_total > 0) {
      if (denominator === ref.printed_total) {
        totalMatch = true;
      } else {
        totalMatch = false;
      }
    }

    // Hard conflicts only when a corroborating legacy signal contradicts the set.
    if (input.catalogReleaseYear && !yearClose(input.catalogReleaseYear, ref.release_year)) {
      conflicts.push(
        `Catalog year ${input.catalogReleaseYear} does not match ${ref.set_name} (${ref.release_year})`
      );
    }
    if (copyrightYear && byYear.length > 0 && !yearMatch) {
      conflicts.push(
        `Copyright year ${copyrightYear} does not match ${ref.set_name} (${ref.release_year})`
      );
    }
    if (
      denominator &&
      ref.printed_total > 0 &&
      denominator !== ref.printed_total &&
      !(input.catalogSetCode && symbolMatch)
    ) {
      conflicts.push(
        `Card denominator /${denominator} does not match ${ref.set_name} (/${ref.printed_total})`
      );
    }
  } else {
    if (!byYear.length && !byTotal.length) {
      notes.push("No legacy set symbol, year, or denominator matched the reference");
    }
  }

  const corroborations = [symbolMatch, yearMatch, totalMatch].filter(Boolean).length;
  const locked = Boolean(ref) && conflicts.length === 0 && corroborations >= 2;

  const resolvedYear =
    ref?.release_year ??
    (input.catalogReleaseYear && Number.isInteger(input.catalogReleaseYear)
      ? input.catalogReleaseYear
      : null) ??
    copyrightYear;

  return {
    path: "B",
    locked,
    setCode: ref?.set_code ?? printedCode ?? input.catalogSetCode ?? null,
    setName: ref?.set_name ?? input.catalogSetName?.trim() ?? input.setName?.trim() ?? null,
    year: resolvedYear,
    referenceSet: ref,
    conflicts,
    notes,
  };
}

const CONDITION_MAP: Record<Exclude<ConditionEstimate, "review_required">, PokemonCondition> = {
  near_mint: "NM",
  lightly_played: "LP",
  moderately_played: "MP",
  heavily_played: "HP",
  damaged: "DMG",
};

function estimateConditionFromObservation(
  obs: PokemonConditionObservation | null | undefined
): PokemonCondition | null {
  if (!obs) return null;
  const corner = normalizeText(obs.cornerWhitening);
  const edge = normalizeText(obs.edgeWhitening);
  const severity = (v: string) => {
    if (hasAny(v, ["heavy", "severe", "major"])) return 3;
    if (hasAny(v, ["moderate", "medium", "visible"])) return 2;
    if (hasAny(v, ["minor", "light", "slight", "faint"])) return 1;
    return 0;
  };
  const wear = Math.max(severity(corner), severity(edge));

  if (obs.heavyWear === true) return "HP";
  if (obs.creases === true) return wear >= 3 ? "HP" : "MP";
  if (wear >= 3) return "HP";
  if (wear === 2) return "MP";
  if (wear === 1 || obs.scratches === true) return "LP";
  if (corner === "none" || corner === "no whitening" || edge === "none" || edge === "") {
    return wear === 0 ? "NM" : null;
  }
  if (wear === 0 && corner !== "" && edge !== "") {
    // Both corner and edge whitening were described but not rated; be conservative.
    return "LP";
  }
  return wear === 0 ? "NM" : null;
}

function mapFinish(
  cues: VisionExtractionResult["foilCues"] | null | undefined,
  finishObs: PokemonFinishObservation | null | undefined,
  foilDetection: FoilDetectionResult | null | undefined,
  catalogFinish: string | null | undefined
): { finish: PokemonFinish; confidence: number; evidence: string[] } {
  const evidence: string[] = [];
  const finishHint = normalizeText(cues?.finishHint);
  const specialPattern = normalizeText(cues?.specialFoilPattern);
  const observedPattern = normalizeText(finishObs?.specialPattern);
  const catalogFinishText = normalizeText(catalogFinish);
  const detectionType = foilDetection?.finish_type ?? null;
  const detectionLabel = normalizeText(foilDetection?.catalog_finish_label);

  const hasPokeballPattern =
    hasAny(specialPattern, ["poke ball", "pokeball", "master ball", "masterball"]) ||
    hasAny(observedPattern, ["poke ball", "pokeball", "master ball", "masterball"]) ||
    (Array.isArray(foilDetection?.finish_evidence) &&
      foilDetection.finish_evidence.some((e) =>
        /pok[eé]\s*ball|master\s*ball/i.test(e)
      ));

  if (hasPokeballPattern) {
    evidence.push("Poké Ball / Master Ball foil pattern visible");
    return {
      finish: "Poké Ball / Master Ball Foil",
      confidence: 0.9,
      evidence,
    };
  }

  if (
    detectionType === "textured_foil" ||
    cues?.texturedSurface === true ||
    finishObs?.texturedLines === true ||
    finishObs?.fullArt === true ||
    hasAny(finishHint, ["etched", "textured"]) ||
    hasAny(detectionLabel, ["full art", "textured", "etched"])
  ) {
    evidence.push("Full-art layout or textured/etched surface lines visible");
    return { finish: "Full Art / Textured", confidence: 0.88, evidence };
  }

  if (
    detectionType === "reverse_holo" ||
    finishObs?.reverseHoloPattern === true ||
    finishHint === "reverse holo" ||
    (cues?.bodyOrTextBoxFoil === true &&
      cues?.artworkFoil !== true &&
      cues?.fullCardFoil !== true)
  ) {
    evidence.push("Reverse-holo sheen/pattern on text box and body");
    return { finish: "Reverse Holo", confidence: 0.86, evidence };
  }

  const explicitlyNonFoil = hasAny(finishHint, [
    "non foil",
    "non holo",
    "no foil",
    "no holo",
  ]);

  if (
    detectionType === "holo" ||
    detectionType === "full_foil" ||
    finishObs?.artworkSheen === true ||
    cues?.artworkFoil === true ||
    (!explicitlyNonFoil && hasAny(finishHint, ["holo", "foil"])) ||
    hasAny(detectionLabel, ["holo", "foil"])
  ) {
    evidence.push("Holographic sheen visible in artwork box");
    return { finish: "Holo", confidence: 0.85, evidence };
  }

  if (
    detectionType === "non_holo" ||
    finishHint === "non foil" ||
    catalogFinishText === "non holo" ||
    cues?.artworkFoil === false ||
    cues?.bodyOrTextBoxFoil === false
  ) {
    evidence.push("No holo/reverse sheen detected");
    return { finish: "Non-Holo", confidence: 0.85, evidence };
  }

  evidence.push("No clear holo cue; defaulted to Non-Holo");
  return { finish: "Non-Holo", confidence: 0.6, evidence };
}

export interface BuildPokemonIdentificationInput {
  extraction: VisionExtractionResult;
  matchedCard?: CatalogCardResult | null;
  topCandidate?: CatalogCardResult | null;
  foilDetection?: FoilDetectionResult | null;
  conditionEstimate?: ConditionEstimate | null;
  decisionConfidence?: number | null;
}

/**
 * Builds the strict Pokémon TCG identification output from vision observations,
 * catalog match, foil analysis, and deterministic set/rarity validation.
 * Returns null when the card is not a Pokémon card.
 */
export function buildPokemonIdentification(
  input: BuildPokemonIdentificationInput
): PokemonIdentification | null {
  const { extraction } = input;
  const gameKey = normalizeText(extraction.gameSlug);
  if (gameKey !== "pokemon" && gameKey !== "pokémon" && gameKey !== "pokemon tcg") {
    return null;
  }

  const card = input.matchedCard ?? input.topCandidate ?? null;
  const obs: PokemonObservations | null = extraction.pokemonObservations ?? null;
  const rarityObs = obs?.rarity ?? null;
  const finishObs = obs?.finish ?? null;
  const conditionObs = obs?.condition ?? null;

  const name =
    (extraction.cardName ?? card?.cardName ?? null)?.replace(/\s+/g, " ").trim() ||
    null;
  const cardNumber = extraction.cardNumber ?? card?.cardNumber ?? null;

  // ---- Two-path set & year verification ----
  const setVerification = verifyPokemonSet({
    setCode: extraction.setCode,
    setName: extraction.setName,
    setSymbolDescription: extraction.setSymbolDescription,
    copyrightYear: extraction.copyrightYear ?? null,
    cardNumber,
    setCodeBoxDetected: obs?.setCodeBoxDetected ?? null,
    catalogSetCode: card?.setCode ?? null,
    catalogSetName: card?.setName ?? null,
    catalogReleaseYear: card?.releaseYear ?? null,
  });

  const year =
    setVerification.year ??
    (extraction.copyrightYear && Number.isInteger(extraction.copyrightYear)
      ? extraction.copyrightYear
      : null);

  // ---- Rarity symbol check ----
  const observedRarity = classifyPokemonRarityFromObservation(rarityObs);
  const mappedObservedRarity = mapRarityNameToDisplay(rarityObs?.mappedRarity);
  const extractionRarity = mapRarityNameToDisplay(extraction.raritySymbol);
  const catalogRarity = mapRarityNameToDisplay(card?.rarity);

  const rarity: PokemonRarity | null = coercePokemonRarity(
    observedRarity ?? mappedObservedRarity ?? extractionRarity ?? catalogRarity
  );

  const rarityObservationComplete = Boolean(
    rarityObs &&
      rarityObs.shape &&
      rarityObs.count !== null &&
      rarityObs.fill &&
      rarityObs.color
  );
  let rarityConfidence = observedRarity
    ? rarityObservationComplete
      ? 0.93
      : 0.82
    : mappedObservedRarity
      ? 0.78
      : extractionRarity
        ? 0.62
        : catalogRarity
          ? 0.55
          : 0.3;

  let rarityConflict = false;
  if (rarity && catalogRarity) {
    const rarityBucket = normalizeRaritySymbol(rarity);
    const catalogBucket = normalizeRaritySymbol(catalogRarity);
    if (
      KNOWN_RARITY_BUCKETS.has(rarityBucket) &&
      KNOWN_RARITY_BUCKETS.has(catalogBucket) &&
      !areRaritiesCompatible(rarityBucket, catalogBucket)
    ) {
      rarityConflict = true;
      rarityConfidence = Math.min(rarityConfidence, 0.6);
    }
  }

  // ---- Finish estimation ----
  const finishResult = mapFinish(
    extraction.foilCues ?? { finishHint: extraction.finishHint },
    finishObs,
    input.foilDetection ?? null,
    card?.finish
  );
  let finishConfidence = finishResult.confidence;

  // ---- Condition estimation ----
  const conditionEstimate = input.conditionEstimate ?? extraction.conditionEstimate;
  let condition: PokemonCondition | null =
    conditionEstimate && conditionEstimate !== "review_required"
      ? CONDITION_MAP[conditionEstimate]
      : null;
  let conditionConfidence: number;

  if (condition) {
    conditionConfidence = extraction.imageQuality.isAdequateForCondition ? 0.88 : 0.55;
  } else {
    const fromObs = estimateConditionFromObservation(conditionObs);
    condition = fromObs ?? "MP";
    conditionConfidence = fromObs ? 0.62 : 0.35;
  }

  // ---- Image quality & review flags ----
  const quality = extraction.imageQuality;
  const glare =
    quality.isGlared === true || (quality.glareRatio ?? 0) > 0.28;
  const blur =
    quality.isBlurry === true ||
    quality.isAdequateForCondition === false ||
    (quality.sharpnessScore ?? 20) < 20;

  if (glare) {
    finishConfidence = Math.min(finishConfidence, 0.55);
    conditionConfidence = Math.min(conditionConfidence, 0.5);
  }
  if (blur) {
    finishConfidence = Math.min(finishConfidence, 0.6);
    conditionConfidence = Math.min(conditionConfidence, 0.5);
  }

  const setConfidence = setVerification.conflicts.length > 0
    ? 0.45
    : setVerification.locked
      ? setVerification.path === "A"
        ? 0.95
        : 0.88
      : setVerification.referenceSet || card
        ? 0.68
        : 0.4;

  const fieldAverage =
    (setConfidence + rarityConfidence + finishConfidence + conditionConfidence) / 4;

  let confidenceScore =
    typeof input.decisionConfidence === "number" && Number.isFinite(input.decisionConfidence)
      ? input.decisionConfidence
      : fieldAverage;

  // Glare, blur, or unresolved finish/condition cap confidence and force review.
  if (glare || blur) confidenceScore = Math.min(confidenceScore, 0.8);
  if (finishConfidence < 0.85 || conditionConfidence < 0.85) {
    confidenceScore = Math.min(confidenceScore, 0.84);
  }
  confidenceScore = Number(Math.max(0, Math.min(1, confidenceScore)).toFixed(3));

  const reviewReasons: string[] = [];
  if (glare) {
    reviewReasons.push("Glare may hide surface wear or mimic holo finish");
  }
  if (blur) {
    reviewReasons.push("Blur or poor image quality reduces finish and condition confidence");
  }
  if (confidenceScore < 0.85) {
    reviewReasons.push("Low confidence (<85%) — verify finish and condition");
  }
  if (setVerification.conflicts.length > 0) {
    reviewReasons.push(`Set conflict: ${setVerification.conflicts[0]}`);
  } else if (!setVerification.locked) {
    reviewReasons.push("Set/year not fully cross-verified — confirm expansion");
  }
  if (!rarity) {
    reviewReasons.push("Rarity symbol not readable");
  } else if (rarityConflict) {
    reviewReasons.push("Rarity symbol conflicts with catalog rarity");
  }
  if (finishConfidence < 0.85 && !glare && !blur) {
    reviewReasons.push("Finish uncertain — inspect holo/reverse pattern in person");
  }
  if (conditionConfidence < 0.85 && !glare && !blur) {
    reviewReasons.push("Condition estimated — inspect corners and edges in person");
  }

  const needsManualReview = reviewReasons.length > 0;
  const reviewReason = needsManualReview
    ? reviewReasons.join("; ").slice(0, 240)
    : null;

  return {
    game: "Pokémon",
    name,
    card_number: cardNumber,
    set: setVerification.setName,
    set_code: setVerification.setCode,
    rarity,
    year,
    finish: finishResult.finish,
    condition,
    confidence_score: confidenceScore,
    needs_manual_review: needsManualReview,
    review_reason: reviewReason,
  };
}

/** Recomputes the Pokémon identification block on an existing decision. */
export function attachPokemonIdentification(
  decision: RecognitionDecision
): RecognitionDecision {
  decision.pokemonIdentification = buildPokemonIdentification({
    extraction: decision.extraction,
    matchedCard: decision.bestMatch,
    topCandidate: decision.candidates[0]?.card ?? null,
    foilDetection: decision.foilDetection ?? null,
    conditionEstimate: decision.conditionEstimate,
    decisionConfidence: decision.confidenceScore,
  });
  return decision;
}
