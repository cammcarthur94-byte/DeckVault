import sharp from "sharp";
import type { CatalogCardResult } from "@/lib/scanning/types";

export type FoilFinishType =
  | "non_holo"
  | "holo"
  | "reverse_holo"
  | "full_foil"
  | "textured_foil"
  | "special_pattern_foil"
  | "unknown";

export type FinishVerificationStatus =
  | "verified"
  | "likely"
  | "needs_review"
  | "unknown";

export interface RegionFoilSignal {
  highlightRatio: number; // fraction of bright pixels
  achromaticGlareRatio: number; // high-luma, low-saturation white lamp glare
  iridescentChromaScore: number; // 0..1 localized rainbow/saturation dispersion
  microTextureScore: number; // 0..1 fine-grain sparkle / etched / embossed texture
  foilScore: number; // 0..1 net foil evidence after rejecting uniform white glare
}

export interface RegionalFoilAnalysis {
  illustration: RegionFoilSignal;
  background: RegionFoilSignal;
  textBox: RegionFoilSignal;
  borders: RegionFoilSignal;
  specialPatternZone: RegionFoilSignal;
  /** Positive = artwork more reflective than body (Holo); Negative = body/text more reflective (Reverse Holo) */
  artworkVsBodyContrast: number;
  uniformGlareDetected: boolean;
}

export interface MultiAngleFrameDelta {
  frameCount: number;
  illustrationShift: number; // 0..1 highlight/chroma change across tilt angles
  backgroundShift: number;
  textBoxShift: number;
  bordersShift: number;
  specialZoneShift: number;
  dominantFoilRegion:
    | "illustration"
    | "body_and_textbox"
    | "full_card"
    | "none";
}

export interface VisionRegionalFoilCues {
  artworkFoil?: boolean | null;
  bodyOrTextBoxFoil?: boolean | null;
  fullCardFoil?: boolean | null;
  texturedSurface?: boolean | null;
  specialFoilPattern?: string | null;
  finishHint?: string | null;
}

export interface FoilDetectionResult {
  finish_type: FoilFinishType;
  catalog_finish_label: string | null;
  finish_confidence: number;
  finish_evidence: string[];
  verification_status: FinishVerificationStatus;
  available_finishes: string[];
  catalog_coverage_complete: boolean;
  requires_multi_angle_hint: boolean;
  regional_analysis?: RegionalFoilAnalysis | null;
  multi_angle_delta?: MultiAngleFrameDelta | null;
}

interface BoxRegion {
  x0: number; // 0..1 normalized
  y0: number;
  x1: number;
  y1: number;
}

// Game-specific normalized region layouts for the 5 key card zones
const GAME_REGIONS: Record<
  string,
  {
    illustration: BoxRegion;
    background: BoxRegion;
    textBox: BoxRegion;
    borders: BoxRegion;
    specialPatternZone: BoxRegion;
  }
