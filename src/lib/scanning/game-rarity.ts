import { getGameConfig, getGameConfigId } from "@/config/games";
import type { SportsMetadata } from "@/config/games/types";
import { coercePokemonRarity } from "@/lib/scanning/pokemon-rarity";

function normalizeKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[_-]+/g, " ")
    .replace(/[^a-z0-9/ .]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const GAME_ALIAS_INDEX = new Map<string, Array<{ key: string; value: string }>>();

function getAliasEntries(gameSlug: string) {
  const gameId = getGameConfigId(gameSlug);
  if (!gameId) return [];
  const cached = GAME_ALIAS_INDEX.get(gameId);
  if (cached) return cached;
  const config = getGameConfig(gameId)!;
  const entries = Object.entries(config.rarityAliases)
    .map(([key, value]) => ({ key: normalizeKey(key), value }))
    .filter((entry) => entry.key.length > 0)
    .sort((a, b) => b.key.length - a.key.length);
  GAME_ALIAS_INDEX.set(gameId, entries);
  return entries;
}

/** Coerces any vision/catalog rarity text into the game's strict enum, or null. */
export function normalizeGameRarity(
  gameSlug: string | null | undefined,
  rawRarity: string | null | undefined
): string | null {
  const config = getGameConfig(gameSlug);
  const raw = (rawRarity ?? "").trim();
  if (!config || !raw) return null;

  if (config.id === "pokemon") {
    return coercePokemonRarity(raw);
  }

  const key = normalizeKey(raw);
  if (!key) return null;

  if (config.id === "mtg" && (key === "l" || key === "land")) return "Land";

  const exact = config.rarityEnum.find((value) => normalizeKey(value) === key);
  if (exact) return exact;

  const aliases = getAliasEntries(config.id);
  const direct = aliases.find((entry) => entry.key === key);
  if (direct && config.rarityEnum.includes(direct.value)) return direct.value;

  for (const entry of aliases) {
    if (entry.key.length < 3) continue;
    if (key.includes(entry.key) || entry.key.includes(key)) {
      if (config.rarityEnum.includes(entry.value)) return entry.value;
    }
  }

  return null;
}

export function isStrictGameRarity(
  gameSlug: string | null | undefined,
  value: string | null | undefined
): boolean {
  const config = getGameConfig(gameSlug);
  if (!config || !value) return false;
  return config.rarityEnum.includes(value);
}

export function getGameRarityEnum(
  gameSlug: string | null | undefined
): readonly string[] {
  return getGameConfig(gameSlug)?.rarityEnum ?? [];
}

const SPORTS_PRIORITY = [
  "Case Hit",
  "Super Short Print (SSP)",
  "Short Print (SP)",
  "Auto Relic",
  "Autograph",
  "Relic / Patch",
  "Numbered",
  "Refractor / Prizm",
  "Parallel",
  "Insert",
  "Rookie",
  "Base",
] as const;

/**
 * Resolves the sports variant/rarity enum from visible cues and sports metadata.
 * Multiple traits (Rookie + Autograph + Numbered) stay in sports_metadata; this
 * picks the highest-priority strict enum value for the shared rarity field.
 */
export function resolveSportsRarity(
  rawRarity: string | null | undefined,
  metadata?: sportsMetadataLike | null,
  variantHints?: readonly string[] | null
): string | null {
  const cues: string[] = [];
  if (rawRarity) cues.push(rawRarity);
  for (const hint of variantHints ?? []) cues.push(hint);
  const joined = normalizeKey(cues.join(" "));

  const detected = new Set<string>();

  if (metadata?.is_autograph === true) detected.add("Autograph");
  if (metadata?.is_rookie === true) detected.add("Rookie");
  if (metadata?.serial_number) detected.add("Numbered");

  if (joined) {
    if (/\b(auto|autograph)\b/.test(joined) && /\b(relic|patch)\b/.test(joined)) {
      detected.add("Auto Relic");
    } else if (/\b(auto|autograph)\b/.test(joined)) {
      detected.add("Autograph");
    }
    if (/\b(relic|patch)\b/.test(joined)) detected.add("Relic / Patch");
    if (/\bcase hit\b/.test(joined)) detected.add("Case Hit");
    if (/\bssp\b|super short print/.test(joined)) {
      detected.add("Super Short Print (SSP)");
    } else if (/\bsp\b|short print/.test(joined)) {
      detected.add("Short Print (SP)");
    }
    if (/\b(refractor|prizm)\b/.test(joined)) {
      detected.add("Refractor / Prizm");
    }
    if (/\bparallel\b|parallel color/.test(joined)) detected.add("Parallel");
    if (/\binsert\b/.test(joined)) detected.add("Insert");
    if (/\bnumber(ed)?\b|\/\s*\d+/.test(joined)) detected.add("Numbered");
    if (/\brookie\b|\brc\b/.test(joined)) detected.add("Rookie");
    if (/\bbase\b/.test(joined)) detected.add("Base");
  }

  for (const value of SPORTS_PRIORITY) {
    if (detected.has(value)) return value;
  }

  return normalizeGameRarity("sports", rawRarity);
}

type sportsMetadataLike = Pick<
  SportsMetadata,
  "is_rookie" | "is_autograph" | "serial_number"
>;
