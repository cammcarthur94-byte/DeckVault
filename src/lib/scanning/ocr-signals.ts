/**
 * Deterministic OCR & script signal extraction.
 * Parses independent, verifiable signals (collector numbers, set codes,
 * copyright years, language scripts, rarity symbols, variant keywords)
 * directly from raw OCR text lines across all supported TCGs so recognition
 * never relies solely on unverified LLM fields.
 */

import { extractYugiohLanguageFromSetCode } from "@/lib/scanning/game-rules";

export interface DeterministicOcrSignals {
  collectorNumbers: string[];
  setCodes: string[];
  copyrightYears: number[];
  detectedScriptLanguage: string | null;
  raritySymbols: string[];
  variantKeywords: string[];
}

const COLLECTOR_NUMBER_PATTERNS: RegExp[] = [
  // Riftbound style: OGN-001/298, OGN-001a, SFD-042/220
  /\b([A-Z]{3}-\d{2,3}[A-Z]?(?:\/\d{2,3})?)\b/g,
  // Pokémon / Lorcana / MTG / SWU fraction style: 004/102, 215/203, TG05/TG30, SV049/SV122, 207/204
  /\b([A-Z]{0,3}\d{1,4}[A-Z★]?\s*\/\s*[A-Z]{0,3}\d{1,4})\b/gi,
  // Yu-Gi-Oh! / One Piece / Digimon style: LOB-EN001, RA01-EN001, STBL-DE040, OP01-001, BT1-084, ST01-012, P-001
  /\b([A-Z]{1,5}\d{0,2}-[A-Z]{0,3}\d{2,4})\b/g,
  // Promo codes: SWSH039, SM210, SVP 085, PRM-001
  /\b((?:SWSH|SM|XY|BW|SVP|PR|PROMO)[-\s]?\d{2,4})\b/gi,
  // MTG suffixed collector numbers (e.g. 256★, 0451a)
  /\b(\d{3,4}[a-z★])\b/g,
];

const COPYRIGHT_YEAR_REGEX = /\b(199\d|20[0-2]\d)\b/g;

// Printed Pokémon set codes commonly visible next to the collector number.
const PRINTED_SET_CODE_REGEX =
  /\b(?:BASE\d|SWSH\d{1,2}|SVP|SWSHP|SV\d{1,2}(?:PT5)?|SVI|PAL|OBF|MEW|PAR|PAF|TEF|TWM|SFA|SCR|SSP|PRE|JTG|DRI|CEL|EVO|HIF|CEC|SSH|RCL|DAA|CPA|VIV|SHF|BST|CRE|EVS|FST|BRS|ASR|LOR|SIT|CRZ|PGO|OGN|SFD)\b/gi;

// Lorcana footer pattern: "207/204 · EN · 1" -> captures language & trailing set number
const LORCANA_FOOTER_REGEX =
  /\b(\d{1,3}\/\d{2,3})\s*[·•|]\s*(EN|FR|DE|IT|ES|JA)\s*[·•|]\s*(\d{1,2})\b/gi;

// MTG footer pattern: "LTR · EN", "MH3 · JP", "NEO · DE"
const MTG_FOOTER_REGEX =
  /\b([A-Z0-9]{3,5})\s*[·•|]\s*(EN|JA|JP|DE|FR|ES|IT|PT|KO|ZH)\b/g;

