import type { CatalogCardResult } from "@/lib/scanning/types";
import {
  areRaritiesCompatible as baseAreRaritiesCompatible,
  normalizeRaritySymbol,
} from "@/lib/scanning/symbol-catalog";

/**
 * Multi-Game Recognition Profiles & Rules.
 *
 * Provides reusable, game-specific adapters for:
 * - Pokémon (existing improvements preserved)
 * - Yu-Gi-Oh! (YGOPRODeck)
 * - Magic: The Gathering (Scryfall)
 * - Disney Lorcana (Lorcast)
 * - Riftbound (OpenRift)
 * - One Piece (OPTCG)
 *
 * Strictly separates card identity, set, collector number, rarity, finish,
 * printing/treatment, edition, and language. Never invents missing catalog data.
 */

export type SupportedRuleGame =
  | "pokemon"
  | "mtg"
  | "yugioh"
  | "riftbound"
  | "lorcana"
  | "one-piece";

export interface SeparatedCardAttributes {
  catalogId: string;
  rarity: string | null;
  finish: string | null;
  printing: string | null;
  edition: string | null;
  language: string;
}

export interface GameRecognitionProfile {
  gameSlug: SupportedRuleGame;
  displayName: string;
  catalogProvider: string;
  /** Dedicated extraction instructions sent to Gemini ONLY when this game is active */
  visionGuidance: string;
  /** Documented canonical rarities supported by this game */
  documentedRarities: readonly string[];
  /** Premium/expensive rarities or treatments that require verified set + evidence before auto-accept */
  premiumRarities: readonly string[];
  /** Printing/treatment tags that must NEVER be confused with base rarity */
  specialTreatments: readonly string[];
  /** Whether multiple rarities frequently share identical printed set/collector codes */
  allowsMultiRarityPerCode: boolean;
  /** Whether multiple distinct artworks/parallels share identical printed card codes */
  allowsMultiPrintingPerCode: boolean;
  /** Whether reverse-holo (foil outside illustration) is a native finish for this game */
  supportsReverseHolo: boolean;
  /** Whether etched/textured foil finishes exist for this game */
  supportsTexturedOrEtchedFoil: boolean;
}

export const GAME_RECOGNITION_PROFILES: Record<
  SupportedRuleGame,
  GameRecognitionProfile
