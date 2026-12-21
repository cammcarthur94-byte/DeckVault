import type {
  ConditionEstimate,
  VisionExtractionResult,
} from "@/lib/scanning/types";
import { runLocalOcr, type LocalOcrResult } from "@/lib/scanning/local-ocr";
import {
  detectGameFromSignals,
  normalizeGameSlug,
} from "@/lib/scanning/game-detection";
import { extractDeterministicOcrSignals } from "@/lib/scanning/ocr-signals";
import {
  inferRarityFromCardIdentifiers,
  isSecretRareNumber,
  normalizeRaritySymbol,
  resolveSetFromSymbols,
} from "@/lib/scanning/symbol-catalog";
import { withExponentialBackoff } from "@/lib/reliability/retry";

// Concise metadata-only prompt: explicitly forbids transcribing full rules/flavor text
// so Gemini never triggers RECITATION filters on iconic cards (e.g. Base Set Charizard).
const EXTRACTION_PROMPT = `Identify this trading card's cataloging metadata only.
DO NOT transcribe attack descriptions, rules text, or flavor text.
Return ONLY valid JSON matching this schema:
{
  "gameSlug": "pokemon" | "mtg" | "yugioh" | "riftbound" | "lorcana" | "one-piece" | "naruto" | "star-wars-unlimited" | "flesh-and-blood" | "digimon" | "dragon-ball-super" | "sports" | null,
  "cardName": string | null,
  "cardNumber": string | null,
  "setName": string | null,
  "setCode": string | null,
  "setSymbolDescription": string | null,
  "raritySymbol": string | null,
  "language": "en" | "ja" | "fr" | "de" | "es" | "it" | "pt" | "ko" | "zh" | null,
  "finishHint": "non-foil" | "foil" | "holo" | "reverse_holo" | "etched" | null,
  "editionHint": "1st_edition" | "unlimited" | "shadowless" | "promo" | null,
  "variantHints": string[],
  "copyrightYear": number | null,
  "isGraded": boolean,
  "identifierLines": string[],
  "isAdequateForCondition": boolean,
  "conditionEstimate": "near_mint" | "lightly_played" | "moderately_played" | "heavily_played" | "damaged" | "review_required",
  "qualityNotes": string[]
}
Rules:
- Carefully inspect the SET SYMBOL / EXPANSION ICON and printed set code:
  * Pokémon: check bottom-left 3-letter code box (e.g. SVI, PAL, OBF, MEW, PAR, TEF, TWM, SCR, SSP, PRE) OR bottom-right/middle-right expansion icon (e.g. fossil hand, vileplume flower, bold R, curved claw marks, 25th Pikachu head). Put a concise visual description in setSymbolDescription and the printed code in setCode.
  * MTG: check middle-right expansion icon and bottom-left 3-letter set code.
  * Yu-Gi-Oh!/One Piece/Digimon: check middle-right or bottom-right set code (e.g. LOB-EN001, OP01-001, BT1-084).
- Carefully inspect the RARITY SYMBOL (exact shape, count, fill vs outline, AND color):
  * Pokémon (English visual symbol -> Japanese code):
    - 1 black circle (●) / JP "C" = Common
    - 1 black diamond (◆) / JP "U" = Uncommon
    - 1 black star (★) / JP "R" = Rare
    - 2 black stars (★★) / JP "RR" = Double Rare
    - 1 pink/magenta star / JP "ACE" = Ace Spec Rare (report "pink star" or "ACE")
    - 1 SOLID gold star / JP "AR" = Illustration Rare (report "one solid gold star" or "AR")
    - 2 SOLID silver/white stars / JP "SR" = Ultra Rare (report "two silver stars" or "SR")
    - 2 SOLID gold stars / JP "SAR" = Special Illustration Rare (report "two solid gold stars" or "SAR")
    - 3 SOLID gold stars / JP "UR" = Hyper Rare (report "three solid gold stars" or "UR")
    - 1 HOLLOW/OUTLINED gold star / JP "S" = Shiny Rare (report "one hollow gold star" or "S")
    - 2 HOLLOW/OUTLINED gold stars / JP "SSR" = Shiny Ultra Rare (report "two hollow gold stars" or "SSR")
    - Black star with "PROMO" / JP boxed "PROMO" = Black Star Promo (report "black star promo")
    - CRITICAL — Cross-check RARITY using CARD IDENTIFIERS (never leave raritySymbol null when card identifiers reveal it!):
      * Collector number <= set denominator (e.g. 057/191) + lowercase "ex" in cardName => ALWAYS Double Rare ("two black stars"), even if the Tera/crystal border looks shiny or full-bleed!
      * Collector number <= set denominator + "V" / "VMAX" / "VSTAR" / "GX" / "EX" => Double Rare / Holo Rare V.
      * Collector number > set denominator (e.g. 223/217, 276/217, 152/151) => NEVER Common/Uncommon/Double Rare:
        - Non-ex full-scene illustration => Illustration Rare ("one solid gold star")
        - ex/V/VMAX full-scene illustration => Special Illustration Rare ("two solid gold stars")
        - Full-art textured solid-background ex/Trainer => Ultra Rare ("two silver stars")
        - Gold metallic card => Hyper Rare ("three solid gold stars")
      * Promo prefix in cardNumber (SWSH###, SVP ###, SM###, XY###, PR-SV) => "black star promo".
      * Pink/magenta card border or "ACE SPEC" banner => "pink star".
  * MTG: expansion icon color ("black symbol"=Common, "silver symbol"=Uncommon, "gold symbol"=Rare, "orange-red symbol"=Mythic) plus bottom-left letter (C/U/R/M).
  * Lorcana: bottom-center icon ("grey circle", "white book", "bronze triangle", "silver diamond", "gold pentagon", "rainbow hexagon").
- Inspect stamps & frame cues for editionHint/variantHints: 1st_edition stamp, shadowless, e_reader bottom-left logo, reverse_holo (holo text box or set-logo art stamp), 25th_anniversary stamp, prerelease, promo, full_art, alt_art, borderless, showcase.
- Finish & edition hints (BE CONSERVATIVE — leave null if unsure!):
  * Only set finishHint when clearly visible: set "reverse_holo" ONLY when the card body/text box (outside the art box) has a visible metallic/patterned sheen; set "holo"/"foil" when artwork/card clearly has holographic foil; set "non-foil" when clearly matte/flat. If lighting glare makes finish uncertain, set finishHint to null!
  * Only set editionHint to "1st_edition" or "shadowless" when that literal stamp/layout is visibly present. For modern/standard cards or promos, leave editionHint as null (put "promo" in variantHints instead).
- Read cardName (exact printed card title ONLY — never include HP, stage, or attack text; use straight ASCII apostrophe '), cardNumber (exact printed numerator/denominator e.g. "69/100", "062/193", "LOB-EN001", "SWSH039"), and copyrightYear directly from the image.
- Keep identifierLines to at most 4 short strings (title, collector number, set code, copyright year ONLY — never rules/flavor text).
- NEVER invent a market price. Leave unknown fields as null.
- Set isAdequateForCondition=false and conditionEstimate="review_required" if blurry, glared, or cropped.`;

