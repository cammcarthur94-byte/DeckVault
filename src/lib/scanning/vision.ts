import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ConditionEstimate,
  PokemonObservations,
  SportsMetadata,
  VisionExtractionResult,
} from "@/lib/scanning/types";
import { GAME_CONFIG_LIST, getGameConfig } from "@/config/games";
import {
  orderGeminiModelsForAttempt,
  resolveGeminiVisionModels,
} from "@/lib/scanning/gemini-models";
import type { PokemonRoiCropImages } from "@/lib/scanning/pokemon-roi";
import {
  normalizeFoilLocation,
  normalizeFoilPatternSubtype,
  normalizeMtgFoilPatternSubtype,
  normalizeMtgFoilSurfaceType,
} from "@/lib/scanning/foil-detection";
import {
  getAllExpandedGameFoilPrompts,
  getExpandedGameFoilPrompt,
  isExpandedGameSlug,
  normalizeGameFoilPattern,
} from "@/lib/scanning/game-foil-taxonomy";
import type { ImageQualityMetrics } from "@/lib/scanning/image-preprocess";
import { runLocalOcr, type LocalOcrResult } from "@/lib/scanning/local-ocr";
import {
  detectGameFromSignals,
  normalizeGameSlug,
} from "@/lib/scanning/game-detection";
import { extractDeterministicOcrSignals } from "@/lib/scanning/ocr-signals";
import { normalizeLanguageCode } from "@/lib/scanning/language";
import {
  inferRarityFromCardIdentifiers,
  isSecretRareNumber,
  normalizeRaritySymbol,
  resolveSetFromSymbols,
} from "@/lib/scanning/symbol-catalog";
import {
  extractYugiohLanguageFromSetCode,
  GAME_RECOGNITION_PROFILES,
  getGameRecognitionProfile,
} from "@/lib/scanning/game-rules";
import {
  expandSetCodeToName,
  inferSetCodeFromCardNumber,
} from "@/lib/scanning/set-code-expansion";
import { withExponentialBackoff } from "@/lib/reliability/retry";
import {
  VisionDiagnosticError,
  getVisionDiagnosticReason,
} from "@/lib/scanning/diagnostic-reason";
import {
  GEMINI_VISION_RETRY_DELAYS_MS,
  withGeminiConcurrency,
} from "@/lib/scanning/gemini-concurrency";
import {
  parseGemini429Error,
  redactGeminiSecrets,
} from "@/lib/scanning/gemini-rate-limit";
import { recordScanTelemetry } from "@/lib/scanning/telemetry";

export {
  GEMINI_VISION_MAX_CONCURRENT,
  GEMINI_VISION_RETRY_DELAYS_MS,
  withGeminiConcurrency,
} from "@/lib/scanning/gemini-concurrency";

// Phase 2 & 3 evidence-only base prompt: Gemini detects the game first and applies
// ONLY that game's extraction rules. Never invents set names, collector numbers,
// rarities, or printings from memory.
const BASE_EXTRACTION_PROMPT = `Extract ONLY visibly printed cataloging identifiers and visual cues from this trading card.
STEP 1 — DETECT THE GAME FIRST: Identify the exact trading card game ("pokemon", "mtg", "yugioh", "riftbound", "lorcana", "one-piece", etc.) from the card layout, frame, and printed identifiers. Apply ONLY the rules for that detected game — never apply Pokémon rules to other TCGs.
You may receive multiple images of the SAME card: (1) full card, (2) enlarged top title strip, (3) enlarged bottom identifier strip, (4) enlarged mid-right symbol strip, and optionally the back. Use the enlarged crops to read small collector numbers, set codes, rarity icons, and subtitles accurately.
PRESERVE ORIGINAL IDENTIFIER FORMATTING: Keep letters, numbers, prefixes, suffixes, hyphens, slashes, and special symbols (e.g. "LOB-EN001", "RA01-EN001", "256★", "0451a", "207/204", "OGN-001/298", "OP05-119", "P-001").
DO NOT invent or guess set names, collector numbers, rarities, or printings from memory beyond the explicit per-game code-expansion rules included in this prompt. Always inspect the bottom edge/corners and under-art strips closely: populate setName (or setCode that expands to setName), raritySymbol, and cardNumber whenever they are visibly printed. If an attribute is not clearly visible or is obscured by glare/blur, return null and list its field name in "uncertainFields".
DO NOT transcribe attack descriptions, rules text, or flavor text.
Return ONLY valid JSON matching this schema:
{
  "gameSlug": "pokemon" | "mtg" | "yugioh" | "riftbound" | "lorcana" | "one-piece" | "naruto" | "star-wars-unlimited" | "flesh-and-blood" | "digimon" | "dragon-ball-super" | "sports" | null,
  "cardName": string | null,
  "cardNumber": string | null,
  "hp": string | null,
  "setName": string | null,
  "setCode": string | null,
  "setSymbolDescription": string | null,
  "raritySymbol": string | null,
  "language": "en" | "ja" | "fr" | "de" | "es" | "it" | "pt" | "ko" | "zh" | null,
  "finishHint": "non-foil" | "foil" | "holo" | "reverse_holo" | "etched" | null,
  "foilRegions": {
    "artworkFoil": boolean | null,
    "bodyOrTextBoxFoil": boolean | null,
    "fullCardFoil": boolean | null,
    "texturedSurface": boolean | null,
    "specialFoilPattern": string | null
  },
  "editionHint": "1st_edition" | "limited_edition" | "unlimited" | "shadowless" | "promo" | null,
  "variantHints": string[],
  "copyrightYear": number | null,
  "isGraded": boolean,
  "identifierLines": string[],
  "uncertainFields": string[],
  "isAdequateForCondition": boolean,
  "conditionEstimate": "near_mint" | "lightly_played" | "moderately_played" | "heavily_played" | "damaged" | "review_required",
  "qualityNotes": string[]
}
Universal Evidence Rules:
- setName: Expand known printed set codes into full set names using the per-game expansion rules below (for example SVP → Scarlet & Violet Black Star Promos, SLD → Secret Lair Drop, P-### → Promotion Cards, OGN → Origins). Otherwise report the printed setCode and/or visual setSymbolDescription; never invent a name that is neither printed nor in the expansion rules.
- Finish & regional foil cues (BE CONSERVATIVE — leave null if unsure!):
  * artworkFoil: true ONLY if holographic shine/pattern is visibly inside the illustration box.
  * bodyOrTextBoxFoil: true ONLY if metallic/holo sheen or energy/pattern foil is visibly on the card body or text box OUTSIDE the illustration.
  * fullCardFoil: true ONLY if foil covers both artwork and borders/body.
  * texturedSurface: true ONLY if etched/fingerprint/embossed foil ridges are visibly present.
  * specialFoilPattern: name any clearly visible pattern (e.g. "Poké Ball", "Master Ball", "Cosmos", "Shattered Ice", "Confetti", "Surge", "Etched", "Quarter Century", "Starlight", "Gold Stamped"), else null.
  * Do NOT treat flat white lamp glare as foil. If lighting makes any foilRegion or finishHint uncertain, return null and add "finishHint" to uncertainFields.
- Read cardName (exact printed card title ONLY — use straight ASCII apostrophe '), HP (digits only, e.g. "220", for Pokémon cards), and copyrightYear directly from the image.
- Keep identifierLines to at most 4 short strings (title, collector number, set code, copyright year ONLY — never rules/flavor text).
- NEVER invent a market price. Leave unknown fields as null.
- Set isAdequateForCondition=false and conditionEstimate="review_required" if blurry, glared, or cropped.`;