> = {
  pokemon: {
    gameSlug: "pokemon",
    displayName: "Pokémon",
    catalogProvider: "tcgdex",
    visionGuidance: [
      "Pokémon-Specific Extraction Rules:",
      "- setCode & setSymbolDescription: Read bottom-left 3-letter code box (e.g. SVI, PAL, OBF, MEW, PAR, TEF, TWM, SCR, SSP, PRE, JTG, DRI, MEG, PFL, ASC) into setCode, OR describe the visible expansion icon in setSymbolDescription.",
      "- cardNumber: Read exact printed numerator/denominator (e.g. 062/193, 215/203, TG05/TG30, SV049/SV122) or promo code (SWSH039, SVP 085).",
      "- raritySymbol: Report exact visible symbol shape, count, fill, and color ('black circle', 'black diamond', 'black star', 'two black stars', 'pink star', 'one solid gold star', 'two silver stars', 'two solid gold stars', 'three solid gold stars', 'one hollow gold star', 'two hollow gold stars', 'black star promo') or JP code (C, U, R, RR, ACE, AR, SR, SAR, UR, S, SSR, PROMO).",
      "- foilRegions: Distinguish artwork-only Holo (artworkFoil=true) from Reverse Holo (bodyOrTextBoxFoil=true outside illustration) and Full/Textured/Special Pattern foil (Poké Ball, Master Ball, Cosmos).",
      "- editionHint: Only set '1st_edition' or 'shadowless' if literally stamped/visible.",
    ].join("\n"),
    documentedRarities: [
      "common",
      "uncommon",
      "rare",
      "double_rare",
      "ultra_rare",
      "illustration_rare",
      "special_illustration_rare",
      "hyper_rare",
      "ace_spec_rare",
      "shiny_rare",
      "shiny_ultra_rare",
      "secret_rare",
      "promo",
    ],
    premiumRarities: [
      "special_illustration_rare",
      "hyper_rare",
      "secret_rare",
      "shiny_ultra_rare",
    ],
    specialTreatments: ["alt_art", "full_art", "promo", "staff", "prerelease"],
    allowsMultiRarityPerCode: false,
    allowsMultiPrintingPerCode: false,
    supportsReverseHolo: true,
    supportsTexturedOrEtchedFoil: true,
  },

  yugioh: {
    gameSlug: "yugioh",
    displayName: "Yu-Gi-Oh!",
    catalogProvider: "ygoprodeck",
    visionGuidance: [
      "Yu-Gi-Oh!-Specific Extraction Rules:",
      "- cardNumber & setCode: PRIORITIZE the printed set-number code directly below the right edge of the artwork box (e.g. LOB-EN001, RA01-EN001, STBL-DE040, RC04-JP001, LOB-001). Preserve exact letters, hyphen, regional language prefix (EN/DE/FR/IT/SP/PT/JP/KR), and digits in cardNumber; put the set prefix (LOB, RA01, STBL, RC04) in setCode.",
      "- editionHint: Check below the left edge of the artwork box or bottom-left corner for literal '1st Edition' or 'Limited Edition' text. Leave null if unlimited or unreadable.",
      "- raritySymbol (DO NOT GUESS — report ONLY if foil lettering and foil pattern are unmistakably clear, else null + add 'raritySymbol' to uncertainFields):",
      "  * Common: plain black/white title text, no foil.",
      "  * Rare: metallic silver title text, non-foil artwork.",
      "  * Super Rare: non-foil title text, holographic artwork.",
      "  * Ultra Rare: metallic gold title text, holographic artwork.",
      "  * Secret Rare: prismatic silver/rainbow title text + diagonal sparkling foil lines across artwork.",
      "  * Ultimate Rare: deeply embossed/textured foil in artwork, attribute, level stars, and border.",
      "  * Collector's Rare: textured/etched holographic border, rainbow sparkle accents, and embossed frame.",
      "  * Quarter Century Secret Rare (QCSR): diagonal/cross-hatch foil across entire card + gold/prismatic title + faint '25th' watermark in text box.",
      "- If multiple foil tiers could match the lighting, set raritySymbol to null and add 'raritySymbol' to uncertainFields.",
    ].join("\n"),
    documentedRarities: [
      "common",
      "rare",
      "super_rare",
      "ultra_rare",
      "secret_rare",
      "prismatic_secret_rare",
      "ultimate_rare",
      "collectors_rare",
      "quarter_century_secret_rare",
      "starlight_rare",
      "ghost_rare",
    ],
    premiumRarities: [
      "secret_rare",
      "prismatic_secret_rare",
      "ultimate_rare",
      "collectors_rare",
      "quarter_century_secret_rare",
      "starlight_rare",
      "ghost_rare",
    ],
    specialTreatments: ["alt_art", "promo", "25th_anniversary", "lost_art"],
    allowsMultiRarityPerCode: true,
    allowsMultiPrintingPerCode: true,
    supportsReverseHolo: false,
    supportsTexturedOrEtchedFoil: true,
  },

  mtg: {
    gameSlug: "mtg",
    displayName: "Magic: The Gathering",
    catalogProvider: "scryfall",
    visionGuidance: [
      "Magic: The Gathering-Specific Extraction Rules:",
      "- cardNumber: Read exact bottom-left collector number preserving letters, suffixes, and stars (e.g. '0451', '256a', '001★', '112/264').",
      "- setCode & language: Read bottom-left 3-5 letter set code and 2-letter language code (e.g. 'LTR · EN', 'NEO · JP', 'MH3 · DE', 'SLD · EN'). Put set code in setCode and language in language. Also describe the middle-right expansion symbol in setSymbolDescription.",
      "- raritySymbol: Report ONLY the base rarity letter at bottom-left ('C', 'U', 'R', 'M', 'S') and/or expansion icon color ('black symbol', 'silver symbol', 'gold symbol', 'orange-red symbol'). NEVER confuse frame treatments (Borderless, Showcase, Extended Art, Retro) with rarity.",
      "- variantHints: Report visibly present treatments separately: 'borderless', 'showcase', 'extended_art', 'full_art', 'retro', 'double_faced' (if transform/MDFC icon visible in top-left), 'promo' (if Planeswalker stamp, prerelease date stamp, or 'P' rarity letter visible).",
      "- foilRegions & finishHint: Distinguish 'non-foil', 'foil' (rainbow sheen + star symbol next to set code), and 'etched' (textured metallic matte sparkle in frame/border). Report special foil patterns ('Surge', 'Confetti', 'Fracture', 'Galaxy', 'Halo', 'Raised') in specialFoilPattern only if clearly visible.",
    ].join("\n"),
    documentedRarities: ["common", "uncommon", "rare", "mythic", "special"],
    premiumRarities: ["mythic", "special"],
    specialTreatments: [
      "borderless",
      "showcase",
      "extended_art",
      "full_art",
      "retro",
      "double_faced",
      "promo",
      "serialized",
    ],
    allowsMultiRarityPerCode: false,
    allowsMultiPrintingPerCode: true,
    supportsReverseHolo: false,
    supportsTexturedOrEtchedFoil: true,
  },

  lorcana: {
    gameSlug: "lorcana",
    displayName: "Disney Lorcana",
    catalogProvider: "lorcast",
    visionGuidance: [
      "Disney Lorcana-Specific Extraction Rules:",
      "- cardName: Read BOTH the character name AND the subtitle/version underneath (format as 'Name - Version', e.g. 'Elsa - Spirit of Winter', 'Mickey Mouse - Brave Little Tailor').",
      "- cardNumber & setCode: Read the bottom-left footer string (e.g. '207/204 · EN · 1' or '12/204 · EN · 5'). Put the collector fraction ('207/204') in cardNumber, the language ('en'/'fr'/'de'/'it') in language, and the trailing set number ('1', '5', etc.) in setCode.",
      "- raritySymbol: Read the bottom-center geometric icon carefully: 'grey circle' (Common), 'white book' (Uncommon), 'bronze triangle' (Rare), 'silver diamond' (Super Rare), 'gold pentagon' (Legendary), 'rainbow hexagon' (Enchanted), or newer 'Epic' / 'Iconic' / 'Promo' symbols. If obscured, return null + add 'raritySymbol' to uncertainFields.",
      "- finishHint & foilRegions: Identify Normal (non-foil) vs Cold Foil (foil) INDEPENDENTLY of rarity. Common through Legendary exist in both Normal and Foil.",
    ].join("\n"),
    documentedRarities: [
      "common",
      "uncommon",
      "rare",
      "super_rare",
      "legendary",
      "enchanted",
      "epic",
      "iconic",
      "promo",
    ],
    premiumRarities: ["enchanted", "epic", "iconic"],
    specialTreatments: ["alt_art", "full_art", "promo", "d23", "challenge"],
    allowsMultiRarityPerCode: false,
    allowsMultiPrintingPerCode: true,
    supportsReverseHolo: false,
    supportsTexturedOrEtchedFoil: true,
  },

  riftbound: {
    gameSlug: "riftbound",
    displayName: "Riftbound",
    catalogProvider: "openrift",
    visionGuidance: [
      "Riftbound-Specific Extraction Rules:",
      "- cardNumber & setCode: Read the exact printed collector code at the bottom (e.g. 'OGN-001/298', 'OGN-001a', 'SFD-042/220', 'PRO-001'). Preserve set prefix, hyphen, collector number, denominator, and any letter suffix ('a', 'b', '*') in cardNumber; put the set prefix ('OGN', 'SFD', 'PRO') in setCode.",
      "- raritySymbol: Read the printed rarity gem/indicator: 'Common', 'Uncommon', 'Rare', 'Epic', or 'Showcase'. Do NOT confuse alternate artwork, signed, or overnumbered treatments with base rarity.",
      "- variantHints: Report collectible treatments separately: 'alt_art', 'overnumbered' (when numerator exceeds set total), 'signed', 'promo', 'showcase'.",
      "- foilRegions & finishHint: Report visible foil/textured finish independently of rarity; leave null if uncertain.",
    ].join("\n"),
    documentedRarities: [
      "common",
      "uncommon",
      "rare",
      "epic",
      "showcase",
      "overnumbered",
      "promo",
    ],
    premiumRarities: ["epic", "showcase", "overnumbered"],
    specialTreatments: ["alt_art", "overnumbered", "signed", "promo", "showcase"],
    allowsMultiRarityPerCode: false,
    allowsMultiPrintingPerCode: true,
    supportsReverseHolo: false,
    supportsTexturedOrEtchedFoil: true,
  },

  "one-piece": {
    gameSlug: "one-piece",
    displayName: "One Piece",
    catalogProvider: "optcg",
    visionGuidance: [
      "One Piece Card Game-Specific Extraction Rules:",
      "- cardNumber & setCode: Read the exact printed card code in the bottom-right corner (e.g. 'OP01-001', 'OP05-119', 'ST01-001', 'EB01-012', 'PRB01-001', 'P-001'). Preserve exact code in cardNumber and set prefix ('OP01', 'OP05', 'ST01', 'EB01', 'PRB01', 'P') in setCode.",
      "- raritySymbol: Read the bottom-right rarity code next to the card number ('C', 'UC', 'R', 'SR', 'SEC', 'L', 'SP', 'TR', 'P'). Note if a small star '★' appears above the rarity code (indicates Parallel / Alternate Art!).",
      "- variantHints: Report 'parallel' or 'alt_art' ONLY if the star '★' parallel marker, full-art borderless/manga background, or special gold-stamped frame is visibly present. Report 'manga_rare' if manga panel comic background is visibly present. Report 'promo' for P-xxx or stamped tournament promos. NEVER guess Parallel solely from the card code.",
      "- foilRegions & finishHint: Report textured/etched surface, full-card foil, or gold embossing in foilRegions.",
    ].join("\n"),
    documentedRarities: [
      "common",
      "uncommon",
      "rare",
      "super_rare",
      "secret_rare",
      "leader",
      "special_rare",
      "treasure_rare",
      "promo",
    ],
    premiumRarities: ["secret_rare", "special_rare", "treasure_rare"],
    specialTreatments: ["parallel", "alt_art", "manga_rare", "promo", "box_topper"],
    allowsMultiRarityPerCode: false,
    allowsMultiPrintingPerCode: true,
    supportsReverseHolo: false,
    supportsTexturedOrEtchedFoil: true,
  },
};

