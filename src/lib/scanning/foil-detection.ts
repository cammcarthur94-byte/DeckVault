import sharp from "sharp";
import type { CatalogCardResult } from "@/lib/scanning/types";
import {
  isExpandedGameSlug,
  resolveExpandedGameFoil,
  type GameFoilChromaticity,
  type GameFoilFlags,
} from "@/lib/scanning/game-foil-taxonomy";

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

export type SupportedGame =
  | "pokemon"
  | "mtg"
  | "yugioh"
  | "riftbound"
  | "lorcana"
  | "naruto"
  | "dragon_ball_super"
  | "one_piece"
  | "star_wars_unlimited"
  | "digimon"
  | "flesh_and_blood"
  | "sports";

export type FoilDetectionStatus =
  | "verified"
  | "uncertain"
  | "needs_review";

export type FoilLocation =
  | "art_window"
  | "card_body"
  | "full_card"
  | "pokemon_subject"
  | "frame_border"
  | "name_only"
  | "none"
  | "uncertain";

export type FoilSurfaceType =
  | "none"
  | "laminate_full"
  | "etched_grainy"
  | "raised_embossed"
  | "overlay_pattern"
  | "cold_foil"
  | "uncertain";

export type FoilChromaticity =
  | "chromatic"
  | "achromatic_metallic"
  | "none"
  | "uncertain";

export type AutographType =
  | "on_card"
  | "sticker"
  | "facsimile"
  | "none";

export interface FoilDetectionFlags {
  // Pokémon
  has_swirl?: boolean | null;
  has_set_logo_stamp?: boolean | null;
  has_inverted_set_box?: boolean | null;
  has_raised_texture?: boolean | null;
  // Magic: The Gathering
  has_shooting_star?: boolean | null;
  has_overlay_symbol?: boolean | null;
  has_dark_oil_sheen?: boolean | null;
  is_retro_frame_no_art_foil?: boolean | null;
  // Yu-Gi-Oh!
  has_25th_watermark?: boolean | null;
  // Riftbound
  has_artist_foil_signature?: boolean | null;
  is_overnumbered?: boolean | null;
  has_spot_uv_texture?: boolean | null;
  // Disney Lorcana
  is_borderless?: boolean | null;
  has_3d_hot_stamp?: boolean | null;
  // Dragon Ball Super
  has_alt_art_star?: boolean | null;
  // Star Wars: Unlimited & serialized promos
  is_serialized?: boolean | null;
  // Flesh and Blood
  foil_chromaticity?: FoilChromaticity | string | null;
  // Sports Cards
  parallel_color?: string | null;
  has_serial_number?: boolean | null;
  serial_number_text?: string | null;
  has_autograph?: AutographType | boolean | string | null;
  has_relic_memorabilia?: boolean | null;
  [key: string]: boolean | string | null | undefined;
}

export interface NormalizedFoilDetection {
  game: SupportedGame;
  status: FoilDetectionStatus;
  catalog_finish_label: string | null;
  pattern_subtype: string | null;
  foil_location: FoilLocation;
  surface_type: FoilSurfaceType;
  rarity_marker: string | null;
  detected_language: string | null;
  flags: FoilDetectionFlags;
  review_reason: string | null;
  warnings: string[];
}

export interface RawFoilDetectionInput {
  glareOnly?: boolean;
  glare_only?: boolean;
  eraMismatch?: boolean;
  era_mismatch?: boolean;
  adapterConfigured?: boolean;
  adapter_configured?: boolean;
  matchedExactCatalogId?: boolean;
  matched_exact_catalog_id?: boolean;
  nameFoil?: boolean;
  name_foil?: boolean;
  artFoil?: boolean;
  art_foil?: boolean;
  borderFoil?: boolean;
  border_foil?: boolean;
  nameFoilColor?: string | null;
  name_foil_color?: string | null;
  artPattern?: string | null;
  art_pattern?: string | null;
  collectorNumber?: string | null;
  collector_number?: string | null;
  isAboveSetTotal?: boolean;
  is_above_set_total?: boolean;
  frameTreatment?: string | null;
  frame_treatment?: string | null;
  isFoil?: boolean;
  is_foil?: boolean;
  serialNumberText?: string | null;
  serial_number_text?: string | null;
  pattern_subtype?: string | null;
  patternSubtype?: string | null;
  catalog_finish_label?: string | null;
  catalogFinishLabel?: string | null;
  finish_type?: string | null;
  finishType?: string | null;
  finish?: string | null;
  subtype?: string | null;
  foil_location?: FoilLocation | string | null;
  foilLocation?: FoilLocation | string | null;
  surface_type?: FoilSurfaceType | string | null;
  surfaceType?: FoilSurfaceType | string | null;
  rarity_marker?: string | null;
  rarityMarker?: string | null;
  rarity_symbol?: string | null;
  raritySymbol?: string | null;
  detected_language?: string | null;
  detectedLanguage?: string | null;
  language?: string | null;
  flags?: FoilDetectionFlags | Record<string, unknown> | null;
  warnings?: string[];
  warning_notes?: string[];
  review_reason?: string | null;
  reviewReason?: string | null;
  status?: FoilDetectionStatus | string | null;
  verification_status?: string | null;
  has_swirl?: boolean | null;
  hasSwirl?: boolean | null;
  has_set_logo_stamp?: boolean | null;
  hasSetLogoStamp?: boolean | null;
  has_inverted_set_box?: boolean | null;
  hasInvertedSetBox?: boolean | null;
  has_raised_texture?: boolean | null;
  hasRaisedTexture?: boolean | null;
  has_shooting_star?: boolean | null;
  hasShootingStar?: boolean | null;
  has_overlay_symbol?: boolean | null;
  hasOverlaySymbol?: boolean | null;
  has_dark_oil_sheen?: boolean | null;
  hasDarkOilSheen?: boolean | null;
  is_retro_frame_no_art_foil?: boolean | null;
  isRetroFrameNoArtFoil?: boolean | null;
  has_25th_watermark?: boolean | null;
  has25thWatermark?: boolean | null;
  has_artist_foil_signature?: boolean | null;
  hasArtistFoilSignature?: boolean | null;
  is_overnumbered?: boolean | null;
  isOvernumbered?: boolean | null;
  has_spot_uv_texture?: boolean | null;
  hasSpotUvTexture?: boolean | null;
  is_borderless?: boolean | null;
  isBorderless?: boolean | null;
  has_3d_hot_stamp?: boolean | null;
  has3dHotStamp?: boolean | null;
  has_alt_art_star?: boolean | null;
  hasAltArtStar?: boolean | null;
  is_serialized?: boolean | null;
  isSerialized?: boolean | null;
  foil_chromaticity?: FoilChromaticity | string | null;
  foilChromaticity?: FoilChromaticity | string | null;
  parallel_color?: string | null;
  parallelColor?: string | null;
  has_serial_number?: boolean | null;
  hasSerialNumber?: boolean | null;
  has_autograph?: AutographType | boolean | string | null;
  hasAutograph?: AutographType | boolean | string | null;
  has_relic_memorabilia?: boolean | null;
  hasRelicMemorabilia?: boolean | null;
  [key: string]: unknown;
}

export type PokemonFoilPatternSubtype =
  | "starlight_galaxy_star"
  | "cosmos_galaxy"
  | "tinsel"
  | "sheen"
  | "water_web"
  | "cracked_ice"
  | "crosshatch"
  | "confetti_sequin"
  | "lc_fireworks"
  | "ereader_flat_body"
  | "ex_energy_symbol"
  | "ex_pinwheel"
  | "ex_pokeball"
  | "ex_stamped_art"
  | "plain_reverse"
  | "type_symbol_reverse"
  | "sm_left_type_reverse"
  | "swsh_tile_reverse"
  | "sv_tile_reverse"
  | "textured_full_art"
  | "none"
  | "uncertain";

export type MtgFoilSurfaceType =
  | "none"
  | "laminate_full"
  | "etched_grainy"
  | "raised_embossed"
  | "overlay_pattern"
  | "uncertain";

export type MtgFoilPatternSubtype =
  | "pre_modern"
  | "traditional"
  | "from_the_vault"
  | "rainbow"
  | "double_rainbow"
  | "foil_etched"
  | "gold_foil_etched"
  | "textured"
  | "gilded"
  | "raised"
  | "oil_slick_raised"
  | "step_and_compleat"
  | "ampersand"
  | "silverscreen"
  | "neon_ink"
  | "galaxy"
  | "surge"
  | "halo"
  | "confetti"
  | "invisible_ink"
  | "ripple"
  | "fracture"
  | "mana"
  | "first_place"
  | "none"
  | "uncertain";

export type FoilPatternSubtype =
  | PokemonFoilPatternSubtype
  | MtgFoilPatternSubtype;

export interface FoilEraHints {
  setCode?: string | null;
  setName?: string | null;
  releaseYear?: number | null;
  copyrightYear?: number | null;
}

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
  finish_hint?: string | null;
  foilLocation?: FoilLocation | string | null;
  surfaceType?: MtgFoilSurfaceType | string | null;
  patternSubtype?: FoilPatternSubtype | string | null;
  pattern_subtype?: string | null;
  special_foil_pattern?: string | null;
  hasSwirl?: boolean | null;
  hasSetLogoStamp?: boolean | null;
  hasInvertedSetBox?: boolean | null;
  hasRaisedTexture?: boolean | null;
  hasShootingStar?: boolean | null;
  hasOverlaySymbol?: boolean | null;
  hasDarkOilSheen?: boolean | null;
  isSerialized?: boolean | null;
  isRetroFrameNoArtFoil?: boolean | null;
  rarityMarker?: string | null;
  rarity_marker?: string | null;
  raritySymbol?: string | null;
  rarity_symbol?: string | null;
  hasArtistFoilSignature?: boolean | null;
  has_artist_foil_signature?: boolean | null;
  isOvernumbered?: boolean | null;
  is_overnumbered?: boolean | null;
  hasSpotUvTexture?: boolean | null;
  has_spot_uv_texture?: boolean | null;
  isBorderless?: boolean | null;
  is_borderless?: boolean | null;
  has3dHotStamp?: boolean | null;
  has_3d_hot_stamp?: boolean | null;
  hasAltArtStar?: boolean | null;
  has_alt_art_star?: boolean | null;
  foilChromaticity?: GameFoilChromaticity | string | null;
  foil_chromaticity?: GameFoilChromaticity | string | null;
  parallelColor?: string | null;
  parallel_color?: string | null;
  hasSerialNumber?: boolean | null;
  has_serial_number?: boolean | null;
  serialNumberText?: string | null;
  serial_number_text?: string | null;
  hasAutograph?: boolean | string | null;
  has_autograph?: boolean | string | null;
  hasRelicMemorabilia?: boolean | null;
  has_relic_memorabilia?: boolean | null;
  frameTreatment?: string | null;
  frame_treatment?: string | null;
  language?: string | null;
  cardNumber?: string | null;
  card_number?: string | null;
  classificationStatus?: "verified" | "uncertain" | string | null;
  classification_status?: "verified" | "uncertain" | string | null;
  status?: "verified" | "uncertain" | string | null;
}

