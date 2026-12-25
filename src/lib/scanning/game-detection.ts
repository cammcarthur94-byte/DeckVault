import { SUPPORTED_GAME_SLUGS } from "@/lib/config/games";

const GAME_ALIASES: Record<string, string> = {
  pokemon: "pokemon",
  "pokémon": "pokemon",
  pokemontcg: "pokemon",
  mtg: "mtg",
  magic: "mtg",
  "magic-the-gathering": "mtg",
  "magic: the gathering": "mtg",
  yugioh: "yugioh",
  "yu-gi-oh": "yugioh",
  "yu-gi-oh!": "yugioh",
  riftbound: "riftbound",
  "rift-bound": "riftbound",
  lorcana: "lorcana",
  "disney-lorcana": "lorcana",
  "disney lorcana": "lorcana",
  "one-piece": "one-piece",
  onepiece: "one-piece",
  "one piece": "one-piece",
  "one piece card game": "one-piece",
  naruto: "naruto",
  "naruto card game": "naruto",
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
      /\b(?:legendary\s+creature|creature\s+[—-])\b/i,
      /\bwizards\s+of\s+the\s+coast\b/i,
    ],
  },
  {
    gameSlug: "yugioh",
    patterns: [
      /\byu-?gi-?oh!?\b/i,
      /\b(?:ATK|DEF)\s*\/\s*\d+/i,
      /\b(?:fusion|synchro|xyz|link)\s+monster\b/i,
      /\b(?:spell|trap)\s+card\b/i,
      /\btribute\s+summon\b/i,
      /\b(?:kazuki\s+takahashi|studio\s+dice)\b/i,
    ],
  },
  {
    gameSlug: "lorcana",
    patterns: [
      /\bdisney\s+lorcana\b/i,
      /\b(?:inkwell|sing\s+together|storyborn|dreamborn|floodborn)\b/i,
      /\bravensburger\b/i,
      /\b\d{1,3}\/\d{2,3}\s*[·•|]\s*(?:EN|FR|DE|IT)\s*[·•|]\s*\d{1,2}\b/i,
    ],
  },
  {
    gameSlug: "one-piece",
    patterns: [
      /\bone\s+piece\b/i,
      /\b(?:don!!|counter\s*\+\d+)\b/i,
      /\b(?:eiichiro\s+oda|bandai)\b/i,
    ],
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
    patterns: [
      /\briftbound\b/i,
      /\bleague\s+of\s+legends\b/i,
      /\briot\s+games\b/i,
      /\b(?:champion\s+legend|battlefield|rune\s+deck)\b/i,
    ],
  },
  {
    gameSlug: "dragon-ball-super",
    patterns: [
      /\bdragon\s*ball\s+super\b/i,
      /\b(?:dbs\s+masters|fusion\s+world|dragon\s+ball\s+super\s+card\s+game)\b/i,    ],
  },
  {
    gameSlug: "naruto",
    patterns: [/\bnaruto\b/i, /\bninja\s+card\b/i],
  },
  {
    gameSlug: "sports",
    patterns: [
      /\b(?:topps|panini|upper\s+deck|prizm|optic|mosaic|donruss|fleer|rookie\s+card|young\s+guns)\b/i,
      /\b(?:nba|nfl|mlb|nhl|soccer|basketball|baseball|football|hockey)\b/i,
      /\b(?:psa|bgs|sgc|cgc)\b/i,
    ],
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
  const code = (input.setCode ?? "").trim().toUpperCase();

  const textLower = [input.text, input.cardNumber, input.setCode]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  // Dragon Ball Super codes: FB01-001 / FS01-001 (Fusion World) and BT/SD/EX (Masters)
  if (/^(?:FB|FS)\d{2}-\d{3}$/.test(num)) return "dragon-ball-super";
  if (/^(?:BT|SD|EX)\d{2}-\d{3}$/.test(num)) {
    if (/dragon\s*ball|\bdbs\b|fusion\s+world|masters/.test(textLower)) {
      return "dragon-ball-super";
    }
  }

  // One Piece codes: OP01-001, OP05-119, ST01-001, EB01-012, PRB01-001, P-001
  if (/^(?:OP|ST|EB|PRB)\d{2}-\d{3}$/.test(num)) return "one-piece";
  if (/^P-\d{3}$/.test(num) && (code === "P" || /one\s*piece/i.test(input.text ?? ""))) {
    return "one-piece";
  }

  // Riftbound codes: OGN-001/298, OGN-001a, SFD-042/220, PRO-001
  if (/^(?:OGN|SFD|PRO)-\d{2,3}[A-Z]?(?:\/\d{2,3})?$/.test(num)) {
    return "riftbound";
  }
  if (/^(?:OGN|SFD)$/.test(code)) return "riftbound";

  // Yu-Gi-Oh! regional set codes: LOB-EN001, RA01-EN001, STBL-DE040, RC04-JP001
  if (/^[A-Z0-9]{2,6}-(EN|DE|FR|IT|SP|ES|PT|JP|KR|AE|TC|SC)\d{2,4}$/.test(num)) {
    return "yugioh";
  }

  // Digimon codes: BT1-084, BT15-001, EX01-001, RB01-001
  if (/^(?:BT|EX|RB|LM)\d{1,2}-\d{3}$/.test(num)) return "digimon";

  // Generic legacy Yu-Gi-Oh! (e.g. LOB-001, MRD-143) vs One Piece fallback
  if (/^[A-Z]{2,4}\d{0,2}-[A-Z]{0,3}\d{3}$/.test(num)) {
    if (/^(?:OP|ST|EB|PRB)\d{2}-/.test(num)) return "one-piece";
    if (/^(?:BT|EX|ST|RB|LM|P)-?\d/.test(num)) return "digimon";
    return "yugioh";
  }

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