const POKEMON_IDENTIFICATION_MODULE_PROMPT = `POKÉMON TCG ENGLISH IDENTIFICATION MODULE (apply ONLY when gameSlug="pokemon"; otherwise return the pokemon* fields as null):
You receive the full card plus these Pokémon ROI crops when present:
- header_crop: top 15% of the card (card name, HP, stage).
- bottom_left_crop: bottom-left 25% width x 15% height (2023-2026 set code box, card number, rarity symbol).
- bottom_right_crop: bottom-right 25% width x 15% height (1999-2016 legacy set symbol, card number, rarity symbol).
- footer_crop: bottom-center copyright strip (e.g. ©2025 Pokémon).

SET CODE BOX DETECTION:
- Set pokemonSetCodeBoxDetected=true ONLY if a printed 3-character set code box (e.g. SVI, PAL, OBF, MEW, PAR, PAF, TEF, TWM, SFA, SCR, SSP, PRE, JTG, DRI, BLK, WHT, MEG, PFL, ASC, POR, CRI, PBL, 30C, DLR) is visibly readable in bottom_left_crop. Put the exact code in setCode.
- Legacy cards (1999-2023) have no 3-letter box; set pokemonSetCodeBoxDetected=false and describe the visual set symbol in setSymbolDescription.

RARITY SYMBOL CHECK (inspect bottom_left_crop for modern cards, bottom_right_crop for legacy cards). FIRST record the symbol visually in pokemonRarityObservation: crop, shape, count, fill (solid/hollow/mixed), color, outline, THEN map it with this strict rubric:
- Common: 1 solid black circle
- Uncommon: 1 solid black diamond
- Rare: 1 solid black star
- Double Rare: 2 hollow black stars (white outline)
- ACE SPEC Rare: 1 solid magenta/pink star (white outline)
- Shiny Rare: 1 hollow gold star
- Shiny Ultra Rare: 2 hollow gold stars
- Ultra Rare: 2 solid silver/grey stars (white outline)
- Mega Attack Rare: 2 stars (1 magenta/purple, 1 green)
- Illustration Rare: 1 solid gold star (white outline)
- Special Illustration Rare: 2 solid gold stars (white outline)
- Hyper Rare: 3 solid gold stars in a triangle (white outline)
- Black White Rare: 2 stars (1 black with white outline, 1 solid white)
- Mega Hyper Rare: 1 four-pointed yellow/gold diamond star with black outlines
Put the exact mapped rarity name in pokemonRarityObservation.mappedRarity and also keep raritySymbol consistent.

FINISH OBSERVATION (pokemonFinishObservation): inspect the artwork box, card borders, and text box.
- artworkSheen: holo sheen/pattern inside the illustration box.
- textBoxSheen / borderSheen: foil across the text box or borders (suggesting Reverse Holo when artwork is not foil).
- reverseHoloPattern: visible reverse-holo pattern across the text box/body.
- texturedLines: etched/embossed/textured surface lines.
- fullArt: full-art/borderless artwork layout.
- specialPattern: name any visible pattern (e.g. "Poké Ball", "Master Ball", "Cosmos", "Etched"), else null.

POKÉMON FOIL CLASSIFICATION (pokemonFoilClassification; return null unless gameSlug="pokemon"):
Classify BOTH foil location (foilLocation) and pattern geometry (patternSubtype), plus secondary visual flags.
- foilLocation (enum): "art_window" | "card_body" | "full_card" | "pokemon_subject" | "none" | "uncertain".
- patternSubtype (enum): "starlight_galaxy_star" | "cosmos_galaxy" | "tinsel" | "sheen" | "water_web" | "cracked_ice" | "crosshatch" | "confetti_sequin" | "lc_fireworks" | "ereader_flat_body" | "ex_energy_symbol" | "ex_pinwheel" | "ex_pokeball" | "ex_stamped_art" | "plain_reverse" | "type_symbol_reverse" | "sm_left_type_reverse" | "swsh_tile_reverse" | "sv_tile_reverse" | "textured_full_art" | "none" | "uncertain".
- hasSwirl: true if a spiral swirl is visible; metadata only, NOT a separate catalog finish.
- hasSetLogoStamp: true if a bottom-right artwork set-logo stamp is visible (EX-era reverse holo marker).
- hasInvertedSetBox: true if the black-on-white inverted set code/symbol indicator is visible (Scarlet & Violet reverse holo marker).
- hasRaisedTexture: true if raised/embossed texture ridges are visible.
- status: "verified" or "uncertain".

FOIL DISAMBIGUATION RULES:
- Starlight/Galaxy Star (early WOTC): small star bursts or sparkles inside the art window.
- Cosmos/Galaxy (Base Set 2 through EX and promos): dots, circles or orbs, optionally with a spiral swirl.
- Tinsel (Black & White): fine, tight modern sheen. Sheen (XY): smooth diagonal light band. Water Web (Sun & Moon): wavy, flowing pattern in the art window.
- Cracked Ice: large angular shattered-glass shards. Crosshatch: grid/checker pattern.
- Reverse holos: foil is primarily on the card body/text box, except EX-era art-window reverses with set-logo stamps, Legendary Collection fireworks across the body, Sun & Moon large left-side type symbols, and Sword & Shield / Scarlet & Violet tiled type or Poké Ball patterns.
- Scarlet & Violet: explicitly check the bottom set code/symbol area for the inverted black-on-white box. It distinguishes reverse holo from normal even when lighting or glare hides the foil.
- Do NOT confuse flat sleeve glare or overhead reflection with foil. Set status="verified" ONLY when pattern geometry or unambiguous era markers support it (for example inverted SV box, set-logo stamp, fireworks, tiled symbols, or raised texture). Otherwise set status="uncertain" so the card routes safely to review.

CONDITION OBSERVATION (pokemonConditionObservation): inspect all 4 corners and edges for whitening, creases, scratches, and heavy wear. Rate cornerWhitening and edgeWhitening as "none" | "minor" | "moderate" | "heavy"; set creases, scratches, heavyWear booleans.

Return these extra keys in the same JSON object (null when gameSlug is not pokemon):
"pokemonSetCodeBoxDetected": boolean | null,
"pokemonRarityObservation": { "crop": string | null, "shape": string | null, "count": number | null, "fill": string | null, "color": string | null, "outline": string | null, "mappedRarity": string | null } | null,
"pokemonFinishObservation": { "artworkSheen": boolean | null, "textBoxSheen": boolean | null, "borderSheen": boolean | null, "reverseHoloPattern": boolean | null, "texturedLines": boolean | null, "fullArt": boolean | null, "specialPattern": string | null } | null,
"pokemonFoilClassification": { "foilLocation": "art_window" | "card_body" | "full_card" | "pokemon_subject" | "none" | "uncertain" | null, "patternSubtype": string | null, "hasSwirl": boolean | null, "hasSetLogoStamp": boolean | null, "hasInvertedSetBox": boolean | null, "hasRaisedTexture": boolean | null, "status": "verified" | "uncertain" | null } | null,
"pokemonConditionObservation": { "cornerWhitening": string | null, "edgeWhitening": string | null, "creases": boolean | null, "scratches": boolean | null, "heavyWear": boolean | null } | null.`;

const MTG_FOIL_CLASSIFICATION_PROMPT = `MAGIC: THE GATHERING FOIL CLASSIFICATION (mtgFoilClassification; return null unless gameSlug="mtg"):
Classify the foil surface type, pattern subtype, and secondary visual flags.
- surfaceType (enum): "none" | "laminate_full" | "etched_grainy" | "raised_embossed" | "overlay_pattern" | "uncertain".
- patternSubtype (enum): "pre_modern" | "traditional" | "from_the_vault" | "rainbow" | "double_rainbow" | "foil_etched" | "gold_foil_etched" | "textured" | "gilded" | "raised" | "oil_slick_raised" | "step_and_compleat" | "ampersand" | "silverscreen" | "neon_ink" | "galaxy" | "surge" | "halo" | "confetti" | "invisible_ink" | "ripple" | "fracture" | "mana" | "first_place" | "none" | "uncertain".
- has_shooting_star: true if the lower-left corner shooting star indicator is visible (Pre-Modern foils, Urza's Legacy through Scourge).
- has_raised_texture: true if etched lines, embossed gold frames, or raised stamps are visible.
- has_overlay_symbol: true if a glossy "&" ampersand, repeating Phyrexian symbol, or margin invisible-ink text is visible.
- has_dark_oil_sheen: true if the card has the dark oily sheen of Oil Slick Raised foil.
- is_serialized: true if a serialized collector number/stamp is visible (helps flag Double-Rainbow schematic promos).
- is_retro_frame_no_art_foil: true for retro-frame foil-etched cards where only the frame/border sparkles and the art box stays flat.
- status: "verified" or "uncertain".

MTG FOIL DISAMBIGUATION RULES:
- Pre-Modern foil: look for the shooting star in the lower-left corner; do NOT call it non-foil just because glare is mild.
- Traditional vs Foil-Etched: traditional foil uses a smooth full-card rainbow laminate. Foil-etched looks grainy/sparkly on frame and borders without full rainbow sheen, especially on retro frames where the art box stays flat.
- Galaxy: star/orb dots scattered across a space-like field.
- Surge vs Halo: Surge has rippling wave-like streaks; Halo has a swirling liquid-like halo sheen.
- Confetti: dense tiny shimmering sparkles across the surface.
- Step-and-Compleat: repeating Phyrexian symbol pattern.
- Ampersand: glossy "&" watermark over traditional foil.
- Gilded / Raised: 3D hot-stamped or elevated gold frame/border accents.
- Silverscreen: monochrome/silver substrate with glossy varnish.
- Neon ink: high-contrast fluorescent color pop.
- Invisible ink: faint handwritten margin notes visible only at an angle.
- Double Rainbow: multiple rainbow bands; use is_serialized when a schematic promo serial stamp is visible.
- Do NOT confuse flat sleeve glare or overhead lighting with foil. Only set status="verified" when distinct foil geometry, metallic sheen contrast, or unambiguous markers (shooting star, etched grain, raised embossing, overlay symbol, galaxy dots, surge ripples) support it. Otherwise set status="uncertain" so the card routes safely to review.
- For borderless, monochrome, or high-glare sleeves, prefer status="uncertain" rather than defaulting to nonfoil.

Return these extra keys in the same JSON object (null when gameSlug is not mtg):
"mtgFoilClassification": { "surfaceType": "none" | "laminate_full" | "etched_grainy" | "raised_embossed" | "overlay_pattern" | "uncertain" | null, "patternSubtype": string | null, "has_shooting_star": boolean | null, "has_raised_texture": boolean | null, "has_overlay_symbol": boolean | null, "has_dark_oil_sheen": boolean | null, "is_serialized": boolean | null, "is_retro_frame_no_art_foil": boolean | null, "status": "verified" | "uncertain" | null } | null.`;

