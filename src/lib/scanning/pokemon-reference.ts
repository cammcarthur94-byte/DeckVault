import referenceJson from "../../../data/pokemon_reference.json";

export type PokemonEra =
  | "WotC"
  | "e-Card"
  | "EX"
  | "DP"
  | "Platinum"
  | "HGSS"
  | "BW"
  | "XY"
  | "SM"
  | "SWSH"
  | "SV"
  | "Mega";

export interface PokemonReferenceSet {
  set_code: string;
  set_name: string;
  release_year: number;
  release_date: string;
  era: PokemonEra;
  printed_total: number;
  aliases?: string[];
}

export interface PokemonRarityDefinition {
  rarity: string;
  shape: string;
  count: number;
  fill: string;
  color: string;
  outline: string;
  definition: string;
}

export interface PokemonReference {
  version: string;
  scope: string;
  eras: PokemonEra[];
  finish_values: string[];
  condition_values: string[];
  rarity_symbols: PokemonRarityDefinition[];
  sets: PokemonReferenceSet[];
}

export const POKEMON_REFERENCE = referenceJson as unknown as PokemonReference;
export const POKEMON_REFERENCE_SETS: readonly PokemonReferenceSet[] =
  POKEMON_REFERENCE.sets;
export const POKEMON_RARITY_RUBRIC: readonly PokemonRarityDefinition[] =
  POKEMON_REFERENCE.rarity_symbols;

/** Common catalog API codes / aliases mapped to printed reference set codes. */
const SET_CODE_ALIASES: Record<string, string> = {
  ME01: "MEG",
  ME1: "MEG",
  ME02: "PFL",
  ME2: "PFL",
  ME025: "ASC",
  ME0250: "ASC",
  ME25: "ASC",
  RO: "TR",
  BASE1: "BS",
  BASE2: "B2",
  BASE3: "FO",
  BASE4: "B2",
  BASE5: "TR",
  LM: "LM",
  MEE: "MEG",
  CELCC: "CEL",
  CRZGG: "CRZ",
};

export function normalizePokemonSetCode(value: string | null | undefined): string {
  return (value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function findPokemonSetByCode(
  code: string | null | undefined
): PokemonReferenceSet | null {
  const raw = normalizePokemonSetCode(code);
  if (!raw) return null;

  const resolve = (candidate: string): PokemonReferenceSet | null => {
    const aliased = SET_CODE_ALIASES[candidate] ?? candidate;
    for (const set of POKEMON_REFERENCE_SETS) {
      if (normalizePokemonSetCode(set.set_code) === aliased) return set;
      if (
        set.aliases?.some(
          (alias) => normalizePokemonSetCode(alias) === aliased
        )
      ) {
        return set;
      }
    }
    return null;
  };

  const direct = resolve(raw);
  if (direct) return direct;

  // Handle a regulation-mark letter glued onto a 3-character printed set code
  // (e.g. "HASC" -> "ASC", "GDLB" is not valid, "HBLK" -> "BLK").
  if (raw.length === 4 && /^[A-J][A-Z0-9]{3}$/.test(raw)) {
    return resolve(raw.slice(1));
  }

  // Handle trailing "EN" language suffix (e.g. "PALEN" -> "PAL").
  if (raw.length === 5 && raw.endsWith("EN")) {
    return resolve(raw.slice(0, 3));
  }

  return null;
}

function normalizeName(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[^a-z0-9 ]/g, "")
    .trim();
}

export function findPokemonSetByName(
  name: string | null | undefined
): PokemonReferenceSet | null {
  const target = normalizeName(name);
  if (!target) return null;
  for (const set of POKEMON_REFERENCE_SETS) {
    const names = [set.set_name, ...(set.aliases ?? [])].map(normalizeName);
    if (names.some((n) => n === target)) return set;
  }
  // Conservative containment for names like "Scarlet & Violet—151".
  if (target.length >= 6) {
    for (const set of POKEMON_REFERENCE_SETS) {
      const names = [set.set_name, ...(set.aliases ?? [])].map(normalizeName);
      if (names.some((n) => n.length >= 6 && target.includes(n))) return set;
    }
  }
  return null;
}

export function findPokemonSetsByReleaseYear(
  year: number | null | undefined
): PokemonReferenceSet[] {
  if (!year || !Number.isInteger(year)) return [];
  return POKEMON_REFERENCE_SETS.filter((s) => s.release_year === year);
}

export function findPokemonSetsByPrintedTotal(
  total: number | null | undefined
): PokemonReferenceSet[] {
  if (!total || !Number.isInteger(total)) return [];
  return POKEMON_REFERENCE_SETS.filter((s) => s.printed_total === total);
}

export function getPokemonRarityDefinition(
  rarity: string | null | undefined
): PokemonRarityDefinition | null {
  const target = normalizeName(rarity);
  if (!target) return null;
  return (
    POKEMON_RARITY_RUBRIC.find((r) => normalizeName(r.rarity) === target) ??
    null
  );
}