export interface FoilDetectionResult {
  finish_type: FoilFinishType;
  catalog_finish_label: string | null;
  finish_confidence: number;
  finish_evidence: string[];
  verification_status: FinishVerificationStatus;
  /** Explicit classify status ("uncertain" routes safely to review). */
  status: FoilDetectionStatus;
  available_finishes: string[];
  catalog_coverage_complete: boolean;
  requires_multi_angle_hint: boolean;
  pattern_subtype: string | null;
  foil_location: FoilLocation | null;
  surface_type: MtgFoilSurfaceType | null;
  has_swirl: boolean | null;
  has_set_logo_stamp: boolean | null;
  has_inverted_set_box: boolean | null;
  has_raised_texture: boolean | null;
  has_shooting_star: boolean | null;
  has_overlay_symbol: boolean | null;
  has_dark_oil_sheen: boolean | null;
  is_serialized: boolean | null;
  is_retro_frame_no_art_foil: boolean | null;
  rarity_marker: string | null;
  flags: Record<string, boolean | string | null>;
  has_artist_foil_signature: boolean | null;
  is_overnumbered: boolean | null;
  has_spot_uv_texture: boolean | null;
  is_borderless: boolean | null;
  has_3d_hot_stamp: boolean | null;
  rarity_symbol: string | null;
  has_alt_art_star: boolean | null;
  foil_chromaticity: string | null;
  parallel_color: string | null;
  has_serial_number: boolean | null;
  serial_number_text: string | null;
  has_autograph: boolean | string | null;
  has_relic_memorabilia: boolean | null;
  language: string | null;
  frame_treatment: string | null;
  warning_notes: string[];
  review_reason: string | null;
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

export const FOIL_LOCATION_VALUES: FoilLocation[] = [
  "art_window",
  "card_body",
  "full_card",
  "pokemon_subject",
  "frame_border",
  "name_only",
  "none",
  "uncertain",
];

export const FOIL_SURFACE_TYPE_VALUES: FoilSurfaceType[] = [
  "none",
  "laminate_full",
  "etched_grainy",
  "raised_embossed",
  "overlay_pattern",
  "cold_foil",
  "uncertain",
];

export function normalizeFoilSurfaceType(
  value: unknown
): FoilSurfaceType | null {
  const token = normalizeEnumToken(value);
  return token && (FOIL_SURFACE_TYPE_VALUES as string[]).includes(token)
    ? (token as FoilSurfaceType)
    : null;
}

export const POKEMON_FOIL_PATTERN_SUBTYPE_VALUES: PokemonFoilPatternSubtype[] = [
  "starlight_galaxy_star",
  "cosmos_galaxy",
  "tinsel",
  "sheen",
  "water_web",
  "cracked_ice",
  "crosshatch",
  "confetti_sequin",
  "lc_fireworks",
  "ereader_flat_body",
  "ex_energy_symbol",
  "ex_pinwheel",
  "ex_pokeball",
  "ex_stamped_art",
  "plain_reverse",
  "type_symbol_reverse",
  "sm_left_type_reverse",
  "swsh_tile_reverse",
  "sv_tile_reverse",
  "textured_full_art",
  "none",
  "uncertain",
];

function normalizeEnumToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[\s-]+/g, "_")
    .toLowerCase();
  return token.length > 0 ? token : null;
}

export function normalizeFoilLocation(value: unknown): FoilLocation | null {
  const token = normalizeEnumToken(value);
  return token && (FOIL_LOCATION_VALUES as string[]).includes(token)
    ? (token as FoilLocation)
    : null;
}

export function normalizeFoilPatternSubtype(
  value: unknown
): PokemonFoilPatternSubtype | null {
  const token = normalizeEnumToken(value);
  return token && (POKEMON_FOIL_PATTERN_SUBTYPE_VALUES as string[]).includes(token)
    ? (token as PokemonFoilPatternSubtype)
    : null;
}

/** Best-effort fallback when only the legacy free-text pattern is present. */
export function inferFoilPatternSubtypeFromText(
  value: unknown
): PokemonFoilPatternSubtype | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const text = value.toLowerCase();
  if (/starlight|galaxy\s*star/.test(text)) return "starlight_galaxy_star";
  if (/cosmos|galaxy/.test(text)) return "cosmos_galaxy";
  if (/tinsel/.test(text)) return "tinsel";
  if (/\bsheen\b/.test(text)) return "sheen";
  if (/water\s*web/.test(text)) return "water_web";
  if (/cracked\s*ice|shattered\s*ice/.test(text)) return "cracked_ice";
  if (/cross\s*hatch|crosshatch/.test(text)) return "crosshatch";
  if (/confetti|sequin/.test(text)) return "confetti_sequin";
  if (/fireworks/.test(text)) return "lc_fireworks";
  if (/e-?reader/.test(text)) return "ereader_flat_body";
  if (/textured\s*full\s*art/.test(text)) return "textured_full_art";
  return null;
}

export const MTG_FOIL_SURFACE_TYPE_VALUES: MtgFoilSurfaceType[] = [
  "none",
  "laminate_full",
  "etched_grainy",
  "raised_embossed",
  "overlay_pattern",
  "uncertain",
];

export const MTG_FOIL_PATTERN_SUBTYPE_VALUES: MtgFoilPatternSubtype[] = [
  "pre_modern",
  "traditional",
  "from_the_vault",
  "rainbow",
  "double_rainbow",
  "foil_etched",
  "gold_foil_etched",
  "textured",
  "gilded",
  "raised",
  "oil_slick_raised",
  "step_and_compleat",
  "ampersand",
  "silverscreen",
  "neon_ink",
  "galaxy",
  "surge",
  "halo",
  "confetti",
  "invisible_ink",
  "ripple",
  "fracture",
  "mana",
  "first_place",
  "none",
  "uncertain",
];

export function normalizeMtgFoilSurfaceType(
  value: unknown
): MtgFoilSurfaceType | null {
  const token = normalizeEnumToken(value);
  return token && (MTG_FOIL_SURFACE_TYPE_VALUES as string[]).includes(token)
    ? (token as MtgFoilSurfaceType)
    : null;
}

export function normalizeMtgFoilPatternSubtype(
  value: unknown
): MtgFoilPatternSubtype | null {
  const token = normalizeEnumToken(value);
  return token && (MTG_FOIL_PATTERN_SUBTYPE_VALUES as string[]).includes(token)
    ? (token as MtgFoilPatternSubtype)
    : null;
}

export function inferMtgFoilPatternFromText(
  value: unknown
): MtgFoilPatternSubtype | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const text = value.toLowerCase();
  if (/step.?and.?compleat|phyrexian/.test(text)) return "step_and_compleat";
  if (/oil.?slick/.test(text)) return "oil_slick_raised";
  if (/ampersand|glossy\s*&/.test(text)) return "ampersand";
  if (/silverscreen|silver\s*screen/.test(text)) return "silverscreen";
  if (/neon\s*ink/.test(text)) return "neon_ink";
  if (/invisible\s*ink/.test(text)) return "invisible_ink";
  if (/double\s*rainbow/.test(text)) return "double_rainbow";
  if (/galaxy/.test(text)) return "galaxy";
  if (/surge/.test(text)) return "surge";
  if (/halo/.test(text)) return "halo";
  if (/confetti/.test(text)) return "confetti";
  if (/rainbow/.test(text)) return "rainbow";
  if (/gilded/.test(text)) return "gilded";
  if (/textured/.test(text)) return "textured";
  if (/gold.*etched|etched.*gold/.test(text)) return "gold_foil_etched";
  if (/etched/.test(text)) return "foil_etched";
  if (/raised/.test(text)) return "raised";
  if (/from\s*the\s*vault/.test(text)) return "from_the_vault";
  if (/pre.?modern|shooting\s*star/.test(text)) return "pre_modern";
  return null;
}

export interface MtgPatternFinishInfo {
  finishType: FoilFinishType;
  label: string;
}

const MTG_PATTERN_FINISH_INFO: Partial<
  Record<MtgFoilPatternSubtype, MtgPatternFinishInfo>
> = {
  pre_modern: { finishType: "holo", label: "foil" },
  traditional: { finishType: "holo", label: "foil" },
  from_the_vault: { finishType: "holo", label: "foil" },
  rainbow: { finishType: "holo", label: "foil" },
  double_rainbow: { finishType: "special_pattern_foil", label: "double_rainbow" },
  foil_etched: { finishType: "textured_foil", label: "etched" },
  gold_foil_etched: { finishType: "textured_foil", label: "etched" },
  textured: { finishType: "textured_foil", label: "textured_foil" },
  gilded: { finishType: "special_pattern_foil", label: "gilded_foil" },
  raised: { finishType: "special_pattern_foil", label: "raised_foil" },
  oil_slick_raised: { finishType: "special_pattern_foil", label: "oil_slick_raised" },
  step_and_compleat: { finishType: "special_pattern_foil", label: "step_and_compleat" },
  ampersand: { finishType: "special_pattern_foil", label: "ampersand_foil" },
  silverscreen: { finishType: "special_pattern_foil", label: "silverscreen" },
  neon_ink: { finishType: "special_pattern_foil", label: "neon_ink" },
  galaxy: { finishType: "special_pattern_foil", label: "galaxy_foil" },
  surge: { finishType: "special_pattern_foil", label: "surge_foil" },
  halo: { finishType: "special_pattern_foil", label: "halo_foil" },
  confetti: { finishType: "special_pattern_foil", label: "confetti_foil" },
  invisible_ink: { finishType: "special_pattern_foil", label: "invisible_ink" },
  ripple: { finishType: "special_pattern_foil", label: "ripple_foil" },
  fracture: { finishType: "special_pattern_foil", label: "fracture_foil" },
  mana: { finishType: "special_pattern_foil", label: "mana_foil" },
  first_place: { finishType: "special_pattern_foil", label: "first_place_foil" },
  none: { finishType: "non_holo", label: "nonfoil" },
};

export function getMtgPatternFinishInfo(
  subtype: MtgFoilPatternSubtype | null
): MtgPatternFinishInfo | null {
  if (!subtype) return null;
  return MTG_PATTERN_FINISH_INFO[subtype] ?? null;
}

function getPatternFinishKind(
  subtype: PokemonFoilPatternSubtype | null,
  location: FoilLocation | null
): FoilFinishType | null {
  if (!subtype) return null;
  if (subtype === "none") return "non_holo";
  if (subtype === "uncertain") return null;
  if (subtype === "textured_full_art") return "textured_foil";
  if (
    subtype === "plain_reverse" ||
    subtype === "type_symbol_reverse" ||
    subtype === "sm_left_type_reverse" ||
    subtype === "swsh_tile_reverse" ||
    subtype === "sv_tile_reverse" ||
    subtype === "cracked_ice" ||
    subtype === "crosshatch" ||
    subtype === "lc_fireworks" ||
    subtype === "ereader_flat_body" ||
    subtype === "ex_stamped_art"
  ) {
    return "reverse_holo";
  }
  if (subtype === "confetti_sequin") {
    return location === "art_window" || location === "pokemon_subject"
      ? "holo"
      : "reverse_holo";
  }
  return "holo";
}