const SPORTS_METADATA_PROMPT = `SPORTS METADATA MODULE (apply when gameSlug="sports"; otherwise return sportsMetadata as null):
Return these extra keys in the same JSON object:
"sportsMetadata": {
  "player_name": string | null,
  "sport": string | null,
  "team": string | null,
  "brand": string | null,
  "set_name": string | null,
  "year": number | null,
  "card_number": string | null,
  "parallel_color": string | null,
  "serial_number": string | null,
  "is_rookie": boolean | null,
  "is_autograph": boolean | null,
  "is_graded": boolean | null,
  "slab_company": string | null,
  "slab_grade": string | null
} | null.`;

export function buildVisionExtractionPrompt(
  gameHint?: string | null,
  languageHint?: string | null
): string {
  const parts = [BASE_EXTRACTION_PROMPT, POKEMON_IDENTIFICATION_MODULE_PROMPT];
  const normalizedHint = normalizeGameSlug(gameHint);
  const configHint = getGameConfig(gameHint ?? normalizedHint);
  const profile = getGameRecognitionProfile(normalizedHint ?? configHint?.id);

  if (profile) {
    parts.push(`Active Game Adapter (${profile.displayName}):\n${profile.visionGuidance}`);
  } else if (!configHint) {
    parts.push("Game-Specific Rules (apply ONLY the block matching your detected gameSlug):");
    for (const p of Object.values(GAME_RECOGNITION_PROFILES)) {
      parts.push(p.visionGuidance);
    }
  }

  if (configHint) {
    parts.push(
      `Active Game Config (${configHint.displayName}):\n${configHint.extractionRules}`
    );
  } else {
    parts.push(
      "Game ROI & Strict Enum Rules (apply ONLY the block matching your detected gameSlug):"
    );
    for (const config of GAME_CONFIG_LIST) {
      parts.push(config.extractionRules);
    }
  }

  if (!configHint || configHint.id === "mtg") {
    parts.push(MTG_FOIL_CLASSIFICATION_PROMPT);
  }

  const expandedFoilPrompt = getExpandedGameFoilPrompt(
    normalizedHint ?? configHint?.id
  );
  if (expandedFoilPrompt) {
    parts.push(expandedFoilPrompt);
  } else if (!configHint) {
    parts.push(
      "Game-Specific Rarity & Foil Modules (apply ONLY the block matching your detected gameSlug):"
    );
    parts.push(...getAllExpandedGameFoilPrompts());
  }

  if (!configHint || configHint.id === "sports") {
    parts.push(SPORTS_METADATA_PROMPT);
  }

  if (gameHint) {
    parts.push(`Game hint from user: ${gameHint}`);
  }
  if (languageHint && languageHint !== "auto") {
    parts.push(`Preferred card language from user: ${languageHint}`);
  }
  return parts.join("\n\n");
}

interface RawVisionJson {
  gameSlug?: string | null;
  cardName?: string | null;
  cardNumber?: string | null;
  hp?: string | number | null;
  setName?: string | null;
  setCode?: string | null;
  setSymbolDescription?: string | null;
  raritySymbol?: string | null;
  language?: string | null;
  finishHint?: string | null;
  foilRegions?: {
    artworkFoil?: boolean | null;
    bodyOrTextBoxFoil?: boolean | null;
    fullCardFoil?: boolean | null;
    texturedSurface?: boolean | null;
    specialFoilPattern?: string | null;
  } | null;
  editionHint?: string | null;
  variantHints?: string[];
  copyrightYear?: number | string | null;
  isGraded?: boolean;
  identifierLines?: string[];
  ocrLines?: string[];
  uncertainFields?: string[];
  isAdequateForCondition?: boolean;
  conditionEstimate?: ConditionEstimate;
  qualityNotes?: string[];
  pokemonSetCodeBoxDetected?: boolean | null;
  pokemonRarityObservation?: {
    crop?: string | null;
    shape?: string | null;
    count?: number | string | null;
    fill?: string | null;
    color?: string | null;
    outline?: string | null;
    mappedRarity?: string | null;
  } | null;
  pokemonFinishObservation?: {
    artworkSheen?: boolean | null;
    textBoxSheen?: boolean | null;
    borderSheen?: boolean | null;
    reverseHoloPattern?: boolean | null;
    texturedLines?: boolean | null;
    fullArt?: boolean | null;
    specialPattern?: string | null;
  } | null;
  pokemonFoilClassification?: {
    foilLocation?: string | null;
    patternSubtype?: string | null;
    hasSwirl?: boolean | null;
    hasSetLogoStamp?: boolean | null;
    hasInvertedSetBox?: boolean | null;
    hasRaisedTexture?: boolean | null;
    status?: string | null;
  } | null;
  pokemonConditionObservation?: {
    cornerWhitening?: string | null;
    edgeWhitening?: string | null;
    creases?: boolean | null;
    scratches?: boolean | null;
    heavyWear?: boolean | null;
  } | null;
  mtgFoilClassification?: {
    surfaceType?: string | null;
    patternSubtype?: string | null;
    has_shooting_star?: boolean | null;
    has_raised_texture?: boolean | null;
    has_overlay_symbol?: boolean | null;
    has_dark_oil_sheen?: boolean | null;
    is_serialized?: boolean | null;
    is_retro_frame_no_art_foil?: boolean | null;
    status?: string | null;
  } | null;
  gameFoilClassification?: Record<string, unknown> | null;
  sportsMetadata?: {
    player_name?: string | null;
    sport?: string | null;
    team?: string | null;
    brand?: string | null;
    set_name?: string | null;
    year?: number | string | null;
    card_number?: string | null;
    parallel_color?: string | null;
    serial_number?: string | null;
    is_rookie?: boolean | null;
    is_autograph?: boolean | null;
    is_graded?: boolean | null;
    slab_company?: string | null;
    slab_grade?: string | null;
  } | null;
}

function parseNullableBool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function parseNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseAutographValue(value: unknown): boolean | string | null {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string" || !value.trim()) return null;
  const token = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (token === "true" || token === "yes") return true;
  if (token === "false" || token === "no") return false;
  return token;
}

function parseSymbolCount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const digits = value.match(/\d+/);
    if (digits) {
      const n = Number.parseInt(digits[0], 10);
      if (Number.isInteger(n)) return n;
    }
    if (/\b(one|single)\b/i.test(value)) return 1;
    if (/\b(two|double|pair)\b/i.test(value)) return 2;
    if (/\b(three|triple)\b/i.test(value)) return 3;
  }
  return null;
}

function parseSportsMetadata(parsed: RawVisionJson): SportsMetadata | null {
  const raw = parsed.sportsMetadata;
  if (!raw || typeof raw !== "object") return null;
  const yearRaw = Number(raw.year);
  const year =
    Number.isInteger(yearRaw) && yearRaw >= 1900 && yearRaw <= 2035
      ? yearRaw
      : null;
  return {
    player_name: parseNullableString(raw.player_name),
    sport: parseNullableString(raw.sport),
    team: parseNullableString(raw.team),
    brand: parseNullableString(raw.brand),
    set_name: parseNullableString(raw.set_name),
    year,
    card_number: parseNullableString(raw.card_number),
    parallel_color: parseNullableString(raw.parallel_color),
    serial_number: parseNullableString(raw.serial_number),
    is_rookie: parseNullableBool(raw.is_rookie),
    is_autograph: parseNullableBool(raw.is_autograph),
    is_graded: parseNullableBool(raw.is_graded),
    slab_company: parseNullableString(raw.slab_company),
    slab_grade: parseNullableString(raw.slab_grade),
  };
}