> = {
  pokemon: {
    illustration: { x0: 0.1, y0: 0.12, x1: 0.9, y1: 0.49 },
    background: { x0: 0.06, y0: 0.5, x1: 0.94, y1: 0.62 },
    textBox: { x0: 0.08, y0: 0.56, x1: 0.92, y1: 0.87 },
    borders: { x0: 0.0, y0: 0.0, x1: 1.0, y1: 0.08 },
    specialPatternZone: { x0: 0.12, y0: 0.52, x1: 0.88, y1: 0.84 },
  },
  mtg: {
    illustration: { x0: 0.08, y0: 0.11, x1: 0.92, y1: 0.53 },
    background: { x0: 0.06, y0: 0.05, x1: 0.94, y1: 0.11 },
    textBox: { x0: 0.08, y0: 0.61, x1: 0.92, y1: 0.88 },
    borders: { x0: 0.0, y0: 0.0, x1: 1.0, y1: 0.06 },
    specialPatternZone: { x0: 0.08, y0: 0.54, x1: 0.92, y1: 0.61 },
  },
  yugioh: {
    illustration: { x0: 0.12, y0: 0.18, x1: 0.88, y1: 0.66 },
    background: { x0: 0.06, y0: 0.06, x1: 0.94, y1: 0.15 },
    textBox: { x0: 0.09, y0: 0.72, x1: 0.91, y1: 0.91 },
    borders: { x0: 0.0, y0: 0.0, x1: 1.0, y1: 0.06 },
    specialPatternZone: { x0: 0.12, y0: 0.18, x1: 0.88, y1: 0.66 },
  },
  "one-piece": {
    illustration: { x0: 0.06, y0: 0.08, x1: 0.94, y1: 0.62 },
    background: { x0: 0.06, y0: 0.63, x1: 0.94, y1: 0.72 },
    textBox: { x0: 0.07, y0: 0.66, x1: 0.93, y1: 0.89 },
    borders: { x0: 0.0, y0: 0.0, x1: 1.0, y1: 0.06 },
    specialPatternZone: { x0: 0.06, y0: 0.08, x1: 0.94, y1: 0.62 },
  },
  lorcana: {
    illustration: { x0: 0.06, y0: 0.06, x1: 0.94, y1: 0.52 },
    background: { x0: 0.06, y0: 0.53, x1: 0.94, y1: 0.62 },
    textBox: { x0: 0.07, y0: 0.63, x1: 0.93, y1: 0.88 },
    borders: { x0: 0.0, y0: 0.0, x1: 1.0, y1: 0.05 },
    specialPatternZone: { x0: 0.06, y0: 0.06, x1: 0.94, y1: 0.52 },
  },
  riftbound: {
    illustration: { x0: 0.07, y0: 0.08, x1: 0.93, y1: 0.58 },
    background: { x0: 0.07, y0: 0.59, x1: 0.93, y1: 0.68 },
    textBox: { x0: 0.08, y0: 0.66, x1: 0.92, y1: 0.89 },
    borders: { x0: 0.0, y0: 0.0, x1: 1.0, y1: 0.06 },
    specialPatternZone: { x0: 0.07, y0: 0.08, x1: 0.93, y1: 0.58 },
  },
};

function getRegionsForGame(gameSlug: string | null | undefined) {
  const key = (gameSlug ?? "pokemon").toLowerCase();
  return GAME_REGIONS[key] ?? GAME_REGIONS.pokemon;
}

function measureRegionFromRgb(
  rgb: Buffer,
  width: number,
  height: number,
  box: BoxRegion
): RegionFoilSignal {
  const xStart = Math.max(0, Math.floor(box.x0 * width));
  const xEnd = Math.min(width - 1, Math.ceil(box.x1 * width));
  const yStart = Math.max(0, Math.floor(box.y0 * height));
  const yEnd = Math.min(height - 1, Math.ceil(box.y1 * height));

  let count = 0;
  let highlights = 0;
  let achromaticGlare = 0;
  let satSum = 0;
  let satSqSum = 0;
  let chromaticSpecular = 0;
  let gradientSum = 0;

  for (let y = yStart; y < yEnd; y += 1) {
    for (let x = xStart; x < xEnd; x += 1) {
      const idx = (y * width + x) * 3;
      const r = rgb[idx];
      const g = rgb[idx + 1];
      const b = rgb[idx + 2];

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

      count += 1;
      satSum += sat;
      satSqSum += sat * sat;

      if (luma >= 220) {
        highlights += 1;
        if (sat < 0.12) {
          // Pure white clipped reflection = environmental lamp glare, not rainbow foil
          achromaticGlare += 1;
        } else if (sat >= 0.28) {
          // Bright + saturated = holographic specular highlight
          chromaticSpecular += 1;
        }
      }

      // High-frequency local luma contrast (sparkle / micro-etching)
      if (x + 1 < xEnd && y + 1 < yEnd) {
        const idxR = (y * width + (x + 1)) * 3;
        const idxD = ((y + 1) * width + x) * 3;
        const lumaR =
          0.299 * rgb[idxR] + 0.587 * rgb[idxR + 1] + 0.114 * rgb[idxR + 2];
        const lumaD =
          0.299 * rgb[idxD] + 0.587 * rgb[idxD + 1] + 0.114 * rgb[idxD + 2];
        gradientSum += Math.abs(luma - lumaR) + Math.abs(luma - lumaD);
      }
    }
  }

  const n = Math.max(1, count);
  const highlightRatio = highlights / n;
  const achromaticGlareRatio = achromaticGlare / n;
  const meanSat = satSum / n;
  const satVar = Math.max(0, satSqSum / n - meanSat * meanSat);
  const satStdDev = Math.sqrt(satVar);
  const chromaticSpecularRatio = chromaticSpecular / n;
  const avgGrad = gradientSum / n;

  // Iridescent foil produces rainbow saturation dispersion + chromatic highlights
  const iridescentChromaScore = Math.min(
    1,
    satStdDev * 1.9 + chromaticSpecularRatio * 4.5
  );
  const microTextureScore = Math.min(1, avgGrad / 48);

  // Subtract heavy achromatic white glare so flat white light never masquerades as holo
  const glarePenalty = achromaticGlareRatio > 0.15 ? achromaticGlareRatio * 0.9 : 0;
  const rawFoil =
    iridescentChromaScore * 0.62 +
    microTextureScore * 0.28 +
    Math.min(0.25, chromaticSpecularRatio * 3.0) * 0.1 -
    glarePenalty;

  const round3 = (v: number) => Number(Math.max(0, Math.min(1, v)).toFixed(3));
  return {
    highlightRatio: round3(highlightRatio),
    achromaticGlareRatio: round3(achromaticGlareRatio),
    iridescentChromaScore: round3(iridescentChromaScore),
    microTextureScore: round3(microTextureScore),
    foilScore: round3(rawFoil),
  };
}

