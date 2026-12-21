import { SUPPORTED_GAME_SLUGS } from "@/lib/config/games";

const GAME_ALIASES: Record<string, string> = {
  pokemon: "pokemon",
  "pokémon": "pokemon",
  pokemontcg: "pokemon",
  mtg: "mtg",
  magic: "mtg",
  "magic-the-gathering": "mtg",
  yugioh: "yugioh",
  "yu-gi-oh": "yugioh",
  "yu-gi-oh!": "yugioh",
  riftbound: "riftbound",
  "rift-bound": "riftbound",
  lorcana: "lorcana",
  "disney-lorcana": "lorcana",
  "one-piece": "one-piece",
  onepiece: "one-piece",
  "one piece": "one-piece",
  naruto: "naruto",
  "star-wars-unlimited": "star-wars-unlimited",
  swu: "star-wars-unlimited",
  "flesh-and-blood": "flesh-and-blood",
  fab: "flesh-and-blood",
  digimon: "digimon",
  "dragon-ball-super": "dragon-ball-super",
  dbs: "dragon-ball-super",
  sports: "sports",
};

const TEXT_SIGNALS: Array<{ gameSlug: string; patterns: RegExp[] }> = [
  {
    gameSlug: "pokemon",
    patterns: [
      /\bpok[eé]mon\b/i,
      /\b(?:weakness|resistance|retreat cost)\b/i,
      /\b(?:basic|stage\s*[12])\s*pok[eé]mon\b/i,
      /\b(?:VMAX|VSTAR)\b/,
    ],
  },
  {
    gameSlug: "mtg",
    patterns: [
      /\bmagic(?::|\s)the\s+gathering\b/i,
      /\bplaneswalker\b/i,
      /\b(?:instant|sorcery|enchantment|artifact)\b/i,
      /\b(?:power|toughness)\b/i,
    ],
  },
  {
    gameSlug: "yugioh",
    patterns: [
      /\byu-?gi-?oh!?\b/i,
      /\b(?:ATK|DEF)\s*\/\s*\d+/i,
      /\b(?:fusion|synchro|xyz|link)\s+monster\b/i,
      /\btribute\s+summon\b/i,
    ],
  },
  {
    gameSlug: "lorcana",
    patterns: [/\bdisney\s+lorcana\b/i, /\blore\b/i, /\b(?:inkwell|sing\s+together)\b/i],
  },
  {
    gameSlug: "one-piece",
    patterns: [/\bone\s+piece\b/i, /\b(?:don!!|counter\s*\+\d+)\b/i],
  },
  {
    gameSlug: "digimon",
    patterns: [/\bdigimon\b/i, /\bdigi-egg\b/i],
  },
  {
    gameSlug: "star-wars-unlimited",
    patterns: [/\bstar\s+wars\s+unlimited\b/i, /\b(?:ground|space)\s+arena\b/i],
  },
  {
    gameSlug: "flesh-and-blood",
    patterns: [/\bflesh\s+and\s+blood\b/i, /\bpitch\s+value\b/i],
  },
  {
    gameSlug: "riftbound",
    patterns: [/\briftbound\b/i, /\bleague\s+of\s+legends\b/i],
  },
];

export function normalizeGameSlug(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim().toLowerCase();
  if (!raw) return null;
  const mapped = GAME_ALIASES[raw];
  if (mapped) return mapped;
  return SUPPORTED_GAME_SLUGS.has(raw) ? raw : null;
}

/**
 * Infers a game only when there is an explicit user hint, a clear collector
 * number format, or recognizable card text. Returns null when evidence is
 * insufficient; callers must then require manual review.
 */
export function detectGameFromSignals(input: {
  text?: string | null;
  cardNumber?: string | null;
  setCode?: string | null;
  gameHint?: string | null;
}): string | null {
  const hint = normalizeGameSlug(input.gameHint);
  if (hint) return hint;

  const num = (input.cardNumber ?? "").trim().toUpperCase();
  if (/^[A-Z]{2,4}\d{2}-[A-Z]{0,3}\d{3}$/.test(num)) {
    if (/^(?:OP|ST|EB|PRB)\d{2}-/.test(num)) return "one-piece";
    if (/^(?:BT|EX|ST|RB|LM|P)-?\d/.test(num)) return "digimon";
    return "yugioh";
  }
  if (/^[A-Z]{3}-EN\d{3}$/.test(num)) return "yugioh";
  if (/^[A-Z]{2,4}\d{2}-\d{3}$/.test(num)) return "one-piece";

  const text = [input.text, input.setCode].filter(Boolean).join(" ");
  if (!text.trim()) return null;

  let best: { gameSlug: string; matches: number } | null = null;
  for (const signal of TEXT_SIGNALS) {
    const matches = signal.patterns.filter((pattern) => pattern.test(text)).length;
    if (matches > 0 && (!best || matches > best.matches)) {
      best = { gameSlug: signal.gameSlug, matches };
    }
  }
  return best?.gameSlug ?? null;
}