function parsePokemonObservations(parsed: RawVisionJson): PokemonObservations | null {
  const hasAny =
    parsed.pokemonSetCodeBoxDetected !== undefined ||
    parsed.pokemonRarityObservation !== undefined ||
    parsed.pokemonFinishObservation !== undefined ||
    parsed.pokemonConditionObservation !== undefined;
  if (!hasAny) return null;

  const rarityRaw = parsed.pokemonRarityObservation;
  const finishRaw = parsed.pokemonFinishObservation;
  const conditionRaw = parsed.pokemonConditionObservation;

  return {
    setCodeBoxDetected: parseNullableBool(parsed.pokemonSetCodeBoxDetected),
    rarity: rarityRaw
      ? {
          crop: parseNullableString(rarityRaw.crop),
          shape: parseNullableString(rarityRaw.shape),
          count: parseSymbolCount(rarityRaw.count),
          fill: parseNullableString(rarityRaw.fill),
          color: parseNullableString(rarityRaw.color),
          outline: parseNullableString(rarityRaw.outline),
          mappedRarity: parseNullableString(rarityRaw.mappedRarity),
        }
      : null,
    finish: finishRaw
      ? {
          artworkSheen: parseNullableBool(finishRaw.artworkSheen),
          textBoxSheen: parseNullableBool(finishRaw.textBoxSheen),
          borderSheen: parseNullableBool(finishRaw.borderSheen),
          reverseHoloPattern: parseNullableBool(finishRaw.reverseHoloPattern),
          texturedLines: parseNullableBool(finishRaw.texturedLines),
          fullArt: parseNullableBool(finishRaw.fullArt),
          specialPattern: parseNullableString(finishRaw.specialPattern),
        }
      : null,
    condition: conditionRaw
      ? {
          cornerWhitening: parseNullableString(conditionRaw.cornerWhitening),
          edgeWhitening: parseNullableString(conditionRaw.edgeWhitening),
          creases: parseNullableBool(conditionRaw.creases),
          scratches: parseNullableBool(conditionRaw.scratches),
          heavyWear: parseNullableBool(conditionRaw.heavyWear),
        }
      : null,
  };
}

