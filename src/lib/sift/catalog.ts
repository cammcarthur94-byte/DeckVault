import type { SiftCatalogOptions } from "@/lib/sift/types";
import { CONDITION_LABELS, LANGUAGE_OPTIONS } from "@/lib/settings/preferences";

export interface CatalogGameRow {
  slug: string;
  name: string;
}

export interface CatalogCardRow {
  game_slug?: string | null;
  set_name?: string | null;
  rarity?: string | null;
  finish?: string | null;
  language?: string | null;
  edition?: string | null;
  card_name?: string | null;
}

export interface CatalogLocationRow {
  id: string;
  name: string;
  code?: string | null;
  path?: string | null;
}

export interface CatalogMarketplaceRow {
  id: string;
  label: string;
  csvOnly?: boolean;
}

export const DEFAULT_SIFT_CATEGORIES = [
  "Singles",
  "Bulk",
  "Graded",
  "Sealed",
  "Personal Collection",
  "Accessories",
] as const;

function uniqSorted(values: Array<string | null | undefined>): string[] {
  return Array.from(
    new Set(values.map((v) => (v ?? "").trim()).filter((v) => v.length > 0))
  ).sort((a, b) => a.localeCompare(b));
}

export function buildSiftCatalogOptions(input: {
  games: CatalogGameRow[];
  cards: CatalogCardRow[];
  locations: CatalogLocationRow[];
  marketplaces?: CatalogMarketplaceRow[];
}): SiftCatalogOptions {
  const { games, cards, locations, marketplaces } = input;

  const raritiesByGame: Record<string, string[]> = {};
  for (const card of cards) {
    const game = (card.game_slug ?? "").trim();
    const rarity = (card.rarity ?? "").trim();
    if (!game || !rarity) continue;
    const list = raritiesByGame[game] ?? [];
    if (!list.includes(rarity)) list.push(rarity);
    raritiesByGame[game] = list;
  }
  for (const key of Object.keys(raritiesByGame)) {
    raritiesByGame[key].sort((a, b) => a.localeCompare(b));
  }

  const languages = new Map<string, string>();
  for (const opt of LANGUAGE_OPTIONS) {
    if (opt.value !== "auto") languages.set(opt.value, opt.label);
  }
  for (const card of cards) {
    const code = (card.language ?? "").trim();
    if (code && !languages.has(code)) languages.set(code, code.toUpperCase());
  }

  const conditions = Object.entries(CONDITION_LABELS).map(([value, label]) => ({
    value,
    label,
  }));

  return {
    games: games.map((g) => ({ value: g.slug, label: g.name })),
    sets: uniqSorted(cards.map((c) => c.set_name)),
    rarities: uniqSorted(cards.map((c) => c.rarity)),
    raritiesByGame,
    finishes: uniqSorted(cards.map((c) => c.finish)),
    languages: Array.from(languages.entries()).map(([value, label]) => ({
      value,
      label,
    })),
    conditions,
    editions: uniqSorted(cards.map((c) => c.edition)),
    cardNames: uniqSorted(cards.map((c) => c.card_name)),
    locations: locations.map((l) => ({
      value: l.path || l.name,
      label: l.path ? `${l.path} (${l.code ?? l.name})` : l.name,
    })),
    categories: [...DEFAULT_SIFT_CATEGORIES],
    marketplaces: (marketplaces ?? []).map((m) => ({
      value: m.id,
      label: m.label,
      ...(m.csvOnly ? { csvOnly: true } : {}),
    })),
  };
}