interface RawVisionJson {
  gameSlug?: string | null;
  cardName?: string | null;
  cardNumber?: string | null;
  setName?: string | null;
  setCode?: string | null;
  setSymbolDescription?: string | null;
  raritySymbol?: string | null;
  language?: string | null;
  finishHint?: string | null;
  editionHint?: string | null;
  variantHints?: string[];
  copyrightYear?: number | string | null;
  isGraded?: boolean;
  identifierLines?: string[];
  ocrLines?: string[];
  isAdequateForCondition?: boolean;
  conditionEstimate?: ConditionEstimate;
  qualityNotes?: string[];
}

function parseVisionJson(
  text: string,
  provider: "gemini" | "openai",
  hasBackImage: boolean,
  gameHint?: string | null,
  localOcr: LocalOcrResult | null = null,
  languageHint?: string | null
): VisionExtractionResult {
  const cleaned = text
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  const parsed = JSON.parse(cleaned) as RawVisionJson;

  const validConditions = new Set<ConditionEstimate>([
    "near_mint",
    "lightly_played",
    "moderately_played",
    "heavily_played",
    "damaged",
    "review_required",
  ]);

  const cond: ConditionEstimate =
    parsed.conditionEstimate && validConditions.has(parsed.conditionEstimate)
      ? parsed.conditionEstimate
      : "review_required";

  const isAdequate =
    Boolean(parsed.isAdequateForCondition) && cond !== "review_required";

  const rawLines = Array.isArray(parsed.identifierLines)
    ? parsed.identifierLines
    : Array.isArray(parsed.ocrLines)
      ? parsed.ocrLines
      : [];
  const ocrLines = rawLines.slice(0, 12);

  // Deterministic signals from Gemini output (not independent evidence).
  const det = extractDeterministicOcrSignals([
    ...(parsed.cardName ? [parsed.cardName] : []),
    ...ocrLines,
  ]);
  // Independent local Tesseract OCR signals parsed from the actual image.
  const localSignals = localOcr
    ? extractDeterministicOcrSignals(localOcr.lines)
    : null;
  const localAvailable = Boolean(localOcr && localOcr.lines.length > 0);

  const mergedVariants = Array.from(
    new Set([
      ...(Array.isArray(parsed.variantHints) ? parsed.variantHints : []),
      ...det.variantKeywords,
      ...(localSignals?.variantKeywords ?? []),
    ])
  );

  // Script detection overrides Latin default when Kana/Hangul is definitively present
  const language =
    det.detectedScriptLanguage ||
    localSignals?.detectedScriptLanguage ||
    parsed.language?.trim().toLowerCase() ||
    (languageHint && languageHint !== "auto" ? languageHint : "en");

  const parsedYear = Number(parsed.copyrightYear);
  const copyrightYear =
    Number.isInteger(parsedYear) && parsedYear >= 1993 && parsedYear <= 2030
      ? parsedYear
      : (localSignals?.copyrightYears[localSignals.copyrightYears.length - 1] ??
        det.copyrightYears[det.copyrightYears.length - 1] ??
        null);

  const cardNumber =
    parsed.cardNumber?.trim() ||
    localSignals?.collectorNumbers[0] ||
    det.collectorNumbers[0] ||
    null;
  const setCode =
    parsed.setCode?.trim() ||
    localSignals?.setCodes[0] ||
    null;
  const resolvedGame =
    normalizeGameSlug(parsed.gameSlug) ||
    normalizeGameSlug(gameHint) ||
    detectGameFromSignals({
      text: [
        parsed.cardName,
        parsed.setName,
        parsed.setSymbolDescription,
        ...ocrLines,
        ...(localOcr?.lines ?? []),
      ]
        .filter(Boolean)
        .join(" "),
      cardNumber,
      setCode,
      gameHint,
    });
  const resolvedSet = resolveSetFromSymbols({
    gameSlug: resolvedGame,
    setCode,
    setName: parsed.setName?.trim() || null,
    setSymbolDescription: parsed.setSymbolDescription?.trim() || null,
  });

  const rawCardName =
    parsed.cardName?.trim() || localOcr?.nameCandidate || null;
  const resolvedCardName = rawCardName
    ? rawCardName
        .replace(/[\u2018\u2019\u2032]/g, "'")
        .replace(/\s+\d{2,3}\s*HP\b/gi, "")
        .replace(/\s+/g, " ")
        .trim()
    : null;
  const resolvedSetCode = setCode || resolvedSet.canonicalSetCode || null;
  const identifierRarity = inferRarityFromCardIdentifiers({
    gameSlug: resolvedGame,
    cardName: resolvedCardName,
    cardNumber,
    setCode: resolvedSetCode,
    variantHints: mergedVariants,
  });

  // Start with Vision/OCR rarity symbol, falling back to deterministic identifier inference.
  let finalRaritySymbol =
    parsed.raritySymbol?.trim() ||
    det.raritySymbols[0] ||
    identifierRarity ||
    null;

  // Correct a common glare misread: regular-numbered Pokémon `ex` cards (num <= total)
  // are Double Rare (★★), never Ultra Rare (which only appears at num > total).
  if (
    resolvedGame === "pokemon" &&
    finalRaritySymbol &&
    normalizeRaritySymbol(finalRaritySymbol, language) === "ultra_rare" &&
    resolvedCardName &&
    /\bex$/.test(resolvedCardName) &&
    cardNumber &&
    cardNumber.includes("/") &&
    !isSecretRareNumber(cardNumber)
  ) {
    finalRaritySymbol = "double rare";
  }

  return {
    provider,
    gameSlug: resolvedGame,
    cardName: resolvedCardName,
    cardNumber,
    setName: parsed.setName?.trim() || resolvedSet.canonicalSetName || null,
    setCode: resolvedSetCode,
    setSymbolDescription: parsed.setSymbolDescription?.trim() || null,
    raritySymbol: finalRaritySymbol,
    language,
    finishHint: parsed.finishHint?.trim() || null,
    editionHint: parsed.editionHint?.trim() || null,
    variantHints: mergedVariants,
    copyrightYear,
    imageSignature: null,
    independentOcrLines: localOcr?.lines ?? [],
    ocrConfidence: localOcr ? localOcr.confidence : null,
    ocrNameCandidate: localOcr?.nameCandidate ?? null,
    ocrCollectorNumbers: localSignals?.collectorNumbers ?? [],
    ocrSetCodes: localSignals?.setCodes ?? [],
    ocrAvailable: localAvailable,
    isGraded: Boolean(parsed.isGraded) || mergedVariants.includes("graded"),
    ocrLines,
    conditionEstimate: isAdequate ? cond : "review_required",
    imageQuality: {
      isAdequateForCondition: isAdequate,
      hasBackImage,
      notes: Array.isArray(parsed.qualityNotes)
        ? parsed.qualityNotes
        : hasBackImage
          ? []
          : ["Front image only — verify back condition manually"],
    },
    raw: parsed,
  };
}

