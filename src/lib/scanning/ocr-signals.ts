/**
 * Deterministic OCR & script signal extraction.
 * Parses independent, verifiable signals (collector numbers, set codes,
 * copyright years, language scripts, rarity symbols, variant keywords)
 * directly from raw OCR text lines so recognition never relies solely on
 * unverified LLM fields.
 */

export interface DeterministicOcrSignals {
  collectorNumbers: string[];
  setCodes: string[];
  copyrightYears: number[];
  detectedScriptLanguage: string | null;
  raritySymbols: string[];
  variantKeywords: string[];
}

const COLLECTOR_NUMBER_PATTERNS: RegExp[] = [
  // Pokémon / Lorcana / SWU style: 004/102, 215/203, TG05/TG30, SV049/SV122
  /\b([A-Z]{0,3}\d{1,4}\s*\/\s*[A-Z]{0,3}\d{1,4})\b/gi,
  // Yu-Gi-Oh! / One Piece / Digimon style: LOB-EN001, OP01-001, BT1-084, ST01-012
  /\b([A-Z]{2,5}\d{0,2}-[A-Z]{0,3}\d{2,4})\b/g,
  // Promo codes: SWSH039, SM210, SVP 085, PRM-001
  /\b((?:SWSH|SM|XY|BW|SVP|PR|PROMO)[-\s]?\d{2,4})\b/gi,
];

const COPYRIGHT_YEAR_REGEX = /\b(199\d|20[0-2]\d)\b/g;

// Printed Pokémon set codes that are commonly visible next to the collector number.
const PRINTED_SET_CODE_REGEX =
  /\b(?:BASE\d|SWSH\d{1,2}|SVP|SWSHP|SV\d{1,2}(?:PT5)?|SVI|PAL|OBF|MEW|PAR|PAF|TEF|TWM|SFA|SCR|SSP|PRE|JTG|DRI|CEL|EVO|HIF|CEC|SSH|RCL|DAA|CPA|VIV|SHF|BST|CRE|EVS|FST|BRS|ASR|LOR|SIT|CRZ|PGO)\b/gi;

const RARITY_TOKEN_MAP: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\b(?:SAR|SIR)\b/i, canonical: "special illustration rare" },
  { pattern: /\b(?:SSR)\b/i, canonical: "shiny ultra rare" },
  { pattern: /\b(?:AR|IR|CHR|CSR)\b/i, canonical: "illustration rare" },
  { pattern: /\bACE\b/, canonical: "ace spec rare" },
  { pattern: /★★★|\b(?:HR|HYPER RARE)\b/i, canonical: "hyper rare" },
  { pattern: /\b(?:UR|ULTRA RARE)\b/i, canonical: "ultra rare" },
  { pattern: /\b(?:SEC|QCSR|SECRET RARE)\b/i, canonical: "secret rare" },
  { pattern: /\b(?:SR|SUPER RARE)\b/i, canonical: "super rare" },
  { pattern: /\b(?:MYTHIC|M)\b/, canonical: "mythic" },
  { pattern: /★★|\bRR\b/, canonical: "double rare" },
  { pattern: /\bPROMO\b/i, canonical: "promo" },
  { pattern: /★/, canonical: "rare" },
  { pattern: /◆/, canonical: "uncommon" },
  { pattern: /●/, canonical: "common" },
];

const VARIANT_PATTERNS: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\b1st\s*edition\b/i, canonical: "first_edition" },
  { pattern: /\breverse\s*holo\b/i, canonical: "reverse_holo" },
  { pattern: /\balt(?:ernate)?\s*art\b/i, canonical: "alt_art" },
  { pattern: /\bfull\s*art\b/i, canonical: "full_art" },
  { pattern: /\bpromo\b/i, canonical: "promo" },
  { pattern: /\bprerelease\b/i, canonical: "prerelease" },
  { pattern: /\bstaff\b/i, canonical: "staff" },
  { pattern: /\b25th\b/i, canonical: "25th_anniversary" },
  { pattern: /\be-?reader\b/i, canonical: "e_reader" },
  { pattern: /\bshowcase\b/i, canonical: "showcase" },
  { pattern: /\bborderless\b/i, canonical: "borderless" },
  { pattern: /\bextended\s*art\b/i, canonical: "extended_art" },
  { pattern: /\bshadowless\b/i, canonical: "shadowless" },
  { pattern: /\betched\b/i, canonical: "etched" },
  { pattern: /\b(?:psa|bgs|cgc)\s*\d{1,2}(?:\.\d)?\b/i, canonical: "graded" },
];