const PATTERN_CATALOG_ALIASES: Partial<
  Record<PokemonFoilPatternSubtype, string[]>
> = {
  cosmos_galaxy: ["cosmos"],
  cracked_ice: ["crackedice", "cracked"],
  crosshatch: ["crosshatch"],
  textured_full_art: ["etchedtextured", "etched", "texture"],
};

function findCatalogLabelForType(
  availableFinishes: string[],
  targetType: FoilFinishType,
  patternSubtype?: PokemonFoilPatternSubtype | null
): string | null {
  if (patternSubtype) {
    const aliases = PATTERN_CATALOG_ALIASES[patternSubtype];
    if (aliases) {
      for (const label of availableFinishes) {
        const key = label.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (aliases.some((alias) => key.includes(alias))) return label;
      }
    }
  }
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
  if (targetType === "reverse_holo") {
    const reverseFallback = availableFinishes.find((f) => {
      const key = f.toLowerCase().replace(/[^a-z0-9]/g, "");
      return key.includes("reverse") || key.includes("cracked") || key.includes("crosshatch");
    });
    if (reverseFallback) return reverseFallback;
  }
  return null;
}

type PokemonSetEra =
  | "wotc"
  | "lc"
  | "ereader"
  | "ex"
  | "bw"
  | "xy"
  | "sm"
  | "swsh"
  | "sv"
  | "unknown";

const ERA_LABELS: Record<PokemonSetEra, string> = {
  wotc: "WOTC",
  lc: "Legendary Collection",
  ereader: "e-Card",
  ex: "EX",
  bw: "Black & White",
  xy: "XY",
  sm: "Sun & Moon",
  swsh: "Sword & Shield",
  sv: "Scarlet & Violet",
  unknown: "unknown",
};

const PATTERN_ALLOWED_ERAS: Partial<
  Record<PokemonFoilPatternSubtype, PokemonSetEra[]>
> = {
  starlight_galaxy_star: ["wotc"],
  cosmos_galaxy: ["wotc", "lc", "ereader", "ex"],
  tinsel: ["bw"],
  sheen: ["xy"],
  water_web: ["sm"],
  cracked_ice: ["bw", "xy"],
  crosshatch: ["xy", "sm"],
  lc_fireworks: ["lc"],
  ereader_flat_body: ["ereader"],
  ex_energy_symbol: ["ex"],
  ex_pinwheel: ["ex"],
  ex_pokeball: ["ex"],
  ex_stamped_art: ["ex"],
  sm_left_type_reverse: ["sm"],
  swsh_tile_reverse: ["swsh"],
  sv_tile_reverse: ["sv"],
  textured_full_art: ["swsh", "sv"],
};

const SV_SET_CODES = new Set([
  "SVI", "PAL", "OBF", "MEW", "PAR", "PAF", "TEF", "TWM", "SFA", "SCR",
  "SSP", "PRE", "JTG", "DRI", "BLK", "WHT", "MEG", "PFL", "ASC", "POR",
  "CRI", "PBL", "30C", "DLR",
]);
const SWSH_SET_CODES = new Set([
  "SSH", "RCL", "DAA", "VIV", "SHF", "BST", "CRE", "EVS", "CEL", "FST",
  "BRS", "ASR", "PGO", "LOR", "SIT", "CRZ",
]);
const SM_SET_CODES = new Set([
  "SUM", "GRI", "BUS", "CIN", "UPR", "FLI", "CES", "DRM", "LOT", "TEU",
  "UNB", "UNM", "HIF", "CEC",
]);
const XY_SET_CODES = new Set([
  "XY", "FLF", "FFI", "PHF", "PRC", "DCR", "ROS", "AOR", "BKT", "BKP",
  "FCO", "STS", "EVO",
]);
const BW_SET_CODES = new Set([
  "BLW", "EPO", "NVI", "NXD", "DEX", "DRX", "DRV", "BCR", "PLS", "PLF",
  "PLB", "LTR",
]);

function resolvePokemonEra(
  catalogCard: CatalogCardResult | null,
  hints?: FoilEraHints | null
): PokemonSetEra {
  const setCode = (hints?.setCode ?? catalogCard?.setCode ?? "").trim().toUpperCase();
  const setName = (
    hints?.setName ??
    catalogCard?.setName ??
    ""
  )
    .trim()
    .toLowerCase();
  const year =
    hints?.releaseYear ??
    catalogCard?.releaseYear ??
    hints?.copyrightYear ??
    null;

  if (/legendary collection/.test(setName) || setCode === "LC") return "lc";
  if (/expedition|aquapolis|skyridge/.test(setName)) return "ereader";

  if (typeof year === "number" && Number.isFinite(year)) {
    if (year >= 2023) return "sv";
    if (year >= 2020) return "swsh";
    if (year >= 2017) return "sm";
    if (year >= 2014) return "xy";
    if (year >= 2011) return "bw";
    if (year >= 2003) return "ex";
    if (year >= 1999) return "wotc";
  }

  if (SV_SET_CODES.has(setCode)) return "sv";
  if (SWSH_SET_CODES.has(setCode)) return "swsh";
  if (SM_SET_CODES.has(setCode)) return "sm";
  if (XY_SET_CODES.has(setCode)) return "xy";
  if (BW_SET_CODES.has(setCode)) return "bw";

  if (
    /scarlet & violet|scarlet and violet|paldea evolved|obsidian flames|151|paradox rift|temporal forces|twilight masquerade|stellar crown|surging sparks|prismatic evolutions|journey together|destined rivals|black bolt|white flare|mega evolution|phantasmal flames/.test(
      setName
    )
  ) {
    return "sv";
  }
  if (
    /sword & shield|sword and shield|rebel clash|darkness ablaze|vivid voltage|champion's path|shining fates|battle styles|chilling reign|evolving skies|celebrations|fusion strike|brilliant stars|astral radiance|pokemon go|lost origin|silver tempest|crown zenith/.test(
      setName
    )
  ) {
    return "swsh";
  }
  if (
    /sun & moon|sun and moon|guardians rising|burning shadows|crimson invasion|ultra prism|forbidden light|celestial storm|dragon majesty|lost thunder|team up|unbroken bonds|unified minds|hidden fates|cosmic eclipse/.test(
      setName
    )
  ) {
    return "sm";
  }
  if (
    /\bxy\b|flashfire|furious fists|phantom forces|primal clash|roaring skies|ancient origins|breakthrough|breakpoint|fates collide|steam siege|evolutions/.test(
      setName
    )
  ) {
    return "xy";
  }
  if (
    /black & white|black and white|emerging powers|noble victories|next destinies|dark explorers|dragons exalted|boundaries crossed|plasma storm|plasma freeze|plasma blast|legendary treasures/.test(
      setName
    )
  ) {
    return "bw";
  }
  if (
    /\bex\b|ruby & sapphire|sandstorm|team magma|team aqua|hidden legends|fire red|leaf green|deoxys|emerald|unseen forces|delta species|crystal guardians|dragon frontiers|power keepers/.test(
      setName
    )
  ) {
    return "ex";
  }
  if (
    /base set|base set 2|jungle|fossil|team rocket|gym heroes|gym challenge|neo genesis|neo discovery|neo revelation|neo destiny/.test(
      setName
    )
  ) {
    return "wotc";
  }
  return "unknown";
}

function isPatternEraCompatible(
  subtype: PokemonFoilPatternSubtype | null,
  era: PokemonSetEra
): boolean {
  if (!subtype || subtype === "none" || subtype === "uncertain") return true;
  if (era === "unknown") return true;
  const allowed = PATTERN_ALLOWED_ERAS[subtype];
  if (!allowed) return true;
  return allowed.includes(era);
}

type MtgSetEra = "pre_modern" | "modern" | "unknown";

const MTG_ERA_LABELS: Record<MtgSetEra, string> = {
  pre_modern: "Pre-Modern",
  modern: "Modern",
  unknown: "unknown",
};

const MTG_PREMODERN_SET_CODES = new Set([
  "ULG", "UDS", "MMQ", "NEM", "PCY", "INV", "PLS", "APC", "ODY", "TOR",
  "JUD", "ONS", "LGN", "SCG",
]);

const MTG_PREMODERN_NAME_PATTERN =
  /urza's|urzas|mercadia|masques|nemesis|prophecy|invasion|planeshift|apocalypse|odyssey|torment|judgment|onslaught|legions|scourge/;

const MTG_PATTERN_ALLOWED_ERAS: Partial<
  Record<MtgFoilPatternSubtype, MtgSetEra[]>
> = {
  pre_modern: ["pre_modern"],
  traditional: ["pre_modern", "modern"],
  rainbow: ["pre_modern", "modern"],
  from_the_vault: ["modern"],
  double_rainbow: ["modern"],
  foil_etched: ["modern"],
  gold_foil_etched: ["modern"],
  textured: ["modern"],
  gilded: ["modern"],
  raised: ["modern"],
  oil_slick_raised: ["modern"],
  step_and_compleat: ["modern"],
  ampersand: ["modern"],
  silverscreen: ["modern"],
  neon_ink: ["modern"],
  galaxy: ["modern"],
  surge: ["modern"],
  halo: ["modern"],
  confetti: ["modern"],
  invisible_ink: ["modern"],
  ripple: ["modern"],
  fracture: ["modern"],
  mana: ["modern"],
  first_place: ["modern"],
};

function resolveMtgEra(
  catalogCard: CatalogCardResult | null,
  hints?: FoilEraHints | null
): MtgSetEra {
  const setCode = (hints?.setCode ?? catalogCard?.setCode ?? "")
    .trim()
    .toUpperCase();
  const setName = (hints?.setName ?? catalogCard?.setName ?? "")
    .trim()
    .toLowerCase();
  const year =
    hints?.releaseYear ??
    catalogCard?.releaseYear ??
    hints?.copyrightYear ??
    null;

  if (MTG_PREMODERN_SET_CODES.has(setCode) || MTG_PREMODERN_NAME_PATTERN.test(setName)) {
    return "pre_modern";
  }
  if (typeof year === "number" && Number.isFinite(year)) {
    return year <= 2003 ? "pre_modern" : "modern";
  }
  if (setName || setCode) return "modern";
  return "unknown";
}

function isMtgPatternEraCompatible(
  subtype: MtgFoilPatternSubtype | null,
  era: MtgSetEra
): boolean {
  if (!subtype || subtype === "none" || subtype === "uncertain") return true;
  if (era === "unknown") return true;
  const allowed = MTG_PATTERN_ALLOWED_ERAS[subtype];
  if (!allowed) return true;
  return allowed.includes(era);
}

function labelKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function resolveMtgCatalogLabel(
  availableFinishes: string[],
  targetType: FoilFinishType,
  patternSubtype: MtgFoilPatternSubtype | null,
  coverageComplete: boolean
): string | null {
  const info = getMtgPatternFinishInfo(patternSubtype);
  const hasAny = availableFinishes.length > 0;
  const supportsNonHolo = availableFinishes.some((label) => {
    const type = mapCatalogFinishToType(label);
    return type === "non_holo" || /nonfoil|normal/i.test(label);
  });
  const supportsFoil = availableFinishes.some((label) => {
    const type = mapCatalogFinishToType(label);
    return (
      type === "holo" ||
      type === "full_foil" ||
      type === "textured_foil" ||
      /foil|etched|surge|galaxy|confetti|textured|gilded|raised|halo|silverscreen|neon|ampersand|oil.?slick|step.?and.?compleat/i.test(
        label
      )
    );
  });

  if (!info) {
    return coverageComplete ? findCatalogLabelForType(availableFinishes, targetType) : null;
  }

  if (info.label === "nonfoil") {
    const matched = findCatalogLabelForType(availableFinishes, "non_holo");
    if (matched) return matched;
    return !coverageComplete || !hasAny || supportsNonHolo ? "nonfoil" : null;
  }

  if (info.label === "foil") {
    const matched = findCatalogLabelForType(availableFinishes, info.finishType);
    if (matched && mapCatalogFinishToType(matched) !== "non_holo") return matched;
    return !coverageComplete || !hasAny || supportsFoil ? "foil" : matched;
  }

  if (info.label === "etched") {
    const etchedLabel = availableFinishes.find((label) =>
      labelKey(label).includes("etched")
    );
    if (etchedLabel) return etchedLabel;
    const matched = findCatalogLabelForType(availableFinishes, "textured_foil");
    if (matched && mapCatalogFinishToType(matched) === "textured_foil") {
      return matched;
    }
    return !coverageComplete || !hasAny || supportsFoil ? "etched" : matched;
  }

  const direct = availableFinishes.find((label) => {
    const key = labelKey(label);
    const target = labelKey(info.label);
    return key === target || key.includes(target);
  });
  if (direct) return direct;
  if (!coverageComplete || !hasAny || supportsFoil) return info.label;
  return findCatalogLabelForType(availableFinishes, targetType);
}