export function getConfiguredVisionProvider(): "gemini" | "openai" | "none" {
  if (process.env.GEMINI_API_KEY?.trim()) return "gemini";
  if (process.env.OPENAI_API_KEY?.trim()) return "openai";
  return "none";
}

async function callGeminiOnce(
  apiKey: string,
  model: string,
  promptText: string,
  frontImageBase64: string,
  frontMimeType: string,
  backImageBase64?: string | null,
  backMimeType?: string | null
): Promise<{ text: string | null; finishReason: string | null }> {
  const parts: Array<Record<string, unknown>> = [
    { text: promptText },
    {
      inlineData: {
        mimeType: frontMimeType,
        data: frontImageBase64,
      },
    },
  ];
  if (backImageBase64 && backMimeType) {
    parts.push({
      inlineData: {
        mimeType: backMimeType,
        data: backImageBase64,
      },
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 14_000);
  let res: Response;
  try {
    res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.1,
          },
        }),
      }
    );
  } finally {
    clearTimeout(timeout);
  }

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    const err = new Error(
      `Gemini Vision HTTP ${res.status}: ${errBody.slice(0, 180)}`
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      finishReason?: string;
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const candidate = data.candidates?.[0];
  return {
    text: candidate?.content?.parts?.[0]?.text ?? null,
    finishReason: candidate?.finishReason ?? null,
  };
}

