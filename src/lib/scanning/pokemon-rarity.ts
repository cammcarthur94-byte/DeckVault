import { normalizeRaritySymbol } from "@/lib/scanning/symbol-catalog";

/**
 * Strict enum of official English Pokémon TCG rarity tiers.
 * Any Pokémon rarity value shown or stored must map into this list.
 */
export const POKEMON_RARITY_ENUM = [
  "Common",
  "Uncommon",
  "Rare",
  "Double Rare",
  "ACE SPEC Rare",
  "Shiny Rare",
  "Shiny Ultra Rare",
  "Ultra Rare",
  "Mega Attack Rare",
  "Illustration Rare",
  "Special Illustration Rare",
  "Hyper Rare",
  "Black White Rare",
  "Mega Hyper Rare",
  "Promo",
] as const;

export type PokemonRarity = (typeof POKEMON_RARITY_ENUM)[number];

const BUCKET_TO_RARITY: Record<string, PokemonRarity> = {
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
  promo: "Promo",
  "black star promo": "Promo",
  secret_rare: "Hyper Rare",
};

/**
 * Coerces any catalog/vision/manual rarity text into the strict Pokémon enum.
 * Invented labels (for example "Pikachu Rare") collapse to the nearest official
 * tier ("Rare") instead of being returned verbatim. Unknown text returns null.
 */
export function coercePokemonRarity(
  value: string | null | undefined
): PokemonRarity | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;

  const exact = POKEMON_RARITY_ENUM.find(
    (r) => r.toLowerCase() === raw.toLowerCase()
  );
  if (exact) return exact;

  const bucket = normalizeRaritySymbol(raw);
  if (bucket && BUCKET_TO_RARITY[bucket]) return BUCKET_TO_RARITY[bucket];
  return null;
}

export function isOfficialPokemonRarity(
  value: string | null | undefined
): value is PokemonRarity {
  const raw = (value ?? "").trim();
  return POKEMON_RARITY_ENUM.some((r) => r === raw);
}