function toFoilStatus(status: FinishVerificationStatus): FoilDetectionStatus {
  return status === "verified" ? "verified" : "uncertain";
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
  eraHints?: FoilEraHints | null;
}): FoilDetectionResult {
  const {
    gameSlug,
    catalogCard,
    regionalAnalysis,
    multiAngleDelta,
    visionCues,
    isSingleImage = true,
    eraHints,
  } = input;

  const isPokemon = gameSlug === "pokemon";
  const isMtg = gameSlug === "mtg";
  const evidence: string[] = [];
  const warningNotes: string[] = [];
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

  const hasSwirl =
    typeof visionCues?.hasSwirl === "boolean" ? visionCues.hasSwirl : null;
  const hasSetLogoStamp =
    typeof visionCues?.hasSetLogoStamp === "boolean"
      ? visionCues.hasSetLogoStamp
      : null;
  const hasInvertedSetBox =
    typeof visionCues?.hasInvertedSetBox === "boolean"
      ? visionCues.hasInvertedSetBox
      : null;
  const hasRaisedTexture =
    typeof visionCues?.hasRaisedTexture === "boolean"
      ? visionCues.hasRaisedTexture
      : typeof visionCues?.texturedSurface === "boolean"
        ? visionCues.texturedSurface
        : null;
  const classificationStatus =
    visionCues?.classificationStatus === "verified" ||
    visionCues?.classificationStatus === "uncertain"
      ? visionCues.classificationStatus
      : null;
  const foilLocation = normalizeFoilLocation(visionCues?.foilLocation);
  const hasShootingStar =
    typeof visionCues?.hasShootingStar === "boolean"
      ? visionCues.hasShootingStar
      : null;
  const hasOverlaySymbol =
    typeof visionCues?.hasOverlaySymbol === "boolean"
      ? visionCues.hasOverlaySymbol
      : null;
  const hasDarkOilSheen =
    typeof visionCues?.hasDarkOilSheen === "boolean"
      ? visionCues.hasDarkOilSheen
      : null;
  const isSerialized =
    typeof visionCues?.isSerialized === "boolean"
      ? visionCues.isSerialized
      : null;
  const isRetroFrameNoArtFoil =
    typeof visionCues?.isRetroFrameNoArtFoil === "boolean"
      ? visionCues.isRetroFrameNoArtFoil
      : null;

  let pokemonPatternSubtype = isPokemon
    ? normalizeFoilPatternSubtype(visionCues?.patternSubtype)
    : null;
  if (!pokemonPatternSubtype && isPokemon) {
    pokemonPatternSubtype = inferFoilPatternSubtypeFromText(
      visionCues?.specialFoilPattern
    );
  }
  if (
    isPokemon &&
    hasInvertedSetBox === true &&
    (!pokemonPatternSubtype || pokemonPatternSubtype === "uncertain")
  ) {
    pokemonPatternSubtype = "sv_tile_reverse";
  }
  if (
    isPokemon &&
    hasSetLogoStamp === true &&
    (!pokemonPatternSubtype || pokemonPatternSubtype === "uncertain")
  ) {
    pokemonPatternSubtype = "ex_stamped_art";
  }
  const patternSubtype = pokemonPatternSubtype;

  const mtgSurfaceType = isMtg
    ? normalizeMtgFoilSurfaceType(visionCues?.surfaceType)
    : null;
  let mtgPatternSubtype = isMtg
    ? normalizeMtgFoilPatternSubtype(visionCues?.patternSubtype)
    : null;
  if (isMtg && !mtgPatternSubtype) {
    mtgPatternSubtype = inferMtgFoilPatternFromText(
      visionCues?.specialFoilPattern
    );
  }
  if (isMtg) {
    if (
      isRetroFrameNoArtFoil === true &&
      (!mtgPatternSubtype ||
        mtgPatternSubtype === "uncertain" ||
        mtgPatternSubtype === "none" ||
        mtgPatternSubtype === "traditional")
    ) {
      mtgPatternSubtype = "foil_etched";
    }
    if (
      hasShootingStar === true &&
      (!mtgPatternSubtype ||
        mtgPatternSubtype === "uncertain" ||
        mtgPatternSubtype === "none")
    ) {
      mtgPatternSubtype = "pre_modern";
    }
    if (
      hasDarkOilSheen === true &&
      (!mtgPatternSubtype ||
        mtgPatternSubtype === "uncertain" ||
        mtgPatternSubtype === "none")
    ) {
      mtgPatternSubtype = "oil_slick_raised";
    }
    if (
      hasOverlaySymbol === true &&
      (!mtgPatternSubtype || mtgPatternSubtype === "uncertain")
    ) {
      mtgPatternSubtype = "ampersand";
    }
    if (!mtgPatternSubtype) {
      if (mtgSurfaceType === "etched_grainy") mtgPatternSubtype = "foil_etched";
      else if (mtgSurfaceType === "raised_embossed") mtgPatternSubtype = "raised";
      else if (mtgSurfaceType === "laminate_full") mtgPatternSubtype = "traditional";
      else if (mtgSurfaceType === "none") mtgPatternSubtype = "none";
      else if (
        mtgSurfaceType === "overlay_pattern" &&
        hasOverlaySymbol === true
      ) {
        mtgPatternSubtype = "ampersand";
      }
    }
  }
  const mtgPatternInfo = isMtg ? getMtgPatternFinishInfo(mtgPatternSubtype) : null;
  const effectivePatternSubtype: FoilPatternSubtype | null = isPokemon
    ? pokemonPatternSubtype
    : isMtg
      ? mtgPatternSubtype
      : null;

  const patternKind = isPokemon
    ? getPatternFinishKind(patternSubtype, foilLocation)
    : null;
  const era = isPokemon
    ? resolvePokemonEra(catalogCard, eraHints)
    : ("unknown" as PokemonSetEra);
  const mtgEra: MtgSetEra = isMtg
    ? resolveMtgEra(catalogCard, eraHints)
    : "unknown";
  const patternLabel = effectivePatternSubtype
    ? effectivePatternSubtype.replace(/_/g, " ")
    : "foil";
  const eraLabel = isPokemon
    ? ERA_LABELS[era]
    : isMtg
      ? MTG_ERA_LABELS[mtgEra]
      : ERA_LABELS[era];
  let reviewReason: string | null = null;

  const addTextureWarning = (detected?: FoilFinishType) => {
    if (!isPokemon || hasRaisedTexture !== false) return;
    if (
      patternSubtype !== "textured_full_art" &&
      patternKind !== "textured_foil" &&
      detected !== "textured_foil"
    ) {
      return;
    }
    if (warningNotes.length > 0) return;
    const note =
      "Textured full art detected with has_raised_texture false — check for missing texture or counterfeit.";
    warningNotes.push(note);
    evidence.push(note);
  };

  const baseMeta = (gameFlags?: GameFoilFlags | null) => {
    const flags: Record<string, boolean | string | null> = {
      has_swirl: hasSwirl,
      has_set_logo_stamp: hasSetLogoStamp,
      has_inverted_set_box: hasInvertedSetBox,
      has_raised_texture: hasRaisedTexture,
      has_shooting_star: hasShootingStar,
      has_overlay_symbol: hasOverlaySymbol,
      has_dark_oil_sheen: hasDarkOilSheen,
      is_serialized: gameFlags?.is_serialized ?? isSerialized,
      is_retro_frame_no_art_foil: isRetroFrameNoArtFoil,
      ...(gameFlags ?? {}),
    };
    return {
      pattern_subtype: effectivePatternSubtype,
      foil_location: foilLocation,
      surface_type: mtgSurfaceType,
      has_swirl: gameFlags?.has_swirl ?? hasSwirl,
      has_set_logo_stamp: hasSetLogoStamp,
      has_inverted_set_box: hasInvertedSetBox,
      has_raised_texture: gameFlags?.has_raised_texture ?? hasRaisedTexture,
      has_shooting_star: hasShootingStar,
      has_overlay_symbol: hasOverlaySymbol,
      has_dark_oil_sheen: hasDarkOilSheen,
      is_serialized: gameFlags?.is_serialized ?? isSerialized,
      is_retro_frame_no_art_foil: isRetroFrameNoArtFoil,
      rarity_marker: gameFlags?.rarity_marker ?? null,
      flags,
      has_artist_foil_signature: gameFlags?.has_artist_foil_signature ?? null,
      is_overnumbered: gameFlags?.is_overnumbered ?? null,
      has_spot_uv_texture: gameFlags?.has_spot_uv_texture ?? null,
      is_borderless: gameFlags?.is_borderless ?? null,
      has_3d_hot_stamp: gameFlags?.has_3d_hot_stamp ?? null,
      rarity_symbol: gameFlags?.rarity_symbol ?? null,
      has_alt_art_star: gameFlags?.has_alt_art_star ?? null,
      foil_chromaticity: gameFlags?.foil_chromaticity ?? null,
      parallel_color: gameFlags?.parallel_color ?? null,
      has_serial_number: gameFlags?.has_serial_number ?? null,
      serial_number_text: gameFlags?.serial_number_text ?? null,
      has_autograph: gameFlags?.has_autograph ?? null,
      has_relic_memorabilia: gameFlags?.has_relic_memorabilia ?? null,
      language: gameFlags?.language ?? null,
      frame_treatment: gameFlags?.frame_treatment ?? null,
      warning_notes: warningNotes,
    };
  };

  addTextureWarning();

  // Expanded-game taxonomy: modular per-game cues and normalized labels.
  // Runs before single-finish catalog auto-verification so a verified visual
  // treatment is never overwritten by an adapter's default finish.
  if (isExpandedGameSlug(gameSlug)) {
    const expanded = resolveExpandedGameFoil({
      gameSlug,
      cues: visionCues,
      catalogCard,
    });
    if (expanded) {
      const uncertain = expanded.uncertain;
      return {
        finish_type: expanded.finishType,
        catalog_finish_label: uncertain ? null : expanded.catalogLabel,
        finish_confidence: expanded.confidence,
        finish_evidence: expanded.evidence,
        verification_status: uncertain ? "needs_review" : "verified",
        status: uncertain ? "uncertain" : "verified",
        ...baseMeta(expanded.flags),
        pattern_subtype: expanded.patternSubtype,
        rarity_marker:
          expanded.rarityMarker ?? expanded.flags.rarity_marker ?? null,
        review_reason: expanded.reviewReason,
        available_finishes: availableFinishes,
        catalog_coverage_complete: catalogCoverageComplete,
        requires_multi_angle_hint: uncertain,
        regional_analysis: regionalAnalysis ?? null,
        multi_angle_delta: multiAngleDelta ?? null,
      };
    }
  }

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
      onlyType =
        visionCues?.texturedSurface || hasRaisedTexture === true
          ? "textured_foil"
          : "full_foil";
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
    const onlyTypeIsFoil =
      onlyType === "holo" ||
      onlyType === "full_foil" ||
      onlyType === "textured_foil" ||
      /foil|etched/i.test(onlyLabel);
    if (
      isMtg &&
      onlyTypeIsFoil &&
      mtgPatternInfo &&
      mtgPatternInfo.finishType !== "non_holo"
    ) {
      onlyType = mtgPatternInfo.finishType;
    }
    addTextureWarning(onlyType);
    if (
      (isPokemon && !isPatternEraCompatible(patternSubtype, era)) ||
      (isMtg && !isMtgPatternEraCompatible(mtgPatternSubtype, mtgEra))
    ) {
      reviewReason = `Foil pattern ${patternLabel} conflicts with ${eraLabel} era`;
      evidence.push(reviewReason);
      return {
        finish_type: onlyType,
        catalog_finish_label: null,
        finish_confidence: 0.4,
        finish_evidence: evidence,
        verification_status: "needs_review",
        status: "uncertain",
        ...baseMeta(),
        review_reason: reviewReason,
        available_finishes: availableFinishes,
        catalog_coverage_complete: true,
        requires_multi_angle_hint: true,
        regional_analysis: regionalAnalysis ?? null,
        multi_angle_delta: multiAngleDelta ?? null,
      };
    }
    const confirmedOnlyLabel =
      isMtg &&
      onlyTypeIsFoil &&
      mtgPatternInfo &&
      mtgPatternInfo.label !== "foil" &&
      mtgPatternInfo.label !== "nonfoil"
        ? resolveMtgCatalogLabel(
            availableFinishes,
            onlyType,
            mtgPatternSubtype,
            true
          ) ?? onlyLabel
        : onlyLabel;
    evidence.push(`Catalog confirms only one finish exists for this printing (${onlyLabel})`);
    return {
      finish_type: onlyType,
      catalog_finish_label: confirmedOnlyLabel,
      finish_confidence: 0.96,
      finish_evidence: evidence,
      verification_status: "verified",
      status: "verified",
      ...baseMeta(),
      review_reason: null,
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
      status: "uncertain",
      ...baseMeta(),
      review_reason: null,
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
  const supportsMtgFoil = availableFinishes.some((label) => {
    const type = mapCatalogFinishToType(label);
    return (
      type === "holo" ||
      type === "full_foil" ||
      type === "textured_foil" ||
      /foil|etched|surge|galaxy|confetti|textured|gilded|raised|halo|silverscreen|neon/i.test(
        label
      )
    );
  });
  const supportsMtgNonHolo = availableFinishes.some((label) => {
    const type = mapCatalogFinishToType(label);
    return type === "non_holo" || /nonfoil|normal/i.test(label);
  });

  // Unambiguous era markers are allowed to override glare/weak regional CV.
  const markerType: FoilFinishType | null =
    isPokemon && hasInvertedSetBox === true && (supportsReverse || !catalogCoverageComplete)
      ? "reverse_holo"
      : isPokemon && hasSetLogoStamp === true && (supportsReverse || !catalogCoverageComplete)
        ? "reverse_holo"
        : null;
  const mtgMarkerType: FoilFinishType | null =
    isMtg && (supportsMtgFoil || !catalogCoverageComplete)
      ? hasShootingStar === true
        ? "holo"
        : isRetroFrameNoArtFoil === true
          ? "textured_foil"
          : hasDarkOilSheen === true
            ? "special_pattern_foil"
            : hasOverlaySymbol === true && mtgPatternInfo
              ? mtgPatternInfo.finishType
              : null
      : null;

  // Reject uniform glare before drawing any conclusion
  if (
    regionalAnalysis?.uniformGlareDetected &&
    !multiAngleDelta &&
    !markerType &&
    !mtgMarkerType
  ) {
    evidence.push("Uniform lighting glare detected across card — cannot verify finish from a single photo");
    return {
      finish_type: "unknown",
      catalog_finish_label: null,
      finish_confidence: 0.3,
      finish_evidence: evidence,
      verification_status: "needs_review",
      status: "uncertain",
      ...baseMeta(),
      review_reason: "Glare hides the foil pattern.",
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
      detectedType =
        visionCues?.texturedSurface || hasRaisedTexture === true
          ? "textured_foil"
          : "full_foil";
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

  // Explicit era markers override unclear glare for reverse holos and MTG finishes.
  if (detectedType === "unknown" && (markerType || mtgMarkerType)) {
    detectedType = (markerType ?? mtgMarkerType) as FoilFinishType;
    confidence = 0.9;
    if (markerType) {
      if (hasInvertedSetBox === true) {
        evidence.push(
          "Inverted black-on-white set code/symbol indicates Scarlet & Violet reverse holo"
        );
      } else {
        evidence.push(
          "Set-logo stamp in the artwork indicates EX-era reverse holo"
        );
      }
    } else if (isRetroFrameNoArtFoil === true) {
      evidence.push(
        "Retro-frame foil-etched card: grain/sparkle is confined to the frame while the art box stays flat"
      );
    } else if (hasShootingStar === true) {
      evidence.push(
        "Shooting star in the lower-left corner indicates a Pre-Modern foil"
      );
    } else if (hasDarkOilSheen === true) {
      evidence.push(
        "Dark oil sheen with raised stamp indicates Oil Slick Raised foil"
      );
    } else if (hasOverlaySymbol === true) {
      evidence.push(
        "Glossy overlay symbol indicates a special patterned foil"
      );
    }
  }

  // 3B. Single-image regional CV + Vision regional cues
  if (detectedType === "unknown") {
    const hintType = mapCatalogFinishToType(visionCues?.finishHint);
    const hasSpecialPattern = Boolean(visionCues?.specialFoilPattern?.trim());
    const visionUncertain =
      (isPokemon &&
        (classificationStatus === "uncertain" ||
          patternSubtype === "uncertain" ||
          foilLocation === "uncertain")) ||
      (isMtg &&
        (classificationStatus === "uncertain" ||
          mtgSurfaceType === "uncertain" ||
          mtgPatternSubtype === "uncertain"));

    if (visionUncertain) {
      evidence.push("Vision foil classification is uncertain (glare/ambiguous pattern) — confirm physical finish");
      return {
        finish_type: "unknown",
        catalog_finish_label: null,
        finish_confidence: 0.3,
        finish_evidence: evidence,
        verification_status: "needs_review",
        status: "uncertain",
        ...baseMeta(),
        review_reason: "Foil pattern is uncertain or hidden by glare.",
        available_finishes: availableFinishes,
        catalog_coverage_complete: catalogCoverageComplete,
        requires_multi_angle_hint: true,
        regional_analysis: regionalAnalysis ?? null,
        multi_angle_delta: multiAngleDelta ?? null,
      };
    }

    if (
      isPokemon &&
      patternKind === "reverse_holo" &&
      (supportsReverse || !catalogCoverageComplete)
    ) {
      detectedType = "reverse_holo";
      confidence = 0.88;
      evidence.push(
        `Foil pattern ${patternLabel} on card body/text box indicates reverse holo`
      );
    } else if (
      isPokemon &&
      patternKind === "textured_foil" &&
      (supportsHolo || !catalogCoverageComplete)
    ) {
      detectedType = "textured_foil";
      confidence = 0.88;
      evidence.push("Textured full-art foil pattern detected");
    } else if (
      isPokemon &&
      patternKind === "holo" &&
      (supportsHolo || !catalogCoverageComplete)
    ) {
      detectedType = foilLocation === "full_card" ? "full_foil" : "holo";
      confidence = 0.88;
      evidence.push(
        `Foil pattern ${patternLabel} in artwork indicates holographic foil`
      );
    } else if (
      isPokemon &&
      patternKind === "non_holo" &&
      (foilLocation === "none" || foilLocation === null) &&
      (supportsNonHolo || !catalogCoverageComplete)
    ) {
      detectedType = "non_holo";
      confidence = 0.86;
      evidence.push("Pokémon foil classifier found no foil pattern or foil location");
    } else if (
      isMtg &&
      mtgPatternInfo &&
      mtgPatternInfo.finishType !== "non_holo" &&
      (supportsMtgFoil || !catalogCoverageComplete)
    ) {
      detectedType = mtgPatternInfo.finishType;
      confidence = 0.88;
      evidence.push(`MTG ${patternLabel} foil finish cues detected`);
    } else if (
      isMtg &&
      mtgPatternSubtype === "none" &&
      mtgSurfaceType !== "laminate_full" &&
      mtgSurfaceType !== "etched_grainy" &&
      mtgSurfaceType !== "raised_embossed" &&
      mtgSurfaceType !== "overlay_pattern" &&
      (supportsMtgNonHolo || !catalogCoverageComplete)
    ) {
      detectedType = "non_holo";
      confidence = 0.86;
      evidence.push("MTG foil classifier found no foil surface or pattern cues");
    } else if (hasSpecialPattern && (supportsSpecial || !catalogCoverageComplete)) {
      detectedType = "special_pattern_foil";
      confidence = 0.82;
      evidence.push(`Special foil pattern cue: ${visionCues!.specialFoilPattern}`);
    } else if (
      (visionCues?.texturedSurface || hasRaisedTexture === true) &&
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

  if (isPokemon && hasSwirl === true && detectedType !== "unknown") {
    evidence.push(
      "Swirl visible in foil pattern (collectible note only; not a separate finish)"
    );
  }
  if (isMtg && isSerialized === true && detectedType !== "unknown") {
    evidence.push(
      "Serialized card indicator visible (collector number stamp) — premium variant check"
    );
  }
  addTextureWarning(detectedType);

  // Borderless/monochrome MTG surfaces can hide foil from a single photo.
  const mtgTrickySurfaceText = `${catalogCard?.printing ?? ""} ${String(
    catalogCard?.metadata?.frameEffects ?? ""
  )} ${String(catalogCard?.metadata?.borderColor ?? "")}`.toLowerCase();
  if (
    isMtg &&
    detectedType === "non_holo" &&
    /borderless|full[\s_-]?art|extended[\s_-]?art|monochrome|silver/.test(
      mtgTrickySurfaceText
    )
  ) {
    evidence.push(
      "Borderless/monochrome card surface can hide foil — confirm physical finish"
    );
    return {
      finish_type: "unknown",
      catalog_finish_label: null,
      finish_confidence: 0.4,
      finish_evidence: evidence,
      verification_status: "needs_review",
      status: "uncertain",
      ...baseMeta(),
      review_reason: "Borderless or monochrome card surface may hide foil; confirm physical finish.",
      available_finishes: availableFinishes,
      catalog_coverage_complete: catalogCoverageComplete,
      requires_multi_angle_hint: true,
      regional_analysis: regionalAnalysis ?? null,
      multi_angle_delta: multiAngleDelta ?? null,
    };
  }

  // Era/pattern cross-check: mismatched pattern geometry routes to review.
  if (
    detectedType !== "unknown" &&
    ((isPokemon && !isPatternEraCompatible(patternSubtype, era)) ||
      (isMtg && !isMtgPatternEraCompatible(mtgPatternSubtype, mtgEra)))
  ) {
    reviewReason = `Foil pattern ${patternLabel} conflicts with ${eraLabel} era`;
    evidence.push(reviewReason);
    return {
      finish_type: detectedType,
      catalog_finish_label: null,
      finish_confidence: 0.4,
      finish_evidence: evidence,
      verification_status: "needs_review",
      status: "uncertain",
      ...baseMeta(),
      review_reason: reviewReason,
      available_finishes: availableFinishes,
      catalog_coverage_complete: catalogCoverageComplete,
      requires_multi_angle_hint: true,
      regional_analysis: regionalAnalysis ?? null,
      multi_angle_delta: multiAngleDelta ?? null,
    };
  }

  // Enforce catalog-supported finishes when coverage is complete
  const matchedCatalogLabel =
    detectedType === "unknown"
      ? null
      : isMtg
        ? resolveMtgCatalogLabel(
            availableFinishes,
            detectedType,
            mtgPatternSubtype,
            catalogCoverageComplete
          )
        : catalogCoverageComplete
          ? findCatalogLabelForType(availableFinishes, detectedType, patternSubtype)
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
      status: "uncertain",
      ...baseMeta(),
      review_reason: null,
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
    status: toFoilStatus(verificationStatus),
    ...baseMeta(),
    review_reason: reviewReason,
    available_finishes: availableFinishes,
    catalog_coverage_complete: catalogCoverageComplete,
    requires_multi_angle_hint: requiresMultiAngle,
    regional_analysis: regionalAnalysis ?? null,
    multi_angle_delta: multiAngleDelta ?? null,
  };
}

export function cleanToken(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase().replace(/\s+/g, "_");
}

/**
 * Maps a legacy `FoilDetectionResult` (classifier output or existing scan row)
 * into the raw input accepted by `normalizeGameFoilDetection`, preserving every
 * legacy field so older UI code keeps working.
 */
export function legacyFoilDetectionToRawInput(
  legacy: FoilDetectionResult | null | undefined
): RawFoilDetectionInput {
  if (!legacy) return {};
  const legacyFlags =
    legacy.flags && typeof legacy.flags === "object"
      ? (legacy.flags as FoilDetectionFlags)
      : {};
  const reviewReason = legacy.review_reason ?? null;
  const reviewLower = (reviewReason ?? "").toLowerCase();
  const glareOnly =
    legacy.finish_type === "unknown" && /glare/.test(reviewLower);
  const eraMismatch =
    reviewReason !== null && /era|conflicts with/.test(reviewLower);
  const isNarutoUnconfigured =
    legacy.catalog_finish_label === null &&
    (reviewLower.includes("unconfigured_adapter") ||
      legacy.verification_status !== "verified");
  const isUnmatchedSports =
    /no exact sports parallel|unmatched/.test(reviewLower);

  const raw: RawFoilDetectionInput = {
    ...legacyFlags,
    flags: legacyFlags,
    finish_type: legacy.finish_type,
    catalog_finish_label: legacy.catalog_finish_label,
    pattern_subtype: legacy.pattern_subtype,
    foil_location: legacy.foil_location,
    surface_type: legacy.surface_type,
    rarity_marker: legacy.rarity_marker,
    rarity_symbol: legacy.rarity_symbol,
    detected_language: legacy.language,
    language: legacy.language,
    warnings: legacy.warning_notes,
    warning_notes: legacy.warning_notes,
    review_reason: reviewReason,
    status: legacy.status,
    verification_status: legacy.verification_status,
    has_swirl: legacy.has_swirl,
    has_set_logo_stamp: legacy.has_set_logo_stamp,
    has_inverted_set_box: legacy.has_inverted_set_box,
    has_raised_texture: legacy.has_raised_texture,
    has_shooting_star: legacy.has_shooting_star,
    has_overlay_symbol: legacy.has_overlay_symbol,
    has_dark_oil_sheen: legacy.has_dark_oil_sheen,
    is_serialized: legacy.is_serialized,
    is_retro_frame_no_art_foil: legacy.is_retro_frame_no_art_foil,
    has_artist_foil_signature: legacy.has_artist_foil_signature,
    is_overnumbered: legacy.is_overnumbered,
    has_spot_uv_texture: legacy.has_spot_uv_texture,
    is_borderless: legacy.is_borderless,
    has_3d_hot_stamp: legacy.has_3d_hot_stamp,
    has_alt_art_star: legacy.has_alt_art_star,
    foil_chromaticity: legacy.foil_chromaticity,
    parallel_color: legacy.parallel_color,
    has_serial_number: legacy.has_serial_number,
    serial_number_text: legacy.serial_number_text,
    has_autograph: legacy.has_autograph,
    has_relic_memorabilia: legacy.has_relic_memorabilia,
    frame_treatment: legacy.frame_treatment,
    isFoil:
      legacy.finish_type !== "non_holo" &&
      legacy.finish_type !== "unknown",
    glareOnly,
    eraMismatch,
  };
  if (isNarutoUnconfigured) {
    raw.adapterConfigured = false;
  }
  if (isUnmatchedSports) {
    raw.matchedExactCatalogId = false;
  }
  return raw;
}

export function normalizeLegacyFoilDetection(
  game: string,
  legacy: FoilDetectionResult | null | undefined
): NormalizedFoilDetection | null {
  if (!legacy) return null;
  return normalizeGameFoilDetection(
    game,
    legacyFoilDetectionToRawInput(legacy)
  );
}

export type PersistedFoilDetection = Omit<
  FoilDetectionResult,
  | "catalog_finish_label"
  | "status"
  | "pattern_subtype"
  | "foil_location"
  | "surface_type"
  | "rarity_marker"
  | "review_reason"
  | "flags"
> &
  Omit<NormalizedFoilDetection, "surface_type"> & {
    surface_type: FoilSurfaceType;
  };

/**
 * Builds the persisted `vision_raw.foilDetection` object: legacy classifier
 * fields (read by the current UI) plus the canonical normalized fields.
 */
export function buildPersistedFoilDetection(
  game: string,
  legacy: FoilDetectionResult
): PersistedFoilDetection {
  const normalized = normalizeGameFoilDetection(
    game,
    legacyFoilDetectionToRawInput(legacy)
  );
  const legacyFlags =
    legacy.flags && typeof legacy.flags === "object" ? legacy.flags : {};
  const verification_status: FinishVerificationStatus =
    normalized.status === "verified"
      ? legacy.verification_status
      : normalized.status === "needs_review"
        ? "needs_review"
        : legacy.verification_status === "verified"
          ? "needs_review"
          : legacy.verification_status;
  return {
    ...legacy,
    ...normalized,
    finish_type: legacy.finish_type,
    verification_status,
    flags: { ...legacyFlags, ...normalized.flags },
    surface_type: normalized.surface_type,
    rarity_marker: normalized.rarity_marker ?? legacy.rarity_marker,
    warning_notes:
      legacy.warning_notes?.length > 0
        ? legacy.warning_notes
        : normalized.warnings,
    review_reason: normalized.review_reason,
  };
}

const SUPPORTED_GAME_ALIASES: Record<string, SupportedGame> = {
  pokemon: "pokemon",
  pokemon_tcg: "pokemon",
  pokemon_tcgp: "pokemon",
  ptcg: "pokemon",
  mtg: "mtg",
  magic: "mtg",
  magic_the_gathering: "mtg",
  magic_the_gathering_tcg: "mtg",
  magic_card_game: "mtg",
  yugioh: "yugioh",
  yu_gi_oh: "yugioh",
  yu_gi_oh_card_game: "yugioh",
  yugioh_card_game: "yugioh",
  ygo: "yugioh",
  riftbound: "riftbound",
  riftbound_league_of_legends: "riftbound",
  riftbound_tcg: "riftbound",
  lorcana: "lorcana",
  disney_lorcana: "lorcana",
  disney_lorcana_tcg: "lorcana",
  naruto: "naruto",
  naruto_card_game: "naruto",
  naruto_tcg: "naruto",
  dragon_ball_super: "dragon_ball_super",
  dragonball_super: "dragon_ball_super",
  dragon_ball_super_card_game: "dragon_ball_super",
  dragon_ball_super_tcg: "dragon_ball_super",
  dbs: "dragon_ball_super",
  one_piece: "one_piece",
  onepiece: "one_piece",
  one_piece_card_game: "one_piece",
  one_piece_tcg: "one_piece",
  opcg: "one_piece",
  star_wars_unlimited: "star_wars_unlimited",
  starwars_unlimited: "star_wars_unlimited",
  star_wars_unlimited_card_game: "star_wars_unlimited",
  star_wars: "star_wars_unlimited",
  swu: "star_wars_unlimited",
  digimon: "digimon",
  digimon_card_game: "digimon",
  digimon_card_game_2020: "digimon",
  digimon_tcg: "digimon",
  flesh_and_blood: "flesh_and_blood",
  fleshandblood: "flesh_and_blood",
  flesh_and_blood_tcg: "flesh_and_blood",
  fab: "flesh_and_blood",
  sports: "sports",
  sports_cards: "sports",
  sports_card: "sports",
  sports_card_game: "sports",
};

type RawRecord = Record<string, unknown>;

function isRecord(value: unknown): value is RawRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasValue(record: RawRecord, key: string): boolean {
  return (
    Object.prototype.hasOwnProperty.call(record, key) &&
    record[key] !== undefined &&
    record[key] !== null
  );
}

function pickValue(
  raw: RawRecord,
  flags: RawRecord,
  keys: string[]
): unknown {
  for (const key of keys) {
    if (hasValue(raw, key)) return raw[key];
  }
  for (const key of keys) {
    if (hasValue(flags, key)) return flags[key];
  }
  return undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (value === 1) return true;
    if (value === 0) return false;
  }
  if (typeof value === "string") {
    const token = value.trim().toLowerCase();
    if (["true", "yes", "1"].includes(token)) return true;
    if (["false", "no", "0"].includes(token)) return false;
  }
  return undefined;
}

function asTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function gameKey(game: string): string {
  return game
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function resolveSupportedGame(game: string): SupportedGame | null {
  return SUPPORTED_GAME_ALIASES[gameKey(game)] ?? null;
}

const FLAG_EXTRACTION: Record<string, string[]> = {
  has_swirl: ["has_swirl", "hasSwirl"],
  has_set_logo_stamp: ["has_set_logo_stamp", "hasSetLogoStamp"],
  has_inverted_set_box: ["has_inverted_set_box", "hasInvertedSetBox"],
  has_raised_texture: ["has_raised_texture", "hasRaisedTexture"],
  has_shooting_star: ["has_shooting_star", "hasShootingStar"],
  has_overlay_symbol: ["has_overlay_symbol", "hasOverlaySymbol"],
  has_dark_oil_sheen: ["has_dark_oil_sheen", "hasDarkOilSheen"],
  is_retro_frame_no_art_foil: [
    "is_retro_frame_no_art_foil",
    "isRetroFrameNoArtFoil",
  ],
  has_25th_watermark: [
    "has_25th_watermark",
    "has25thWatermark",
    "has_25thWatermark",
  ],
  has_artist_foil_signature: [
    "has_artist_foil_signature",
    "hasArtistFoilSignature",
  ],
  is_overnumbered: ["is_overnumbered", "isOvernumbered"],
  has_spot_uv_texture: ["has_spot_uv_texture", "hasSpotUvTexture"],
  is_borderless: ["is_borderless", "isBorderless"],
  has_3d_hot_stamp: ["has_3d_hot_stamp", "has3dHotStamp"],
  has_alt_art_star: ["has_alt_art_star", "hasAltArtStar"],
  is_serialized: ["is_serialized", "isSerialized"],
  foil_chromaticity: ["foil_chromaticity", "foilChromaticity", "chromaticity"],
  parallel_color: ["parallel_color", "parallelColor"],
  has_serial_number: ["has_serial_number", "hasSerialNumber"],
  serial_number_text: ["serial_number_text", "serialNumberText"],
  has_autograph: ["has_autograph", "hasAutograph"],
  has_relic_memorabilia: ["has_relic_memorabilia", "hasRelicMemorabilia"],
};

function normalizeFlagValue(
  name: string,
  value: unknown
): boolean | string | null | undefined {
  if (name === "serial_number_text") {
    return asTrimmedString(value);
  }
  if (name === "parallel_color") {
    if (typeof value !== "string") return null;
    return cleanToken(value) || null;
  }
  if (name === "foil_chromaticity") {
    if (typeof value !== "string") return null;
    return cleanToken(value) || null;
  }
  if (name === "has_autograph") {
    if (typeof value === "string") {
      return cleanToken(value) || null;
    }
    return asBoolean(value) ?? null;
  }
  const bool = asBoolean(value);
  return bool !== undefined ? bool : null;
}

const MTG_SPECIFIC_FINISHES: Record<string, string> = {
  double_rainbow: "double_rainbow",
  textured_foil: "textured_foil",
  textured: "textured_foil",
  gilded_foil: "gilded_foil",
  gilded: "gilded_foil",
  raised_foil: "raised_foil",
  raised: "raised_foil",
  oil_slick_raised: "oil_slick_raised",
  step_and_compleat: "step_and_compleat",
  ampersand_foil: "ampersand_foil",
  ampersand: "ampersand_foil",
  silverscreen: "silverscreen",
  neon_ink: "neon_ink",
  galaxy_foil: "galaxy_foil",
  galaxy: "galaxy_foil",
  surge_foil: "surge_foil",
  surge: "surge_foil",
  halo_foil: "halo_foil",
  halo: "halo_foil",
  confetti_foil: "confetti_foil",
  confetti: "confetti_foil",
  invisible_ink: "invisible_ink",
  ripple_foil: "ripple_foil",
  ripple: "ripple_foil",
  fracture_foil: "fracture_foil",
  fracture: "fracture_foil",
  mana_foil: "mana_foil",
  mana: "mana_foil",
  first_place_foil: "first_place_foil",
  first_place: "first_place_foil",
};

/**
 * Strict unified normalizer for `scan_items.vision_raw.foilDetection` across
 * all 12 supported games. Ambiguous detections never produce a default
 * non-foil catalog label.
 */
export function normalizeGameFoilDetection(
  game: string,
  input: RawFoilDetectionInput = {}
): NormalizedFoilDetection {
  const raw: RawRecord = isRecord(input) ? (input as RawRecord) : {};
  const flagsInput: RawRecord = isRecord(raw.flags) ? (raw.flags as RawRecord) : {};
  const flags: FoilDetectionFlags = {};
  for (const [key, value] of Object.entries(flagsInput)) {
    if (value !== undefined) flags[key] = value as boolean | string | null;
  }
  for (const [flagName, keys] of Object.entries(FLAG_EXTRACTION)) {
    const value = pickValue(raw, flagsInput, keys);
    if (value !== undefined) {
      flags[flagName] = normalizeFlagValue(flagName, value);
    }
  }

  const serialText = asTrimmedString(
    pickValue(raw, flagsInput, ["serialNumberText", "serial_number_text"])
  );
  if (serialText) {
    flags.has_serial_number = true;
    flags.serial_number_text = serialText;
  }

  const rarityMarker = asTrimmedString(
    pickValue(raw, flagsInput, [
      "rarity_marker",
      "rarityMarker",
      "rarity_symbol",
      "raritySymbol",
    ])
  );
  const detectedLanguage = asTrimmedString(
    pickValue(raw, flagsInput, ["detected_language", "detectedLanguage", "language"])
  );
  if (detectedLanguage) flags.language = detectedLanguage;

  const warnings: string[] = [];
  for (const list of [raw.warnings, raw.warning_notes]) {
    if (Array.isArray(list)) {
      for (const entry of list) {
        const warning = asTrimmedString(entry);
        if (warning && !warnings.includes(warning)) warnings.push(warning);
      }
    }
  }

  const inputReviewReason = asTrimmedString(
    pickValue(raw, flagsInput, ["review_reason", "reviewReason"])
  );

  const resolvedGame = resolveSupportedGame(typeof game === "string" ? game : "");
  const gameToken = gameKey(typeof game === "string" ? game : "");
  const gameForOutput =
    resolvedGame ?? (gameToken as SupportedGame) ?? ("pokemon" as SupportedGame);

  const subtypeRaw = asTrimmedString(
    pickValue(raw, flagsInput, [
      "pattern_subtype",
      "patternSubtype",
      "catalog_finish_label",
      "catalogFinishLabel",
      "finish_type",
      "finishType",
      "finish",
      "subtype",
      "artPattern",
      "art_pattern",
      "finishHint",
      "finish_hint",
      "specialFoilPattern",
      "special_foil_pattern",
    ])
  );
  const token = cleanToken(subtypeRaw);

  const rawLocation = pickValue(raw, flagsInput, ["foil_location", "foilLocation"]);
  const resolvedLocation = normalizeFoilLocation(rawLocation);
  const rawSurface = pickValue(raw, flagsInput, ["surface_type", "surfaceType"]);
  const resolvedSurface = normalizeFoilSurfaceType(rawSurface);

  const glareOnly = asBoolean(
    pickValue(raw, flagsInput, ["glareOnly", "glare_only"])
  );
  if (glareOnly === true) {
    return {
      game: gameForOutput,
      status: "uncertain",
      catalog_finish_label: null,
      pattern_subtype: "uncertain",
      foil_location: "uncertain",
      surface_type: "uncertain",
      rarity_marker: rarityMarker,
      detected_language: detectedLanguage,
      flags,
      review_reason: inputReviewReason ?? "glare_only_ambiguous",
      warnings,
    };
  }

  let status: FoilDetectionStatus = "verified";
  let reviewReason: string | null = inputReviewReason;
  let catalogFinish: string | null = null;
  let patternSubtype: string | null = token || null;

  if (!resolvedGame) {
    status = "uncertain";
    reviewReason = inputReviewReason ?? "unsupported_game";
    patternSubtype = "uncertain";
  } else {
    switch (resolvedGame) {
      case "pokemon": {
        if (
          flags.has_inverted_set_box === true ||
          flags.has_set_logo_stamp === true ||
          token.includes("reverse")
        ) {
          catalogFinish = "reverse_holofoil";
        } else if (
          token.includes("cosmos") ||
          (token.includes("galaxy") && !token.includes("starlight"))
        ) {
          catalogFinish = "cosmos_holo";
        } else if (token.includes("cracked_ice")) {
          catalogFinish = "cracked_ice_holo";
        } else if (token.includes("crosshatch")) {
          catalogFinish = "crosshatch_holo";
        } else if (token.includes("textured_full_art")) {
          catalogFinish = "etched_textured";
          if (flags.has_raised_texture === false) {
            if (!warnings.includes("missing_expected_texture")) {
              warnings.push("missing_expected_texture");
            }
          }
        } else if (
          ["starlight_galaxy_star", "tinsel", "sheen", "water_web", "confetti_sequin"].some(
            (pattern) => token === pattern || token.includes(pattern)
          )
        ) {
          catalogFinish = "holofoil";
        } else if (["none", "normal", "non_holo", "nonfoil"].includes(token)) {
          catalogFinish = "normal";
        } else if (
          [
            "reverse_holofoil",
            "cosmos_holo",
            "cracked_ice_holo",
            "crosshatch_holo",
            "etched_textured",
            "holofoil",
            "holo",
            "foil",
          ].includes(token)
        ) {
          catalogFinish = token;
        }
        break;
      }
      case "mtg": {
        if (
          flags.is_retro_frame_no_art_foil === true ||
          token === "foil_etched" ||
          token === "gold_foil_etched" ||
          token === "etched"
        ) {
          catalogFinish = "etched";
        } else if (MTG_SPECIFIC_FINISHES[token]) {
          catalogFinish = MTG_SPECIFIC_FINISHES[token];
        } else if (
          flags.has_shooting_star === true ||
          token === "pre_modern" ||
          token === "shooting_star"
        ) {
          catalogFinish = "foil";
        } else if (["traditional", "from_the_vault", "rainbow", "foil"].includes(token)) {
          catalogFinish = "foil";
        } else if (["none", "nonfoil", "non_foil"].includes(token)) {
          catalogFinish = "nonfoil";
        } else if (token && token !== "uncertain") {
          catalogFinish = token;
        }
        break;
      }
      case "yugioh": {
        const artPattern = cleanToken(
          pickValue(raw, flagsInput, ["artPattern", "art_pattern"])
        );
        const has25th = flags.has_25th_watermark === true;
        if (
          has25th ||
          token === "quarter_century_secret_rare" ||
          token.includes("quarter_century")
        ) {
          catalogFinish = "quarter_century_secret_rare";
        } else if (artPattern === "diagonal_lines" || token === "diagonal_lines") {
          catalogFinish = "secret_rare";
        } else {
          const nameFoil = asBoolean(
            pickValue(raw, flagsInput, ["nameFoil", "name_foil"])
          );
          const artFoil = asBoolean(
            pickValue(raw, flagsInput, ["artFoil", "art_foil"])
          );
          if (nameFoil !== undefined || artFoil !== undefined) {
            const hasNameFoil = nameFoil === true;
            const hasArtFoil = artFoil === true;
            if (hasNameFoil && hasArtFoil) catalogFinish = "ultra_rare";
            else if (!hasNameFoil && hasArtFoil) catalogFinish = "super_rare";
            else if (hasNameFoil && !hasArtFoil) catalogFinish = "rare";
            else catalogFinish = "common";
          } else if (token && token !== "uncertain" && token !== "none") {
            catalogFinish = token;
          }
        }
        break;
      }
      case "riftbound": {
        const collector = asTrimmedString(
          pickValue(raw, flagsInput, [
            "collectorNumber",
            "collector_number",
            "cardNumber",
            "card_number",
          ])
        );
        const numberMatch = collector?.match(/(\d+)\s*([a-zA-Z*]*)\s*\/\s*(\d+)/);
        const numerator = numberMatch ? Number.parseInt(numberMatch[1], 10) : NaN;
        const suffix = numberMatch ? numberMatch[2] : "";
        const denominator = numberMatch ? Number.parseInt(numberMatch[3], 10) : NaN;
        const isAboveSetTotal =
          asBoolean(pickValue(raw, flagsInput, ["isAboveSetTotal", "is_above_set_total"])) ===
          true;
        const isSignature =
          token === "signature_overnumbered" ||
          token.includes("signature") ||
          Boolean(collector?.includes("*/"));
        const isOvernumbered =
          flags.is_overnumbered === true ||
          token === "overnumbered" ||
          isAboveSetTotal ||
          (Number.isFinite(numerator) &&
            Number.isFinite(denominator) &&
            numerator > denominator);
        const altArtEvidence =
          /[a-zA-Z]/.test(suffix) ||
          cleanToken(rarityMarker) === "hex_gem" ||
          token === "alternate_art" ||
          token === "alt_art";

        if (isSignature) {
          flags.is_overnumbered = true;
          flags.has_artist_foil_signature = true;
          catalogFinish = "signature_overnumbered";
        } else if (isOvernumbered) {
          flags.is_overnumbered = true;
          catalogFinish = "overnumbered";
        } else if (altArtEvidence) {
          catalogFinish = "alternate_art";
        } else if (token && token !== "uncertain" && token !== "none") {
          catalogFinish = token;
        } else if (token === "none") {
          catalogFinish = "normal";
        }
        break;
      }
      case "lorcana": {
        const markerToken = cleanToken(rarityMarker);
        if (["enchanted", "iconic", "epic"].includes(token)) {
          catalogFinish = token;
        } else if (
          markerToken.includes("hexagon") ||
          markerToken === "rainbow_hexagon"
        ) {
          // Rarity symbol evidence outranks a generic foil/cold-foil sheen.
          catalogFinish = "enchanted";
        } else if (
          markerToken.includes("octagon") ||
          markerToken === "rainbow_octagon"
        ) {
          catalogFinish = "iconic";
        } else if (token === "cold_foil") {
          catalogFinish = "foil";
        } else if (["none", "normal", "nonfoil", "non_foil"].includes(token)) {
          catalogFinish = "normal";
        } else if (token === "foil") {
          catalogFinish = "foil";
        } else if (token && token !== "uncertain") {
          catalogFinish = token;
        }

        if (!catalogFinish || catalogFinish === "uncertain") {
          if (flags.has_3d_hot_stamp === true) {
            catalogFinish = "iconic";
          } else if (flags.is_borderless === true) {
            catalogFinish = "enchanted";
          }
        }
        break;
      }
      case "naruto": {
        catalogFinish = token && token !== "uncertain" ? token : null;
        patternSubtype = token || null;
        const adapterConfigured = asBoolean(
          pickValue(raw, flagsInput, ["adapterConfigured", "adapter_configured"])
        );
        if (adapterConfigured === false) {
          status = "needs_review";
          reviewReason = "unconfigured_adapter";
        }
        break;
      }
      case "dragon_ball_super":
      case "one_piece":
      case "digimon": {
        if (token && token !== "uncertain") {
          catalogFinish = token;
        }
        break;
      }
      case "star_wars_unlimited": {
        const serialized =
          flags.is_serialized === true || Boolean(serialText);
        if (serialized) flags.is_serialized = true;

        const frameRaw = asTrimmedString(
          pickValue(raw, flagsInput, ["frameTreatment", "frame_treatment"])
        );
        let frame = cleanToken(frameRaw);
        if (!frame) {
          if (token === "foil") frame = "standard";
          else if (token.endsWith("_foil")) frame = token.slice(0, -5);
          else if (token && token !== "uncertain" && token !== "none") frame = token;
          else frame = "standard";
        }
        const foilValue = asBoolean(
          pickValue(raw, flagsInput, ["isFoil", "is_foil"])
        );
        const isFoil =
          foilValue !== undefined ? foilValue : token.includes("foil");
        const hasPrestigeFrame = frame.includes("prestige");
        const serializedDefaultsToPrestige =
          serialized && (hasPrestigeFrame || (!frameRaw && frame === "standard"));

        if (token === "prestige_serialized" && serialized) {
          catalogFinish = "prestige_serialized";
        } else if (serializedDefaultsToPrestige) {
          catalogFinish = "prestige_serialized";
        } else if (frame === "standard") {
          catalogFinish = isFoil ? "foil" : "normal";
        } else {
          catalogFinish = isFoil ? `${frame}_foil` : frame;
        }
        break;
      }
      case "flesh_and_blood": {
        const chroma = cleanToken(
          pickValue(raw, flagsInput, [
            "foil_chromaticity",
            "foilChromaticity",
            "chromaticity",
          ])
        );
        if (chroma) flags.foil_chromaticity = chroma;
        if (chroma === "chromatic") {
          catalogFinish = "rainbow_foil";
        } else if (chroma === "achromatic_metallic") {
          catalogFinish = "cold_foil";
        } else if (chroma === "none") {
          catalogFinish = "normal";
        } else if (chroma === "uncertain") {
          status = "uncertain";
          catalogFinish = null;
          reviewReason = "uncertain_foil_chromaticity";
          patternSubtype = "uncertain";
        } else if (token && token !== "uncertain") {
          catalogFinish = token === "none" ? "normal" : token;
        }
        break;
      }
      case "sports": {
        catalogFinish = token && token !== "uncertain" ? token : null;
        patternSubtype = token || null;
        const matchedExactCatalogId = asBoolean(
          pickValue(raw, flagsInput, [
            "matchedExactCatalogId",
            "matched_exact_catalog_id",
          ])
        );
        if (matchedExactCatalogId === false) {
          status = "needs_review";
          reviewReason = inputReviewReason ?? "unmatched_sports_parallel";
        }
        break;
      }
    }

    if (patternSubtype === null || patternSubtype === "") {
      patternSubtype = catalogFinish ?? token ?? "uncertain";
    } else if (catalogFinish && resolvedGame !== "naruto" && resolvedGame !== "sports") {
      patternSubtype = catalogFinish;
    }
  }

  const eraMismatch =
    asBoolean(pickValue(raw, flagsInput, ["eraMismatch", "era_mismatch"])) ===
    true;
  if (eraMismatch && status === "verified") {
    status = "uncertain";
    reviewReason = inputReviewReason ?? "era_pattern_mismatch";
  }

  // A legacy classifier row that was not verified must never become verified
  // just because a finish label is present.
  const declaredStatus = cleanToken(pickValue(raw, flagsInput, ["status"]));
  const declaredVerification = cleanToken(
    pickValue(raw, flagsInput, ["verification_status", "verificationStatus"])
  );
  if (
    status === "verified" &&
    ((declaredStatus && declaredStatus !== "verified") ||
      (declaredVerification && declaredVerification !== "verified"))
  ) {
    status = "uncertain";
    reviewReason = inputReviewReason ?? "unverified_status";
  }

  if (
    status === "verified" &&
    (!catalogFinish || catalogFinish === "uncertain")
  ) {
    status = "uncertain";
    reviewReason = inputReviewReason ?? "missing_catalog_finish_label";
  }

  const finalFinish =
    status === "uncertain"
      ? null
      : catalogFinish && catalogFinish !== "uncertain"
        ? catalogFinish
        : null;
  const isNormalFinish =
    finalFinish === "normal" ||
    finalFinish === "nonfoil" ||
    finalFinish === "none";
  const foilLocation: FoilLocation =
    resolvedLocation ??
    (status === "uncertain" ? "uncertain" : isNormalFinish ? "none" : "uncertain");
  const surfaceType: FoilSurfaceType =
    resolvedSurface ??
    (status === "uncertain"
      ? "uncertain"
      : finalFinish === "cold_foil"
        ? "cold_foil"
        : isNormalFinish
          ? "none"
          : "uncertain");

  return {
    game: gameForOutput,
    status,
    catalog_finish_label: finalFinish,
    pattern_subtype: patternSubtype ?? token ?? "uncertain",
    foil_location: foilLocation,
    surface_type: surfaceType,
    rarity_marker: rarityMarker,
    detected_language: detectedLanguage,
    flags,
    review_reason: reviewReason,
    warnings,
  };
}
