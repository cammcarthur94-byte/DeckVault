import type {
  CatalogCardResult,
  ConfidenceBreakdown,
  RankedCandidate,
  RecognitionDecision,
  VisionExtractionResult,
} from "@/lib/scanning/types";
import {
  CATALOG_MISS_REASON,
  getMissingRequiredFieldsReason,
  getVisionDiagnosticReason,
  lowConfidenceReason,
} from "@/lib/scanning/diagnostic-reason";
import {
  detectLanguageFromText,
  extractDeterministicOcrSignals,
} from "@/lib/scanning/ocr-signals";
import { normalizeLanguageCode } from "@/lib/scanning/language";
import {
  compareImageSignatures,
  compareImageSignaturesDetailed,
} from "@/lib/scanning/image-compare";
import {
  areGameRaritiesCompatible,
  detectIdenticalIdentifierMultiPrinting,
  detectIdenticalIdentifierMultiRarity,
  isPremiumOrSpecialVariant,
  normalizeGameSpecificRarity,
} from "@/lib/scanning/game-rules";
import {
  areSetCodesEquivalent,
  isSecretRareNumber,
  matchesSetSymbolDescription,
  resolveSetFromSymbols,
} from "@/lib/scanning/symbol-catalog";

export const AUTO_MATCH_CONFIDENCE_THRESHOLD = 0.85;
export const AUTO_MATCH_MIN_MARGIN = 0.1;
export const MAX_SUGGESTION_CANDIDATES = 5;
export const MIN_SUGGESTION_CONFIDENCE = 0.25;

function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af/]+/g, " ")
    .trim();
}

function normalizeCollectorNumber(value: string | null | undefined): string {
  const raw = (value ?? "").trim().toLowerCase().replace(/\s+/g, "");
  if (!raw) return "";
  return raw
    .split("/")
    .map((part) => part.replace(/^0+(?=\d)/, ""))
    .join("/");
}

function normalizeFinish(value: string | null | undefined): string {
  const f = (value ?? "").toLowerCase().trim().replace(/[\s_-]+/g, "");
  if (!f) return "";
  if (f.includes("reverse")) return "reverse_holo";
  if (f.includes("etched")) return "etched";
  if (f.includes("nonfoil") || f === "normal" || f === "standard") {
    return "non_foil";
  }
  if (f.includes("holo") || f.includes("foil")) return "holo_foil";
  return f;
}

function normalizeRarityBucket(
  gameSlug: string | null | undefined,
  value: string | null | undefined,
  language?: string | null
): string {
  return normalizeGameSpecificRarity(gameSlug, value, language);
}

function tokenOverlapScore(a: string, b: string): number {
  const tokensA = new Set(normalizeText(a).split(" ").filter(Boolean));
  const tokensB = new Set(normalizeText(b).split(" ").filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap += 1;
  }
  return overlap / Math.max(tokensA.size, tokensB.size);
}

function numberBase(value: string): string {
  return value.split("/")[0] ?? "";
}

function clampConfidence(value: number): number {
  return Number(Math.max(0, Math.min(0.99, value)).toFixed(4));
}

function nullableConfidence(value: number | null): number | null {
  return value === null ? null : Number(Math.max(0, Math.min(0.99, value)).toFixed(4));
}

/**
 * Weighted candidate scorer. Missing evidence is not treated as a match and
 * independent local OCR signals are cross-checked against Vision output.
 */
