import type { GameConfig, GameConfigId } from "./types";
import { POKEMON_GAME_CONFIG } from "./pokemon";
import { MTG_GAME_CONFIG } from "./mtg";
import { YUGIOH_GAME_CONFIG } from "./yugioh";
import { LORCANA_GAME_CONFIG } from "./lorcana";
import { RIFTBOUND_GAME_CONFIG } from "./riftbound";
import { ONE_PIECE_GAME_CONFIG } from "./one-piece";
import { DRAGON_BALL_SUPER_GAME_CONFIG } from "./dragon-ball-super";
import { SPORTS_GAME_CONFIG } from "./sports";

export * from "./types";

export const GAME_CONFIGS: Readonly<Record<GameConfigId, GameConfig>> = {
  pokemon: POKEMON_GAME_CONFIG,
  mtg: MTG_GAME_CONFIG,
  yugioh: YUGIOH_GAME_CONFIG,
  lorcana: LORCANA_GAME_CONFIG,
  riftbound: RIFTBOUND_GAME_CONFIG,
  "one-piece": ONE_PIECE_GAME_CONFIG,
  "dragon-ball-super": DRAGON_BALL_SUPER_GAME_CONFIG,
  sports: SPORTS_GAME_CONFIG,
};

export const GAME_CONFIG_LIST: readonly GameConfig[] = Object.values(GAME_CONFIGS);

const GAME_ALIAS_INDEX = new Map<string, GameConfigId>();
for (const config of GAME_CONFIG_LIST) {
  GAME_ALIAS_INDEX.set(config.id.toLowerCase(), config.id);
  GAME_ALIAS_INDEX.set(config.slug.toLowerCase(), config.id);
  for (const alias of config.aliases) {
    GAME_ALIAS_INDEX.set(alias.trim().toLowerCase(), config.id);
  }
}

export function getGameConfig(
  value: string | null | undefined
): GameConfig | null {
  if (!value) return null;
  const raw = value.trim().toLowerCase();
  const id = GAME_ALIAS_INDEX.get(raw);
  return id ? GAME_CONFIGS[id] : null;
}

export function getGameConfigId(
  value: string | null | undefined
): GameConfigId | null {
  return getGameConfig(value)?.id ?? null;
}

export function getGameDisplayName(
  value: string | null | undefined
): string | null {
  return getGameConfig(value)?.displayName ?? null;
}

export function isGameConfigId(value: unknown): value is GameConfigId {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(GAME_CONFIGS, value)
  );
}