export function detectLanguageFromText(text: string): string | null {
  if (!text.trim()) return null;
  // Hiragana or Katakana -> Japanese (definitive)
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(text)) return "ja";
  // Explicit JP set/language footer marker (e.g. MTG "NEO · JP")
  if (/(?:^|[\s·•|])JP(?:$|[\s·•|])/i.test(text)) return "ja";
  // Hangul -> Korean (definitive)
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(text)) return "ko";
  // Pure CJK ideographs without Kana could be Chinese or Kanji-only Japanese;
  // do not force "zh" if ambiguous, let Vision language disambiguate.
  // German-specific characters / words
  if (/[ßäöüÄÖÜ]/.test(text) && /\b(?:KP|Schwäche|Rückzug|Zauber)\b/i.test(text)) {
    return "de";
  }
  // French-specific card terms
  if (/\b(?:PV|Faiblesse|Retraite|Évolution|Créature)\b/i.test(text)) {
    return "fr";
  }
  // Spanish-specific card terms
  if (/\b(?:PS|Debilidad|Retirada|Criatura|Hechizo)\b/i.test(text)) {
    return "es";
  }
  return null;
}

export function extractDeterministicOcrSignals(
  ocrLines: string[]
): DeterministicOcrSignals {
  const joined = ocrLines.join(" ");
  const collectorNumbers = new Set<string>();
  const setCodes = new Set<string>();
  const copyrightYears = new Set<number>();
  const raritySymbols = new Set<string>();
  const variantKeywords = new Set<string>();

  for (const pattern of COLLECTOR_NUMBER_PATTERNS) {
    const matches = joined.matchAll(pattern);
    for (const m of matches) {
      if (m[1]) {
        const normalized = m[1].replace(/\s+/g, "").toUpperCase();
        // Reject impossible fractions such as "7/0" that OCR picks up from rules text.
        const parts = normalized.split("/");
        if (parts.length === 2) {
          const numerator = Number.parseInt(parts[0].replace(/^\D+/, ""), 10);
          const denominator = Number.parseInt(parts[1].replace(/^\D+/, ""), 10);
          if (
            Number.isNaN(numerator) ||
            Number.isNaN(denominator) ||
            numerator <= 0 ||
            denominator <= 0
          ) {
            continue;
          }
        }
        collectorNumbers.add(normalized);
        const prefix = normalized.match(/^([A-Z]{2,5})-/);
        if (prefix) setCodes.add(prefix[1]);
      }
    }
  }

  for (const m of joined.matchAll(PRINTED_SET_CODE_REGEX)) {
    if (m[0]) setCodes.add(m[0].toUpperCase());
  }

  for (const m of joined.matchAll(COPYRIGHT_YEAR_REGEX)) {
    const yr = Number(m[1]);
    if (yr >= 1993 && yr <= 2030) copyrightYears.add(yr);
  }

  for (const { pattern, canonical } of RARITY_TOKEN_MAP) {
    if (pattern.test(joined)) raritySymbols.add(canonical);
  }

  for (const { pattern, canonical } of VARIANT_PATTERNS) {
    if (pattern.test(joined)) variantKeywords.add(canonical);
  }

  return {
    collectorNumbers: Array.from(collectorNumbers),
    setCodes: Array.from(setCodes),
    copyrightYears: Array.from(copyrightYears).sort((a, b) => a - b),
    detectedScriptLanguage: detectLanguageFromText(joined),
    raritySymbols: Array.from(raritySymbols),
    variantKeywords: Array.from(variantKeywords),
  };
}