/**
 * Phase 2: Dedicated local computer-vision foil analyzer across 5 card regions.
 * Runs completely locally via sharp at zero AI cost.
 */
export async function analyzeCardRegionsForFoil(
  normalizedImageBuffer: Buffer,
  gameSlug?: string | null
): Promise<RegionalFoilAnalysis> {
  const { data, info } = await sharp(normalizedImageBuffer, { failOn: "none" })
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize(240, 336, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const regions = getRegionsForGame(gameSlug);
  const illustration = measureRegionFromRgb(data, info.width, info.height, regions.illustration);
  const background = measureRegionFromRgb(data, info.width, info.height, regions.background);
  const textBox = measureRegionFromRgb(data, info.width, info.height, regions.textBox);
  const borders = measureRegionFromRgb(data, info.width, info.height, regions.borders);
  const specialPatternZone = measureRegionFromRgb(
    data,
    info.width,
    info.height,
    regions.specialPatternZone
  );

  const bodyAvgFoil = (background.foilScore + textBox.foilScore) / 2;
  const artworkVsBodyContrast = Number(
    (illustration.foilScore - bodyAvgFoil).toFixed(3)
  );

  const uniformGlareDetected =
    illustration.achromaticGlareRatio > 0.22 &&
    textBox.achromaticGlareRatio > 0.22;

  return {
    illustration,
    background,
    textBox,
    borders,
    specialPatternZone,
    artworkVsBodyContrast,
    uniformGlareDetected,
  };
}

/**
 * Phase 6: Lightweight local multi-angle frame comparison.
 * Measures how specular reflections & chromatic dispersion shift across tilted
 * camera frames in each card region without sending every video frame to Gemini.
 */
export async function analyzeMultiAngleFoilFrames(
  frameBuffers: Buffer[],
  gameSlug?: string | null
): Promise<MultiAngleFrameDelta | null> {
  if (frameBuffers.length < 2) return null;

  const limited = frameBuffers.slice(0, 5);
  const analyses = await Promise.all(
    limited.map((buf) => analyzeCardRegionsForFoil(buf, gameSlug))
  );

  const rangeOf = (vals: number[]) =>
    Math.max(...vals) - Math.min(...vals);

  const regionShift = (
    pick: (a: RegionalFoilAnalysis) => RegionFoilSignal
  ): number => {
    const hlDelta = rangeOf(analyses.map((a) => pick(a).highlightRatio));
    const chromaDelta = rangeOf(
      analyses.map((a) => pick(a).iridescentChromaScore)
    );
    const foilDelta = rangeOf(analyses.map((a) => pick(a).foilScore));
    return Number(
      Math.min(1, hlDelta * 1.4 + chromaDelta * 1.6 + foilDelta * 1.2).toFixed(3)
    );
  };

  const illustrationShift = regionShift((a) => a.illustration);
  const backgroundShift = regionShift((a) => a.background);
  const textBoxShift = regionShift((a) => a.textBox);
  const bordersShift = regionShift((a) => a.borders);
  const specialZoneShift = regionShift((a) => a.specialPatternZone);

  const bodyShift = (backgroundShift + textBoxShift) / 2;

  let dominantFoilRegion: MultiAngleFrameDelta["dominantFoilRegion"] = "none";
  if (illustrationShift >= 0.14 && bodyShift >= 0.14) {
    dominantFoilRegion = "full_card";
  } else if (bodyShift >= 0.12 && bodyShift > illustrationShift + 0.04) {
    dominantFoilRegion = "body_and_textbox";
  } else if (illustrationShift >= 0.12 && illustrationShift > bodyShift + 0.04) {
    dominantFoilRegion = "illustration";
  }

  return {
    frameCount: limited.length,
    illustrationShift,
    backgroundShift,
    textBoxShift,
    bordersShift,
    specialZoneShift,
    dominantFoilRegion,
  };
}

/**
 * Maps a raw catalog finish string (TCGdex / Scryfall / YGO / OPTCG / Lorcana / Riftbound)
 * to our canonical FoilFinishType.
 */
export function mapCatalogFinishToType(
  catalogFinish: string | null | undefined
): FoilFinishType {
  const f = (catalogFinish ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  if (!f) return "unknown";
  if (f.includes("reverse")) return "reverse_holo";
  if (
    f.includes("pokeball") ||
    f.includes("masterball") ||
    f.includes("cosmos") ||
    f.includes("shattered") ||
    f.includes("confetti") ||
    f.includes("galaxy") ||
    f.includes("pattern") ||
    f.includes("surge") ||
    f.includes("fracture") ||
    f.includes("raised") ||
    f.includes("quartercentury") ||
    f.includes("starlight") ||
    f.includes("prismatic")
  ) {
    return "special_pattern_foil";
  }
  if (f.includes("etched") || f.includes("textured")) return "textured_foil";
  if (f.includes("fullfoil") || f.includes("coldfoil")) return "full_foil";
  if (f === "normal" || f === "nonfoil" || f === "standard" || f === "unlimited") {
    return "non_holo";
  }
  if (f.includes("holo") || f.includes("foil")) return "holo";
  return "unknown";
}

function findCatalogLabelForType(
  availableFinishes: string[],
  targetType: FoilFinishType
): string | null {
  for (const label of availableFinishes) {
    if (mapCatalogFinishToType(label) === targetType) return label;
  }
  // Full Foil / Textured Foil / Special Pattern Foil often map onto holofoil/foil in simpler catalogs
  if (
    targetType === "full_foil" ||
    targetType === "textured_foil" ||
    targetType === "special_pattern_foil"
  ) {
    const holoFallback = availableFinishes.find(
      (f) => mapCatalogFinishToType(f) === "holo"
    );
    if (holoFallback) return holoFallback;
  }
  return null;
}

/**
 * Phases 3, 4, 5 & 7: Catalog-verified, game-specific finish classifier.
 *
 * Strictly separates finish from card identity & rarity:
 * - If catalog coverage is complete and only 1 finish exists for the verified printing,
 *   auto-verifies that catalog finish.
 * - If multiple finishes exist, combines regional CV + multi-angle deltas + Vision cues
 *   and ONLY restricts to catalog-supported finishes when coverage is complete.
 * - Never silently defaults an ambiguous multi-finish card to Non-Holo.
 */
export function classifyCardFinish(input: {
  gameSlug: string;
  catalogCard: CatalogCardResult | null;
  regionalAnalysis?: RegionalFoilAnalysis | null;
  multiAngleDelta?: MultiAngleFrameDelta | null;
  visionCues?: VisionRegionalFoilCues | null;
  isSingleImage?: boolean;
}): FoilDetectionResult {
  const {
    gameSlug,
    catalogCard,
    regionalAnalysis,
    multiAngleDelta,
    visionCues,
    isSingleImage = true,
  } = input;

  const evidence: string[] = [];
  const rawAvailable = Array.isArray(catalogCard?.metadata?.availableFinishes)
    ? (catalogCard!.metadata.availableFinishes as unknown[]).filter(
        (f): f is string => typeof f === "string" && f.trim().length > 0
      )
    : [];

  const availableFinishes =
    rawAvailable.length > 0
      ? rawAvailable
      : catalogCard?.finish
        ? [catalogCard.finish]
        : [];

  const catalogCoverageComplete =
    availableFinishes.length > 0 &&
    catalogCard?.metadata?.variantCoverageIncomplete !== true;

  // 1. Single-finish verified catalog printing (e.g. SIR only printed in holofoil, or nonfoil-only card)
  if (catalogCard && catalogCoverageComplete && availableFinishes.length === 1) {
    const onlyLabel = availableFinishes[0];
    let onlyType = mapCatalogFinishToType(onlyLabel);
    const rarityLower = (catalogCard.rarity ?? "").toLowerCase();
    const printingLower = (catalogCard.printing ?? "").toLowerCase();
    if (
      onlyType === "holo" &&
      (printingLower.includes("alt_art") ||
        printingLower.includes("full_art") ||
        printingLower.includes("parallel") ||
        printingLower.includes("manga") ||
        printingLower.includes("showcase") ||
        printingLower.includes("overnumbered") ||
        rarityLower.includes("illustration") ||
        rarityLower.includes("ultra") ||
        rarityLower.includes("hyper") ||
        rarityLower.includes("enchanted") ||
        rarityLower.includes("epic") ||
        rarityLower.includes("iconic") ||
        rarityLower.includes("showcase"))
    ) {
      onlyType = visionCues?.texturedSurface ? "textured_foil" : "full_foil";
    }
    if (
      gameSlug === "yugioh" &&
      (rarityLower.includes("quarter century") ||
        rarityLower.includes("starlight") ||
        rarityLower.includes("prismatic"))
    ) {
      onlyType = "special_pattern_foil";
    } else if (
      gameSlug === "yugioh" &&
      (rarityLower.includes("ultimate") || rarityLower.includes("collector"))
    ) {
      onlyType = "textured_foil";
    }
    evidence.push(`Catalog confirms only one finish exists for this printing (${onlyLabel})`);
    return {
      finish_type: onlyType,
      catalog_finish_label: onlyLabel,
      finish_confidence: 0.96,
      finish_evidence: evidence,
      verification_status: "verified",
      available_finishes: availableFinishes,
      catalog_coverage_complete: true,
      requires_multi_angle_hint: false,
      regional_analysis: regionalAnalysis ?? null,
      multi_angle_delta: multiAngleDelta ?? null,
    };
  }

  // 2. If catalog coverage is incomplete and we have no strong visual cues -> Unknown
  if (!catalogCoverageComplete && !visionCues?.finishHint && !multiAngleDelta) {
    evidence.push("Catalog finish coverage is incomplete for this printing");
    return {
      finish_type: "unknown",
      catalog_finish_label: null,
      finish_confidence: 0.25,
      finish_evidence: evidence,
      verification_status: "unknown",
      available_finishes: availableFinishes,
      catalog_coverage_complete: false,
      requires_multi_angle_hint: true,
      regional_analysis: regionalAnalysis ?? null,
      multi_angle_delta: multiAngleDelta ?? null,
    };
  }

  // 3. Multi-finish card: score evidence from Multi-Angle > Regional CV + Vision Cues
  const supportsReverse = availableFinishes.some(
    (f) => mapCatalogFinishToType(f) === "reverse_holo"
  );
  const supportsHolo = availableFinishes.some((f) => {
    const t = mapCatalogFinishToType(f);
    return t === "holo" || t === "full_foil" || t === "textured_foil";
  });
  const supportsNonHolo = availableFinishes.some(
    (f) => mapCatalogFinishToType(f) === "non_holo"
  );
  const supportsSpecial = availableFinishes.some(
    (f) => mapCatalogFinishToType(f) === "special_pattern_foil"
  );

  // Reject uniform glare before drawing any conclusion
  if (regionalAnalysis?.uniformGlareDetected && !multiAngleDelta) {
    evidence.push("Uniform lighting glare detected across card — cannot verify finish from a single photo");
    return {
      finish_type: "unknown",
      catalog_finish_label: null,
      finish_confidence: 0.3,
      finish_evidence: evidence,
      verification_status: "needs_review",
      available_finishes: availableFinishes,
      catalog_coverage_complete: catalogCoverageComplete,
      requires_multi_angle_hint: true,
      regional_analysis: regionalAnalysis,
      multi_angle_delta: null,
    };
  }

  let detectedType: FoilFinishType = "unknown";
  let confidence = 0.4;

  // 3A. Multi-angle tilt verification is the highest-reliability physical evidence
  if (multiAngleDelta && multiAngleDelta.frameCount >= 2) {
    if (
      multiAngleDelta.dominantFoilRegion === "body_and_textbox" &&
      (supportsReverse || !catalogCoverageComplete)
    ) {
      detectedType = "reverse_holo";
      confidence = 0.92;
      evidence.push(
        `Multi-angle tilt (${multiAngleDelta.frameCount} frames) showed active reflection shift in card body/text box outside illustration`
      );
    } else if (
      multiAngleDelta.dominantFoilRegion === "illustration" &&
      (supportsHolo || !catalogCoverageComplete)
    ) {
      detectedType = "holo";
      confidence = 0.91;
      evidence.push(
        `Multi-angle tilt (${multiAngleDelta.frameCount} frames) showed active reflection shift localized to illustration`
      );
    } else if (multiAngleDelta.dominantFoilRegion === "full_card") {
      detectedType = visionCues?.texturedSurface ? "textured_foil" : "full_foil";
      confidence = 0.9;
      evidence.push(
        `Multi-angle tilt (${multiAngleDelta.frameCount} frames) showed full-card reflective shift`
      );
    } else if (
      multiAngleDelta.dominantFoilRegion === "none" &&
      (supportsNonHolo || !catalogCoverageComplete)
    ) {
      detectedType = "non_holo";
      confidence = 0.89;
      evidence.push(
        `Multi-angle tilt (${multiAngleDelta.frameCount} frames) showed no reflective shift across any card region`
      );
    }
  }

  // 3B. Single-image regional CV + Vision regional cues
  if (detectedType === "unknown") {
    const hintType = mapCatalogFinishToType(visionCues?.finishHint);
    const hasSpecialPattern = Boolean(visionCues?.specialFoilPattern?.trim());

    if (hasSpecialPattern && (supportsSpecial || !catalogCoverageComplete)) {
      detectedType = "special_pattern_foil";
      confidence = 0.82;
      evidence.push(`Special foil pattern cue: ${visionCues!.specialFoilPattern}`);
    } else if (
      visionCues?.texturedSurface &&
      (supportsHolo || !catalogCoverageComplete)
    ) {
      detectedType = "textured_foil";
      confidence = 0.83;
      evidence.push("Visible textured/etched foil surface detected");
    } else if (
      gameSlug === "pokemon" &&
      (supportsReverse || !catalogCoverageComplete) &&
      (visionCues?.bodyOrTextBoxFoil === true ||
        hintType === "reverse_holo" ||
        (regionalAnalysis &&
          regionalAnalysis.artworkVsBodyContrast <= -0.14 &&
          (regionalAnalysis.textBox.foilScore >= 0.42 ||
            regionalAnalysis.background.foilScore >= 0.42)))
    ) {
      detectedType = "reverse_holo";
      const cvAgrees = Boolean(
        regionalAnalysis && regionalAnalysis.artworkVsBodyContrast <= -0.08
      );
      const visionAgrees =
        visionCues?.bodyOrTextBoxFoil === true || hintType === "reverse_holo";
      const cvShowsArtworkFoil = Boolean(
        regionalAnalysis &&
          regionalAnalysis.artworkVsBodyContrast >= 0.14 &&
          regionalAnalysis.illustration.foilScore >= 0.45
      );
      if (visionAgrees) {
        confidence = cvAgrees ? 0.88 : cvShowsArtworkFoil ? 0.72 : 0.86;
      } else {
        confidence = 0.86;
      }
      if (visionAgrees) evidence.push("Foil sheen observed outside illustration (body/text box)");
      if (cvAgrees) evidence.push("Regional analysis confirms higher reflectivity in body/text box than artwork");
    } else if (
      (supportsHolo || !catalogCoverageComplete) &&
      (visionCues?.artworkFoil === true ||
        visionCues?.fullCardFoil === true ||
        hintType === "holo" ||
        hintType === "textured_foil" ||
        (regionalAnalysis &&
          regionalAnalysis.artworkVsBodyContrast >= 0.14 &&
          regionalAnalysis.illustration.foilScore >= 0.45))
    ) {
      detectedType = visionCues?.fullCardFoil
        ? "full_foil"
        : hintType === "textured_foil"
          ? "textured_foil"
          : "holo";
      const cvAgrees = Boolean(
        regionalAnalysis && regionalAnalysis.illustration.foilScore >= 0.38
      );
      const visionAgrees =
        visionCues?.artworkFoil === true ||
        visionCues?.fullCardFoil === true ||
        hintType === "holo" ||
        hintType === "textured_foil";
      const cvShowsBodyFoil = Boolean(
        regionalAnalysis &&
          regionalAnalysis.artworkVsBodyContrast <= -0.14 &&
          regionalAnalysis.textBox.foilScore >= 0.42
      );
      if (visionAgrees) {
        confidence = cvAgrees ? 0.88 : cvShowsBodyFoil ? 0.7 : 0.86;
      } else {
        confidence = 0.86;
      }
      if (visionAgrees) evidence.push("Holographic foil cue observed in artwork/card surface");
      if (cvAgrees) evidence.push("Regional analysis confirms specular chromatic dispersion in illustration");
    } else if (
      (supportsNonHolo || !catalogCoverageComplete) &&
      hintType === "non_holo" &&
      visionCues?.artworkFoil !== true &&
      visionCues?.bodyOrTextBoxFoil !== true &&
      (!regionalAnalysis ||
        (regionalAnalysis.illustration.foilScore < 0.55 &&
          regionalAnalysis.textBox.foilScore < 0.5 &&
          regionalAnalysis.artworkVsBodyContrast < 0.14 &&
          regionalAnalysis.artworkVsBodyContrast > -0.14))
    ) {
      detectedType = "non_holo";
      // Vision explicitly reads a matte/non-holo card. When regional CV shows no
      // directional foil signal, verify it instead of forcing every multi-finish
      // single-image card into review. Missing CV analysis still stays in review.
      const cvAgrees = Boolean(
        regionalAnalysis &&
          regionalAnalysis.illustration.foilScore < 0.32 &&
          regionalAnalysis.textBox.foilScore < 0.32
      );
      if (!regionalAnalysis) {
        confidence = isSingleImage && availableFinishes.length > 1 ? 0.68 : 0.86;
      } else {
        confidence = cvAgrees ? 0.88 : 0.86;
      }
      evidence.push("No holographic reflection detected across card regions");
      if (cvAgrees) {
        evidence.push("Regional analysis confirms matte surface across artwork and text box");
      }
    }
  }

  // Enforce catalog-supported finishes when coverage is complete
  const matchedCatalogLabel = catalogCoverageComplete
    ? findCatalogLabelForType(availableFinishes, detectedType)
    : null;

  if (catalogCoverageComplete && detectedType !== "unknown" && !matchedCatalogLabel) {
    evidence.push(
      `Detected ${detectedType.replace(/_/g, " ")} is not among catalog-listed finishes (${availableFinishes.join(", ")})`
    );
    return {
      finish_type: "unknown",
      catalog_finish_label: null,
      finish_confidence: 0.35,
      finish_evidence: evidence,
      verification_status: "needs_review",
      available_finishes: availableFinishes,
      catalog_coverage_complete: true,
      requires_multi_angle_hint: true,
      regional_analysis: regionalAnalysis ?? null,
      multi_angle_delta: multiAngleDelta ?? null,
    };
  }

  let verificationStatus: FinishVerificationStatus = "needs_review";
  if (detectedType === "unknown") {
    verificationStatus = catalogCoverageComplete ? "needs_review" : "unknown";
  } else if (confidence >= 0.85) {
    verificationStatus = "verified";
  } else if (confidence >= 0.7) {
    verificationStatus = "likely";
  } else {
    verificationStatus = "needs_review";
  }

  // Multi-finish single-image cards below 0.85 confidence require confirmation
  const requiresMultiAngle =
    availableFinishes.length > 1 && verificationStatus !== "verified";

  if (evidence.length === 0) {
    evidence.push(
      `Multiple finishes exist (${availableFinishes.join(", ")}) — confirm physical finish`
    );
  }

  return {
    finish_type: detectedType,
    catalog_finish_label: matchedCatalogLabel,
    finish_confidence: Number(confidence.toFixed(3)),
    finish_evidence: evidence,
    verification_status: verificationStatus,
    available_finishes: availableFinishes,
    catalog_coverage_complete: catalogCoverageComplete,
    requires_multi_angle_hint: requiresMultiAngle,
    regional_analysis: regionalAnalysis ?? null,
    multi_angle_delta: multiAngleDelta ?? null,
  };
}
