import type { SupportedGameSlug } from "@/lib/config/games";
import type { CatalogCardResult } from "@/lib/scanning/types";

export type ExpandedGameSlug =
  | "yugioh"
  | "riftbound"
  | "lorcana"
  | "naruto"
  | "dragon-ball-super"
  | "one-piece"
  | "star-wars-unlimited"
  | "digimon"
  | "flesh-and-blood"
  | "sports";

export const EXPANDED_GAME_SLUGS: readonly ExpandedGameSlug[] = [
  "yugioh",
  "riftbound",
  "lorcana",
  "naruto",
  "dragon-ball-super",
  "one-piece",
  "star-wars-unlimited",
  "digimon",
  "flesh-and-blood",
  "sports",
];

export type GameFoilFinishType =
  | "non_holo"
  | "holo"
  | "full_foil"
  | "textured_foil"
  | "special_pattern_foil"
  | "unknown";

export type GameFoilChromaticity =
  | "chromatic"
  | "achromatic_metallic"
  | "none"
  | "uncertain";

export interface GameFoilPatternRule {
  finishType: GameFoilFinishType;
  label: string;
}

export interface GameFoilTaxonomyConfig {
  gameSlug: ExpandedGameSlug;
  displayName: string;
  prompt: string;
  patterns: Record<string, GameFoilPatternRule>;
  aliases: Record<string, string>;
}

export interface GameFoilFlags {
  has_swirl: boolean | null;
  has_artist_foil_signature: boolean | null;
  is_overnumbered: boolean | null;
  has_spot_uv_texture: boolean | null;
  is_borderless: boolean | null;
  has_3d_hot_stamp: boolean | null;
  rarity_symbol: string | null;
  rarity_marker: string | null;
  has_alt_art_star: boolean | null;
  foil_chromaticity: GameFoilChromaticity | null;
  parallel_color: string | null;
  has_serial_number: boolean | null;
  serial_number_text: string | null;
  has_autograph: boolean | string | null;
  has_relic_memorabilia: boolean | null;
  language: string | null;
  frame_treatment: string | null;
  is_serialized: boolean | null;
  has_raised_texture: boolean | null;
  [key: string]: boolean | string | null;
}

export interface GameFoilResolution {
  matched: boolean;
  finishType: GameFoilFinishType;
  catalogLabel: string | null;
  patternSubtype: string | null;
  rarityMarker: string | null;
  confidence: number;
  evidence: string[];
  reviewReason: string | null;
  uncertain: boolean;
  flags: GameFoilFlags;
}

export function isExpandedGameSlug(
  gameSlug: string | null | undefined
): gameSlug is ExpandedGameSlug {
  return (
    typeof gameSlug === "string" &&
    (EXPANDED_GAME_SLUGS as readonly string[]).includes(gameSlug)
  );
}

function normalizeToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/['’]/g, "")
    .replace(/[^a-zA-Z0-9*/]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  return token.length > 0 ? token : null;
}

function compactToken(value: unknown): string | null {
  const token = normalizeToken(value);
  return token ? token.replace(/[^a-z0-9]/g, "") : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function pickRaw(cues: unknown, keys: string[]): unknown {
  const record = asRecord(cues);
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return null;
}

function pickBoolean(cues: unknown, keys: string[]): boolean | null {
  const raw = pickRaw(cues, keys);
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "string") {
    const t = raw.trim().toLowerCase();
    if (["true", "yes", "1", "present", "visible"].includes(t)) return true;
    if (["false", "no", "0", "absent", "none"].includes(t)) return false;
  }
  return null;
}

function pickString(cues: unknown, keys: string[]): string | null {
  const raw = pickRaw(cues, keys);
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function pickStringOrBoolean(
  cues: unknown,
  keys: string[]
): boolean | string | null {
  const raw = pickRaw(cues, keys);
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const t = normalizeToken(trimmed);
    if (["true", "yes", "on_card", "sticker", "facsimile", "none"].includes(t ?? "")) {
      if (t === "true" || t === "yes") return true;
      return t;
    }
    return trimmed;
  }
  return null;
}

function normalizeChromaticity(value: unknown): GameFoilChromaticity | null {
  const token = normalizeToken(value);
  if (!token) return null;
  if (["chromatic", "rainbow", "color_shift", "spectral"].includes(token)) {
    return "chromatic";
  }
  if (
    ["achromatic_metallic", "achromatic", "metallic", "silver", "frosty"].includes(
      token
    )
  ) {
    return "achromatic_metallic";
  }
  if (["none", "nonfoil", "matte"].includes(token)) return "none";
  if (["uncertain", "unknown"].includes(token)) return "uncertain";
  return null;
}

const PROMPT_RETURN_KEYS = `Return this extra key in the same JSON object (null when gameSlug is not this game):
"gameFoilClassification": { "status": "verified" | "uncertain" | null, "patternSubtype": string | null, "rarityMarker": string | null, "raritySymbol": string | null, "finishHint": string | null, "foilChromaticity": "chromatic" | "achromatic_metallic" | "none" | "uncertain" | null, "hasArtistFoilSignature": boolean | null, "isOvernumbered": boolean | null, "hasSpotUvTexture": boolean | null, "isBorderless": boolean | null, "has3dHotStamp": boolean | null, "hasAltArtStar": boolean | null, "isSerialized": boolean | null, "parallelColor": string | null, "hasSerialNumber": boolean | null, "serialNumberText": string | null, "hasAutograph": boolean | "on_card" | "sticker" | "facsimile" | "none" | null, "hasRelicMemorabilia": boolean | null, "frameTreatment": string | null, "language": string | null } | null.
Only set status="verified" when distinct foil geometry, metallic sheen contrast, or an unambiguous printed marker supports it. If glare, sleeve reflection, or lighting hides the finish, set status="uncertain" and do not default to nonfoil.`;

function buildPrompt(
  gameSlug: ExpandedGameSlug,
  displayName: string,
  body: string
): string {
  return `${displayName.toUpperCase()} RARITY & FOIL MODULE (gameFoilClassification; return null unless gameSlug="${gameSlug}"):\n${body}\n${PROMPT_RETURN_KEYS}`;
}

const YUGIOH_PATTERNS: Record<string, GameFoilPatternRule> = {
  common: { finishType: "non_holo", label: "nonfoil" },
  rare: { finishType: "holo", label: "foil" },
  super_rare: { finishType: "holo", label: "foil" },
  ultra_rare: { finishType: "holo", label: "foil" },
  secret_rare: { finishType: "special_pattern_foil", label: "foil" },
  prismatic_secret_rare: {
    finishType: "special_pattern_foil",
    label: "foil",
  },
  starlight_rare: { finishType: "special_pattern_foil", label: "foil" },
  quarter_century_secret_rare: {
    finishType: "special_pattern_foil",
    label: "foil",
  },
  ultimate_rare: { finishType: "textured_foil", label: "etched" },
  ghost_rare: { finishType: "holo", label: "foil" },
  collectors_rare: { finishType: "textured_foil", label: "etched" },
  parallel_rare: { finishType: "special_pattern_foil", label: "foil" },
  gold_rare: { finishType: "special_pattern_foil", label: "foil" },
  platinum_secret_rare: {
    finishType: "special_pattern_foil",
    label: "foil",
  },
};

const RIFTBOUND_PATTERNS: Record<string, GameFoilPatternRule> = {
  common: { finishType: "non_holo", label: "nonfoil" },
  uncommon: { finishType: "non_holo", label: "nonfoil" },
  rare: { finishType: "holo", label: "foil" },
  epic: { finishType: "holo", label: "foil" },
  alt_art: { finishType: "holo", label: "foil" },
  overnumbered: { finishType: "special_pattern_foil", label: "foil" },
  signature_overnumbered: {
    finishType: "special_pattern_foil",
    label: "foil",
  },
  ultimate_rare: { finishType: "textured_foil", label: "etched" },
};

const LORCANA_PATTERNS: Record<string, GameFoilPatternRule> = {
  common: { finishType: "non_holo", label: "nonfoil" },
  uncommon: { finishType: "non_holo", label: "nonfoil" },
  rare: { finishType: "non_holo", label: "nonfoil" },
  super_rare: { finishType: "non_holo", label: "nonfoil" },
  legendary: { finishType: "non_holo", label: "nonfoil" },
  epic: { finishType: "full_foil", label: "foil" },
  enchanted: { finishType: "full_foil", label: "foil" },
  iconic: { finishType: "special_pattern_foil", label: "foil" },
  promo: { finishType: "holo", label: "foil" },
};

const NARUTO_PATTERNS: Record<string, GameFoilPatternRule> = {
  common: { finishType: "non_holo", label: "nonfoil" },
  uncommon: { finishType: "non_holo", label: "nonfoil" },
  rare: { finishType: "holo", label: "foil" },
  super_rare: { finishType: "textured_foil", label: "etched" },
  gold_foil_stamp: { finishType: "special_pattern_foil", label: "gold_foil_stamp" },
  rainbow_foil: { finishType: "special_pattern_foil", label: "rainbow_foil" },
  etched_textured: { finishType: "textured_foil", label: "etched" },
  matte: { finishType: "non_holo", label: "nonfoil" },
};

const DBS_PATTERNS: Record<string, GameFoilPatternRule> = {
  common: { finishType: "non_holo", label: "nonfoil" },
  uncommon: { finishType: "non_holo", label: "nonfoil" },
  rare: { finishType: "holo", label: "foil" },
  super_rare: { finishType: "textured_foil", label: "textured_foil" },
  special_rare: { finishType: "textured_foil", label: "gold_stamp_foil" },
  secret_rare: { finishType: "textured_foil", label: "etched_foil" },
  god_rare: { finishType: "textured_foil", label: "etched_foil" },
  leader: { finishType: "holo", label: "foil" },
  starter_rare: { finishType: "holo", label: "foil" },
  promo: { finishType: "holo", label: "foil" },
  gold_stamp_foil: { finishType: "textured_foil", label: "gold_stamp_foil" },
  etched_foil: { finishType: "textured_foil", label: "etched_foil" },
  textured_foil: { finishType: "textured_foil", label: "textured_foil" },
  alt_art: { finishType: "holo", label: "foil" },
};

const ONE_PIECE_PATTERNS: Record<string, GameFoilPatternRule> = {
  leader: { finishType: "holo", label: "foil" },
  common: { finishType: "non_holo", label: "nonfoil" },
  uncommon: { finishType: "non_holo", label: "nonfoil" },
  rare: { finishType: "non_holo", label: "nonfoil" },
  super_rare: { finishType: "textured_foil", label: "textured_foil" },
  secret_rare: { finishType: "textured_foil", label: "textured_foil" },
  treasure_rare: { finishType: "textured_foil", label: "textured_foil" },
  special_rare: { finishType: "textured_foil", label: "sp_textured" },
  promo: { finishType: "non_holo", label: "nonfoil" },
  parallel: { finishType: "holo", label: "foil" },
  alt_art: { finishType: "holo", label: "foil" },
  manga_rare: { finishType: "special_pattern_foil", label: "manga_rare" },
  gold_foil_stamp: {
    finishType: "special_pattern_foil",
    label: "gold_foil_stamp",
  },
  sp_textured: { finishType: "textured_foil", label: "sp_textured" },
  textured_foil: { finishType: "textured_foil", label: "textured_foil" },
};

const SWU_PATTERNS: Record<string, GameFoilPatternRule> = {
  normal: { finishType: "non_holo", label: "normal" },
  foil: { finishType: "holo", label: "foil" },
  hyperspace: { finishType: "non_holo", label: "hyperspace" },
  hyperspace_foil: { finishType: "holo", label: "hyperspace_foil" },
  showcase: { finishType: "full_foil", label: "showcase" },
  prestige: { finishType: "non_holo", label: "prestige" },
  prestige_foil: { finishType: "full_foil", label: "prestige_foil" },
  prestige_serialized: {
    finishType: "full_foil",
    label: "prestige_serialized",
  },
};

const DIGIMON_PATTERNS: Record<string, GameFoilPatternRule> = {
  common: { finishType: "non_holo", label: "nonfoil" },
  uncommon: { finishType: "non_holo", label: "nonfoil" },
  rare: { finishType: "holo", label: "foil" },
  super_rare: { finishType: "textured_foil", label: "textured_foil" },
  secret_rare: { finishType: "textured_foil", label: "textured_foil" },
  promo: { finishType: "holo", label: "foil" },
  alternate_art: { finishType: "textured_foil", label: "textured_foil" },
  special_rare: { finishType: "textured_foil", label: "textured_foil" },
  gold_stamp_foil: {
    finishType: "textured_foil",
    label: "gold_stamp_foil",
  },
  textured_foil: { finishType: "textured_foil", label: "textured_foil" },
};

const FAB_PATTERNS: Record<string, GameFoilPatternRule> = {
  nonfoil: { finishType: "non_holo", label: "nonfoil" },
  foil: { finishType: "holo", label: "foil" },
  rainbow_foil: { finishType: "holo", label: "rainbow_foil" },
  cold_foil: { finishType: "full_foil", label: "cold_foil" },
  gold_foil: { finishType: "full_foil", label: "gold_foil" },
  marvel: { finishType: "special_pattern_foil", label: "marvel" },
};

const SPORTS_PATTERNS: Record<string, GameFoilPatternRule> = {
  base: { finishType: "non_holo", label: "nonfoil" },
  refractor: { finishType: "holo", label: "refractor" },
  prizm: { finishType: "holo", label: "refractor" },
  holo: { finishType: "holo", label: "refractor" },
  patterned_parallel: {
    finishType: "special_pattern_foil",
    label: "patterned_parallel",
  },
  insert: { finishType: "special_pattern_foil", label: "insert" },
  autograph: { finishType: "holo", label: "autograph" },
  relic: { finishType: "holo", label: "relic" },
};

const GAME_CONFIGS: Record<ExpandedGameSlug, GameFoilTaxonomyConfig> = {
  yugioh: {
    gameSlug: "yugioh",
    displayName: "Yu-Gi-Oh!",
    patterns: YUGIOH_PATTERNS,
    aliases: {
      common: "common",
      rare: "rare",
      r: "rare",
      super_rare: "super_rare",
      sr: "super_rare",
      ultra_rare: "ultra_rare",
      ur: "ultra_rare",
      secret_rare: "secret_rare",
      scr: "secret_rare",
      prismatic_secret_rare: "prismatic_secret_rare",
      prismatic_secret: "prismatic_secret_rare",
      prismatic: "prismatic_secret_rare",
      psec: "prismatic_secret_rare",
      starlight_rare: "starlight_rare",
      starlight: "starlight_rare",
      quarter_century_secret_rare: "quarter_century_secret_rare",
      quarter_century: "quarter_century_secret_rare",
      qcsr: "quarter_century_secret_rare",
      ultimate_rare: "ultimate_rare",
      ultimate: "ultimate_rare",
      utr: "ultimate_rare",
      ghost_rare: "ghost_rare",
      ghost: "ghost_rare",
      collectors_rare: "collectors_rare",
      collector: "collectors_rare",
      collectors: "collectors_rare",
      cr: "collectors_rare",
      parallel_rare: "parallel_rare",
      parallel: "parallel_rare",
      gold_rare: "gold_rare",
      platinum_secret_rare: "platinum_secret_rare",
      platinum: "platinum_secret_rare",
    },
    prompt: buildPrompt(
      "yugioh",
      "Yu-Gi-Oh!",
      `Inspect THREE distinct zones: card name text color, artwork foil pattern, and border/attribute/level-star foil.
- common: matte card, black or white name text, no foil (patternSubtype="common").
- rare: matte artwork, silver/white/gold/colored foil name text ONLY (patternSubtype="rare").
- super_rare: foil artwork, non-foil name text (patternSubtype="super_rare").
- ultra_rare: foil artwork AND gold foil name text (patternSubtype="ultra_rare").
- secret_rare: diagonal sparkling lines across artwork + prismatic/rainbow foil name (patternSubtype="secret_rare").
- prismatic_secret_rare / starlight_rare / quarter_century_secret_rare: horizontal/vertical crosshatch grid foil across the entire card; check for a subtle "25th" watermark in the text box for QCSR (use matching patternSubtype).
- ultimate_rare: deeply embossed/textured artwork, border, attribute, and level stars (patternSubtype="ultimate_rare").
- ghost_rare: near-white/silver monochromatic 3D hologram artwork (patternSubtype="ghost_rare").
- collectors_rare: etched rainbow-foil borders and high-relief textured frame (patternSubtype="collectors_rare").
- parallel_rare / gold_rare / platinum_secret_rare: all-over foil overlay or raised gold/platinum frames (use matching patternSubtype).
Report the rarity symbol/code in rarityMarker. Do not call a matte name-only rare a super rare; use the three-zone check.`
    ),
  },
  riftbound: {
    gameSlug: "riftbound",
    displayName: "Riftbound",
    patterns: RIFTBOUND_PATTERNS,
    aliases: {
      common: "common",
      uncommon: "uncommon",
      rare: "rare",
      epic: "epic",
      alt_art: "alt_art",
      alternate_art: "alt_art",
      alt: "alt_art",
      overnumbered: "overnumbered",
      showcase: "overnumbered",
      signature_overnumbered: "signature_overnumbered",
      signature: "signature_overnumbered",
      signed_overnumbered: "signature_overnumbered",
      ultimate_rare: "ultimate_rare",
    },
    prompt: buildPrompt(
      "riftbound",
      "Riftbound",
      `Read BOTH the bottom rarity gem/frame AND the collector number format.
- Common: bronze round gem, simple bronze frame (patternSubtype="common").
- Uncommon: silver triangular gem, silver frame (patternSubtype="uncommon").
- Rare: gold square gem, full-art gold frame with foil pattern (patternSubtype="rare").
- Epic: gold pentagonal gem, minimalist gold frame with foil treatment (patternSubtype="epic").
- Alternate Art: hexagonal gem, letter suffix after the number (e.g. 027a/298) (patternSubtype="alt_art").
- Overnumbered (Showcase): collector number higher than set size (e.g. SFD-227/221), unique illustration, cold foil + spot UV texture (patternSubtype="overnumbered").
- Signature Overnumbered: asterisk after number (227*/221) plus printed gold-foil artist signature across the art (patternSubtype="signature_overnumbered").
- Ultimate Rare: overnumbered ultra-scarce tier introduced in Unleashed (patternSubtype="ultimate_rare").
IMPORTANT: the booster foil slot can hold Common through Epic, so foil sheen alone does NOT imply high rarity. Read the gem/frame and return rarityMarker (e.g. "bronze round gem", "silver triangular gem", "gold square gem", "gold pentagonal gem", "hexagon", "overnumbered").
Flag hasArtistFoilSignature=true for the printed gold-foil artist signature, isOvernumbered=true when numerator exceeds set size, and hasSpotUvTexture=true when cold foil spot-UV texture is visible.`
    ),
  },
  lorcana: {
    gameSlug: "lorcana",
    displayName: "Disney Lorcana",
    patterns: LORCANA_PATTERNS,
    aliases: {
      common: "common",
      uncommon: "uncommon",
      rare: "rare",
      super_rare: "super_rare",
      superrare: "super_rare",
      legendary: "legendary",
      epic: "epic",
      enchanted: "enchanted",
      iconic: "iconic",
      promo: "promo",
    },
    prompt: buildPrompt(
      "lorcana",
      "Disney Lorcana",
      `Read the bottom-center rarity symbol AND collector number.
- Common (grey circle), Uncommon (white open book), Rare (bronze triangle), Super Rare (silver diamond), Legendary (gold pentagon): each exists in BOTH non-foil and cold-foil ("foil") variants. Read patternSubtype as the rarity tier and finishHint as "non-foil" or "foil" from actual surface sheen.
- Epic (rainbow fan, numbered above set total): frameless design, rainbow foil, holofoil symbols, tinted text (foil-only, patternSubtype="epic").
- Enchanted (rainbow hexagon with diamond, numbered above set total): borderless alternate full-art, textured rainbow "inkwash" foil (foil-only, patternSubtype="enchanted").
- Iconic (rainbow octagon, 2 per set from Fabled onward): full-card art, special "lore star" foil pattern, 3D hot stamping (foil-only, patternSubtype="iconic").
Store isBorderless=true for borderless/full-card alternate art, has3dHotStamp=true when 3D hot stamping is visible, and raritySymbol with the observed symbol (e.g. "grey circle", "rainbow hexagon", "rainbow octagon"). Do NOT treat regular cold foil as a rare tier without checking the symbol. Foil-only tiers (Epic/Enchanted/Iconic) are verified from their symbol even when glare hides the foil.`
    ),
  },
  naruto: {
    gameSlug: "naruto",
    displayName: "Naruto",
    patterns: NARUTO_PATTERNS,
    aliases: {
      common: "common",
      c: "common",
      uncommon: "uncommon",
      u: "uncommon",
      uc: "uncommon",
      rare: "rare",
      r: "rare",
      super_rare: "super_rare",
      sr: "super_rare",
      ssr: "super_rare",
      ur: "super_rare",
      sp: "super_rare",
      sec: "super_rare",
      cr: "super_rare",
      gold_foil_stamp: "gold_foil_stamp",
      gold_stamp: "gold_foil_stamp",
      rainbow_foil: "rainbow_foil",
      rainbow: "rainbow_foil",
      etched_textured: "etched_textured",
      textured: "etched_textured",
      etched: "etched_textured",
      matte: "matte",
    },
    prompt: buildPrompt(
      "naruto",
      "Naruto",
      `Capture accurate visual rarity and finish metadata even though this game has no auto-catalog adapter yet (unconfigured_adapter).
- Classic Bandai CCG: Common/Uncommon are matte (patternSubtype="common"/"uncommon"); Rare has a foil stamp or foil border (patternSubtype="rare"); Super Rare has textured or gold foil accents (patternSubtype="super_rare").
- Modern/collectible sets: read the visible printed rarity code in rarityMarker (e.g. "R", "SR", "SSR", "UR", "SP", "SEC", "CR").
- Record the holographic pattern in patternSubtype: "gold_foil_stamp", "rainbow_foil", "etched_textured", or "matte".
- Record the card language in language ("ja", "zh-hans", "en", etc.).
Do not guess rarity from glare; set status="uncertain" when the code or pattern is unclear.`
    ),
  },
  "dragon-ball-super": {
    gameSlug: "dragon-ball-super",
    displayName: "Dragon Ball Super",
    patterns: DBS_PATTERNS,
    aliases: {
      common: "common",
      c: "common",
      uncommon: "uncommon",
      uc: "uncommon",
      rare: "rare",
      r: "rare",
      super_rare: "super_rare",
      sr: "super_rare",
      special_rare: "special_rare",
      spr: "special_rare",
      sp: "special_rare",
      secret_rare: "secret_rare",
      scr: "secret_rare",
      god_rare: "god_rare",
      gdr: "god_rare",
      gr: "god_rare",
      leader: "leader",
      l: "leader",
      starter_rare: "starter_rare",
      st: "starter_rare",
      promo: "promo",
      pr: "promo",
      p: "promo",
      gold_stamp_foil: "gold_stamp_foil",
      gold_stamp: "gold_stamp_foil",
      textured_foil: "textured_foil",
      textured: "textured_foil",
      etched_foil: "etched_foil",
      etched: "etched_foil",
      alt_art: "alt_art",
    },
    prompt: buildPrompt(
      "dragon-ball-super",
      "Dragon Ball Super (Masters & Fusion World)",
      `Read and capture the printed rarity code in rarityMarker: "C", "UC", "R", "SR", "SPR", "SCR", "GDR"/"God Rare", "L"/"Leader", "PR"/"Promo".
- Matte / standard non-foil cards (finishHint="non-foil", patternSubtype="common"/"uncommon"/"rare" as printed).
- Standard foil / holo (finishHint="foil").
- Gold foil stamping or textured SR/SPR (patternSubtype="gold_stamp_foil" or "textured_foil").
- Raised etched or full-art SCR/GDR (patternSubtype="etched_foil" or "textured_foil").
- Alternate-art parallel in Fusion World: set hasAltArtStar=true when "*" appears next to the rarity code; patternSubtype can remain the printed rarity tier plus finish cue.
Inspect corners and surface closely; route glare-only ambiguous finishes to status="uncertain".`
    ),
  },
  "one-piece": {
    gameSlug: "one-piece",
    displayName: "One Piece Card Game",
    patterns: ONE_PIECE_PATTERNS,
    aliases: {
      leader: "leader",
      l: "leader",
      common: "common",
      c: "common",
      uncommon: "uncommon",
      uc: "uncommon",
      rare: "rare",
      r: "rare",
      super_rare: "super_rare",
      sr: "super_rare",
      secret_rare: "secret_rare",
      sec: "secret_rare",
      treasure_rare: "treasure_rare",
      tr: "treasure_rare",
      special_rare: "special_rare",
      sp: "special_rare",
      promo: "promo",
      p: "promo",
      parallel: "parallel",
      alt_art: "alt_art",
      alternate_art: "alt_art",
      manga_rare: "manga_rare",
      manga: "manga_rare",
      gold_foil_stamp: "gold_foil_stamp",
      gold_stamp: "gold_foil_stamp",
      sp_textured: "sp_textured",
      textured_foil: "textured_foil",
      textured: "textured_foil",
    },
    prompt: buildPrompt(
      "one-piece",
      "One Piece Card Game",
      `Capture the printed rarity code in rarityMarker (L, C, UC, R, SR, SEC, TR, SP, P), card number if visible, and whether the card is Parallel, Alternate Art, or Manga Rare.
- Non-foil matte: finishHint="non-foil" (patternSubtype="common"/"uncommon"/"rare"/"leader"/"promo").
- Standard foil: finishHint="foil" (patternSubtype="parallel"/"alt_art"/"rare"/"leader"); Rares can be foil depending on set/era, so inspect the actual sheen.
- Textured / embossed foil: finishHint="textured_foil" (SR, SEC, Alt Art Leaders, SP; patternSubtype="super_rare"/"secret_rare"/"alt_art"/"sp_textured").
- Raised gold-foil accents, stamped signature, or Manga background panels: patternSubtype="manga_rare", "gold_foil_stamp", or "sp_textured".
- Note a small star "★" above the rarity code as an Alternate Art / Parallel indicator (hasAltArtStar=true).
Do NOT rely solely on the catalog adapter's default tier-based finish; report the visible finish and textured surface.`
    ),
  },
  "star-wars-unlimited": {
    gameSlug: "star-wars-unlimited",
    displayName: "Star Wars: Unlimited",
    patterns: SWU_PATTERNS,
    aliases: {
      normal: "normal",
      standard: "normal",
      base: "normal",
      foil: "foil",
      hyperspace: "hyperspace",
      hyperspace_foil: "hyperspace_foil",
      showcase: "showcase",
      prestige: "prestige",
      prestige_foil: "prestige_foil",
      prestige_serialized: "prestige_serialized",
      carbonite: "prestige",
      carbonite_prestige: "prestige",
    },
    prompt: buildPrompt(
      "star-wars-unlimited",
      "Star Wars: Unlimited",
      `Read BOTH the frame treatment and the finish.
Frame treatments:
- standard: standard frame.
- hyperspace: extended full-bleed alternate art.
- showcase: special-frame alternate-art Leader.
- prestige: Carbonite Edition alternate-art/graphic frame.
Finish: non-foil vs foil (check actual surface sheen; do not treat glare as foil).
Set frameTreatment to "standard", "hyperspace", "showcase", or "prestige"; set finishHint to "non-foil" or "foil"; patternSubtype may be the combined normalized variant: "normal", "foil", "hyperspace", "hyperspace_foil", "showcase", "prestige", "prestige_foil", "prestige_serialized".
Check for serialization numbering (XXX/250) anywhere on the card or slab label: set isSerialized=true and record serialNumberText when visible. Route ambiguous glare-only finishes to status="uncertain".`
    ),
  },
  digimon: {
    gameSlug: "digimon",
    displayName: "Digimon Card Game",
    patterns: DIGIMON_PATTERNS,
    aliases: {
      common: "common",
      c: "common",
      uncommon: "uncommon",
      u: "uncommon",
      uc: "uncommon",
      rare: "rare",
      r: "rare",
      super_rare: "super_rare",
      sr: "super_rare",
      secret_rare: "secret_rare",
      sec: "secret_rare",
      promo: "promo",
      p: "promo",
      alternate_art: "alternate_art",
      alt_art: "alternate_art",
      alt: "alternate_art",
      special_rare: "special_rare",
      sp: "special_rare",
      gold_stamp_foil: "gold_stamp_foil",
      gold_stamp: "gold_stamp_foil",
      textured_foil: "textured_foil",
      textured: "textured_foil",
    },
    prompt: buildPrompt(
      "digimon",
      "Digimon Card Game",
      `Capture the printed rarity code in rarityMarker: "C", "U", "R", "SR", "SEC", "P", and note an Alternate Art indicator (hasAltArtStar=true when an alt-art/SP marker or ★ is visible).
- Matte non-foil: finishHint="non-foil" (patternSubtype="common"/"uncommon").
- Standard silver/rainbow foil: finishHint="foil" (Rares often have a gold/silver border or subtle foil; patternSubtype="rare").
- Textured / etched foil: finishHint="textured_foil" (SR, SEC, Alt Arts, SP/Chase cards; patternSubtype="super_rare"/"secret_rare"/"alternate_art"/"special_rare").
- Gold foil stamping / embossed accents: patternSubtype="gold_stamp_foil".
Route glare-only ambiguous finishes to status="uncertain".`
    ),
  },
  "flesh-and-blood": {
    gameSlug: "flesh-and-blood",
    displayName: "Flesh and Blood",
    patterns: FAB_PATTERNS,
    aliases: {
      nonfoil: "nonfoil",
      non_foil: "nonfoil",
      matte: "nonfoil",
      foil: "foil",
      rainbow_foil: "rainbow_foil",
      rainbow: "rainbow_foil",
      rf: "rainbow_foil",
      rainbowfoil: "rainbow_foil",
      cold_foil: "cold_foil",
      cold: "cold_foil",
      cf: "cold_foil",
      coldfoil: "cold_foil",
      gold_foil: "gold_foil",
      gold: "gold_foil",
      marvel: "marvel",
      marvel_rare: "marvel",
    },
    prompt: buildPrompt(
      "flesh-and-blood",
      "Flesh and Blood",
      `Separate Rainbow Foil (RF) from Cold Foil (CF) using chromatic behavior, NOT just border shine:
- Rainbow Foil (patternSubtype="rainbow_foil"): chromatic/spectrum color shift when tilted under light; usually localized in artwork/highlights. Set foilChromaticity="chromatic".
- Cold Foil (patternSubtype="cold_foil"): achromatic frosty/metallic silvery sheen WITHOUT rainbow spectrum shift; often highlights metal/equipment/border elements. Set foilChromaticity="achromatic_metallic".
- Marvel (patternSubtype="marvel"): purple triangle rarity indicator and showcase/alt-art cold foil treatment; set foilChromaticity="achromatic_metallic".
- Non-foil/matte: patternSubtype="nonfoil", foilChromaticity="none".
- Extended Art / Fabled / Legendary: report the rarity symbol/color in rarityMarker alongside the finish.
Set foilChromaticity to "chromatic", "achromatic_metallic", "none", or "uncertain" to guard against confusing RF and CF. If gloss/glare hides the chromatic behavior, use "uncertain" and status="uncertain".`
    ),
  },
  sports: {
    gameSlug: "sports",
    displayName: "Sports Cards",
    patterns: SPORTS_PATTERNS,
    aliases: {
      base: "base",
      paper: "base",
      matte: "base",
      nonfoil: "base",
      non_foil: "base",
      refractor: "refractor",
      prizm: "prizm",
      holo: "holo",
      chromeprizm: "prizm",
      patterned_parallel: "patterned_parallel",
      parallel: "patterned_parallel",
      insert: "insert",
      autograph: "autograph",
      auto: "autograph",
      relic: "relic",
      patch: "relic",
      cracked_ice: "cracked_ice",
      mojo: "mojo",
      wave: "wave",
      hyper: "hyper",
      shimmer: "shimmer",
      pulsar: "pulsar",
      laser: "laser",
      disco: "disco",
      camo: "camo",
    },
    prompt: buildPrompt(
      "sports",
      "Sports Cards",
      `Distinguish base paper/matte cards from Chrome/Prizm/Optic refractors, parallels, inserts, autos, and relics.
- base/nonfoil: flat matte paper or non-refractive glossy stock (patternSubtype="base", finishHint="non-foil").
- refractor/prizm/holo: smooth rainbow/silver metallic sheen across the card surface (patternSubtype="refractor", "prizm", or "holo"; finishHint="foil").
- patterned_parallel: cracked ice, mojo, wave, hyper, shimmer, pulsar, laser, disco, camo, etc. Record the exact pattern name in patternSubtype (e.g. "cracked_ice", "mojo", "wave") and use patternSubtype="patterned_parallel" only when the exact name is unreadable.
- Color parallels: record parallelColor separately from finish (silver, gold, red, blue, green, orange, black, sepia, pink).
- Serial numbering: hasSerialNumber=true and serialNumberText with the printed stamp (e.g. "25/99").
- Autograph: hasAutograph="on_card", "sticker", "facsimile", or "none" (use true when visible but placement is unclear).
- Relic/memorabilia: hasRelicMemorabilia=true when a jersey/patch/bat swatch window is visible.
Do not treat flat sleeve glare as a refractor. Preserve all extracted parallel/serial/auto/relic attributes even when no exact catalog parallel ID matches.`
    ),
  },
};

export function getExpandedGameFoilConfig(
  gameSlug: string | null | undefined
): GameFoilTaxonomyConfig | null {
  return isExpandedGameSlug(gameSlug) ? GAME_CONFIGS[gameSlug] : null;
}

export function getExpandedGameFoilPrompt(
  gameSlug: string | null | undefined
): string | null {
  return getExpandedGameFoilConfig(gameSlug)?.prompt ?? null;
}

export function getAllExpandedGameFoilPrompts(): string[] {
  return EXPANDED_GAME_SLUGS.map((slug) => GAME_CONFIGS[slug].prompt);
}

export function normalizeGameFoilPattern(
  gameSlug: string | null | undefined,
  value: unknown
): string | null {
  const token = normalizeToken(value);
  if (!token) return null;
  const config = getExpandedGameFoilConfig(gameSlug);
  if (!config) return token;
  const alias = config.aliases[token] ?? config.aliases[compactToken(token) ?? ""];
  if (alias) return alias;
  if (config.patterns[token]) return token;
  // Preserve granular pattern names for sports parallels and other new treatments.
  if (token === "uncertain" || token === "none") return token;
  return token;
}

function firstPatternFromCues(
  gameSlug: ExpandedGameSlug,
  cues: unknown
): string | null {
  const config = GAME_CONFIGS[gameSlug];
  const rawPatterns = [
    pickString(cues, ["patternSubtype", "pattern_subtype"]),
    pickString(cues, ["specialFoilPattern", "special_foil_pattern"]),
    pickString(cues, ["finishLabel", "finish_label"]),
  ].filter((v): v is string => Boolean(v));
  for (const raw of rawPatterns) {
    const normalized = normalizeGameFoilPattern(gameSlug, raw);
    if (!normalized) continue;
    if (config.patterns[normalized] || normalized === "uncertain") {
      return normalized;
    }
    // Try token-level aliases inside free text such as "gold cracked ice".
    const parts = raw.toLowerCase().split(/[^a-z0-9*]+/).filter(Boolean);
    for (const part of parts) {
      const partNorm = normalizeGameFoilPattern(gameSlug, part);
      if (partNorm && config.patterns[partNorm]) return partNorm;
    }
    // Sports exact pattern names are preserved.
    if (gameSlug === "sports") return normalized;
  }
  return null;
}

function getFinishHintToken(cues: unknown): string | null {
  return normalizeToken(
    pickRaw(cues, [
      "finishHint",
      "finish_hint",
      "finishLabel",
      "finish_label",
      "finish",
    ])
  );
}

function hasFoilFinishCue(cues: unknown): boolean {
  const hint = getFinishHintToken(cues) ?? "";
  if (
    /foil|holo|refractor|prizm|cold|rainbow|textured|etched|stamp|manga/.test(
      hint
    ) &&
    !/non_foil|nonfoil|normal|matte|base|none/.test(hint)
  ) {
    return true;
  }
  return (
    pickBoolean(cues, ["artworkFoil", "artwork_foil"]) === true ||
    pickBoolean(cues, ["bodyOrTextBoxFoil", "body_or_text_box_foil"]) === true ||
    pickBoolean(cues, ["fullCardFoil", "full_card_foil"]) === true ||
    pickBoolean(cues, ["texturedSurface", "textured_surface"]) === true ||
    pickBoolean(cues, ["hasRaisedTexture", "has_raised_texture"]) === true
  );
}

function hasNonFoilFinishCue(cues: unknown): boolean {
  const hint = getFinishHintToken(cues) ?? "";
  if (/non_foil|nonfoil|normal|matte|base/.test(hint)) return true;
  if (
    pickBoolean(cues, ["artworkFoil", "artwork_foil"]) === false &&
    pickBoolean(cues, ["bodyOrTextBoxFoil", "body_or_text_box_foil"]) === false &&
    pickBoolean(cues, ["fullCardFoil", "full_card_foil"]) === false
  ) {
    return true;
  }
  return false;
}

function hasTextureCue(cues: unknown, pattern?: string | null): boolean {
  const hint = getFinishHintToken(cues) ?? "";
  return (
    pickBoolean(cues, ["texturedSurface", "textured_surface"]) === true ||
    pickBoolean(cues, ["hasRaisedTexture", "has_raised_texture"]) === true ||
    /textured|etched|relief|embossed/.test(pattern ?? "") ||
    /textured|etched|relief|embossed/.test(hint)
  );
}

function hasGoldStampCue(cues: unknown, pattern?: string | null): boolean {
  const special = pickString(cues, [
    "specialFoilPattern",
    "special_foil_pattern",
  ]);
  const hint = getFinishHintToken(cues) ?? "";
  return (
    /gold.*stamp|stamp.*gold|gold_foil_stamp|gold_stamp_foil/.test(
      pattern ?? ""
    ) ||
    /gold.*stamp|stamp.*gold|gold foil stamp/i.test(special ?? "") ||
    /gold.*stamp|stamp.*gold/.test(hint)
  );
}

function parseSerialFromText(text: string | null): {
  hasSerialNumber: boolean;
  serialNumberText: string | null;
} {
  if (!text) return { hasSerialNumber: false, serialNumberText: null };
  const match = text.match(/\b\d{1,4}\s*\/\s*\d{1,4}\b/);
  if (!match) return { hasSerialNumber: false, serialNumberText: null };
  return {
    hasSerialNumber: true,
    serialNumberText: match[0].replace(/\s+/g, ""),
  };
}

function detectParallelColor(value: string | null): string | null {
  if (!value) return null;
  const color = value.match(
    /\b(silver|gold|red|blue|green|orange|black|sepia|pink|purple|bronze)\b/i
  );
  return color ? color[1].toLowerCase() : null;
}

function buildFlags(
  gameSlug: ExpandedGameSlug,
  cues: unknown,
  pattern: string | null,
  catalogCard: CatalogCardResult | null | undefined
): GameFoilFlags {
  const catalogRecord = asRecord(catalogCard?.metadata);
  const serialNumberRaw = pickString(cues, [
    "serialNumberText",
    "serial_number_text",
    "serialNumber",
    "serial_number",
  ]);
  const parsedSerial = parseSerialFromText(serialNumberRaw);
  const hasSerialCue = pickBoolean(cues, [
    "hasSerialNumber",
    "has_serial_number",
  ]);
  const hasSerialNumber =
    hasSerialCue ?? (parsedSerial.hasSerialNumber || Boolean(serialNumberRaw));
  const serialNumberText = serialNumberRaw ?? parsedSerial.serialNumberText;
  const serializedCue = pickBoolean(cues, [
    "isSerialized",
    "is_serialized",
  ]);
  const isSWPrestigeSerialized =
    gameSlug === "star-wars-unlimited" &&
    (pattern === "prestige" ||
      pattern === "prestige_foil" ||
      pattern === "prestige_serialized") &&
    (hasSerialNumber === true ||
      /\/\s*250\b/.test(serialNumberText ?? "") ||
      serializedCue === true);

  const rarityMarker =
    pickString(cues, [
      "rarityMarker",
      "rarity_marker",
      "raritySymbol",
      "rarity_symbol",
    ]) ?? null;
  const raritySymbolCue = pickString(cues, [
    "raritySymbol",
    "rarity_symbol",
  ]);

  const lorcanaSymbolByPattern: Record<string, string> = {
    common: "grey circle",
    uncommon: "white open book",
    rare: "bronze triangle",
    super_rare: "silver diamond",
    legendary: "gold pentagon",
    epic: "rainbow fan",
    enchanted: "rainbow hexagon",
    iconic: "rainbow octagon",
  };

  const lorcanaPattern = gameSlug === "lorcana" ? pattern : null;
  const lorcanaFoilOnly =
    lorcanaPattern === "epic" ||
    lorcanaPattern === "enchanted" ||
    lorcanaPattern === "iconic";

  const chanceFlag = (keys: string[]) => pickBoolean(cues, keys);

  const isOvernumberedCue = chanceFlag([
    "isOvernumbered",
    "is_overnumbered",
  ]);
  let inferredOvernumbered: boolean | null = null;
  if (gameSlug === "riftbound" || gameSlug === "lorcana") {
    const numText =
      pickString(cues, ["cardNumber", "card_number"]) ??
      catalogCard?.cardNumber ??
      "";
    const match = numText.match(/(\d+)\s*\*?\s*\/\s*(\d+)/);
    if (match) {
      const numerator = Number.parseInt(match[1], 10);
      const denominator = Number.parseInt(match[2], 10);
      if (Number.isFinite(numerator) && Number.isFinite(denominator)) {
        inferredOvernumbered = numerator > denominator;
      }
    }
    if (pattern === "overnumbered" || pattern === "signature_overnumbered") {
      inferredOvernumbered = true;
    }
    if (pattern === "alt_art") inferredOvernumbered = false;
    if (pattern === "enchanted" || pattern === "epic" || pattern === "iconic") {
      inferredOvernumbered = true;
    }
    if (lorcanaFoilOnly) inferredOvernumbered = true;
  }
  const isOvernumbered =
    isOvernumberedCue ?? (inferredOvernumbered === true ? true : inferredOvernumbered);

  const artistSignatureCue = chanceFlag([
    "hasArtistFoilSignature",
    "has_artist_foil_signature",
  ]);
  const hasArtistFoilSignature =
    artistSignatureCue ??
    (gameSlug === "riftbound" && pattern === "signature_overnumbered"
      ? true
      : gameSlug === "riftbound" && pattern
        ? false
        : null);

  const spotUvCue = chanceFlag(["hasSpotUvTexture", "has_spot_uv_texture"]);
  const hasSpotUvTexture =
    spotUvCue ??
    (gameSlug === "riftbound" &&
    (pattern === "overnumbered" || pattern === "signature_overnumbered")
      ? true
      : null);

  const borderlessCue = chanceFlag(["isBorderless", "is_borderless"]);
  const isBorderless =
    borderlessCue ??
    (lorcanaFoilOnly ? true : null);

  const hotStampCue = chanceFlag(["has3dHotStamp", "has_3d_hot_stamp"]);
  const has3dHotStamp =
    hotStampCue ?? (lorcanaPattern === "iconic" ? true : null);

  const altArtStarCue = chanceFlag(["hasAltArtStar", "has_alt_art_star"]);
  const hasAltArtStar =
    altArtStarCue ??
    ((gameSlug === "dragon-ball-super" ||
      gameSlug === "one-piece" ||
      gameSlug === "digimon") &&
    /alt_art|alternate_art/.test(pattern ?? "")
      ? true
      : null);

  const chromaticityCue = normalizeChromaticity(
    pickRaw(cues, [
      "foilChromaticity",
      "foil_chromaticity",
      "chromaticity",
    ])
  );
  let foilChromaticity: GameFoilChromaticity | null = chromaticityCue;
  if (gameSlug === "flesh-and-blood") {
    const hint = getFinishHintToken(cues) ?? "";
    if (!foilChromaticity) {
      if (pattern === "rainbow_foil" || /rainbow/.test(hint)) {
        foilChromaticity = "chromatic";
      } else if (
        pattern === "cold_foil" ||
        pattern === "marvel" ||
        /cold/.test(hint)
      ) {
        foilChromaticity = "achromatic_metallic";
      } else if (
        pattern === "nonfoil" ||
        /non_foil|nonfoil|matte/.test(hint)
      ) {
        foilChromaticity = "none";
      } else {
        foilChromaticity = "uncertain";
      }
    }
    // Guard against confusing RF and CF: explicit chromatic behavior wins
    // when the reported pattern is only a generic "foil".
    if (
      (pattern === null || pattern === "foil" || pattern === "uncertain") &&
      foilChromaticity === "chromatic"
    ) {
      // Resolution handles this; keep the flag for output.
    }
  }

  const parallelColorCue = pickString(cues, [
    "parallelColor",
    "parallel_color",
  ]);
  const specialPattern = pickString(cues, [
    "specialFoilPattern",
    "special_foil_pattern",
    "finishHint",
    "finish_hint",
  ]);
  const parallelColor =
    parallelColorCue ??
    detectParallelColor(specialPattern) ??
    detectParallelColor(pattern) ??
    (typeof catalogRecord.parallelColor === "string"
      ? catalogRecord.parallelColor
      : null) ??
    (typeof catalogRecord.parallel_color === "string"
      ? catalogRecord.parallel_color
      : null);

  const autographCue = pickStringOrBoolean(cues, [
    "hasAutograph",
    "has_autograph",
    "autographType",
    "autograph_type",
  ]);
  const hasAutograph =
    autographCue ??
    (pickBoolean(cues, ["isAutograph", "is_autograph"]) === true
      ? true
      : null);

  const relicCue = chanceFlag([
    "hasRelicMemorabilia",
    "has_relic_memorabilia",
    "hasRelic",
    "has_relic",
  ]);
  const hasRelicMemorabilia =
    relicCue ??
    (/relic|patch|jersey|memorabilia|\bbat\b/i.test(pattern ?? "") ||
    /relic|patch|jersey|memorabilia/i.test(specialPattern ?? "")
      ? true
      : null);

  const language =
    pickString(cues, ["language", "cardLanguage"]) ??
    catalogCard?.language ??
    null;

  let frameTreatment = pickString(cues, [
    "frameTreatment",
    "frame_treatment",
    "frame",
  ]);
  if (gameSlug === "star-wars-unlimited") {
    const token = normalizeToken(pattern);
    if (!frameTreatment) {
      if (token?.startsWith("hyperspace")) frameTreatment = "hyperspace";
      else if (token?.startsWith("showcase")) frameTreatment = "showcase";
      else if (token?.startsWith("prestige") || token?.includes("carbonite")) {
        frameTreatment = "prestige";
      } else if (token === "normal" || token === "foil") {
        frameTreatment = "standard";
      }
    }
    frameTreatment = frameTreatment ? normalizeToken(frameTreatment) : null;
    if (frameTreatment === "standard") frameTreatment = "standard";
  }

  const raritySymbol =
    raritySymbolCue ??
    (gameSlug === "lorcana"
      ? (lorcanaPattern ? lorcanaSymbolByPattern[lorcanaPattern] : null) ??
        rarityMarker
      : null);

  const inferredRarityMarker =
    rarityMarker ??
    (gameSlug === "lorcana" && lorcanaPattern
      ? lorcanaPattern.replace(/_/g, " ")
      : null) ??
    (gameSlug === "star-wars-unlimited" ? frameTreatment : null) ??
    null;

  return {
    has_swirl: chanceFlag(["hasSwirl", "has_swirl"]),
    has_artist_foil_signature: hasArtistFoilSignature,
    is_overnumbered: isOvernumbered,
    has_spot_uv_texture: hasSpotUvTexture,
    is_borderless: isBorderless,
    has_3d_hot_stamp: has3dHotStamp,
    rarity_symbol: raritySymbol,
    rarity_marker: inferredRarityMarker,
    has_alt_art_star: hasAltArtStar,
    foil_chromaticity: foilChromaticity,
    parallel_color: parallelColor,
    has_serial_number: hasSerialNumber,
    serial_number_text: serialNumberText,
    has_autograph: hasAutograph,
    has_relic_memorabilia: hasRelicMemorabilia,
    language,
    frame_treatment: frameTreatment,
    is_serialized: serializedCue ?? (isSWPrestigeSerialized ? true : hasSerialNumber === true ? true : null),
    has_raised_texture: chanceFlag(["hasRaisedTexture", "has_raised_texture"]),
  };
}

function resolutionFromPatternRule(
  gameSlug: ExpandedGameSlug,
  pattern: string,
  cues: unknown,
  flags: GameFoilFlags,
  catalogCard: CatalogCardResult | null | undefined,
  config: GameFoilTaxonomyConfig
): Pick<
  GameFoilResolution,
  "finishType" | "catalogLabel" | "confidence" | "evidence" | "reviewReason" | "uncertain"
> {
  const sportsExactPattern =
    gameSlug === "sports" &&
    !config.patterns[pattern] &&
    pattern !== "uncertain" &&
    pattern !== "none";
  const rule =
    config.patterns[pattern] ??
    (sportsExactPattern
      ? { finishType: "special_pattern_foil" as GameFoilFinishType, label: "patterned_parallel" }
      : null);
  if (!rule) {
    return {
      finishType: "unknown",
      catalogLabel: null,
      confidence: 0.4,
      evidence: [],
      reviewReason: null,
      uncertain: false,
    };
  }

  let finishType: GameFoilFinishType = rule.finishType;
  let catalogLabel: string | null = rule.label;
  let confidence = 0.88;
  const evidence: string[] = [];
  let reviewReason: string | null = null;
  let uncertain = false;
  const textured = hasTextureCue(cues, pattern);
  const foilCue = hasFoilFinishCue(cues);
  const nonFoilCue = hasNonFoilFinishCue(cues);
  const finishHint = getFinishHintToken(cues) ?? "";

  if (gameSlug === "yugioh") {
    if (
      pattern === "secret_rare" ||
      pattern === "prismatic_secret_rare" ||
      pattern === "starlight_rare" ||
      pattern === "quarter_century_secret_rare"
    ) {
      finishType = "special_pattern_foil";
      catalogLabel = "foil";
    } else if (pattern === "ultimate_rare" || pattern === "collectors_rare") {
      finishType = "textured_foil";
      catalogLabel = "etched";
    } else if (pattern === "ghost_rare") {
      finishType = "holo";
      catalogLabel = "foil";
    } else if (pattern === "common") {
      finishType = "non_holo";
      catalogLabel = "nonfoil";
    } else {
      finishType = "holo";
      catalogLabel = "foil";
    }
  } else if (gameSlug === "riftbound") {
    const numberText =
      pickString(cues, ["cardNumber", "card_number"]) ??
      catalogCard?.cardNumber ??
      "";
    const signatureMatch = /(\d+)\s*\*\s*\/\s*(\d+)/.exec(numberText);
    const overMatch = /(\d+)\s*\/\s*(\d+)/.exec(numberText);
    const letterAltMatch = /\b\d+[a-z]\s*\//i.test(numberText);
    const signatureCue =
      pickBoolean(cues, [
        "hasArtistFoilSignature",
        "has_artist_foil_signature",
      ]) === true;
    if (pattern === "alt_art" || pattern === "common" || pattern === "uncommon" || pattern === "rare" || pattern === "epic") {
      // Rarity tier does not force non-foil: the booster foil slot can contain any of these.
      if (foilCue) {
        finishType = "holo";
        catalogLabel = "foil";
      } else {
        finishType = "non_holo";
        catalogLabel = "nonfoil";
      }
      confidence = 0.86;
    } else if (pattern === "ultimate_rare") {
      finishType = "textured_foil";
      catalogLabel = "etched";
    } else {
      finishType = "special_pattern_foil";
      catalogLabel = "foil";
    }
    if (signatureMatch || letterAltMatch || overMatch) {
      // Keep the normalized pattern synchronized with the collector number.
      if (signatureMatch || signatureCue) {
        flags.is_overnumbered = true;
        flags.has_artist_foil_signature = true;
        flags.has_spot_uv_texture = flags.has_spot_uv_texture ?? true;
        if (pattern !== "signature_overnumbered") {
          catalogLabel = "foil";
        }
      } else if (letterAltMatch && pattern !== "overnumbered" && pattern !== "signature_overnumbered") {
        flags.is_overnumbered = false;
      } else if (overMatch) {
        const n = Number.parseInt(overMatch[1], 10);
        const d = Number.parseInt(overMatch[2], 10);
        if (Number.isFinite(n) && Number.isFinite(d) && n > d) {
          flags.is_overnumbered = true;
          flags.has_spot_uv_texture = flags.has_spot_uv_texture ?? true;
        }
      }
    }
    if (
      pickBoolean(cues, ["hasSpotUvTexture", "has_spot_uv_texture"]) === true
    ) {
      flags.has_spot_uv_texture = true;
    }
    if (signatureCue) flags.has_artist_foil_signature = true;
    evidence.push(
      `Riftbound ${pattern} rarity/finish cues detected (foil sheen alone does not imply rarity)`
    );
  } else if (gameSlug === "lorcana") {
    const isFoilOnly =
      pattern === "epic" || pattern === "enchanted" || pattern === "iconic";
    if (isFoilOnly) {
      finishType =
        pattern === "epic"
          ? "full_foil"
          : pattern === "enchanted"
            ? "full_foil"
            : "special_pattern_foil";
      catalogLabel = "foil";
      flags.is_borderless = flags.is_borderless ?? true;
      if (pattern === "iconic") flags.has_3d_hot_stamp = flags.has_3d_hot_stamp ?? true;
      confidence = 0.9;
    } else if (pattern === "promo") {
      finishType = "holo";
      catalogLabel = "foil";
    } else if (foilCue || /foil|cold/.test(finishHint)) {
      finishType = "holo";
      catalogLabel = "foil";
      confidence = 0.86;
    } else if (nonFoilCue || finishHint.includes("non_foil") || finishHint.includes("nonfoil")) {
      finishType = "non_holo";
      catalogLabel = "nonfoil";
      confidence = 0.86;
    } else {
      // Rarity symbol alone does not tell regular common through legendary foil states.
      finishType = "unknown";
      catalogLabel = null;
      confidence = 0.35;
      uncertain = true;
      reviewReason = "Lorcana rarity symbol alone does not confirm foil; confirm physical finish.";
    }
    if (!flags.rarity_symbol) {
      const symbols: Record<string, string> = {
        common: "grey circle",
        uncommon: "white open book",
        rare: "bronze triangle",
        super_rare: "silver diamond",
        legendary: "gold pentagon",
        epic: "rainbow fan",
        enchanted: "rainbow hexagon",
        iconic: "rainbow octagon",
      };
      flags.rarity_symbol = symbols[pattern] ?? flags.rarity_marker;
    }
    evidence.push(`Lorcana ${pattern} rarity symbol and finish cues detected`);
  } else if (gameSlug === "naruto") {
    if (pattern === "matte" || pattern === "common" || pattern === "uncommon") {
      finishType = "non_holo";
      catalogLabel = "nonfoil";
    } else if (pattern === "gold_foil_stamp" || pattern === "rainbow_foil") {
      finishType = "special_pattern_foil";
      catalogLabel = pattern;
    } else if (pattern === "etched_textured" || pattern === "super_rare") {
      finishType = "textured_foil";
      catalogLabel = "etched";
    } else if (pattern === "rare") {
      finishType = "holo";
      catalogLabel = "foil";
    } else {
      finishType = textured ? "textured_foil" : "holo";
      catalogLabel = textured ? "etched" : "foil";
    }
  } else if (gameSlug === "dragon-ball-super") {
    if (pattern === "common" || pattern === "uncommon") {
      finishType = "non_holo";
      catalogLabel = "nonfoil";
    } else if (pattern === "rare" || pattern === "leader" || pattern === "starter_rare" || pattern === "promo" || pattern === "alt_art") {
      finishType = foilCue || pattern !== "rare" ? "holo" : "holo";
      catalogLabel = "foil";
    } else if (pattern === "gold_stamp_foil" || hasGoldStampCue(cues, pattern)) {
      finishType = "textured_foil";
      catalogLabel = "gold_stamp_foil";
    } else if (pattern === "etched_foil") {
      finishType = "textured_foil";
      catalogLabel = "etched_foil";
    } else {
      // SR, SPR, SCR, GDR: textured/etched foil tiers.
      finishType = "textured_foil";
      catalogLabel = textured
        ? "textured_foil"
        : pattern === "secret_rare" || pattern === "god_rare"
          ? "etched_foil"
          : pattern === "special_rare"
            ? "gold_stamp_foil"
            : "textured_foil";
    }
    if (
      pickBoolean(cues, ["hasAltArtStar", "has_alt_art_star"]) === true ||
      /\*/.test(pickString(cues, ["rarityMarker", "rarity_marker"]) ?? "")
    ) {
      flags.has_alt_art_star = true;
    }
  } else if (gameSlug === "one-piece") {
    if (pattern === "common" || pattern === "uncommon" || pattern === "rare" || pattern === "promo" || pattern === "leader") {
      if (pattern === "rare" || pattern === "leader") {
        if (textured) {
          finishType = "textured_foil";
          catalogLabel = "textured_foil";
        } else if (foilCue) {
          finishType = pattern === "leader" ? "full_foil" : "holo";
          catalogLabel = "foil";
        } else {
          finishType = "non_holo";
          catalogLabel = "nonfoil";
        }
      } else {
        finishType = "non_holo";
        catalogLabel = "nonfoil";
      }
    } else if (pattern === "manga_rare") {
      finishType = "special_pattern_foil";
      catalogLabel = "manga_rare";
    } else if (pattern === "gold_foil_stamp" || hasGoldStampCue(cues, pattern)) {
      finishType = "special_pattern_foil";
      catalogLabel = "gold_foil_stamp";
    } else if (pattern === "sp_textured") {
      finishType = "textured_foil";
      catalogLabel = "sp_textured";
    } else if (pattern === "parallel" || pattern === "alt_art") {
      if (textured) {
        finishType = "textured_foil";
        catalogLabel = "textured_foil";
      } else {
        finishType = "holo";
        catalogLabel = "foil";
      }
    } else if (pattern === "super_rare" || pattern === "secret_rare" || pattern === "treasure_rare" || pattern === "special_rare") {
      finishType = "textured_foil";
      catalogLabel = textured || pattern === "special_rare" ? "textured_foil" : "textured_foil";
      if (pattern === "special_rare") {
        flags.has_spot_uv_texture = flags.has_spot_uv_texture ?? null;
      }
    } else if (pattern === "textured_foil") {
      finishType = "textured_foil";
      catalogLabel = "textured_foil";
    }
    if (
      pickBoolean(cues, ["hasAltArtStar", "has_alt_art_star"]) === true
    ) {
      flags.has_alt_art_star = true;
    }
  } else if (gameSlug === "star-wars-unlimited") {
    const tokenPattern = pattern;
    const isFoil =
      /foil/.test(tokenPattern) || /foil|holo/.test(finishHint) || foilCue;
    const baseToken = tokenPattern.replace(/_foil$/, "").replace(/_serialized$/, "");
    const serialized =
      flags.is_serialized === true ||
      /serialized/.test(tokenPattern) ||
      /\/\s*250\b/.test(flags.serial_number_text ?? "");
    if (baseToken === "prestige") {
      if (serialized) {
        finishType = "full_foil";
        catalogLabel = "prestige_serialized";
        flags.is_serialized = true;
        flags.frame_treatment = "prestige";
      } else if (isFoil) {
        finishType = "full_foil";
        catalogLabel = "prestige_foil";
        flags.frame_treatment = "prestige";
      } else {
        finishType = "non_holo";
        catalogLabel = "prestige";
        flags.frame_treatment = "prestige";
      }
    } else if (baseToken === "hyperspace") {
      finishType = isFoil ? "holo" : "non_holo";
      catalogLabel = isFoil ? "hyperspace_foil" : "hyperspace";
      flags.frame_treatment = "hyperspace";
    } else if (baseToken === "showcase") {
      finishType = "full_foil";
      catalogLabel = "showcase";
      flags.frame_treatment = "showcase";
    } else {
      finishType = isFoil ? "holo" : "non_holo";
      catalogLabel = isFoil ? "foil" : "normal";
      flags.frame_treatment = "standard";
    }
    confidence = 0.9;
    evidence.push(`Star Wars: Unlimited ${catalogLabel} frame/finish cues detected`);
  } else if (gameSlug === "digimon") {
    if (pattern === "common" || pattern === "uncommon") {
      finishType = "non_holo";
      catalogLabel = "nonfoil";
    } else if (pattern === "rare" || pattern === "promo") {
      finishType = "holo";
      catalogLabel = "foil";
    } else if (pattern === "gold_stamp_foil" || hasGoldStampCue(cues, pattern)) {
      finishType = "textured_foil";
      catalogLabel = "gold_stamp_foil";
    } else if (pattern === "super_rare" || pattern === "secret_rare" || pattern === "alternate_art" || pattern === "special_rare" || pattern === "textured_foil") {
      finishType = "textured_foil";
      catalogLabel = "textured_foil";
    } else if (textured) {
      finishType = "textured_foil";
      catalogLabel = "textured_foil";
    }
    if (
      pickBoolean(cues, ["hasAltArtStar", "has_alt_art_star"]) === true ||
      pattern === "alternate_art"
    ) {
      flags.has_alt_art_star = flags.has_alt_art_star ?? true;
    }
  } else if (gameSlug === "flesh-and-blood") {
    const chromaticity = flags.foil_chromaticity;
    if (
      (pattern === "foil" || !pattern) &&
      chromaticity === "chromatic"
    ) {
      finishType = "holo";
      catalogLabel = "rainbow_foil";
    } else if (
      (pattern === "foil" || !pattern) &&
      chromaticity === "achromatic_metallic"
    ) {
      finishType = "full_foil";
      catalogLabel = "cold_foil";
    } else if (pattern === "rainbow_foil") {
      finishType = "holo";
      catalogLabel = "rainbow_foil";
      flags.foil_chromaticity = flags.foil_chromaticity ?? "chromatic";
    } else if (pattern === "cold_foil") {
      finishType = "full_foil";
      catalogLabel = "cold_foil";
      flags.foil_chromaticity = flags.foil_chromaticity ?? "achromatic_metallic";
    } else if (pattern === "marvel") {
      finishType = "special_pattern_foil";
      catalogLabel = "marvel";
      flags.foil_chromaticity = flags.foil_chromaticity ?? "achromatic_metallic";
    } else if (pattern === "gold_foil") {
      finishType = "full_foil";
      catalogLabel = "gold_foil";
    } else if (pattern === "nonfoil") {
      finishType = "non_holo";
      catalogLabel = "nonfoil";
      flags.foil_chromaticity = flags.foil_chromaticity ?? "none";
    }
    if (flags.foil_chromaticity === "uncertain" || flags.foil_chromaticity === null) {
      // If the finish itself is matte/nonfoil, chromaticity none is safe.
      if (finishType === "non_holo") flags.foil_chromaticity = "none";
    }
    if (
      finishType !== "non_holo" &&
      flags.foil_chromaticity === "uncertain"
    ) {
      uncertain = true;
      catalogLabel = null;
      confidence = 0.35;
      reviewReason = "Foil chromatic behavior is uncertain; cannot separate Rainbow Foil from Cold Foil.";
    }
  } else if (gameSlug === "sports") {
    const normalizedPattern = pattern;
    const isPatterned =
      normalizedPattern !== "base" &&
      normalizedPattern !== "refractor" &&
      normalizedPattern !== "prizm" &&
      normalizedPattern !== "holo" &&
      normalizedPattern !== "insert" &&
      normalizedPattern !== "autograph" &&
      normalizedPattern !== "relic";
    if (normalizedPattern === "base") {
      finishType = "non_holo";
      catalogLabel = "nonfoil";
    } else if (normalizedPattern === "refractor" || normalizedPattern === "prizm" || normalizedPattern === "holo") {
      finishType = "holo";
      catalogLabel = "refractor";
    } else if (normalizedPattern === "insert") {
      finishType = "special_pattern_foil";
      catalogLabel = "insert";
    } else if (normalizedPattern === "autograph") {
      finishType = "holo";
      catalogLabel = "autograph";
    } else if (normalizedPattern === "relic") {
      finishType = "holo";
      catalogLabel = "relic";
    } else if (isPatterned) {
      finishType = "special_pattern_foil";
      catalogLabel = "patterned_parallel";
    }
    const exactCatalogMatch =
      asRecord(catalogCard?.metadata).exactCatalogId === true ||
      asRecord(catalogCard?.metadata).exactParallelId === true ||
      Boolean(
        typeof asRecord(catalogCard?.metadata).parallelName === "string" &&
          asRecord(catalogCard?.metadata).parallelName === normalizedPattern
      );
    const hasAttributes =
      flags.parallel_color !== null ||
      flags.has_serial_number === true ||
      flags.has_autograph !== null ||
      flags.has_relic_memorabilia === true ||
      isPatterned;
    if (hasAttributes && !exactCatalogMatch) {
      uncertain = true;
      confidence = 0.45;
      reviewReason =
        "No exact sports parallel ID matched; confirm variant from the extracted parallel, serial, autograph, and relic details.";
    }
  }

  if (uncertain && !evidence.length) {
    evidence.push(`${config.displayName} finish cues routed to review`);
  }
  if (!uncertain && evidence.length === 0) {
    evidence.push(
      `${config.displayName} ${pattern.replace(/_/g, " ")} pattern/finish cues detected`
    );
  }
  return {
    finishType,
    catalogLabel,
    confidence,
    evidence,
    reviewReason,
    uncertain,
  };
}

export function resolveExpandedGameFoil(input: {
  gameSlug: string | null | undefined;
  cues?: unknown;
  catalogCard?: CatalogCardResult | null;
}): GameFoilResolution | null {
  const gameSlug = input.gameSlug;
  if (!isExpandedGameSlug(gameSlug)) return null;
  const config = GAME_CONFIGS[gameSlug];
  const cues = input.cues ?? {};
  const statusToken = normalizeToken(
    pickRaw(cues, [
      "classificationStatus",
      "classification_status",
      "status",
    ])
  );

  let pattern = firstPatternFromCues(gameSlug, cues);

  // Game-specific pattern inference from structured cues.
  const finishHint = getFinishHintToken(cues) ?? "";
  if (gameSlug === "riftbound") {
    const numberText =
      pickString(cues, ["cardNumber", "card_number"]) ??
      input.catalogCard?.cardNumber ??
      "";
    const signature = /(\d+)\s*\*\s*\/\s*(\d+)/.test(numberText);
    const alt = /\b\d+[a-z]\s*\//i.test(numberText);
    const over = /(\d+)\s*\/\s*(\d+)/.test(numberText);
    if (
      signature ||
      pickBoolean(cues, [
        "hasArtistFoilSignature",
        "has_artist_foil_signature",
      ]) === true
    ) {
      pattern = "signature_overnumbered";
    } else if (
      alt &&
      (!pattern || pattern === "common" || pattern === "uncommon" || pattern === "rare" || pattern === "epic")
    ) {
      pattern = "alt_art";
    } else if (
      over &&
      (!pattern || pattern === "common" || pattern === "uncommon" || pattern === "rare" || pattern === "epic")
    ) {
      const match = numberText.match(/(\d+)\s*\/\s*(\d+)/);
      if (match && Number(match[1]) > Number(match[2])) pattern = "overnumbered";
    }
  } else if (gameSlug === "flesh-and-blood") {
    const chromaticity = normalizeChromaticity(
      pickRaw(cues, ["foilChromaticity", "foil_chromaticity", "chromaticity"])
    );
    if (chromaticity === "chromatic" && (!pattern || pattern === "foil")) {
      pattern = "rainbow_foil";
    } else if (
      chromaticity === "achromatic_metallic" &&
      (!pattern || pattern === "foil" || pattern === "marvel")
    ) {
      if (!pattern || pattern === "foil") pattern = "cold_foil";
    } else if (chromaticity === "none" && (!pattern || pattern === "foil")) {
      pattern = "nonfoil";
    }
  } else if (gameSlug === "star-wars-unlimited") {
    const frameRaw = normalizeToken(
      pickRaw(cues, ["frameTreatment", "frame_treatment", "frame"])
    );
    const basePattern = pattern ? pattern.replace(/_(foil|serialized)$/, "") : null;
    let base = basePattern;
    if (
      frameRaw === "hyperspace" ||
      frameRaw === "showcase" ||
      frameRaw === "prestige" ||
      frameRaw === "carbonite" ||
      frameRaw === "standard" ||
      frameRaw === "normal"
    ) {
      base =
        frameRaw === "hyperspace"
          ? "hyperspace"
          : frameRaw === "showcase"
            ? "showcase"
            : frameRaw === "prestige" || frameRaw === "carbonite"
              ? "prestige"
              : base ?? "normal";
    }
    if (!base) base = "normal";
    const foil =
      /foil/.test(pattern ?? "") ||
      /foil|holo/.test(finishHint) ||
      pickBoolean(cues, ["fullCardFoil", "full_card_foil"]) === true ||
      pickBoolean(cues, ["artworkFoil", "artwork_foil"]) === true;
    const serialText =
      pickString(cues, ["serialNumberText", "serial_number_text"]) ?? "";
    const serialized =
      /serial/i.test(pattern ?? "") ||
      pickBoolean(cues, ["isSerialized", "is_serialized"]) === true ||
      /\/\s*250\b/.test(serialText) ||
      (base === "prestige" &&
        pickBoolean(cues, ["hasSerialNumber", "has_serial_number"]) === true);
    if (base === "prestige") {
      pattern = serialized
        ? "prestige_serialized"
        : foil
          ? "prestige_foil"
          : "prestige";
    } else if (base === "hyperspace") {
      pattern = foil ? "hyperspace_foil" : "hyperspace";
    } else if (base === "showcase") {
      pattern = "showcase";
    } else {
      pattern = foil ? "foil" : "normal";
    }
  } else if (gameSlug === "sports") {
    if (!pattern) {
      const special = pickString(cues, [
        "specialFoilPattern",
        "special_foil_pattern",
      ]);
      const specialToken = normalizeGameFoilPattern("sports", special);
      if (
        specialToken &&
        !["base", "nonfoil", "matte"].includes(specialToken)
      ) {
        pattern = specialToken;
      }
    }
    if (!pattern) {
      const hasMetadata =
        pickString(cues, ["parallelColor", "parallel_color"]) !== null ||
        pickString(cues, ["serialNumberText", "serial_number_text"]) !== null ||
        pickBoolean(cues, ["hasSerialNumber", "has_serial_number"]) === true ||
        pickBoolean(cues, ["hasRelicMemorabilia", "has_relic_memorabilia"]) === true ||
        pickRaw(cues, ["hasAutograph", "has_autograph"]) !== null;
      if (hasMetadata) pattern = "patterned_parallel";
      else if (hasNonFoilFinishCue(cues)) pattern = "base";
      else if (hasFoilFinishCue(cues)) pattern = "refractor";
    } else if (
      pattern !== "base" &&
      pattern !== "refractor" &&
      pattern !== "prizm" &&
      pattern !== "holo" &&
      pattern !== "insert" &&
      pattern !== "autograph" &&
      pattern !== "relic" &&
      pattern !== "patterned_parallel"
    ) {
      // Exact pattern name such as cracked_ice/mojo/wave is preserved in
      // pattern_subtype and normalized to patterned_parallel finish family.
    }
  } else if (
    gameSlug === "dragon-ball-super" &&
    /alt_art/.test(pattern ?? "")
  ) {
    // Keep rarity code if also present in rarityMarker; alt_art is a flag too.
  }

  if (statusToken === "uncertain" && !pattern) {
    const flags = buildFlags(gameSlug, cues, null, input.catalogCard);
    return {
      matched: true,
      finishType: "unknown",
      catalogLabel: null,
      patternSubtype: null,
      rarityMarker: flags.rarity_marker,
      confidence: 0.3,
      evidence: [
        `${config.displayName} finish classification is uncertain or hidden by glare`,
      ],
      reviewReason: "Foil/finish is uncertain or hidden by glare; confirm physical finish.",
      uncertain: true,
      flags,
    };
  }

  if (pattern === "uncertain") {
    const flags = buildFlags(gameSlug, cues, pattern, input.catalogCard);
    return {
      matched: true,
      finishType: "unknown",
      catalogLabel: null,
      patternSubtype: "uncertain",
      rarityMarker: flags.rarity_marker,
      confidence: 0.3,
      evidence: [
        `${config.displayName} finish classification is uncertain or hidden by glare`,
      ],
      reviewReason: "Foil/finish is uncertain or hidden by glare; confirm physical finish.",
      uncertain: true,
      flags,
    };
  }

  if (!pattern && gameSlug === "naruto") {
    const flags = buildFlags(gameSlug, cues, null, input.catalogCard);
    let finishType: GameFoilFinishType = "unknown";
    if (/non_foil|nonfoil|matte/.test(finishHint)) finishType = "non_holo";
    else if (/foil|holo|stamp|textured|etched/.test(finishHint)) {
      finishType = /textured|etched|stamp/.test(finishHint)
        ? "textured_foil"
        : "holo";
    }
    return {
      matched: true,
      finishType,
      catalogLabel: null,
      patternSubtype: null,
      rarityMarker: flags.rarity_marker,
      confidence: 0.4,
      evidence: [
        "Naruto rarity/finish metadata captured; auto-catalog adapter is not configured",
      ],
      reviewReason: "unconfigured_adapter",
      uncertain: true,
      flags,
    };
  }

  if (!pattern) {
    // Verbatim finish hint fallback for verified outcomes; otherwise let the
    // existing generic classifier handle finishHint/CV paths.
    const statusVerified = statusToken === "verified" || statusToken === null;
    if (
      !statusVerified ||
      (!hasFoilFinishCue(cues) && !hasNonFoilFinishCue(cues))
    ) {
      return null;
    }
    let finishType: GameFoilFinishType = "unknown";
    let label: string | null = null;
    if (/textured|etched/.test(finishHint)) {
      finishType = "textured_foil";
      label =
        gameSlug === "star-wars-unlimited" ? "foil" : "textured_foil";
    } else if (/gold.*stamp|stamp.*gold/.test(finishHint)) {
      finishType = "textured_foil";
      label = "gold_stamp_foil";
    } else if (/foil|holo|refractor|prizm|cold|rainbow/.test(finishHint)) {
      finishType = "holo";
      label = "foil";
    } else if (/non_foil|nonfoil|normal|matte|base/.test(finishHint)) {
      finishType = "non_holo";
      label = "nonfoil";
    }
    if (finishType === "unknown" || !label) return null;
    const flags = buildFlags(gameSlug, cues, null, input.catalogCard);
    return {
      matched: true,
      finishType,
      catalogLabel: label,
      patternSubtype: null,
      rarityMarker: flags.rarity_marker,
      confidence: 0.86,
      evidence: [`${config.displayName} verified finish cue: ${finishHint}`],
      reviewReason: null,
      uncertain: false,
      flags,
    };
  }

  const flags = buildFlags(gameSlug, cues, pattern, input.catalogCard);
  const resolved = resolutionFromPatternRule(
    gameSlug,
    pattern,
    cues,
    flags,
    input.catalogCard,
    config
  );
  if (resolved.finishType === "unknown" && !resolved.uncertain) return null;

  if (gameSlug === "naruto") {
    return {
      matched: true,
      finishType: resolved.finishType,
      catalogLabel: null,
      patternSubtype: pattern,
      rarityMarker: flags.rarity_marker,
      confidence: 0.45,
      evidence: [...resolved.evidence],
      reviewReason: "unconfigured_adapter",
      uncertain: true,
      flags,
    };
  }

  const statusUncertain = statusToken === "uncertain";
  const uncertain = resolved.uncertain || statusUncertain;
  return {
    matched: true,
    finishType: resolved.finishType,
    catalogLabel: uncertain ? resolved.catalogLabel : resolved.catalogLabel,
    patternSubtype: pattern,
    rarityMarker: flags.rarity_marker,
    confidence: statusUncertain ? 0.3 : resolved.confidence,
    evidence: statusUncertain
      ? [...resolved.evidence, "Vision marked finish classification uncertain"]
      : [...resolved.evidence],
    reviewReason: statusUncertain
      ? resolved.reviewReason ??
        "Foil/finish is uncertain or hidden by glare; confirm physical finish."
      : resolved.reviewReason,
    uncertain,
    flags,
  };
}