export function getGameRecognitionProfile(
  gameSlug: string | null | undefined
): GameRecognitionProfile | null {
  const key = (gameSlug ?? "").trim().toLowerCase() as SupportedRuleGame;
  return GAME_RECOGNITION_PROFILES[key] ?? null;
}

/**
 * Extracts embedded regional language from a Yu-Gi-Oh! set code (e.g. LOB-EN001 -> "en", STBL-DE040 -> "de").
 */
export function extractYugiohLanguageFromSetCode(
  setCodeOrNumber: string | null | undefined
): string | null {
  const raw = (setCodeOrNumber ?? "").trim().toUpperCase();
  const match = raw.match(/^[A-Z0-9]{2,6}-(EN|DE|FR|IT|SP|ES|PT|JP|KR|AE|TC|SC)\d{2,4}$/);
  if (!match) return null;
  const code = match[1];
  const map: Record<string, string> = {
    EN: "en",
    AE: "en",
    DE: "de",
    FR: "fr",
    IT: "it",
    SP: "es",
    ES: "es",
    PT: "pt",
    JP: "ja",
    KR: "ko",
    TC: "zh",
    SC: "zh",
  };
  return map[code] ?? null;
}

/**
 * Game-specific canonical rarity normalizer.
 * Extends symbol-catalog with dedicated One Piece, Yu-Gi-Oh!, Riftbound,
 * Lorcana (including Epic & Iconic), MTG, and Pokémon conventions.
 */
