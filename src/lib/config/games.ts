export type SupportedGameSlug =
  | "pokemon"
  | "mtg"
  | "yugioh"
  | "riftbound"
  | "lorcana"
  | "one-piece"
  | "naruto"
  | "star-wars-unlimited"
  | "flesh-and-blood"
  | "digimon"
  | "dragon-ball-super"
  | "sports";

export interface SupportedGame {
  slug: SupportedGameSlug;
  name: string;
  category: "tcg" | "sports";
  catalogProviderHint: string;
}

export const SUPPORTED_GAMES = [
  {
    slug: "pokemon",
    name: "Pokémon",
    category: "tcg",
    catalogProviderHint: "Pokémon TCG API",
  },
  {
    slug: "mtg",
    name: "Magic: The Gathering",
    category: "tcg",
    catalogProviderHint: "Scryfall API",
  },
  {
    slug: "yugioh",
    name: "Yu-Gi-Oh!",
    category: "tcg",
    catalogProviderHint: "YGOPRODeck API",
  },
  {
    slug: "riftbound",
    name: "Riftbound",
    category: "tcg",
    catalogProviderHint: "Modular Catalog Adapter",
  },
  {
    slug: "lorcana",
    name: "Disney Lorcana",
    category: "tcg",
    catalogProviderHint: "Lorcana Catalog Adapter",
  },
  {
    slug: "one-piece",
    name: "One Piece",
    category: "tcg",
    catalogProviderHint: "One Piece Catalog Adapter",
  },
  {
    slug: "naruto",
    name: "Naruto",
    category: "tcg",
    catalogProviderHint: "Modular Catalog Adapter",
  },
  {
    slug: "star-wars-unlimited",
    name: "Star Wars: Unlimited",
    category: "tcg",
    catalogProviderHint: "SWUDB / Catalog Adapter",
  },
  {
    slug: "flesh-and-blood",
    name: "Flesh and Blood",
    category: "tcg",
    catalogProviderHint: "FaB Catalog Adapter",
  },
  {
    slug: "digimon",
    name: "Digimon",
    category: "tcg",
    catalogProviderHint: "DigimonCard API",
  },
  {
    slug: "dragon-ball-super",
    name: "Dragon Ball Super",
    category: "tcg",
    catalogProviderHint: "DBS Catalog Adapter",
  },
  {
    slug: "sports",
    name: "Sports Cards",
    category: "sports",
    catalogProviderHint: "Sports Checklist & Parallel Adapter",
  },
] as const satisfies readonly SupportedGame[];

export const SUPPORTED_GAME_SLUGS: Set<string> = new Set(
  SUPPORTED_GAMES.map((g) => g.slug)
);

export function isSupportedGameSlug(value: unknown): value is SupportedGameSlug {
  return typeof value === "string" && SUPPORTED_GAME_SLUGS.has(value);
}

export function getSupportedGame(slug: string | null | undefined) {
  return SUPPORTED_GAMES.find((game) => game.slug === slug) ?? null;
}
