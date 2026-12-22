/**
 * Verified attribute normalization for duplicate detection.
 *
 * Only explicit, well-known aliases are treated as equal (for example
 * "NM" and "Near Mint", or "Holofoil" and "Holo Foil"). Unknown values are
 * only trimmed, lowercased, and whitespace-collapsed. Different finishes,
 * rarities, editions, or conditions are never assumed to be equal.
 */

function baseText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim().toLowerCase().replace(/\s+/g, " ");
}

function aliasKey(value: unknown): string {
  return baseText(value)
    .replace(/[_\-\/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const CONDITION_ALIASES: Record<string, string> = {
  nm: "near_mint",
  "near mint": "near_mint",
  nearmint: "near_mint",
  mint: "near_mint",
  "gem mint": "near_mint",
  lp: "lightly_played",
  sp: "lightly_played",
  "light played": "lightly_played",
  "lightly played": "lightly_played",
  "slightly played": "lightly_played",
  excellent: "lightly_played",
  mp: "moderately_played",
  "moderately played": "moderately_played",
  "mid played": "moderately_played",
  good: "moderately_played",
  hp: "heavily_played",
  "heavily played": "heavily_played",
  played: "heavily_played",
  dmg: "damaged",
  damaged: "damaged",
  damage: "damaged",
  poor: "damaged",
};

const FINISH_ALIASES: Record<string, string> = {
  nonfoil: "non_foil",
  "non foil": "non_foil",
  "nonfoil holo": "non_foil",
  normal: "non_foil",
  standard: "non_foil",
  regular: "non_foil",
  plain: "non_foil",
  holo: "holo_foil",
  foil: "holo_foil",
  holofoil: "holo_foil",
  "holo foil": "holo_foil",
  "foil holo": "holo_foil",
  "reverse holo": "reverse_holo",
  "reverse holofoil": "reverse_holo",
  "reverse holo foil": "reverse_holo",
  "reverse foil": "reverse_holo",
  "rev holo": "reverse_holo",
  etched: "etched",
  "etched holo": "etched",
  "etched foil": "etched",
};

const LANGUAGE_ALIASES: Record<string, string> = {
  en: "en",
  eng: "en",
  english: "en",
  ja: "ja",
  jp: "ja",
  jpn: "ja",
  japanese: "ja",
  zh: "zh",
  chi: "zh",
  chinese: "zh",
  chs: "zh",
  cht: "zh",
  ko: "ko",
  kr: "ko",
  kor: "ko",
  korean: "ko",
  de: "de",
  ger: "de",
  deu: "de",
  german: "de",
  deutsch: "de",
  fr: "fr",
  fra: "fr",
  fre: "fr",
  french: "fr",
  es: "es",
  spa: "es",
  spanish: "es",
  it: "it",
  ita: "it",
  italian: "it",
  pt: "pt",
  por: "pt",
  portuguese: "pt",
  ru: "ru",
  rus: "ru",
  russian: "ru",
  nl: "nl",
  dut: "nl",
  dutch: "nl",
  pl: "pl",
  pol: "pl",
  polish: "pl",
};

const EDITION_ALIASES: Record<string, string> = {
  "1st edition": "first_edition",
  "first edition": "first_edition",
  "1st ed": "first_edition",
  "first ed": "first_edition",
  "1st": "first_edition",
  first: "first_edition",
  "1 edition": "first_edition",
  unlimited: "unlimited",
  "unlimited edition": "unlimited",
  unl: "unlimited",
};

const GRADING_STATUS_ALIASES: Record<string, string> = {
  raw: "raw",
  ungraded: "raw",
  "not graded": "raw",
  none: "raw",
  graded: "graded",
  slabbed: "graded",
  encased: "graded",
};

export function normalizeCondition(value: unknown): string {
  if (!baseText(value)) return "";
  return CONDITION_ALIASES[aliasKey(value)] ?? baseText(value);
}

export function normalizeFinish(value: unknown): string {
  if (!baseText(value)) return "";
  return FINISH_ALIASES[aliasKey(value)] ?? baseText(value);
}

export function normalizeLanguage(value: unknown): string {
  if (!baseText(value)) return "";
  return LANGUAGE_ALIASES[aliasKey(value)] ?? baseText(value);
}

export function normalizeEdition(value: unknown): string {
  if (!baseText(value)) return "";
  return EDITION_ALIASES[aliasKey(value)] ?? baseText(value);
}

export function normalizeGradingStatus(value: unknown): string {
  if (!baseText(value)) return "";
  return GRADING_STATUS_ALIASES[aliasKey(value)] ?? baseText(value);
}

/** Strips a leading "#", spaces, and leading zeros from each collector part. */
export function normalizeCollectorNumberKey(value: unknown): string {
  const raw = baseText(value);
  if (!raw) return "";
  return raw
    .replace(/^#/, "")
    .replace(/\s+/g, "")
    .split("/")
    .map((part) => part.replace(/^0+(?=\d)/, ""))
    .join("/")
    .toUpperCase();
}

export function normalizeSetCode(value: unknown): string {
  return aliasKey(value);
}

export function normalizeSetName(value: unknown): string {
  return baseText(value);
}

/** Generic text comparison key: lowercase, trimmed, single spaces. */
export function normalizePlainText(value: unknown): string {
  return baseText(value);
}

/**
 * Comparison key for one inventory identity field. Fields without a verified
 * alias table use plain normalized text, so distinct values stay distinct.
 */
export function normalizeDuplicateFieldValue(
  field: string,
  value: unknown
): string {
  switch (field) {
    case "condition":
      return normalizeCondition(value);
    case "finish":
      return normalizeFinish(value);
    case "language":
      return normalizeLanguage(value);
    case "edition":
      return normalizeEdition(value);
    case "grading_status":
      return normalizeGradingStatus(value);
    case "card_number":
      return normalizeCollectorNumberKey(value);
    case "set_code":
      return normalizeSetCode(value);
    default:
      return normalizePlainText(value);
  }
}