function parseVisionJson(
  text: string,
  provider: "gemini" | "openai",
  hasBackImage: boolean,
  gameHint?: string | null,
  localOcr: LocalOcrResult | null = null,
  languageHint?: string | null,
  preprocessQuality?: ImageQualityMetrics | null,
  modelUsed?: string | null,
  usedEnlargedCrops = false
): VisionExtractionResult {
  let parsed: RawVisionJson;
  try {
    const cleaned = sanitizeJsonResponseText(text);
    const value = JSON.parse(cleaned) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Expected a JSON object");
    }
    parsed = value as RawVisionJson;
  } catch {
    throw new VisionDiagnosticError("Invalid JSON response from Vision", {
      diagnosticReason: "Invalid JSON",
      retryable: true,
    });
  }

  const validConditions = new Set<ConditionEstimate>([
    "near_mint",
    "lightly_played",
    "moderately_played",
    "heavily_played",
    "damaged",
    "review_required",
  ]);

  const cond: ConditionEstimate =
    parsed.conditionEstimate && validConditions.has(parsed.conditionEstimate)
      ? parsed.conditionEstimate
      : "review_required";

  const isAdequate =
    Boolean(parsed.isAdequateForCondition) &&
    cond !== "review_required" &&
    (preprocessQuality ? preprocessQuality.isAdequateForCondition : true);

  const rawLines = Array.isArray(parsed.identifierLines)
    ? parsed.identifierLines
    : Array.isArray(parsed.ocrLines)
      ? parsed.ocrLines
      : [];
  const ocrLines = rawLines.slice(0, 12);

  // Deterministic signals from Gemini output (not independent evidence).
  const det = extractDeterministicOcrSignals([
    ...(parsed.cardName ? [parsed.cardName] : []),
    ...ocrLines,
  ]);
  // Independent local Tesseract OCR signals parsed from the actual image.
  const localSignals = localOcr
    ? extractDeterministicOcrSignals(localOcr.lines)
    : null;
  const localAvailable = Boolean(localOcr && localOcr.lines.length > 0);

  const mergedVariants = Array.from(
    new Set([
      ...(Array.isArray(parsed.variantHints) ? parsed.variantHints : []),
      ...det.variantKeywords,
      ...(localSignals?.variantKeywords ?? []),
    ])
  );

  // Script & Yu-Gi-Oh! regional code detection overrides Latin default when definitively present
  const ygoCodeLang = extractYugiohLanguageFromSetCode(
    parsed.cardNumber || localSignals?.collectorNumbers[0] || det.collectorNumbers[0]
  );
  const language =
    normalizeLanguageCode(det.detectedScriptLanguage) ||
    normalizeLanguageCode(localSignals?.detectedScriptLanguage) ||
    normalizeLanguageCode(ygoCodeLang) ||
    normalizeLanguageCode(parsed.language) ||
    normalizeLanguageCode(
      languageHint && languageHint !== "auto" ? languageHint : null
    );

  const parsedYear = Number(parsed.copyrightYear);
  const copyrightYear =
    Number.isInteger(parsedYear) && parsedYear >= 1993 && parsedYear <= 2030
      ? parsedYear
      : (localSignals?.copyrightYears[localSignals.copyrightYears.length - 1] ??
        det.copyrightYears[det.copyrightYears.length - 1] ??
        null);

  const cardNumber =
    parsed.cardNumber?.trim() ||
    localSignals?.collectorNumbers[0] ||
    det.collectorNumbers[0] ||
    null;
  const setCode =
    parsed.setCode?.trim() ||
    localSignals?.setCodes[0] ||
    null;
  const resolvedGame =
    normalizeGameSlug(parsed.gameSlug) ||
    normalizeGameSlug(gameHint) ||
    detectGameFromSignals({
      text: [
        parsed.cardName,
        parsed.setName,
        parsed.setSymbolDescription,
        ...ocrLines,
        ...(localOcr?.lines ?? []),
      ]
        .filter(Boolean)
        .join(" "),
      cardNumber,
      setCode,
      gameHint,
    });
  const inferredSetCode =
    setCode || inferSetCodeFromCardNumber(resolvedGame, cardNumber);
  const resolvedSet = resolveSetFromSymbols({
    gameSlug: resolvedGame,
    setCode: inferredSetCode,
    setName: parsed.setName?.trim() || null,
    setSymbolDescription: parsed.setSymbolDescription?.trim() || null,
  });

  const rawCardName =
    parsed.cardName?.trim() ||
    parsed.sportsMetadata?.player_name?.trim() ||
    localOcr?.nameCandidate ||
    null;
  const resolvedCardName = rawCardName
    ? rawCardName
        .replace(/[\u2018\u2019\u2032]/g, "'")
        .replace(/\s+\d{2,3}\s*HP\b/gi, "")
        .replace(/\s+/g, " ")
        .trim()
    : null;
  const resolvedSetCode =
    setCode || inferredSetCode || resolvedSet.canonicalSetCode || null;
  const expandedSetName =
    parsed.setName?.trim() ||
    resolvedSet.canonicalSetName ||
    expandSetCodeToName(resolvedGame, resolvedSetCode) ||
    null;
  const identifierRarity = inferRarityFromCardIdentifiers({
    gameSlug: resolvedGame,
    cardName: resolvedCardName,
    cardNumber,
    setCode: resolvedSetCode,
    variantHints: mergedVariants,
  });

  // Start with Vision/OCR rarity symbol, falling back to deterministic identifier inference.
  let finalRaritySymbol =
    parsed.raritySymbol?.trim() ||
    det.raritySymbols[0] ||
    identifierRarity ||
    (resolvedGame === "one-piece" && resolvedSetCode === "P" ? "P" : null);

  // Correct a common glare misread: regular-numbered Pokémon `ex` cards (num <= total)
  // are Double Rare (★★), never Ultra Rare (which only appears at num > total).
  if (
    resolvedGame === "pokemon" &&
    finalRaritySymbol &&
    normalizeRaritySymbol(finalRaritySymbol, language) === "ultra_rare" &&
    resolvedCardName &&
    /\bex$/.test(resolvedCardName) &&
    cardNumber &&
    cardNumber.includes("/") &&
    !isSecretRareNumber(cardNumber)
  ) {
    finalRaritySymbol = "double rare";
  }

  const uncertainFields = Array.from(
    new Set([
      ...(Array.isArray(parsed.uncertainFields)
        ? parsed.uncertainFields.filter((f): f is string => typeof f === "string")
        : []),
      ...(!resolvedCardName ? ["cardName"] : []),
      ...(!cardNumber ? ["cardNumber"] : []),
      ...(!resolvedSetCode && !parsed.setSymbolDescription?.trim() ? ["set"] : []),
      ...(!finalRaritySymbol ? ["raritySymbol"] : []),
      ...(!parsed.finishHint?.trim() ? ["finishHint"] : []),
    ])
  );

  const sportsMetadataValue = parseSportsMetadata(parsed);
  const gameFoilRaw: Record<string, unknown> =
    parsed.gameFoilClassification &&
    typeof parsed.gameFoilClassification === "object"
      ? parsed.gameFoilClassification
      : {};
  const gameFoilField = (...keys: string[]): unknown => {
    for (const key of keys) {
      const value = gameFoilRaw[key];
      if (value !== undefined && value !== null) return value;
    }
    return null;
  };
  const gameFoilStatusRaw = gameFoilField(
    "status",
    "classificationStatus",
    "classification_status"
  );
  const gameFoilStatus =
    gameFoilStatusRaw === "verified" || gameFoilStatusRaw === "uncertain"
      ? gameFoilStatusRaw
      : null;
  const gameFoilPatternRaw =
    gameFoilField("patternSubtype", "pattern_subtype") ??
    parsed.foilRegions?.specialFoilPattern ??
    null;
  const gameParallelColor =
    parseNullableString(gameFoilField("parallelColor", "parallel_color")) ??
    sportsMetadataValue?.parallel_color ??
    null;
  const gameSerialNumberText =
    parseNullableString(
      gameFoilField(
        "serialNumberText",
        "serial_number_text",
        "serialNumber",
        "serial_number"
      )
    ) ??
    sportsMetadataValue?.serial_number ??
    null;
  const gameAutograph =
    parseAutographValue(gameFoilField("hasAutograph", "has_autograph")) ??
    (sportsMetadataValue?.is_autograph === true ? true : null);

  const mergedQualityNotes = Array.from(
    new Set([
      ...(Array.isArray(parsed.qualityNotes)
        ? parsed.qualityNotes
        : hasBackImage
          ? []
          : ["Front image only — verify back condition manually"]),
      ...(preprocessQuality?.notes ?? []),
    ])
  );

  return {
    provider,
    gameSlug: resolvedGame,
    cardName: resolvedCardName,
    cardNumber,
    hp:
      parsed.hp !== null && parsed.hp !== undefined && String(parsed.hp).trim()
        ? String(parsed.hp).replace(/[^\d]/g, "") || null
        : null,
    setName: expandedSetName,
    setCode: resolvedSetCode,
    setSymbolDescription: parsed.setSymbolDescription?.trim() || null,
    raritySymbol: finalRaritySymbol,
    language,
    finishHint: parsed.finishHint?.trim() || null,
    editionHint: parsed.editionHint?.trim() || null,
    variantHints: mergedVariants,
    copyrightYear,
    imageSignature: null,
    independentOcrLines: localOcr?.lines ?? [],
    ocrConfidence: localOcr ? localOcr.confidence : null,
    ocrNameCandidate: localOcr?.nameCandidate ?? null,
    ocrCollectorNumbers: localSignals?.collectorNumbers ?? [],
    ocrSetCodes: localSignals?.setCodes ?? [],
    ocrAvailable: localAvailable,
    isGraded: Boolean(parsed.isGraded) || mergedVariants.includes("graded"),
    ocrLines,
    evidence: {
      visibleCardName: parsed.cardName?.trim() || null,
      visibleCollectorNumber: parsed.cardNumber?.trim() || null,
      visibleSetCode: parsed.setCode?.trim() || null,
      visibleSetSymbol: parsed.setSymbolDescription?.trim() || null,
      visibleRaritySymbol: parsed.raritySymbol?.trim() || null,
      visibleCopyright: copyrightYear ? String(copyrightYear) : null,
      uncertainFields,
      modelUsed: modelUsed ?? null,
      usedEnlargedCrops,
    },
    pokemonObservations: parsePokemonObservations(parsed),
    sportsMetadata: sportsMetadataValue,
    foilCues: {
      artworkFoil:
        typeof parsed.foilRegions?.artworkFoil === "boolean"
          ? parsed.foilRegions.artworkFoil
          : null,
      bodyOrTextBoxFoil:
        typeof parsed.foilRegions?.bodyOrTextBoxFoil === "boolean"
          ? parsed.foilRegions.bodyOrTextBoxFoil
          : null,
      fullCardFoil:
        typeof parsed.foilRegions?.fullCardFoil === "boolean"
          ? parsed.foilRegions.fullCardFoil
          : null,
      texturedSurface:
        typeof parsed.foilRegions?.texturedSurface === "boolean"
          ? parsed.foilRegions.texturedSurface
          : null,
      specialFoilPattern: parsed.foilRegions?.specialFoilPattern?.trim() || null,
      finishHint: parsed.finishHint?.trim() || null,
      foilLocation: normalizeFoilLocation(
        parsed.pokemonFoilClassification?.foilLocation
      ),
      surfaceType: normalizeMtgFoilSurfaceType(
        parsed.mtgFoilClassification?.surfaceType
      ),
      patternSubtype:
        resolvedGame === "pokemon"
          ? normalizeFoilPatternSubtype(
              parsed.pokemonFoilClassification?.patternSubtype
            )
          : resolvedGame === "mtg"
            ? normalizeMtgFoilPatternSubtype(
                parsed.mtgFoilClassification?.patternSubtype
              )
            : isExpandedGameSlug(resolvedGame)
              ? normalizeGameFoilPattern(
                  resolvedGame,
                  gameFoilPatternRaw
                )
              : null,
      rarityMarker:
        parseNullableString(
          gameFoilField(
            "rarityMarker",
            "rarity_marker",
            "raritySymbol",
            "rarity_symbol"
          )
        ) ?? (isExpandedGameSlug(resolvedGame) ? finalRaritySymbol : null),
      raritySymbol:
        parseNullableString(
          gameFoilField(
            "raritySymbol",
            "rarity_symbol",
            "rarityMarker",
            "rarity_marker"
          )
        ) ?? null,
      hasSwirl: parseNullableBool(
        parsed.pokemonFoilClassification?.hasSwirl
      ),
      hasSetLogoStamp: parseNullableBool(
        parsed.pokemonFoilClassification?.hasSetLogoStamp
      ),
      hasInvertedSetBox: parseNullableBool(
        parsed.pokemonFoilClassification?.hasInvertedSetBox
      ),
      hasRaisedTexture:
        parseNullableBool(
          parsed.mtgFoilClassification?.has_raised_texture
        ) ??
        parseNullableBool(
          parsed.pokemonFoilClassification?.hasRaisedTexture
        ) ??
        parseNullableBool(
          gameFoilField("hasRaisedTexture", "has_raised_texture")
        ),
      hasShootingStar: parseNullableBool(
        parsed.mtgFoilClassification?.has_shooting_star
      ),
      hasOverlaySymbol: parseNullableBool(
        parsed.mtgFoilClassification?.has_overlay_symbol
      ),
      hasDarkOilSheen: parseNullableBool(
        parsed.mtgFoilClassification?.has_dark_oil_sheen
      ),
      isSerialized:
        parseNullableBool(
          gameFoilField("isSerialized", "is_serialized")
        ) ??
        parseNullableBool(parsed.mtgFoilClassification?.is_serialized),
      isRetroFrameNoArtFoil: parseNullableBool(
        parsed.mtgFoilClassification?.is_retro_frame_no_art_foil
      ),
      hasArtistFoilSignature: parseNullableBool(
        gameFoilField(
          "hasArtistFoilSignature",
          "has_artist_foil_signature"
        )
      ),
      isOvernumbered: parseNullableBool(
        gameFoilField("isOvernumbered", "is_overnumbered")
      ),
      hasSpotUvTexture: parseNullableBool(
        gameFoilField("hasSpotUvTexture", "has_spot_uv_texture")
      ),
      isBorderless: parseNullableBool(
        gameFoilField("isBorderless", "is_borderless")
      ),
      has3dHotStamp: parseNullableBool(
        gameFoilField("has3dHotStamp", "has_3d_hot_stamp")
      ),
      hasAltArtStar: parseNullableBool(
        gameFoilField("hasAltArtStar", "has_alt_art_star")
      ),
      foilChromaticity: parseNullableString(
        gameFoilField("foilChromaticity", "foil_chromaticity")
      ),
      parallelColor: gameParallelColor,
      hasSerialNumber:
        parseNullableBool(
          gameFoilField("hasSerialNumber", "has_serial_number")
        ) ?? (gameSerialNumberText ? true : null),
      serialNumberText: gameSerialNumberText,
      hasAutograph: gameAutograph,
      hasRelicMemorabilia: parseNullableBool(
        gameFoilField("hasRelicMemorabilia", "has_relic_memorabilia")
      ),
      frameTreatment: parseNullableString(
        gameFoilField("frameTreatment", "frame_treatment")
      ),
      language:
        parseNullableString(gameFoilField("language", "cardLanguage")) ??
        language,
      classificationStatus:
        parsed.mtgFoilClassification?.status === "verified" ||
        parsed.mtgFoilClassification?.status === "uncertain"
          ? parsed.mtgFoilClassification.status
          : parsed.pokemonFoilClassification?.status === "verified" ||
              parsed.pokemonFoilClassification?.status === "uncertain"
            ? parsed.pokemonFoilClassification.status
            : gameFoilStatus,
    },
    conditionEstimate: isAdequate ? cond : "review_required",
    imageQuality: {
      isAdequateForCondition: isAdequate,
      hasBackImage,
      notes: mergedQualityNotes,
      sharpnessScore: preprocessQuality?.sharpnessScore,
      glareRatio: preprocessQuality?.glareRatio,
      isBlurry: preprocessQuality?.isBlurry,
      isGlared: preprocessQuality?.isGlared,
      wasTrimmed: preprocessQuality?.wasTrimmed,
    },
    raw: parsed,
  };
}

