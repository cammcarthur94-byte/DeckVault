import type { CatalogCardResult } from "@/lib/scanning/types";
import {
  areRaritiesCompatible as baseAreRaritiesCompatible,
  normalizeRaritySymbol,
} from "@/lib/scanning/symbol-catalog";

/**
 * Phase 6: Game-Specific Rarity, Set, Numbering, Printing & Ambiguity Rules.
 *
 * Keeps rarity, finish, printing, edition, language, and catalog_id strictly
 * separated and ALWAYS prefers the exact verified catalog printing's rarity
 * over AI guesses.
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

/**
 * Game-specific canonical rarity normalizer.
 * Extends symbol-catalog with dedicated One Piece, Yu-Gi-Oh!, Riftbound,
 * Lorcana, MTG, and Pokémon conventions.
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
    if (r.includes("prismatic secret")) return "prismatic_secret_rare";
    if (r.includes("secret") || r === "scr") return "secret_rare";
    if (r.includes("ultra") || r === "ur") return "ultra_rare";
    if (r.includes("super") || r === "sr") return "super_rare";
    if (r === "r" || r === "rare") return "rare";
    if (r === "c" || r === "common") return "common";
  }

  if (game === "riftbound") {
    if (r.includes("overnumbered")) return "overnumbered";
    if (r.includes("showcase")) return "showcase";
    if (r.includes("epic")) return "epic";
    if (r.includes("rare")) return "rare";
    if (r.includes("uncommon")) return "uncommon";
    if (r.includes("common")) return "common";
  }

  if (game === "lorcana") {
    if (r.includes("enchanted") || r.includes("rainbow hexagon")) return "enchanted";
    if (r.includes("legendary") || r.includes("gold pentagon")) return "legendary";
    if (r.includes("super rare") || r.includes("silver diamond")) return "super_rare";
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
    if (r === "s" || r.includes("special") || r.includes("purple")) return "special";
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
  const a = normalizeGameSpecificRarity(gameSlug, rarityA, language);
  const b = normalizeGameSpecificRarity(gameSlug, rarityB, language);
  if (!a || !b) return true;
  if (a === b) return true;

  // Yu-Gi-Oh! rarities with identical printed set codes MUST NOT be conflated
  // (e.g. Ultra Rare vs Secret Rare vs Quarter Century Secret Rare are distinct tiers).
  if ((gameSlug ?? "").toLowerCase() === "yugioh") {
    return false;
  }

  return baseAreRaritiesCompatible(a, b);
}

/**
 * Checks whether a candidate pool contains multiple distinct rarities sharing the
 * exact same printed identifiers (cardName + cardNumber + setCode + language).
 *
 * Common in Yu-Gi-Oh! (e.g. Rarity Collection RA01-EN001 printed in Super, Ultra,
 * Secret, Collector's, Ultimate, and QCSR) and some One Piece / Pokémon printings.
 * When true, additional foil/rarity evidence or user confirmation is required.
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
