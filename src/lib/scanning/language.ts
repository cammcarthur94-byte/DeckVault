export type CatalogLanguageSource =
  | "provider_verified"
  | "provider_default"
  | "unknown";

export interface LanguageScanItemLike {
  language_override?: string | null;
  vision_raw?: unknown;
}

export interface LanguageCatalogCardLike {
  language?: string | null;
  language_source?: CatalogLanguageSource | null;
}

export interface LanguageConflict {
  vision: string;
  catalog: string;
}

export interface EffectiveLanguageResult {
  language: string;
  needsReview: boolean;
  conflict?: LanguageConflict;
}

export const ALLOWED_LANGUAGES = new Set([
  "en",
  "ja",
  "ko",
  "zh-hans",
  "zh-hant",
  "fr",
  "de",
  "es",
  "it",
  "pt",
]);

const LANGUAGE_ALIASES: Record<string, string> = {
  english: "en",
  eng: "en",
  en_us: "en",
  "en-us": "en",
  "en-gb": "en",
  japanese: "ja",
  jp: "ja",
  jpn: "ja",
  ja_jp: "ja",
  "ja-jp": "ja",
  korean: "ko",
  kor: "ko",
  kr: "ko",
  ko_kr: "ko",
  "ko-kr": "ko",
  chinese: "zh-hans",
  "simplified chinese": "zh-hans",
  "traditional chinese": "zh-hant",
  zh: "zh-hans",
  "zh-cn": "zh-hans",
  "zh-sg": "zh-hans",
  zh_hans: "zh-hans",
  "zh-hans": "zh-hans",
  "zh-tw": "zh-hant",
  "zh-hk": "zh-hant",
  zh_hant: "zh-hant",
  "zh-hant": "zh-hant",
  french: "fr",
  fra: "fr",
  fre: "fr",
  german: "de",
  deu: "de",
  ger: "de",
  spanish: "es",
  spa: "es",
  italian: "it",
  ita: "it",
  portuguese: "pt",
  por: "pt",
};

export function normalizeLanguageCode(
  raw?: string | null
): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase().replace(/_/g, "-");
  if (!cleaned) return null;
  const direct = LANGUAGE_ALIASES[cleaned];
  if (direct) return direct;
  const base = cleaned.split("-")[0];
  const aliased = LANGUAGE_ALIASES[base] ?? base;
  return ALLOWED_LANGUAGES.has(aliased) ? aliased : null;
}

function getVisionLanguage(item: LanguageScanItemLike): string | null {
  const vision = item.vision_raw;
  if (!vision || typeof vision !== "object") return null;
  const raw = (vision as Record<string, unknown>).language;
  return typeof raw === "string" ? normalizeLanguageCode(raw) : null;
}

/**
 * Single shared language resolver for mobile save, bulk add, variant keys,
 * and scan review routing.
 */
export function resolveEffectiveLanguage(
  item: LanguageScanItemLike,
  card: LanguageCatalogCardLike | null | undefined
): EffectiveLanguageResult {
  const override = normalizeLanguageCode(item.language_override);
  if (override) return { language: override, needsReview: false };

  const visionLang = getVisionLanguage(item);
  const catalogLang = normalizeLanguageCode(card?.language);
  const isCatalogDefault = card?.language_source === "provider_default";

  if (visionLang && (!catalogLang || isCatalogDefault)) {
    return { language: visionLang, needsReview: false };
  }

  if (visionLang && catalogLang && visionLang !== catalogLang) {
    return {
      language: catalogLang,
      needsReview: true,
      conflict: { vision: visionLang, catalog: catalogLang },
    };
  }

  return {
    language: catalogLang || visionLang || "en",
    needsReview: false,
  };
}