const RARITY_TOKEN_MAP: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\b(?:SAR|SIR)\b/i, canonical: "special illustration rare" },
  { pattern: /\b(?:SSR)\b/i, canonical: "shiny ultra rare" },
  { pattern: /\b(?:AR|IR|CHR|CSR)\b/i, canonical: "illustration rare" },
  { pattern: /\bACE\b/, canonical: "ace spec rare" },
  { pattern: /★★★|\b(?:HR|HYPER RARE)\b/i, canonical: "hyper rare" },
  { pattern: /\b(?:QCSR|QCR|QUARTER CENTURY SECRET RARE)\b/i, canonical: "quarter century secret rare" },
  { pattern: /\b(?:UTR|ULTIMATE RARE)\b/i, canonical: "ultimate rare" },
  { pattern: /\b(?:COLLECTOR'?S RARE)\b/i, canonical: "collector's rare" },
  { pattern: /\b(?:UR|ULTRA RARE)\b/i, canonical: "ultra rare" },
  { pattern: /\b(?:SEC|SCR|SECRET RARE)\b/i, canonical: "secret rare" },
  { pattern: /\b(?:SR|SUPER RARE)\b/i, canonical: "super rare" },
  { pattern: /\b(?:ENCHANTED)\b/i, canonical: "enchanted" },
  { pattern: /\b(?:ICONIC)\b/i, canonical: "iconic" },
  { pattern: /\b(?:EPIC)\b/i, canonical: "epic" },
  { pattern: /\b(?:LEGENDARY)\b/i, canonical: "legendary" },
  { pattern: /\b(?:SHOWCASE)\b/i, canonical: "showcase" },
  { pattern: /\b(?:MYTHIC|M)\b/, canonical: "mythic" },
  { pattern: /★★|\bRR\b/, canonical: "double rare" },
  { pattern: /\bPROMO\b/i, canonical: "promo" },
  { pattern: /★/, canonical: "rare" },
  { pattern: /◆/, canonical: "uncommon" },
  { pattern: /●/, canonical: "common" },
];

const VARIANT_PATTERNS: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\b1st\s*edition\b/i, canonical: "first_edition" },
  { pattern: /\blimited\s*edition\b/i, canonical: "limited_edition" },
  { pattern: /\breverse\s*holo\b/i, canonical: "reverse_holo" },
  { pattern: /\balt(?:ernate)?\s*art\b/i, canonical: "alt_art" },
  { pattern: /\bparallel\b/i, canonical: "parallel" },
  { pattern: /\bmanga\s*rare\b/i, canonical: "manga_rare" },
  { pattern: /\bovernumbered\b/i, canonical: "overnumbered" },
  { pattern: /\bfull\s*art\b/i, canonical: "full_art" },
  { pattern: /\bpromo\b/i, canonical: "promo" },
  { pattern: /\bprerelease\b/i, canonical: "prerelease" },
  { pattern: /\bstaff\b/i, canonical: "staff" },
  { pattern: /\b25th\b/i, canonical: "25th_anniversary" },
  { pattern: /\be-?reader\b/i, canonical: "e_reader" },
  { pattern: /\bshowcase\b/i, canonical: "showcase" },
  { pattern: /\bborderless\b/i, canonical: "borderless" },
  { pattern: /\bextended\s*art\b/i, canonical: "extended_art" },
  { pattern: /\bdouble[- ]faced\b/i, canonical: "double_faced" },
  { pattern: /\bshadowless\b/i, canonical: "shadowless" },
  { pattern: /\betched\b/i, canonical: "etched" },
  { pattern: /\bsigned\b/i, canonical: "signed" },
  { pattern: /\b(?:psa|bgs|cgc|tag)\s*\d{1,2}(?:\.\d)?\b/i, canonical: "graded" },
];

export function detectLanguageFromText(text: string): string | null {
  if (!text.trim()) return null;
  // Hiragana or Katakana -> Japanese (definitive)
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(text)) return "ja";
  // Explicit JP set/language footer marker (e.g. MTG "NEO · JP")
  if (/(?:^|[\s·•|])JP(?:$|[\s·•|])/i.test(text)) return "ja";
  // Hangul -> Korean (definitive)
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(text)) return "ko";
  // Yu-Gi-Oh! regional set code infix (e.g. STBL-DE040, RC04-JP001)
  const ygoCodeMatch = text.match(/\b[A-Z0-9]{2,6}-(?:DE|FR|IT|SP|ES|PT|JP|KR)\d{2,4}\b/i);
  if (ygoCodeMatch) {
    const ygoLang = extractYugiohLanguageFromSetCode(ygoCodeMatch[0]);
    if (ygoLang) return ygoLang;
  }
  // German-specific characters / words
  if (/[ßäöüÄÖÜ]/.test(text) && /\b(?:KP|Schwäche|Rückzug|Zauber|Kreatur)\b/i.test(text)) {
    return "de";
  }
  // French-specific card terms
  if (/\b(?:PV|Faiblesse|Retraite|Évolution|Créature|Éphémère)\b/i.test(text)) {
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

  // Lorcana footer: "207/204 · EN · 1"
  for (const m of joined.matchAll(LORCANA_FOOTER_REGEX)) {
    if (m[1]) collectorNumbers.add(m[1].replace(/\s+/g, "").toUpperCase());
    if (m[3]) setCodes.add(m[3].toUpperCase());
  }

  // MTG footer: "LTR · EN", "MH3 · JP"
  for (const m of joined.matchAll(MTG_FOOTER_REGEX)) {
    if (m[1]) setCodes.add(m[1].toUpperCase());
  }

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
        const prefix = normalized.match(/^([A-Z]{2,5}\d{0,2})-/);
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