export function scoreCandidate(
  extraction: VisionExtractionResult,
  card: CatalogCardResult
): RankedCandidate {
  let score = 0;
  const matchedSignals: string[] = [];
  const conflicts: string[] = [];
  const uncertainties: string[] = [];

  const visionSignals = extractDeterministicOcrSignals([
    ...(extraction.cardName ? [extraction.cardName] : []),
    ...extraction.ocrLines,
  ]);
  const localSignals = extractDeterministicOcrSignals(
    extraction.independentOcrLines ?? []
  );

  const visionNumRaw =
    extraction.cardNumber || visionSignals.collectorNumbers[0] || null;
  const ocrNumRaw =
    extraction.ocrCollectorNumbers?.[0] ||
    localSignals.collectorNumbers[0] ||
    null;
  const visionNum = normalizeCollectorNumber(visionNumRaw);
  const ocrNum = normalizeCollectorNumber(ocrNumRaw);
  const extNum = visionNum || ocrNum;

  const visionSetCodeRaw = extraction.setCode?.trim() || null;
  const ocrSetCodeRaw =
    extraction.ocrSetCodes?.[0] || localSignals.setCodes[0] || null;
  const extSetCodeRaw = visionSetCodeRaw || ocrSetCodeRaw;

  // Independent OCR can act as an additional check on Vision collector numbers,
  // but ignore low-confidence Tesseract noise (< 65%) on glossy/angled card photos.
  const ocrReliable =
    extraction.ocrConfidence === null ||
    extraction.ocrConfidence === undefined ||
    extraction.ocrConfidence >= 65;
  if (
    ocrReliable &&
    visionNum &&
    ocrNum &&
    visionNum !== ocrNum &&
    numberBase(visionNum) !== numberBase(ocrNum)
  ) {
    conflicts.push(
      `OCR/Vision collector number disagreement (${visionNumRaw} vs ${ocrNumRaw})`
    );
  }

  // 1. Card Name (max 0.34) — supports MTG double-faced ("Front // Back") & Lorcana ("Name - Version")
  const extNameRaw = extraction.cardName || extraction.ocrNameCandidate || null;
  const extName = normalizeText(extNameRaw);
  const catName = normalizeText(card.cardName);
  const engAlias = normalizeText(
    typeof card.metadata?.englishName === "string"
      ? card.metadata.englishName
      : null
  );
  const faceNameAliases: string[] = [];
  if (card.cardName.includes("//")) {
    for (const face of card.cardName.split("//")) {
      const nf = normalizeText(face);
      if (nf) faceNameAliases.push(nf);
    }
  }
  if (Array.isArray(card.metadata?.faceNames)) {
    for (const face of card.metadata.faceNames) {
      if (typeof face === "string") {
        const nf = normalizeText(face);
        if (nf) faceNameAliases.push(nf);
      }
    }
  }
  const lorcanaBaseName =
    card.gameSlug === "lorcana" && typeof card.metadata?.baseName === "string"
      ? normalizeText(card.metadata.baseName)
      : "";

  let nameStrong = false;
  let nameExact = false;
  if (extName && (catName || engAlias)) {
    if (
      extName === catName ||
      (engAlias && extName === engAlias) ||
      faceNameAliases.includes(extName)
    ) {
      score += 0.34;
      matchedSignals.push("Exact card name");
      nameStrong = true;
      nameExact = true;
    } else if (lorcanaBaseName && extName === lorcanaBaseName) {
      // Lorcana character name matched without version subtitle — strong identity but not full version match
      score += 0.24;
      matchedSignals.push("Close card name match");
      nameStrong = true;
    } else {
      const overlap = Math.max(
        tokenOverlapScore(extName, catName),
        engAlias ? tokenOverlapScore(extName, engAlias) : 0,
        ...faceNameAliases.map((f) => tokenOverlapScore(extName, f))
      );
      if (overlap >= 0.75) {
        score += 0.26;
        matchedSignals.push("Close card name match");
        nameStrong = true;
      } else if (overlap >= 0.4) {
        score += 0.14;
        matchedSignals.push("Partial card name match");
      } else {
        score -= 0.15;
        conflicts.push(
          `Name mismatch ("${extraction.cardName || extraction.ocrNameCandidate}" vs "${card.cardName}")`
        );
      }
    }
  }

  // 2. Collector Number (max 0.28, conflict -0.30)
  const catNum = normalizeCollectorNumber(card.cardNumber);
  let numberMatched = false;
  let exactFullNumber = false;
  if (extNum && catNum) {
    if (extNum === catNum) {
      score += 0.28;
      matchedSignals.push(
        visionNum
          ? `Collector #${card.cardNumber}`
          : `Independent OCR collector #${card.cardNumber}`
      );
      numberMatched = true;
      exactFullNumber =
        (extNum.includes("/") && catNum.includes("/")) ||
        card.gameSlug !== "pokemon" ||
        /^[a-z]{2,}\d+/i.test(extNum);
    } else if (numberBase(extNum) && numberBase(extNum) === numberBase(catNum)) {
      score += 0.2;
      matchedSignals.push(`Base #${numberBase(catNum)}`);
      numberMatched = true;
    } else {
      score -= 0.3;
      conflicts.push(
        `Collector number conflict (${visionNumRaw || ocrNumRaw} vs ${card.cardNumber})`
      );
    }
  } else if (ocrNum && catNum) {
    if (ocrNum === catNum || numberBase(ocrNum) === numberBase(catNum)) {
      score += 0.22;
      matchedSignals.push(`Independent OCR collector #${card.cardNumber}`);
      numberMatched = true;
    } else {
      score -= 0.25;
      conflicts.push(
        `Independent OCR collector number conflict (${ocrNumRaw} vs ${card.cardNumber})`
      );
    }
  }

  // 3. Set Code / Set Name / Set Symbol / Copyright Year (max 0.20, conflict -0.20)
  const extSetCode = normalizeText(extSetCodeRaw);
  const catSetCode = normalizeText(card.setCode);
  const extSetName = normalizeText(extraction.setName);
  const catSetName = normalizeText(card.setName);

  let setPoints = 0;
  let setMatched = false;
  let setConflict = false;
  let setEvidence = Boolean(extSetCode || extSetName || extraction.setSymbolDescription?.trim());

  if (extSetCode && catSetCode) {
    if (
      extSetCode === catSetCode ||
      areSetCodesEquivalent(card.gameSlug, extSetCodeRaw, card.setCode)
    ) {
      setPoints += 0.17;
      setMatched = true;
      matchedSignals.push(
        visionSetCodeRaw
          ? `Set code ${card.setCode}`
          : `Independent OCR set code ${card.setCode}`
      );
    } else if (
      extSetName &&
      catSetName &&
      tokenOverlapScore(extSetName, catSetName) >= 0.75
    ) {
      // Printed set code may not yet be aliased (e.g. SWSH vs SWSH1 or ASC vs ME025),
      // but the full set name strongly agrees.
      setPoints += 0.16;
      setMatched = true;
      matchedSignals.push(`Set "${card.setName}"`);
    } else {
      score -= 0.2;
      setConflict = true;
      conflicts.push(
        `Set code conflict (${extSetCodeRaw} vs ${card.setCode})`
      );
    }
  } else if (extSetName && catSetName) {
    const setOverlap = tokenOverlapScore(extSetName, catSetName);
    if (setOverlap >= 0.75) {
      setPoints += 0.16;
      setMatched = true;
      matchedSignals.push(`Set "${card.setName}"`);
    } else if (setOverlap < 0.3) {
      score -= 0.14;
      setConflict = true;
      conflicts.push(
        `Set mismatch ("${extraction.setName}" vs "${card.setName}")`
      );
    }
  }

  if (extraction.setSymbolDescription?.trim()) {
    const symbolMatches = matchesSetSymbolDescription(
      card.gameSlug,
      extraction.setSymbolDescription,
      card.setName,
      card.setCode
    );
    if (symbolMatches) {
      setPoints += setMatched ? 0.03 : 0.15;
      setMatched = true;
      matchedSignals.push(`Set symbol (${extraction.setSymbolDescription})`);
    } else if (!setMatched) {
      const symbolResolved = resolveSetFromSymbols({
        gameSlug: card.gameSlug,
        setSymbolDescription: extraction.setSymbolDescription,
      });
      if (
        symbolResolved.matchedBy === "symbol_description" &&
        symbolResolved.canonicalSetCode &&
        !areSetCodesEquivalent(
          card.gameSlug,
          symbolResolved.canonicalSetCode,
          card.setCode
        )
      ) {
        score -= 0.14;
        setConflict = true;
        conflicts.push(
          `Set symbol conflict (detected "${symbolResolved.canonicalSetName}" vs "${card.setName}")`
        );
      }
    }
  }

  const extYear =
    extraction.copyrightYear ??
    localSignals.copyrightYears[localSignals.copyrightYears.length - 1] ??
    visionSignals.copyrightYears[visionSignals.copyrightYears.length - 1] ??
    null;
  if (extYear && card.releaseYear) {
    if (Math.abs(extYear - card.releaseYear) <= 1) {
      setPoints += 0.03;
      matchedSignals.push(`Year ${card.releaseYear}`);
    } else {
      score -= 0.12;
      setConflict = true;
      conflicts.push(
        `Release year conflict (${extYear} vs ${card.releaseYear})`
      );
    }
  }
  // Globally unique subset collector fractions (e.g. SV093/SV122, TG05/TG30, GG12/GG70, RC15/RC32)
  // uniquely identify their exact expansion even when no 3-letter set code is printed.
  const isUniqueSubsetFraction =
    exactFullNumber &&
    /^(?:sv|tg|gg|rc|sh|sl)\d+\/(?:sv|tg|gg|rc|sh|sl)\d+$/i.test(extNum);
  if (!setMatched && !setConflict && isUniqueSubsetFraction) {
    setPoints += 0.16;
    setMatched = true;
    setEvidence = true;
    matchedSignals.push(`Set subset #${card.cardNumber}`);
  }

  score += Math.min(0.2, setPoints);
  if (!setEvidence && (extraction.setSymbolDescription?.trim() || extSetCode || extSetName)) {
    setEvidence = true;
  }

  // 4. Language + Deterministic Script Detection (max 0.06, conflict -0.25)
  const scriptLang = detectLanguageFromText(
    [
      extraction.cardName ?? "",
      ...extraction.ocrLines,
      ...(extraction.independentOcrLines ?? []),
    ].join(" ")
  );
  const extLang =
    normalizeLanguageCode(scriptLang || extraction.language) ??
    normalizeText(scriptLang || extraction.language);
  const catLang =
    normalizeLanguageCode(card.language) ?? normalizeText(card.language);
  const catalogLanguageIsDefault = card.language_source === "provider_default";
  if (extLang && catLang && !catalogLanguageIsDefault) {
    if (extLang === catLang) {
      score += 0.06;
      matchedSignals.push(`Language ${(catLang || card.language).toUpperCase()}`);
    } else {
      score -= 0.25;
      conflicts.push(
        `Language mismatch (${extLang.toUpperCase()} vs ${catLang.toUpperCase()})`
      );
    }
  }

  // Exact card identity: exact name + exact full collector number + matching set.
  // In TCG sets, this triple uniquely identifies a single catalog card entry.
  const hasExactCardIdentity = nameExact && exactFullNumber && setMatched;

  // 5. Phase 6 Game-Specific Rarity Symbol vs Verified Catalog Rarity (max 0.07, conflict -0.16)
  const extRarity = normalizeRarityBucket(
    card.gameSlug,
    extraction.raritySymbol || visionSignals.raritySymbols[0],
    extLang
  );
  const catRarity = normalizeRarityBucket(
    card.gameSlug,
    card.rarity || card.raritySymbol,
    card.language
  );
  const adjacentHoloRarities = new Set([
    "rare",
    "double_rare",
    "ultra_rare",
    "illustration_rare",
    "special_illustration_rare",
    "super_rare",
  ]);
  if (extRarity && catRarity) {
    if (areGameRaritiesCompatible(card.gameSlug, extRarity, catRarity, extLang)) {
      score += 0.07;
      matchedSignals.push(`Rarity ${card.rarity}`);
    } else if (
      hasExactCardIdentity &&
      card.gameSlug !== "yugioh" &&
      adjacentHoloRarities.has(extRarity) &&
      adjacentHoloRarities.has(catRarity)
    ) {
      // Modern foil/star rarities frequently look alike under camera glare;
      // exact name + full collector number + set is authoritative for adjacent star tiers
      // (never applied to Yu-Gi-Oh! where identical set codes can have distinct foil rarities).
      score += 0.04;
      matchedSignals.push(`Rarity ${card.rarity}`);
    } else {
      score -= 0.16;
      conflicts.push(
        `Rarity conflict (${extRarity.replace(/_/g, " ")} vs ${card.rarity})`
      );
    }
  } else if (
    isSecretRareNumber(extNum) &&
    (catRarity === "common" || catRarity === "uncommon")
  ) {
    score -= 0.14;
    conflicts.push(
      `Secret rare collector number (${extNum}) conflicts with ${card.rarity}`
    );
  }

  // 6. Variant, Printing, Alt-Art, Foil / Reverse Holo & Edition (max 0.08, conflict -0.20)
  let resolvedCard = card;
  let variantScore = 0;
  const extFinish = normalizeFinish(extraction.finishHint);
  const catFinish = normalizeFinish(card.finish);
  const availableFinishes = Array.isArray(card.metadata?.availableFinishes)
    ? (card.metadata.availableFinishes as unknown[]).filter(
        (f): f is string => typeof f === "string"
      )
    : [];
  const matchedAvailableFinish =
    extFinish && extFinish !== catFinish
      ? availableFinishes.find((f) => normalizeFinish(f) === extFinish) ?? null
      : null;

  let finishMatched = false;
  if (extFinish && catFinish) {
    if (extFinish === catFinish) {
      variantScore += 0.05;
      finishMatched = true;
      matchedSignals.push(`Finish ${card.finish}`);
    } else if (matchedAvailableFinish) {
      variantScore += 0.05;
      finishMatched = true;
      matchedSignals.push(`Finish ${matchedAvailableFinish}`);
      const finishPrices =
        card.metadata?.finishPrices &&
        typeof card.metadata.finishPrices === "object"
          ? (card.metadata.finishPrices as Record<string, number | null>)
          : null;
      const promotedPrice = finishPrices?.[matchedAvailableFinish];
      resolvedCard = {
        ...resolvedCard,
        finish: matchedAvailableFinish,
        marketValue:
          typeof promotedPrice === "number"
            ? promotedPrice
            : resolvedCard.marketValue,
      };
    } else if (
      hasExactCardIdentity &&
      availableFinishes.length === 1 &&
      extFinish === "non_foil" &&
      catFinish === "holo_foil"
    ) {
      // Flat straight-on photos / digital scans of single-finish foil cards (e.g. Illustration Rare
      // 170/165, SIR, Enchanted) often appear matte/non-foil in a single frame. When exact identity
      // matches and the catalog proves ONLY holofoil exists, trust the catalog finish.
      variantScore += 0.04;
      finishMatched = true;
      matchedSignals.push(`Finish ${card.finish} (catalog-only)`);
    } else {
      score -= 0.2;
      conflicts.push(
        `Finish conflict (${extraction.finishHint} vs ${card.finish})`
      );
    }
  } else if (extFinish && !catFinish && !hasExactCardIdentity) {
    uncertainties.push(
      `Catalog finish is missing; detected ${extraction.finishHint}`
    );
  }

  const extVariants = new Set([
    ...(extraction.variantHints ?? []).map((v) => v.toLowerCase()),
    ...visionSignals.variantKeywords,
    ...localSignals.variantKeywords,
  ]);
  const catPrinting = normalizeText(card.printing);
  const catEdition = normalizeText(card.edition);

  if (
    extVariants.has("alt_art") ||
    extVariants.has("full_art") ||
    extVariants.has("parallel") ||
    extVariants.has("manga_rare") ||
    extVariants.has("borderless") ||
    extVariants.has("showcase") ||
    extVariants.has("extended_art") ||
    extVariants.has("overnumbered")
  ) {
    if (
      catPrinting.includes("alt") ||
      catPrinting.includes("full") ||
      catPrinting.includes("parallel") ||
      catPrinting.includes("manga") ||
      catPrinting.includes("showcase") ||
      catPrinting.includes("borderless") ||
      catPrinting.includes("extended") ||
      catPrinting.includes("overnumbered")
    ) {
      variantScore += 0.04;
      matchedSignals.push(`Variant ${card.printing}`);
    } else if (hasExactCardIdentity && card.gameSlug === "pokemon") {
      // Standard-numbered modern Pokémon ex/V/GX cards often have full-bleed art that Vision tags as
      // full_art; do not penalize when exact name + full collector number + set already match.
    } else if (!catPrinting) {
      uncertainties.push(
        "Catalog has no artwork-variant metadata for the detected special printing"
      );
    } else {
      score -= 0.18;
      conflicts.push(
        `Artwork variant conflict (detected special printing vs catalog "${card.printing || "standard"}")`
      );
    }
  }

  if (extVariants.has("promo")) {
    const isPromoCatalog =
      catPrinting.includes("promo") ||
      catSetName.includes("promo") ||
      (card.rarity ?? "").toLowerCase().includes("promo");
    if (isPromoCatalog) {
      matchedSignals.push("Promotional edition");
    } else if (!catPrinting) {
      uncertainties.push("Catalog has no printing metadata for the detected promo");
    } else {
      score -= 0.18;
      conflicts.push("Promotional variant conflict (detected promo vs standard catalog printing)");
    }
  }

  if (extraction.editionHint || extVariants.has("first_edition")) {
    const extEd = normalizeText(
      extraction.editionHint ||
        (extVariants.has("first_edition") ? "1st_edition" : "")
    );
    const isUnlimitedHint = extEd === "unlimited" || extEd === "standard";
    const isPromoHint = extEd === "promo";
    const isPromoCatalogRecord =
      catPrinting.includes("promo") ||
      catSetName.includes("promo") ||
      (card.rarity ?? "").toLowerCase().includes("promo");
    const isFirstEdHint =
      extEd.includes("1st") || extEd.includes("first");
    const supportsFirstEd = availableFinishes.some((f) =>
      f.toLowerCase().includes("1stedition")
    );
    const supportsNonFoil = availableFinishes.some(
      (f) => normalizeFinish(f) === "non_foil"
    );

    if (catEdition && extEd) {
      if (catEdition.includes(extEd) || extEd.includes(catEdition)) {
        variantScore += 0.03;
        matchedSignals.push(`Edition ${card.edition}`);
      } else if (isUnlimitedHint && supportsNonFoil) {
        // Multi-edition catalog record includes both unlimited/normal and 1st Edition.
        variantScore += 0.02;
        resolvedCard = { ...resolvedCard, edition: null };
      } else {
        score -= 0.16;
        conflicts.push(`Edition conflict (${extEd} vs ${card.edition})`);
      }
    } else if (extEd && !catEdition) {
      if (isUnlimitedHint) {
        // Standard unlimited printings are represented with edition = null in catalogs.
      } else if (isPromoHint && isPromoCatalogRecord) {
        // Promos are represented via printing/set/rarity rather than edition.
        variantScore += 0.02;
      } else if (isFirstEdHint && supportsFirstEd) {
        variantScore += 0.03;
        matchedSignals.push("Edition 1st Edition");
        resolvedCard = { ...resolvedCard, edition: "1st Edition" };
      } else {
        uncertainties.push(
          `Catalog edition is missing; detected ${extraction.editionHint || "first edition"}`
        );
      }
    }
  }
  score += Math.min(0.08, variantScore);

  // 7. Phase 5 Visual Image Signature Comparison (max 0.06, mismatch -0.15)
  // Visual similarity NEVER overrides contradictory printed identifiers.
  const visualBreakdown = compareImageSignaturesDetailed(
    extraction.imageSignature,
    card.imageSignature
  );
  const imgSim =
    visualBreakdown?.overall ??
    compareImageSignatures(extraction.imageSignature, card.imageSignature);
  if (imgSim !== null) {
    if (imgSim >= 0.85) {
      score += 0.06;
      matchedSignals.push(`Visual match ${Math.round(imgSim * 100)}%`);
    } else if (imgSim >= 0.65) {
      score += 0.03;
      matchedSignals.push(`Visual similarity ${Math.round(imgSim * 100)}%`);
    } else if (imgSim < 0.55) {
      score -= 0.15;
      conflicts.push(`Visual artwork mismatch (${Math.round(imgSim * 100)}%)`);
    }
  }

  // Reward verified conflict-free multi-signal identity so cards with null optional hints
  // (e.g. raritySymbol=null or finishHint=null) still clear the auto-match threshold
  // without boosting conflicting sibling printings.
  if (
    conflicts.length === 0 &&
    nameExact &&
    numberMatched &&
    setMatched &&
    (!extLang || !catLang || extLang === catLang)
  ) {
    score += 0.05;
  }

  const clamped = Math.max(0, Math.min(0.99, Number(score.toFixed(4))));

  // Five evidence-based categories. Null means the evidence was not available.
  const nameRatio =
    extName && (catName || engAlias)
      ? extName === catName || (engAlias && extName === engAlias)
        ? 1
        : Math.max(
            tokenOverlapScore(extName, catName),
            engAlias ? tokenOverlapScore(extName, engAlias) : 0
          )
      : null;
  const langKnown = Boolean(extLang && catLang);
  const cardIdentityConfidence =
    nameRatio !== null
      ? nullableConfidence(
          (nameRatio * 0.85 +
            (langKnown ? (extLang === catLang ? 0.15 : 0) : 0)) /
            (langKnown ? 1 : 0.85)
        )
      : null;

  let setConfidence: number | null = null;
  if (setMatched) setConfidence = 0.95;
  else if (setConflict && setEvidence) setConfidence = 0.05;
  else if (setEvidence) setConfidence = 0.3;

  const exactComponents: Array<{ value: number; weight: number }> = [];
  if (extNum && catNum) {
    const value =
      extNum === catNum
        ? 1
        : numberBase(extNum) === numberBase(catNum)
          ? 0.7
          : 0.05;
    exactComponents.push({ value, weight: 0.45 });
  }
  if (setMatched) exactComponents.push({ value: 0.95, weight: 0.35 });
  else if (setConflict && setEvidence) exactComponents.push({ value: 0.05, weight: 0.35 });
  else if (setEvidence) exactComponents.push({ value: 0.3, weight: 0.35 });
  if (imgSim !== null) {
    const artValue = imgSim >= 0.75 ? 0.95 : imgSim >= 0.55 ? 0.6 : 0.15;
    exactComponents.push({ value: artValue, weight: 0.2 });
  }

  let exactVariantConfidence: number | null = null;
  if (exactComponents.length > 0) {
    const totalWeight = exactComponents.reduce((sum, c) => sum + c.weight, 0);
    const weighted =
      exactComponents.reduce((sum, c) => sum + c.value * c.weight, 0) /
      totalWeight;
    exactVariantConfidence = clampConfidence(
      exactComponents.length === 1 ? weighted * 0.6 : weighted
    );
  }

  const collectorNumberConfidence =
    extNum && catNum
      ? nullableConfidence(
          extNum === catNum
            ? 0.98
            : numberBase(extNum) === numberBase(catNum)
              ? 0.72
              : 0.05
        )
      : null;

  const rarityConfidence =
    extRarity && catRarity
      ? nullableConfidence(
          areGameRaritiesCompatible(card.gameSlug, extRarity, catRarity, extLang)
            ? 0.95
            : hasExactCardIdentity &&
                card.gameSlug !== "yugioh" &&
                adjacentHoloRarities.has(extRarity) &&
                adjacentHoloRarities.has(catRarity)
              ? 0.78
              : 0.08
        )
      : null;

  const finishConfidence =
    extFinish && catFinish ? (finishMatched ? 0.95 : 0.05) : null;

  const conditionConfidence = extraction.imageQuality.isAdequateForCondition
    ? extraction.imageQuality.hasBackImage
      ? 0.85
      : 0.65
    : null;

  const breakdown: ConfidenceBreakdown = {
    cardIdentityConfidence,
    setConfidence,
    collectorNumberConfidence,
    rarityConfidence,
    exactVariantConfidence,
    finishConfidence,
    conditionConfidence,
  };

  const distinguishingParts = [
    resolvedCard.setName,
    resolvedCard.cardNumber ? `#${resolvedCard.cardNumber}` : null,
    resolvedCard.rarity,
    resolvedCard.printing && resolvedCard.printing !== "standard" ? resolvedCard.printing : null,
    resolvedCard.finish,
    resolvedCard.edition,
    resolvedCard.language ? resolvedCard.language.toUpperCase() : null,
  ].filter(Boolean);

  // Retained for callers that still read the old boolean-like match flags.
  void nameStrong;
  void numberMatched;

  return {
    card: resolvedCard,
    confidenceScore: clamped,
    confidenceBreakdown: breakdown,
    visualBreakdown,
    matchedSignals,
    conflicts,
    uncertainties,
    distinguishingNotes: distinguishingParts.join(" · "),
  };
}