// Short circuit-breaker cooldown for Gemini models that hit 429 quota exceeded
// so batch scans don't burn 1-2s per card retrying an exhausted model bucket.
const geminiModelCooldownUntil = new Map<string, number>();
const QUOTA_COOLDOWN_MS = 5 * 60 * 1000;
const DEFAULT_GEMINI_VISION_TIMEOUT_MS = 22_000;

function getGeminiVisionTimeoutMs(): number {
  const configured = Number(process.env.GEMINI_VISION_TIMEOUT_MS);
  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_GEMINI_VISION_TIMEOUT_MS;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Removes markdown fences and surrounding prose before JSON.parse(). */
export function sanitizeJsonResponseText(raw: string): string {
  let text = (raw ?? "").trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    text = fenced[1].trim();
  } else {
    text = text
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
  }
  if (text && !text.startsWith("{") && !text.startsWith("[")) {
    const firstBrace = text.indexOf("{");
    const lastBrace = text.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      text = text.slice(firstBrace, lastBrace + 1);
    }
  }
  return text;
}

export function getConfiguredVisionProvider(): "gemini" | "openai" | "none" {
  if (process.env.GEMINI_API_KEY?.trim()) return "gemini";
  if (process.env.OPENAI_API_KEY?.trim()) return "openai";
  return "none";
}

async function callGeminiOnce(
  apiKey: string,
  model: string,
  promptText: string,
  frontImageBase64: string,
  frontMimeType: string,
  backImageBase64?: string | null,
  backMimeType?: string | null,
  extraCrops?: Array<{ label: string; base64: string; mimeType: string }>
): Promise<{
  text: string | null;
  finishReason: string | null;
  usage: { inputTokens: number | null; outputTokens: number | null } | null;
}> {
  const parts: Array<Record<string, unknown>> = [
    { text: promptText },
    {
      inlineData: {
        mimeType: frontMimeType,
        data: frontImageBase64,
      },
    },
  ];
  if (extraCrops && extraCrops.length > 0) {
    for (const crop of extraCrops) {
      parts.push({ text: crop.label });
      parts.push({
        inlineData: {
          mimeType: crop.mimeType,
          data: crop.base64,
        },
      });
    }
  }
  if (backImageBase64 && backMimeType) {
    parts.push({ text: "Card back image (for condition assessment):" });
    parts.push({
      inlineData: {
        mimeType: backMimeType,
        data: backImageBase64,
      },
    });
  }

  let res: Response;
  let abortedByTimeout = false;
  try {
    // Start the abort timer only after a concurrency slot is granted, so queued
    // requests do not burn their timeout while waiting behind other calls.
    res = await withGeminiConcurrency(async () => {
      const requestController = new AbortController();
      const timeout = setTimeout(() => {
        abortedByTimeout = true;
        requestController.abort();
      }, getGeminiVisionTimeoutMs());
      try {
        return await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: requestController.signal,
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: {
                responseMimeType: "application/json",
                temperature: 0.1,
              },
            }),
          }
        );
      } finally {
        clearTimeout(timeout);
      }
    });
  } catch (err) {
    const isAbort =
      abortedByTimeout ||
      (err instanceof Error &&
        (err.name === "AbortError" || err.name === "TimeoutError"));
    if (isAbort) {
      throw new VisionDiagnosticError("Gemini Vision request timed out", {
        diagnosticReason: "Vision timeout",
        retryable: true,
      });
    }
    throw new VisionDiagnosticError(
      `Gemini Vision network error: ${err instanceof Error ? err.message : String(err)}`,
      { diagnosticReason: "Vision network error", retryable: true }
    );
  }

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    if (res.status === 429) {
      const parsed = parseGemini429Error(errBody, res.headers);
      const quotaExhausted = parsed.classification === "quota_exhausted";
      throw new VisionDiagnosticError(
        `Gemini Vision HTTP 429: ${redactGeminiSecrets(
          parsed.message.slice(0, 180),
          apiKey
        )}`,
        {
          diagnosticReason: quotaExhausted
            ? "gemini_quota_exhausted"
            : "Rate limited (429)",
          status: 429,
          retryable: true,
          errorCode: "HTTP_429",
          rateLimitKind: parsed.classification,
          retryAfterMs: parsed.retryDelayMs,
          quotaExhausted,
        }
      );
    }
    const diagnosticReason =
      res.status === 408
        ? "Vision timeout"
        : `Vision HTTP ${res.status}`;
    throw new VisionDiagnosticError(
      `Gemini Vision HTTP ${res.status}: ${redactGeminiSecrets(
        errBody.slice(0, 180),
        apiKey
      )}`,
      {
        diagnosticReason,
        status: res.status,
        retryable: res.status === 408 || res.status >= 500,
      }
    );
  }

  let data: {
    candidates?: Array<{
      finishReason?: string;
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
    };
  };
  try {
    data = (await res.json()) as typeof data;
  } catch {
    throw new VisionDiagnosticError("Invalid JSON response envelope from Gemini Vision", {
      diagnosticReason: "Invalid JSON",
      retryable: true,
    });
  }
  const candidate = data.candidates?.[0];
  const usageMetadata = data.usageMetadata;
  // Gemini thinking models can return reasoning parts before the answer. Use
  // the first non-thought text part instead of assuming parts[0].
  const answerPart = candidate?.content?.parts?.find(
    (part) =>
      !part.thought &&
      typeof part.text === "string" &&
      part.text.trim().length > 0
  );
  return {
    text: answerPart?.text ?? null,
    finishReason: candidate?.finishReason ?? null,
    usage: usageMetadata
      ? {
          inputTokens:
            typeof usageMetadata.promptTokenCount === "number"
              ? usageMetadata.promptTokenCount
              : null,
          outputTokens:
            typeof usageMetadata.candidatesTokenCount === "number"
              ? usageMetadata.candidatesTokenCount
              : null,
        }
      : null,
  };
}

export interface VisionGameCrop {
  name: string;
  label: string;
  base64: string;
}

interface VisionCropInput {
  headerCropBase64?: string | null;
  footerCropBase64?: string | null;
  midRightSymbolCropBase64?: string | null;
  pokemonCrops?: PokemonRoiCropImages | null;
  gameCrops?: VisionGameCrop[] | null;
}