export function normalizeGameSpecificRarity(
  gameSlug: string | null | undefined,
  rawRarity: string | null | undefined,
  language?: string | null
): string {
  const game = (gameSlug ?? "").toLowerCase();
  const raw = (rawRarity ?? "").trim();
  if (!raw) return "";
  const r = raw.toLowerCase();

  if (game === "one-piece") {
    if (r === "l" || r.includes("leader")) return "leader";
    if (r === "sp" || r.includes("special")) return "special_rare";
    if (r === "tr" || r.includes("treasure")) return "treasure_rare";
    if (r === "sec" || r.includes("secret")) return "secret_rare";
    if (r === "sr" || r.includes("super")) return "super_rare";
    if (r === "uc" || r.includes("uncommon")) return "uncommon";
    if (r === "c" || r === "common") return "common";
    if (r === "r" || r === "rare") return "rare";
    if (r === "p" || r.includes("promo")) return "promo";
  }

  if (game === "yugioh") {
    if (r.includes("quarter century") || r === "qcsr" || r === "qcr") {
      return "quarter_century_secret_rare";
    }
    if (r.includes("starlight")) return "starlight_rare";
    if (r.includes("ghost")) return "ghost_rare";
    if (r.includes("collector") || r === "cr") return "collectors_rare";
    if (r.includes("ultimate") || r === "utr") return "ultimate_rare";
    if (r.includes("prismatic secret") || r === "psec") {
      return "prismatic_secret_rare";
    }
    if (r.includes("secret") || r === "scr") return "secret_rare";
    if (r.includes("ultra") || r === "ur") return "ultra_rare";
    if (r.includes("super") || r === "sr") return "super_rare";
    if (r === "r" || r === "rare") return "rare";
    if (r === "c" || r === "common" || r.includes("short print")) return "common";
  }

  if (game === "riftbound") {
    if (r.includes("overnumbered")) return "overnumbered";
    if (r.includes("showcase")) return "showcase";
    if (r.includes("epic")) return "epic";
    if (r.includes("rare") || r === "r") return "rare";
    if (r.includes("uncommon") || r === "u" || r === "uc") return "uncommon";
    if (r.includes("common") || r === "c") return "common";
    if (r.includes("promo") || r === "p") return "promo";
  }

  if (game === "lorcana") {
    if (r.includes("iconic")) return "iconic";
    if (r.includes("epic")) return "epic";
    if (r.includes("enchanted") || r.includes("rainbow hexagon")) return "enchanted";
    if (r.includes("legendary") || r.includes("gold pentagon")) return "legendary";
    if (r.includes("super rare") || r.includes("super_rare") || r.includes("silver diamond")) {
      return "super_rare";
    }
    if (r.includes("rare") || r.includes("bronze triangle")) return "rare";
    if (r.includes("uncommon") || r.includes("white book")) return "uncommon";
    if (r.includes("common") || r.includes("grey circle") || r.includes("gray circle")) {
      return "common";
    }
    if (r.includes("promo")) return "promo";
  }

  if (game === "mtg") {
    if (r === "m" || r.includes("mythic") || r.includes("orange")) return "mythic";
    if (r === "r" || r === "rare" || r.includes("gold")) return "rare";
    if (r === "u" || r === "uncommon" || r.includes("silver")) return "uncommon";
    if (r === "c" || r === "common" || r.includes("black")) return "common";
    if (r === "s" || r.includes("special") || r.includes("purple") || r.includes("bonus")) {
      return "special";
    }
  }

  return normalizeRaritySymbol(raw, language);
}