export function evaluateRecognitionDecision(
  extraction: VisionExtractionResult,
  catalogCards: CatalogCardResult[],
  catalogProvider: string
): RecognitionDecision {
  const qualityNotes = extraction.imageQuality.notes.join("; ");
  const conditionEstimate = extraction.imageQuality.isAdequateForCondition
    ? extraction.conditionEstimate
    : "review_required";

  if (extraction.provider === "none") {
    return {
      status: "needs_review",
      verificationTier: "unidentified",
      confidenceScore: null,
      bestMatch: null,
      candidates: [],
      conditionEstimate: "review_required",
      imageQualityNotes: qualityNotes || "Manual review required",
      reviewReason:
        extraction.error ||
        "No AI Vision provider configured. Use manual catalog search to identify this card.",
      uncertainFields: extraction.evidence?.uncertainFields ?? ["cardName", "set", "rarity"],
      diagnosticReason:
        extraction.diagnosticReason ?? "Vision provider not configured",
      extraction,
      catalogProvider,
    };
  }

  if (extraction.error && !extraction.cardName) {
    const failedDiagnosticReason =
      extraction.diagnosticReason ??
      getVisionDiagnosticReason(new Error(extraction.error));
    return {
      status: "failed",
      retryable:
        extraction.retryable === true ||
        failedDiagnosticReason === "gemini_quota_exhausted",
      verificationTier: "unidentified",
      confidenceScore: null,
      bestMatch: null,
      candidates: [],
      conditionEstimate: "review_required",
      imageQualityNotes: qualityNotes,
      reviewReason: `AI Vision error: ${extraction.error}`,
      uncertainFields: ["cardName", "cardNumber", "set", "rarity"],
      extraction,
      catalogProvider,
      diagnosticReason: failedDiagnosticReason,
    };
  }

  if (catalogCards.length === 0) {
    if (!extraction.cardName?.trim()) {
      return {
        status: "needs_review",
        verificationTier: "unidentified",
        confidenceScore: null,
        bestMatch: null,
        candidates: [],
        conditionEstimate,
        imageQualityNotes: qualityNotes,
        reviewReason:
          "Card name and game could not be read. Search the catalog manually.",
        uncertainFields: extraction.evidence?.uncertainFields ?? ["cardName", "set", "rarity"],
        extraction,
        catalogProvider,
        diagnosticReason: "Unreadable card name and game",
      };
    }
    return {
      status: "needs_review",
      verificationTier: "possible_match",
      confidenceScore: null,
      bestMatch: null,
      candidates: [],
      conditionEstimate,
      imageQualityNotes: qualityNotes,
      reviewReason: CATALOG_MISS_REASON,
      uncertainFields: extraction.evidence?.uncertainFields ?? ["cardName", "set", "rarity"],
      extraction,
      catalogProvider,
      diagnosticReason:
        getMissingRequiredFieldsReason(extraction) ?? CATALOG_MISS_REASON,
    };
  }

  const allRanked = catalogCards
    .map((card) => scoreCandidate(extraction, card))
    .sort((a, b) => b.confidenceScore - a.confidenceScore);

  // Reject candidates with hard identity contradictions (wrong card name,
  // wrong collector number, wrong language, or wrong set). Soft attribute
  // conflicts (Finish, Rarity, Edition, Artwork variant) still block
  // auto-approval, but keep the candidate visible as a one-click suggestion.
  const isSoftConflict = (conflict: string) =>
    conflict.startsWith("Finish conflict") ||
    conflict.startsWith("Rarity conflict") ||
    conflict.startsWith("Edition conflict") ||
    conflict.startsWith("Artwork variant conflict") ||
    conflict.startsWith("OCR/Vision collector number disagreement") ||
    conflict.startsWith("Release year conflict");

  let legitimate = allRanked.filter(
    (c) =>
      !c.conflicts.some((conflict) => !isSoftConflict(conflict)) &&
      (c.confidenceScore >= MIN_SUGGESTION_CONFIDENCE ||
        (c.confidenceBreakdown?.cardIdentityConfidence ?? 0) >= 0.5)
  );
  // If an unrecognized/hallucinated set code (e.g. "30TH") was the ONLY hard conflict
  // eliminating every candidate, still surface strong name-matching candidates for manual
  // review (never auto-matched, and never overriding collector number or artwork conflicts).
  if (legitimate.length === 0 && allRanked.length > 0) {
    const fallbackSuggestions = allRanked.filter(
      (c) =>
        (c.confidenceBreakdown?.cardIdentityConfidence ?? 0) >= 0.8 &&
        !c.conflicts.some(
          (cf) => !isSoftConflict(cf) && !cf.startsWith("Set code conflict")
        )
    );
    if (fallbackSuggestions.length > 0) {
      legitimate = fallbackSuggestions;
    }
  }
  const ranked = legitimate.slice(0, MAX_SUGGESTION_CANDIDATES);

  if (ranked.length === 0) {
    const top = allRanked[0];
    return {
      status: "needs_review",
      verificationTier: "unidentified",
      confidenceScore: top ? top.confidenceScore : null,
      confidenceBreakdown: top?.confidenceBreakdown,
      bestMatch: null,
      candidates: [],
      conditionEstimate,
      imageQualityNotes: qualityNotes,
      reviewReason: top
        ? `No candidate survived confirmed-identifier checks. Leading conflict: ${top.conflicts.join(", ") || "insufficient evidence"}`
        : "No matching card found in trusted catalog databases. Please search manually.",
      uncertainFields: extraction.evidence?.uncertainFields ?? ["set", "cardNumber", "rarity"],
      diagnosticReason:
        getMissingRequiredFieldsReason(extraction) ??
        (top ? lowConfidenceReason(top.confidenceScore) : CATALOG_MISS_REASON),
      extraction,
      catalogProvider,
    };
  }

  const top1 = ranked[0];
  const top2 = ranked[1];
  const margin = top2 ? top1.confidenceScore - top2.confidenceScore : 1;

  // Phase 6 & 9: Check if multiple catalog rarities OR multiple distinct artwork printings
  // share identical printed identifiers:
  // - Yu-Gi-Oh! Rarity Collection (RA01-EN001 printed in Super/Ultra/Secret/Ultimate/Collector's/QCSR)
  // - One Piece Parallel / Manga Rare (OP05-119 Standard vs Parallel vs Manga sharing same code)
  // - MTG / Riftbound / Lorcana alternate printings sharing an identical collector code
  const multiRarityCheck = detectIdenticalIdentifierMultiRarity(
    top1.card,
    catalogCards
  );
  const hasExplicitRaritySignal = Boolean(extraction.raritySymbol?.trim());
  const multiRarityUnresolved =
    multiRarityCheck.isAmbiguous && !hasExplicitRaritySignal;

  const multiPrintingCheck = detectIdenticalIdentifierMultiPrinting(
    top1.card,
    catalogCards
  );
  const hasExplicitPrintingOrVisualEvidence =
    (top1.visualBreakdown?.overall ?? 0) >= 0.78 ||
    top1.matchedSignals.some(
      (s) => s.startsWith("Visual match") || s.startsWith("Variant ")
    );
  const multiPrintingUnresolved =
    multiPrintingCheck.isAmbiguous && !hasExplicitPrintingOrVisualEvidence;

  // Safeguard: Never auto-accept a premium/expensive variant when set or rarity could not be verified.
  const isPremiumTop = isPremiumOrSpecialVariant(
    top1.card.gameSlug,
    top1.card.rarity,
    top1.card.printing
  );
  const premiumUnverifiedSet =
    isPremiumTop && (top1.confidenceBreakdown?.setConfidence ?? 0) < 0.8;
  const premiumUnverifiedRarity =
    isPremiumTop &&
    top1.card.gameSlug === "yugioh" &&
    !hasExplicitRaritySignal;

  const hasConflicts = top1.conflicts.length > 0;
  const hasUncertainties =
    (top1.uncertainties?.length ?? 0) > 0 ||
    multiRarityUnresolved ||
    multiPrintingUnresolved ||
    premiumUnverifiedSet ||
    premiumUnverifiedRarity;
  const meetsThreshold = top1.confidenceScore >= AUTO_MATCH_CONFIDENCE_THRESHOLD;
  const meetsMargin = margin >= AUTO_MATCH_MIN_MARGIN;

  const hasSignal = (prefix: string) =>
    top1.matchedSignals.some((s) => s.startsWith(prefix));
  const independentIdentifiers = [
    hasSignal("Exact card name") || hasSignal("Close card name match"),
    hasSignal("Collector #") ||
      hasSignal("Base #") ||
      hasSignal("Independent OCR collector #"),
    hasSignal("Set code") ||
      hasSignal('Set "') ||
      hasSignal("Set symbol") ||
      hasSignal("Independent OCR set code"),
    hasSignal("Visual match") || hasSignal("Visual similarity"),
  ].filter(Boolean).length;
  const hasMultipleIdentifiers = independentIdentifiers >= 2;

  if (
    meetsThreshold &&
    meetsMargin &&
    !hasConflicts &&
    !hasUncertainties &&
    hasMultipleIdentifiers
  ) {
    return {
      status: "matched",
      verificationTier: "verified_match",
      confidenceScore: top1.confidenceScore,
      confidenceBreakdown: top1.confidenceBreakdown,
      bestMatch: top1.card,
      candidates: ranked,
      conditionEstimate,
      imageQualityNotes: qualityNotes,
      reviewReason: null,
      uncertainFields: [],
      extraction,
      catalogProvider,
    };
  }

  const reasons: string[] = [];
  if (!meetsThreshold) {
    reasons.push(
      `Confidence ${(top1.confidenceScore * 100).toFixed(0)}% is below auto-approve threshold (${AUTO_MATCH_CONFIDENCE_THRESHOLD * 100}%)`
    );
  }
  if (!meetsMargin && top2) {
    reasons.push(
      "Multiple similar printings or artworks scored closely — confirm exact variant"
    );
  }
  if (multiRarityUnresolved) {
    reasons.push(
      `Multiple rarities share identical printed identifiers (${multiRarityCheck.distinctRarities.join(", ")}) — confirm exact rarity`
    );
  }
  if (multiPrintingUnresolved) {
    reasons.push(
      `Multiple artwork/printing variants share identical card code (${multiPrintingCheck.distinctPrintings.join(", ")}) — confirm exact artwork/parallel`
    );
  }
  if (premiumUnverifiedSet) {
    reasons.push(
      "Set could not be verified for this premium/special variant — manual confirmation required before assigning market price"
    );
  }
  if (premiumUnverifiedRarity) {
    reasons.push(
      "Premium Yu-Gi-Oh! rarity requires explicit foil/lettering verification — manual confirmation required"
    );
  }
  if (hasConflicts) {
    reasons.push(`Conflicting attributes: ${top1.conflicts.join(", ")}`);
  }
  if ((top1.uncertainties?.length ?? 0) > 0) {
    reasons.push(
      `Exact variant uncertain: ${(top1.uncertainties ?? []).join(", ")}`
    );
  }
  if (!hasMultipleIdentifiers) {
    reasons.push(
      "Fewer than two independent identifiers agree — manual confirmation required"
    );
  }

  const uncertainFields = Array.from(
    new Set([
      ...(extraction.evidence?.uncertainFields ?? []),
      ...(multiRarityUnresolved || premiumUnverifiedRarity ? ["rarity"] : []),
      ...(multiPrintingUnresolved ? ["printing"] : []),
      ...((top1.confidenceBreakdown?.setConfidence ?? 1) < 0.8 || premiumUnverifiedSet
        ? ["set"]
        : []),
      ...((top1.confidenceBreakdown?.finishConfidence ?? 1) < 0.8 ? ["finish"] : []),
    ])
  );

  return {
    status: "needs_review",
    verificationTier: "possible_match",
    confidenceScore: top1.confidenceScore,
    confidenceBreakdown: top1.confidenceBreakdown,
    bestMatch: null,
    candidates: ranked,
    conditionEstimate,
    imageQualityNotes: qualityNotes,
    reviewReason: reasons.join(". "),
    uncertainFields,
    diagnosticReason:
      getMissingRequiredFieldsReason(extraction) ??
      lowConfidenceReason(top1.confidenceScore),
    extraction,
    catalogProvider,
  };
}