function buildVisionExtraCrops(
  input: VisionCropInput
): Array<{ label: string; base64: string; mimeType: string }> {
  const crops: Array<{ label: string; base64: string; mimeType: string }> = [];
  const pokemon = input.pokemonCrops;
  if (pokemon?.headerCropBase64) {
    crops.push({
      label: "header_crop — top 15% of card (card name, HP, stage):",
      base64: pokemon.headerCropBase64,
      mimeType: "image/jpeg",
    });
  }
  if (pokemon?.bottomLeftCropBase64) {
    crops.push({
      label:
        "bottom_left_crop — bottom-left 25% width x 15% height (2023-2026 set code box, card number, rarity symbol):",
      base64: pokemon.bottomLeftCropBase64,
      mimeType: "image/jpeg",
    });
  }
  if (pokemon?.bottomRightCropBase64) {
    crops.push({
      label:
        "bottom_right_crop — bottom-right 25% width x 15% height (1999-2016 legacy set symbol, card number, rarity symbol):",
      base64: pokemon.bottomRightCropBase64,
      mimeType: "image/jpeg",
    });
  }
  if (pokemon?.footerCropBase64) {
    crops.push({
      label: "footer_crop — bottom-center copyright strip (copyright year):",
      base64: pokemon.footerCropBase64,
      mimeType: "image/jpeg",
    });
  }
  for (const crop of input.gameCrops ?? []) {
    if (!crop.base64) continue;
    crops.push({
      label: crop.label || crop.name,
      base64: crop.base64,
      mimeType: "image/jpeg",
    });
  }
  if (input.headerCropBase64) {
    crops.push({
      label: "Enlarged top title strip (card name, subtitle/version, DFC icon):",
      base64: input.headerCropBase64,
      mimeType: "image/jpeg",
    });
  }
  if (input.footerCropBase64) {
    crops.push({
      label:
        "Enlarged bottom identifier strip (collector number, set code, rarity symbol, copyright):",
      base64: input.footerCropBase64,
      mimeType: "image/jpeg",
    });
  }
  if (input.midRightSymbolCropBase64) {
    crops.push({
      label: "Enlarged middle-right expansion symbol / set code crop:",
      base64: input.midRightSymbolCropBase64,
      mimeType: "image/jpeg",
    });
  }
  return crops;
}