/**
 * Checks whether two rarities are compatible for a given game.
 */
export function areGameRaritiesCompatible(
  gameSlug: string | null | undefined,
  rarityA: string | null | undefined,
  rarityB: string | null | undefined,
  language?: string | null
): boolean {
  const game = (gameSlug ?? "").toLowerCase();
  const a = normalizeGameSpecificRarity(game, rarityA, language);
  const b = normalizeGameSpecificRarity(game, rarityB, language);
  if (!a || !b) return true;
  if (a === b) return true;

  // Strict tier separation for non-Pokémon TCGs where rarities are explicit distinct tiers
  if (
    game === "yugioh" ||
    game === "mtg" ||
    game === "lorcana" ||
    game === "riftbound" ||
    game === "one-piece"
  ) {
    return false;
  }

  return baseAreRaritiesCompatible(a, b);
}

/**
 * Returns true if the given rarity or printing represents a premium/high-value variant
 * that should never be auto-assigned without verified set + rarity/printing evidence.
 */
export function isPremiumOrSpecialVariant(
  gameSlug: string | null | undefined,
  rarity: string | null | undefined,
  printing?: string | null | undefined
): boolean {
  const profile = getGameRecognitionProfile(gameSlug);
  const normRarity = normalizeGameSpecificRarity(gameSlug, rarity);
  if (profile && normRarity && profile.premiumRarities.includes(normRarity)) {
    return true;
  }
  const pr = (printing ?? "").toLowerCase();
  if (!pr || pr === "standard" || pr === "normal") return false;
  return (
    pr.includes("parallel") ||
    pr.includes("manga") ||
    pr.includes("alt_art") ||
    pr.includes("showcase") ||
    pr.includes("borderless") ||
    pr.includes("extended") ||
    pr.includes("overnumbered") ||
    pr.includes("signed") ||
    pr.includes("serialized") ||
    pr.includes("enchanted") ||
    pr.includes("epic") ||
    pr.includes("iconic")
  );
}

