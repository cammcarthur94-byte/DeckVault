import {
  SUPPORTED_GAMES,
  isSupportedGameSlug,
  type SupportedGameSlug,
} from "@/lib/config/games";

export interface GameDefinition {
  id: SupportedGameSlug;
  label: string;
  routerHints: string;
  /** False when no catalog adapter is configured yet. */
  autoMatchCapable: boolean;
}

const GAME_ROUTER_DETAILS: Record<
  SupportedGameSlug,
  { routerHints: string; autoMatchCapable: boolean }
> = {
  pokemon: {
    routerHints:
      "Pokémon card frame, HP top-right, energy symbols, evolution stage box, bottom copyright line",
    autoMatchCapable: true,
  },
  mtg: {
    routerHints:
      "Magic: The Gathering frame, mana symbols, power/toughness, Wizards of the Coast bottom copyright line",
    autoMatchCapable: true,
  },
  yugioh: {
    routerHints:
      "Yu-Gi-Oh! frame, Level/Rank stars, ATK/DEF, Konami bottom copyright line",
    autoMatchCapable: true,
  },
  riftbound: {
    routerHints: "Riftbound frame, game icons, Riot Games copyright line",
    autoMatchCapable: true,
  },
  lorcana: {
    routerHints: "Disney Lorcana frame, ink symbols, Disney/Lorcana copyright line",
    autoMatchCapable: true,
  },
  "one-piece": {
    routerHints:
      "One Piece Card Game frame, DON!! and power icons, Bandai copyright line",
    autoMatchCapable: true,
  },
  naruto: {
    routerHints:
      "Naruto mission/jutsu/ninja layout, village/element symbol, turn cost top-left",
    autoMatchCapable: false,
  },
  "star-wars-unlimited": {
    routerHints:
      "Star Wars: Unlimited frame, aspect icons top-left, resource cost hex, unit/event/upgrade header",
    autoMatchCapable: true,
  },
  "flesh-and-blood": {
    routerHints:
      "Flesh and Blood frame, pitch bar colored strip at top, resource cost top-right, attack/defense bottom corners",
    autoMatchCapable: true,
  },
  digimon: {
    routerHints:
      "Digimon Card Game frame, play cost/digivolution cost circles top-left, DP value top-right, color-coded frame",
    autoMatchCapable: true,
  },
  "dragon-ball-super": {
    routerHints:
      "Dragon Ball Super (Masters or Fusion World) frame, game icons, bottom copyright line",
    autoMatchCapable: true,
  },
  sports: {
    routerHints:
      "NBA, NFL, MLB, NHL, or soccer cards (Topps, Panini, Upper Deck, slab labels)",
    autoMatchCapable: true,
  },
};

export const GAME_REGISTRY: Readonly<Record<SupportedGameSlug, GameDefinition>> =
  Object.fromEntries(
    SUPPORTED_GAMES.map((game) => {
      const details = GAME_ROUTER_DETAILS[game.slug];
      return [
        game.slug,
        {
          id: game.slug,
          label: game.name,
          routerHints: details.routerHints,
          autoMatchCapable: details.autoMatchCapable,
        },
      ];
    })
  ) as Record<SupportedGameSlug, GameDefinition>;

export function getGameDefinition(
  value: string | null | undefined
): GameDefinition | null {
  if (!value) return null;
  const slug = value.trim().toLowerCase();
  return isSupportedGameSlug(slug) ? GAME_REGISTRY[slug] : null;
}

export function getUnconfiguredAdapterNotice(
  value: string | null | undefined
): string | null {
  const def = getGameDefinition(value);
  if (!def || def.autoMatchCapable) return null;
  return `Manual selection required — auto-catalog not yet enabled for ${def.label}`;
}

export function buildGameRouterPrompt(): string {
  const allowedGameIds = Object.keys(GAME_REGISTRY).join(", ");
  const gameHints = Object.values(GAME_REGISTRY)
    .map((game) => `- ${game.id} (${game.label}): ${game.routerHints}`)
    .join("\n");
  return [
    "Classify this trading card image into exactly one game category.",
    `Allowed values: ${allowedGameIds}.`,
    "Classify ONLY by card frame, layout, game icons, and bottom copyright line:",
    gameHints,
    "NEVER use crossover franchise or IP names to choose the game.",
    'Crossover IPs such as Universes Beyond, Star Trek, Fallout, Final Fantasy, and Doctor Who belong in the set field, not the game field. Example: a Magic: The Gathering Universes Beyond card keeps gameSlug "mtg" and its crossover franchise is part of the set.',
    'Return ONLY valid JSON: {"game": "<allowed value>"}',
  ].join("\n");
}