export async function extractCardWithVision(input: {
  frontImageBase64: string;
  frontMimeType: string;
  backImageBase64?: string | null;
  backMimeType?: string | null;
  headerCropBase64?: string | null;
  footerCropBase64?: string | null;
  midRightSymbolCropBase64?: string | null;
  pokemonCrops?: PokemonRoiCropImages | null;
  gameCrops?: VisionGameCrop[] | null;
  preprocessQuality?: ImageQualityMetrics | null;
  gameHint?: string | null;
  languageHint?: string | null;
  telemetry?: {
    supabase?: SupabaseClient | null;
    sessionId?: string | null;
    scanItemId?: string | null;
    devicePlatform?: string | null;
  };
}): Promise<VisionExtractionResult> {
  const provider = getConfiguredVisionProvider();
  const hasBackImage = Boolean(input.backImageBase64);

  if (provider === "none") {
    return {
      provider: "none",
      gameSlug: input.gameHint ?? null,
      cardName: null,
      cardNumber: null,
      setName: null,
      setCode: null,
      language: null,
      finishHint: null,
      editionHint: null,
      variantHints: [],
      isGraded: false,
      ocrLines: [],
      conditionEstimate: "review_required",
      imageQuality: {
        isAdequateForCondition: false,
        hasBackImage,
        notes: [
          "AI Vision API key not configured (set GEMINI_API_KEY or OPENAI_API_KEY in .env.local)",
        ],
      },
      error:
        "No AI Vision provider key configured (GEMINI_API_KEY or OPENAI_API_KEY). Use manual catalog search to match this card.",
      diagnosticReason: "Vision provider not configured",
    };
  }

  // Independent local OCR runs in parallel with Vision, capped at 3.5s so Tesseract WASM
  // can never stall or time out a serverless scan job.
  const localOcrPromise: Promise<LocalOcrResult | null> = Promise.race([
    runLocalOcr(Buffer.from(input.frontImageBase64, "base64")).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
  ]);

  const geminiKey = process.env.GEMINI_API_KEY?.trim() || null;
  const openAiKey = process.env.OPENAI_API_KEY?.trim() || null;
  const visionStartedAt = performance.now();
  const telemetryContext = input.telemetry ?? null;
  let visionHttp429Count = 0;
  let visionRetryCount = 0;
  let visionQuotaExhausted = false;
  let visionFallbackProvider: string | null = null;
  const emitVisionTelemetry = (event: {
    outcome: "ok" | "skipped" | "retry" | "error";
    apiCalls?: number;
    errorCode?: string | null;
    meta?: Record<string, string | number | boolean | null>;
  }) => {
    if (!telemetryContext) return;
    void recordScanTelemetry(telemetryContext.supabase ?? null, {
      sessionId: telemetryContext.sessionId,
      scanItemId: telemetryContext.scanItemId,
      stage: "card_extraction",
      outcome: event.outcome,
      durationMs: performance.now() - visionStartedAt,
      apiCalls: event.apiCalls ?? 0,
      devicePlatform: telemetryContext.devicePlatform,
      errorCode: event.errorCode ?? null,
      meta: event.meta ?? {},
    });
  };

  try {
    if (provider === "gemini" && geminiKey) {
      const apiKey = geminiKey;
      const allModels = resolveGeminiVisionModels(
        process.env.GEMINI_VISION_MODEL
      );
      const nowMs = Date.now();
      // Try models outside cooldown first, but keep cooled models as last-resort
      // fallbacks so a burst of 429s never leaves a batch with no working model.
      const fallbackModels = orderGeminiModelsForAttempt(
        allModels,
        geminiModelCooldownUntil,
        nowMs
      );
      const prompt = buildVisionExtractionPrompt(input.gameHint, input.languageHint);
      const extraCrops = buildVisionExtraCrops(input);

      let geminiCalls = 0;
      let geminiInputTokens = 0;
      let geminiOutputTokens = 0;
      let geminiHasUsage = false;
      const recordGeminiCall = (
        usage: { inputTokens: number | null; outputTokens: number | null } | null
      ) => {
        geminiCalls += 1;
        if (!usage) return;
        geminiHasUsage = true;
        if (typeof usage.inputTokens === "number") geminiInputTokens += usage.inputTokens;
        if (typeof usage.outputTokens === "number") geminiOutputTokens += usage.outputTokens;
      };
      const runWithModel = async (model: string): Promise<string> => {
        const first = await callGeminiOnce(
          apiKey,
          model,
          prompt,
          input.frontImageBase64,
          input.frontMimeType,
          input.backImageBase64,
          input.backMimeType,
          extraCrops
        );
        recordGeminiCall(first.usage);

        if (first.text) return first.text;

        // If Gemini filtered due to RECITATION, retry once with an ultra-minimal metadata prompt
        if (first.finishReason === "RECITATION") {
          const minimalPrompt = `Classify this trading card by returning ONLY a compact JSON object with keys: gameSlug, cardName, cardNumber, setCode, setSymbolDescription, raritySymbol, language, finishHint, copyrightYear, uncertainFields. Do not quote any card text.`;
          const retry = await callGeminiOnce(
            apiKey,
            model,
            minimalPrompt,
            input.frontImageBase64,
            input.frontMimeType,
            null,
            null,
            extraCrops
          );
          recordGeminiCall(retry.usage);
          if (retry.text) return retry.text;
          throw new Error(
            `Gemini Vision filtered response (${retry.finishReason || "RECITATION"})`
          );
        }

        throw new Error(
          `Gemini Vision returned no content (${first.finishReason || "EMPTY"})`
        );
      };

      let parsedResult: VisionExtractionResult | null = null;
      let lastErr: unknown = null;
      const maxModelAttempts = 1 + GEMINI_VISION_RETRY_DELAYS_MS.length;
      const MAX_BURST_RETRIES = 3;
      let burstRetries = 0;
      let stopGemini = false;

      for (
        let modelAttempt = 0;
        modelAttempt < maxModelAttempts && !stopGemini;
        modelAttempt += 1
      ) {
        const model =
          fallbackModels[Math.min(modelAttempt, fallbackModels.length - 1)];
        if (!model) break;
        let skipModelDelay = false;

        while (!stopGemini) {
          try {
            const text = await runWithModel(model);
            const localOcr = await localOcrPromise;
            // Parse inside the attempt loop so malformed JSON falls back to the
            // next Gemini model instead of failing the whole extraction.
            parsedResult = parseVisionJson(
              text,
              "gemini",
              hasBackImage,
              input.gameHint,
              localOcr,
              input.languageHint,
              input.preprocessQuality,
              model,
              extraCrops.length > 0
            );
            break;
          } catch (err) {
            lastErr = err;
            const status = (err as { status?: number })?.status;
            const visionErr =
              err instanceof VisionDiagnosticError ? err : null;
            const rateLimitKind = visionErr?.rateLimitKind;
            const is429 = status === 429;
            const isQuota429 =
              is429 &&
              (rateLimitKind === "quota_exhausted" ||
                visionErr?.quotaExhausted === true);
            const isBurst429 = is429 && !isQuota429;
            const retryAfterMs =
              typeof visionErr?.retryAfterMs === "number"
                ? visionErr.retryAfterMs
                : null;

            if (is429) {
              visionHttp429Count += 1;
              geminiModelCooldownUntil.set(model, Date.now() + QUOTA_COOLDOWN_MS);
            }

            console.warn(
              JSON.stringify({
                event: "gemini_vision_model_fallback",
                model,
                attempt: modelAttempt + 1,
                status:
                  status ??
                  (err instanceof VisionDiagnosticError
                    ? err.diagnosticReason
                    : "timeout_or_network"),
                rateLimitKind: rateLimitKind ?? null,
                error: redactGeminiSecrets(
                  err instanceof Error ? err.message.slice(0, 160) : String(err),
                  apiKey
                ),
              })
            );

            if (isQuota429) {
              // Hard quota/billing exhaustion: fail fast without retry loops.
              visionQuotaExhausted = true;
              stopGemini = true;
              emitVisionTelemetry({
                outcome: "error",
                apiCalls: geminiCalls,
                errorCode: "HTTP_429",
                meta: {
                  event: "gemini_429",
                  model,
                  rateLimitKind: "quota_exhausted",
                  retries: 0,
                  fallbackConfigured: Boolean(openAiKey),
                },
              });
              break;
            }

            if (isBurst429) {
              if (burstRetries >= MAX_BURST_RETRIES) {
                stopGemini = true;
                emitVisionTelemetry({
                  outcome: "error",
                  apiCalls: geminiCalls,
                  errorCode: "HTTP_429",
                  meta: {
                    event: "gemini_429_retries_exhausted",
                    model,
                    rateLimitKind: "burst",
                    retries: burstRetries,
                    fallbackConfigured: Boolean(openAiKey),
                  },
                });
                break;
              }
              burstRetries += 1;
              visionRetryCount += 1;
              const exponentialDelay = 1000 * 2 ** (burstRetries - 1);
              const jitter = Math.floor(Math.random() * 250);
              const retryDelayMs =
                retryAfterMs !== null
                  ? retryAfterMs
                  : exponentialDelay + jitter;
              emitVisionTelemetry({
                outcome: "retry",
                apiCalls: geminiCalls,
                errorCode: "HTTP_429",
                meta: {
                  event: "gemini_429_retry",
                  model,
                  rateLimitKind: "burst",
                  retryAttempt: burstRetries,
                  retryDelayMs,
                  usedRetryAfter: retryAfterMs !== null,
                },
              });
              await sleep(retryDelayMs);
              continue;
            }

            const retryable =
              err instanceof VisionDiagnosticError
                ? err.retryable
                : !status || status === 408 || status >= 500;
            if (status === 404) {
              skipModelDelay = true;
              break;
            }
            if (!retryable) {
              stopGemini = true;
              break;
            }
            break;
          }
        }
        if (parsedResult) break;
        if (
          !stopGemini &&
          !skipModelDelay &&
          modelAttempt < GEMINI_VISION_RETRY_DELAYS_MS.length
        ) {
          await sleep(GEMINI_VISION_RETRY_DELAYS_MS[modelAttempt]);
        }
      }

      if (parsedResult) {
        return {
          ...parsedResult,
          apiCalls: geminiCalls,
          usage: geminiHasUsage
            ? {
                inputTokens: geminiInputTokens,
                outputTokens: geminiOutputTokens,
              }
            : null,
          rateLimitTelemetry: {
            http429Count: visionHttp429Count,
            retryCount: visionRetryCount,
            quotaExhausted: visionQuotaExhausted,
            fallbackProvider: null,
          },
        };
      }

      const geminiError =
        lastErr ?? new Error("Gemini Vision failed across all models.");
      if (!openAiKey) {
        const diagnosticReason = getVisionDiagnosticReason(geminiError);
        emitVisionTelemetry({
          outcome: "error",
          apiCalls: geminiCalls,
          errorCode:
            geminiError instanceof VisionDiagnosticError &&
            geminiError.status === 429
              ? "HTTP_429"
              : "vision_error",
          meta: {
            event: "gemini_failed_no_fallback",
            diagnosticReason,
            quotaExhausted: visionQuotaExhausted,
            http429Count: visionHttp429Count,
            retries: visionRetryCount,
          },
        });
        throw geminiError;
      }
      visionFallbackProvider = "openai";
      const geminiDiagnosticReason = getVisionDiagnosticReason(geminiError);
      console.warn(
        JSON.stringify({
          event: "vision_provider_fallback",
          from: "gemini",
          to: "openai",
          diagnosticReason: geminiDiagnosticReason,
          quotaExhausted: visionQuotaExhausted,
          error: redactGeminiSecrets(
            geminiError instanceof Error
              ? geminiError.message.slice(0, 160)
              : String(geminiError),
            apiKey
          ),
        })
      );
      emitVisionTelemetry({
        outcome: "retry",
        apiCalls: geminiCalls,
        errorCode:
          geminiError instanceof VisionDiagnosticError &&
          geminiError.status === 429
            ? "HTTP_429"
            : null,
        meta: {
          event: "vision_provider_fallback",
          from: "gemini",
          to: "openai",
          diagnosticReason: geminiDiagnosticReason,
          quotaExhausted: visionQuotaExhausted,
          http429Count: visionHttp429Count,
          retries: visionRetryCount,
        },
      });
    }

    // OpenAI Vision (primary when configured, or failover after Gemini errors)
    if (!openAiKey) {
      throw new Error(
        "No AI Vision provider key configured (GEMINI_API_KEY or OPENAI_API_KEY)."
      );
    }
    const apiKey = openAiKey;
    const content: Array<Record<string, unknown>> = [
      {
        type: "text",
        text: buildVisionExtractionPrompt(input.gameHint, input.languageHint),
      },
      {
        type: "image_url",
        image_url: {
          url: `data:${input.frontMimeType};base64,${input.frontImageBase64}`,
        },
      },
    ];
    if (input.backImageBase64 && input.backMimeType) {
      content.push({
        type: "image_url",
        image_url: {
          url: `data:${input.backMimeType};base64,${input.backImageBase64}`,
        },
      });
    }
    const openAiExtraCrops = buildVisionExtraCrops(input);
    for (const crop of openAiExtraCrops) {
      content.push({ type: "text", text: crop.label });
      content.push({
        type: "image_url",
        image_url: {
          url: `data:${crop.mimeType};base64,${crop.base64}`,
        },
      });
    }

    let openAiCalls = 0;
    const openAiResult = await withExponentialBackoff(
      async () => {
        openAiCalls += 1;
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: "gpt-4o-mini",
            temperature: 0.1,
            response_format: { type: "json_object" },
            messages: [{ role: "user", content }],
          }),
        });

        if (!res.ok) {
          throw new Error(`OpenAI Vision HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
          };
        };
        const out = data.choices?.[0]?.message?.content;
        if (!out) throw new Error("Empty response from OpenAI Vision");
        const usage = data.usage
          ? {
              inputTokens:
                typeof data.usage.prompt_tokens === "number"
                  ? data.usage.prompt_tokens
                  : null,
              outputTokens:
                typeof data.usage.completion_tokens === "number"
                  ? data.usage.completion_tokens
                  : null,
            }
          : null;
        return { text: out, usage };
      },
      { maxAttempts: 2, baseDelayMs: 300 }
    );

    const localOcr = await localOcrPromise;
    const parsedOpenAi = parseVisionJson(
      openAiResult.text,
      "openai",
      hasBackImage,
      input.gameHint,
      localOcr,
      input.languageHint,
      input.preprocessQuality,
      null,
      openAiExtraCrops.length > 0
    );
    return {
      ...parsedOpenAi,
      apiCalls: openAiCalls,
      usage: openAiResult.usage,
      rateLimitTelemetry: {
        http429Count: visionHttp429Count,
        retryCount: visionRetryCount,
        quotaExhausted: visionQuotaExhausted,
        fallbackProvider: visionFallbackProvider,
      },
    };
  } catch (err) {
    const diagnosticReason = getVisionDiagnosticReason(err);
    return {
      provider,
      gameSlug: input.gameHint ?? null,
      cardName: null,
      cardNumber: null,
      setName: null,
      setCode: null,
      language: null,
      finishHint: null,
      editionHint: null,
      variantHints: [],
      isGraded: false,
      ocrLines: [],
      conditionEstimate: "review_required",
      imageQuality: {
        isAdequateForCondition: false,
        hasBackImage,
        notes: ["Vision extraction failed — manual review required"],
      },
      error: redactGeminiSecrets(
        err instanceof Error ? err.message : "Vision extraction failed",
        geminiKey ?? openAiKey
      ),
      diagnosticReason,
      retryable:
        err instanceof VisionDiagnosticError
          ? err.retryable
          : diagnosticReason === "gemini_quota_exhausted",
      rateLimitTelemetry: {
        http429Count: visionHttp429Count,
        retryCount: visionRetryCount,
        quotaExhausted:
          visionQuotaExhausted || diagnosticReason === "gemini_quota_exhausted",
        fallbackProvider: visionFallbackProvider,
      },
    };
  }
}
