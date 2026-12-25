export interface FinishOption {
  value: string;
  label: string;
}

const POKEMON_FINISH_OPTIONS: FinishOption[] = [
  { value: "normal", label: "Non-Holo" },
  { value: "reverseHolofoil", label: "Reverse Holo" },
  { value: "holofoil", label: "Holo" },
];

const FOIL_PAIR_OPTIONS: FinishOption[] = [
  { value: "non-foil", label: "Non-Foil" },
  { value: "foil", label: "Foil" },
];

const FOIL_ETCHED_OPTIONS: FinishOption[] = [
  ...FOIL_PAIR_OPTIONS,
  { value: "etched", label: "Etched Foil" },
];

const GAME_FINISH_OPTIONS: Record<string, FinishOption[]> = {
  pokemon: POKEMON_FINISH_OPTIONS,
  mtg: FOIL_ETCHED_OPTIONS,
  yugioh: FOIL_ETCHED_OPTIONS,
  lorcana: [
    { value: "non-foil", label: "Non-Foil" },
    { value: "foil", label: "Cold Foil" },
  ],
  "one-piece": FOIL_PAIR_OPTIONS,
  riftbound: FOIL_PAIR_OPTIONS,
  "star-wars-unlimited": FOIL_PAIR_OPTIONS,
  "flesh-and-blood": FOIL_ETCHED_OPTIONS,
  digimon: FOIL_PAIR_OPTIONS,
  "dragon-ball-super": FOIL_PAIR_OPTIONS,
  naruto: FOIL_PAIR_OPTIONS,
  sports: [
    { value: "Base", label: "Base" },
    { value: "Parallel", label: "Parallel" },
    { value: "Autograph", label: "Autograph" },
  ],
};

const DEFAULT_FINISH_OPTIONS = FOIL_ETCHED_OPTIONS;

function finishKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function fallbackFinishLabel(value: string): string {
  const key = finishKey(value);
  if (
    key === "normal" ||
    key === "nonfoil" ||
    key === "nonholo" ||
    key === "standard"
  ) {
    return "Non-Holo";
  }
  if (key === "holofoil" || key === "holo") return "Holo";
  if (key === "reverseholofoil" || key === "reverseholo") {
    return "Reverse Holo";
  }
  return value
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Returns the finish choices for a game, keeping any extra finishes the row
 * already has (current value or catalog-supported variants).
 */
export function getGameFinishOptions(
  gameSlug: string | null | undefined,
  extras: Array<string | null | undefined> = []
): FinishOption[] {
  const slug = (gameSlug ?? "").trim().toLowerCase();
  const base = GAME_FINISH_OPTIONS[slug] ?? DEFAULT_FINISH_OPTIONS;
  const result: FinishOption[] = [];
  const seen = new Set<string>();

  for (const option of base) {
    const key = finishKey(option.value);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(option);
  }

  for (const raw of extras) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const value = raw.trim();
    const key = finishKey(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push({ value, label: fallbackFinishLabel(value) });
  }

  return result;
}