export async function extractCardWithVision(input: {
  frontImageBase64: string;
  frontMimeType: string;
  backImageBase64?: string | null;
  backMimeType?: string | null;
  gameHint?: string | null;
  languageHint?: string | null;
}): Promise<VisionExtractionResult> {
  const provider = getConfiguredVisionProvider();
  const hasBackImage = Boolean(input.backImageBase64);

  if (provider === "none") {
    return {
      provider: "none",
      gameSlug: input.gameHint ?? null,
      cardName: null,
      cardNumber: null,
      setName: null,
      setCode: null,
      language: null,
      finishHint: null,
      editionHint: null,
      variantHints: [],
      isGraded: false,
      ocrLines: [],
      conditionEstimate: "review_required",
      imageQuality: {
        isAdequateForCondition: false,
        hasBackImage,
        notes: [
          "AI Vision API key not configured (set GEMINI_API_KEY or OPENAI_API_KEY in .env.local)",
        ],
      },
      error:
        "No AI Vision provider key configured (GEMINI_API_KEY or OPENAI_API_KEY). Use manual catalog search to match this card.",
    };
  }

  // Independent local OCR runs in parallel with Vision, capped at 3.5s so Tesseract WASM
  // can never stall or time out a serverless scan job.
  const localOcrPromise: Promise<LocalOcrResult | null> = Promise.race([
    runLocalOcr(Buffer.from(input.frontImageBase64, "base64")).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
  ]);

  try {
    if (provider === "gemini") {
      const apiKey = process.env.GEMINI_API_KEY!.trim();
      const primaryModel =
        process.env.GEMINI_VISION_MODEL?.trim() || "gemini-3.5-flash";
      const fallbackModels = Array.from(
        new Set([
          primaryModel,
          "gemini-2.5-flash",
          "gemini-3-flash-preview",
          "gemini-3.5-flash-lite",
        ])
      );
      const promptParts = [EXTRACTION_PROMPT];
      if (input.gameHint) {
        promptParts.push(`Game hint from user: ${input.gameHint}`);
      }
      if (input.languageHint && input.languageHint !== "auto") {
        promptParts.push(`Preferred card language from user: ${input.languageHint}`);
      }
      const prompt = promptParts.join("\n");

      const runWithModel = async (model: string): Promise<string> => {
        const first = await callGeminiOnce(
          apiKey,
          model,
          prompt,
          input.frontImageBase64,
          input.frontMimeType,
          input.backImageBase64,
          input.backMimeType
        );

        if (first.text) return first.text;

        // If Gemini filtered due to RECITATION, retry once with an ultra-minimal metadata prompt
        if (first.finishReason === "RECITATION") {
          const minimalPrompt = `Classify this trading card by returning ONLY a compact JSON object with keys: gameSlug, cardName, cardNumber, setCode, setName, raritySymbol, language, finishHint, copyrightYear. Do not quote any card text.`;
          const retry = await callGeminiOnce(
            apiKey,
            model,
            minimalPrompt,
            input.frontImageBase64,
            input.frontMimeType
          );
          if (retry.text) return retry.text;
          throw new Error(
            `Gemini Vision filtered response (${retry.finishReason || "RECITATION"})`
          );
        }

        throw new Error(
          `Gemini Vision returned no content (${first.finishReason || "EMPTY"})`
        );
      };

      let text: string | null = null;
      let lastErr: unknown = null;

      for (const model of fallbackModels) {
        try {
          text = await withExponentialBackoff(() => runWithModel(model), {
            maxAttempts: 2,
            baseDelayMs: 600,
            shouldRetry: (err) => {
              const status = (err as { status?: number })?.status;
              // Never retry 400/401/403/404 — immediately fall through to the next model
              if (status && status >= 400 && status < 500 && status !== 429) {
                return false;
              }
              return true;
            },
          });
          break;
        } catch (err) {
          lastErr = err;
          const status = (err as { status?: number })?.status;
          // On 429 (quota/RPM), 404, 500/503, or timeout/abort, fall through to the next Gemini model
          if (
            !status ||
            status === 429 ||
            status === 404 ||
            status >= 500
          ) {
            continue;
          }
          break;
        }
      }

      if (!text) {
        throw lastErr ?? new Error("Gemini Vision failed across all models.");
      }

      const localOcr = await localOcrPromise;
      return parseVisionJson(
        text,
        "gemini",
        hasBackImage,
        input.gameHint,
        localOcr,
        input.languageHint
      );
    }

    // OpenAI Vision fallback
    const apiKey = process.env.OPENAI_API_KEY!.trim();
    const content: Array<Record<string, unknown>> = [
      {
        type: "text",
        text: [
          EXTRACTION_PROMPT,
          ...(input.gameHint ? [`Game hint from user: ${input.gameHint}`] : []),
          ...(input.languageHint && input.languageHint !== "auto"
            ? [`Preferred card language from user: ${input.languageHint}`]
            : []),
        ].join("\n"),
      },
      {
        type: "image_url",
        image_url: {
          url: `data:${input.frontMimeType};base64,${input.frontImageBase64}`,
        },
      },
    ];
    if (input.backImageBase64 && input.backMimeType) {
      content.push({
        type: "image_url",
        image_url: {
          url: `data:${input.backMimeType};base64,${input.backImageBase64}`,
        },
      });
    }

    const text = await withExponentialBackoff(
      async () => {
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: "gpt-4o-mini",
            temperature: 0.1,
            response_format: { type: "json_object" },
            messages: [{ role: "user", content }],
          }),
        });

        if (!res.ok) {
          throw new Error(`OpenAI Vision HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const out = data.choices?.[0]?.message?.content;
        if (!out) throw new Error("Empty response from OpenAI Vision");
        return out;
      },
      { maxAttempts: 2, baseDelayMs: 300 }
    );

    const localOcr = await localOcrPromise;
    return parseVisionJson(
      text,
      "openai",
      hasBackImage,
      input.gameHint,
      localOcr,
      input.languageHint
    );
  } catch (err) {
    return {
      provider,
      gameSlug: input.gameHint ?? null,
      cardName: null,
      cardNumber: null,
      setName: null,
      setCode: null,
      language: null,
      finishHint: null,
      editionHint: null,
      variantHints: [],
      isGraded: false,
      ocrLines: [],
      conditionEstimate: "review_required",
      imageQuality: {
        isAdequateForCondition: false,
        hasBackImage,
        notes: ["Vision extraction failed — manual review required"],
      },
      error: err instanceof Error ? err.message : "Vision extraction failed",
    };
  }
}