/**
 * Checks whether a candidate pool contains multiple distinct rarities sharing the
 * exact same printed identifiers (cardName + cardNumber + setCode + language).
 */
export function detectIdenticalIdentifierMultiRarity(
  topCard: CatalogCardResult,
  allCandidates: CatalogCardResult[]
): {
  isAmbiguous: boolean;
  distinctRarities: string[];
  matchingVariantCount: number;
} {
  const norm = (s: string | null | undefined) =>
    (s ?? "")
      .trim()
      .toLowerCase()
      .replace(/^0+(?=\d)/, "");

  const topKey = [
    norm(topCard.gameSlug),
    norm(topCard.cardName),
    norm(topCard.cardNumber),
    norm(topCard.setCode || topCard.setName),
    norm(topCard.language),
  ].join("|");

  const siblings = allCandidates.filter((c) => {
    const key = [
      norm(c.gameSlug),
      norm(c.cardName),
      norm(c.cardNumber),
      norm(c.setCode || c.setName),
      norm(c.language),
    ].join("|");
    return key === topKey;
  });

  const rarities = Array.from(
    new Set(
      siblings
        .map((c) => normalizeGameSpecificRarity(c.gameSlug, c.rarity, c.language))
        .filter(Boolean)
    )
  );

  return {
    isAmbiguous: rarities.length > 1,
    distinctRarities: rarities,
    matchingVariantCount: siblings.length,
  };
}

/**
 * Checks whether a candidate pool contains multiple distinct artwork/printing variants
 * sharing the exact same printed card number + set + language (e.g. One Piece OP05-119
 * Standard vs Parallel vs Manga Rare; Riftbound Standard vs Alternate Art/Signed;
 * MTG Standard vs Borderless/Showcase/Promo with identical collector code).
 */
export function detectIdenticalIdentifierMultiPrinting(
  topCard: CatalogCardResult,
  allCandidates: CatalogCardResult[]
): {
  isAmbiguous: boolean;
  distinctPrintings: string[];
  matchingVariantCount: number;
} {
  const norm = (s: string | null | undefined) =>
    (s ?? "")
      .trim()
      .toLowerCase()
      .replace(/^0+(?=\d)/, "");

  if (!norm(topCard.cardNumber)) {
    return { isAmbiguous: false, distinctPrintings: [], matchingVariantCount: 1 };
  }

  const topKey = [
    norm(topCard.gameSlug),
    norm(topCard.cardNumber),
    norm(topCard.setCode || topCard.setName),
    norm(topCard.language),
  ].join("|");

  const siblings = allCandidates.filter((c) => {
    const key = [
      norm(c.gameSlug),
      norm(c.cardNumber),
      norm(c.setCode || c.setName),
      norm(c.language),
    ].join("|");
    return key === topKey;
  });

  const printings = Array.from(
    new Set(
      siblings.map((c) => {
        const p = (c.printing ?? "standard").trim().toLowerCase() || "standard";
        return p;
      })
    )
  );

  const distinctExternalIds = new Set(siblings.map((c) => c.externalId));

  return {
    isAmbiguous: printings.length > 1 || (siblings.length > 1 && distinctExternalIds.size > 1 && siblings.some((c) => (c.printing ?? "standard") !== "standard")),
    distinctPrintings: printings,
    matchingVariantCount: siblings.length,
  };
}

/**
 * Returns strictly separated, catalog-authoritative card attributes.
 * Never fabricates missing catalog fields.
 */
export function extractSeparatedCatalogAttributes(
  card: CatalogCardResult
): SeparatedCardAttributes {
  return {
    catalogId: card.externalId,
    rarity: card.rarity ?? null,
    finish: card.finish ?? null,
    printing: card.printing ?? null,
    edition: card.edition ?? null,
    language: card.language || "en",
  };
}
