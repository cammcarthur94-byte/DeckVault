import type {
  ConditionEstimate,
  VisionExtractionResult,
} from "@/lib/scanning/types";
import type { ImageQualityMetrics } from "@/lib/scanning/image-preprocess";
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

// Phase 3 evidence-only prompt: Gemini extracts ONLY visibly printed text and symbols.
// It must NEVER invent set names, collector numbers, rarities, or printings from memory.
// Explicitly forbids transcribing rules/flavor text so RECITATION filters never trigger.
const EXTRACTION_PROMPT = `Extract ONLY visibly printed cataloging identifiers and visual cues from this trading card.
You may receive multiple images of the SAME card: (1) full card, (2) enlarged bottom identifier strip, (3) enlarged mid-right symbol strip, and optionally the back. Use the enlarged crops to read small collector numbers, set codes, and rarity icons accurately.
DO NOT invent or guess set names, collector numbers, rarities, or printings from memory. If an attribute is not clearly visible or is obscured by glare/blur, return null and list its field name in "uncertainFields".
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
  "foilRegions": {
    "artworkFoil": boolean | null,
    "bodyOrTextBoxFoil": boolean | null,
    "fullCardFoil": boolean | null,
    "texturedSurface": boolean | null,
    "specialFoilPattern": string | null
  },
  "editionHint": "1st_edition" | "unlimited" | "shadowless" | "promo" | null,
  "variantHints": string[],
  "copyrightYear": number | null,
  "isGraded": boolean,
  "identifierLines": string[],
  "uncertainFields": string[],
  "isAdequateForCondition": boolean,
  "conditionEstimate": "near_mint" | "lightly_played" | "moderately_played" | "heavily_played" | "damaged" | "review_required",
  "qualityNotes": string[]
}
Strict Evidence Rules:
- setName: Leave NULL unless the expansion name is literally printed on the card. Do NOT guess a set name from artwork memory; report the printed setCode and/or visual setSymbolDescription instead.
- setCode & setSymbolDescription:
  * Pokémon: read bottom-left 3-letter code box (e.g. SVI, PAL, OBF, MEW, PAR, TEF, TWM, SCR, SSP, PRE, JTG, DRI, MEG, PFL, ASC) into setCode, OR describe the visible expansion icon in setSymbolDescription (e.g. "fossil hand", "vileplume flower", "bold R", "curved claw marks", "25th Pikachu head").
  * MTG: read bottom-left 3-letter set code into setCode and describe the middle-right expansion icon in setSymbolDescription.
  * Yu-Gi-Oh! / One Piece / Digimon: read the exact printed set-number code (e.g. LOB-EN001, RA01-EN001, OP01-001, BT1-084) into cardNumber and its set prefix (LOB, RA01, OP01, BT1) into setCode.
  * Lorcana / Riftbound / SWU: read exact bottom collector number and set code if printed.
- raritySymbol (report ONLY what is visibly present — never guess from memory!):
  * Pokémon: report exact visible symbol shape, count, fill, and color ("black circle", "black diamond", "black star", "two black stars", "pink star", "one solid gold star", "two silver stars", "two solid gold stars", "three solid gold stars", "one hollow gold star", "two hollow gold stars", "black star promo") or visible JP code ("C", "U", "R", "RR", "ACE", "AR", "SR", "SAR", "UR", "S", "SSR", "PROMO"). If unreadable due to glare/blur, set raritySymbol to null and add "raritySymbol" to uncertainFields.
  * MTG: report bottom-left rarity letter (C/U/R/M) and/or expansion icon color ("black symbol", "silver symbol", "gold symbol", "orange-red symbol").
  * One Piece: report bottom-right rarity code ("C", "UC", "R", "SR", "SEC", "L", "SP", "TR", "P").
  * Lorcana: report bottom-center icon ("grey circle", "white book", "bronze triangle", "silver diamond", "gold pentagon", "rainbow hexagon").
  * Yu-Gi-Oh!: report visible foil/name-lettering rarity ONLY if unmistakably clear (e.g. gold name + foil art = "Ultra Rare", silver name = "Rare", diagonal holo + silver/secret name = "Secret Rare", 25th watermark = "Quarter Century Secret Rare"). If lighting makes foil tier uncertain, leave raritySymbol null and add "raritySymbol" to uncertainFields!
  * Riftbound: report printed rarity text/icon if visible, else null.
- Finish, regional foil cues & edition hints (BE CONSERVATIVE — leave null if unsure!):
  * Inspect foil BY LOCATION in "foilRegions":
    - artworkFoil: true ONLY if holographic shine/pattern is visibly inside the illustration box.
    - bodyOrTextBoxFoil: true ONLY if metallic/holo sheen or energy/pattern foil is visibly on the card body or text box OUTSIDE the illustration (typical Pokémon Reverse Holo).
    - fullCardFoil: true ONLY if foil covers both artwork and borders/body.
    - texturedSurface: true ONLY if etched/fingerprint/embossed foil ridges are visibly present.
    - specialFoilPattern: name any clearly visible pattern (e.g. "Poké Ball", "Master Ball", "Cosmos", "Shattered Ice", "Confetti", "Surge", "Etched"), else null.
  * Do NOT treat flat white lamp glare as foil. If lighting makes any foilRegion or finishHint uncertain, return null and add "finishHint" to uncertainFields.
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
  foilRegions?: {
    artworkFoil?: boolean | null;
    bodyOrTextBoxFoil?: boolean | null;
    fullCardFoil?: boolean | null;
    texturedSurface?: boolean | null;
    specialFoilPattern?: string | null;
  } | null;
  editionHint?: string | null;
  variantHints?: string[];
  copyrightYear?: number | string | null;
  isGraded?: boolean;
  identifierLines?: string[];
  ocrLines?: string[];
  uncertainFields?: string[];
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
  languageHint?: string | null,
  preprocessQuality?: ImageQualityMetrics | null,
  modelUsed?: string | null,
  usedEnlargedCrops = false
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
    Boolean(parsed.isAdequateForCondition) &&
    cond !== "review_required" &&
    (preprocessQuality ? preprocessQuality.isAdequateForCondition : true);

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

  const uncertainFields = Array.from(
    new Set([
      ...(Array.isArray(parsed.uncertainFields)
        ? parsed.uncertainFields.filter((f): f is string => typeof f === "string")
        : []),
      ...(!resolvedCardName ? ["cardName"] : []),
      ...(!cardNumber ? ["cardNumber"] : []),
      ...(!resolvedSetCode && !parsed.setSymbolDescription?.trim() ? ["set"] : []),
      ...(!finalRaritySymbol ? ["raritySymbol"] : []),
      ...(!parsed.finishHint?.trim() ? ["finishHint"] : []),
    ])
  );

  const mergedQualityNotes = Array.from(
    new Set([
      ...(Array.isArray(parsed.qualityNotes)
        ? parsed.qualityNotes
        : hasBackImage
          ? []
          : ["Front image only — verify back condition manually"]),
      ...(preprocessQuality?.notes ?? []),
    ])
  );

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
    evidence: {
      visibleCardName: parsed.cardName?.trim() || null,
      visibleCollectorNumber: parsed.cardNumber?.trim() || null,
      visibleSetCode: parsed.setCode?.trim() || null,
      visibleSetSymbol: parsed.setSymbolDescription?.trim() || null,
      visibleRaritySymbol: parsed.raritySymbol?.trim() || null,
      visibleCopyright: copyrightYear ? String(copyrightYear) : null,
      uncertainFields,
      modelUsed: modelUsed ?? null,
      usedEnlargedCrops,
    },
    foilCues: {
      artworkFoil:
        typeof parsed.foilRegions?.artworkFoil === "boolean"
          ? parsed.foilRegions.artworkFoil
          : null,
      bodyOrTextBoxFoil:
        typeof parsed.foilRegions?.bodyOrTextBoxFoil === "boolean"
          ? parsed.foilRegions.bodyOrTextBoxFoil
          : null,
      fullCardFoil:
        typeof parsed.foilRegions?.fullCardFoil === "boolean"
          ? parsed.foilRegions.fullCardFoil
          : null,
      texturedSurface:
        typeof parsed.foilRegions?.texturedSurface === "boolean"
          ? parsed.foilRegions.texturedSurface
          : null,
      specialFoilPattern: parsed.foilRegions?.specialFoilPattern?.trim() || null,
      finishHint: parsed.finishHint?.trim() || null,
    },
    conditionEstimate: isAdequate ? cond : "review_required",
    imageQuality: {
      isAdequateForCondition: isAdequate,
      hasBackImage,
      notes: mergedQualityNotes,
      sharpnessScore: preprocessQuality?.sharpnessScore,
      glareRatio: preprocessQuality?.glareRatio,
      isBlurry: preprocessQuality?.isBlurry,
      isGlared: preprocessQuality?.isGlared,
      wasTrimmed: preprocessQuality?.wasTrimmed,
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
  backMimeType?: string | null,
  extraCrops?: Array<{ label: string; base64: string; mimeType: string }>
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
  if (extraCrops && extraCrops.length > 0) {
    for (const crop of extraCrops) {
      parts.push({ text: crop.label });
      parts.push({
        inlineData: {
          mimeType: crop.mimeType,
          data: crop.base64,
        },
      });
    }
  }
  if (backImageBase64 && backMimeType) {
    parts.push({ text: "Card back image (for condition assessment):" });
    parts.push({
      inlineData: {
        mimeType: backMimeType,
        data: backImageBase64,
      },
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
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
  footerCropBase64?: string | null;
  midRightSymbolCropBase64?: string | null;
  preprocessQuality?: ImageQualityMetrics | null;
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
        process.env.GEMINI_VISION_MODEL?.trim() || "gemini-3-flash-preview";
      const fallbackModels = Array.from(
        new Set([
          primaryModel,
          "gemini-3.5-flash-lite",
          "gemini-3.1-flash-lite",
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

      const extraCrops: Array<{ label: string; base64: string; mimeType: string }> = [];
      if (input.footerCropBase64) {
        extraCrops.push({
          label: "Enlarged bottom identifier strip (collector number, set code, rarity symbol, copyright):",
          base64: input.footerCropBase64,
          mimeType: "image/jpeg",
        });
      }
      if (input.midRightSymbolCropBase64) {
        extraCrops.push({
          label: "Enlarged middle-right expansion symbol / set code crop:",
          base64: input.midRightSymbolCropBase64,
          mimeType: "image/jpeg",
        });
      }

      const runWithModel = async (model: string): Promise<string> => {
        const first = await callGeminiOnce(
          apiKey,
          model,
          prompt,
          input.frontImageBase64,
          input.frontMimeType,
          input.backImageBase64,
          input.backMimeType,
          extraCrops
        );

        if (first.text) return first.text;

        // If Gemini filtered due to RECITATION, retry once with an ultra-minimal metadata prompt
        if (first.finishReason === "RECITATION") {
          const minimalPrompt = `Classify this trading card by returning ONLY a compact JSON object with keys: gameSlug, cardName, cardNumber, setCode, setSymbolDescription, raritySymbol, language, finishHint, copyrightYear, uncertainFields. Do not quote any card text.`;
          const retry = await callGeminiOnce(
            apiKey,
            model,
            minimalPrompt,
            input.frontImageBase64,
            input.frontMimeType,
            null,
            null,
            extraCrops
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
      let usedModel: string | null = null;
      let lastErr: unknown = null;

      for (const model of fallbackModels) {
        try {
          // Fail over immediately to the next healthy model on 429/404/5xx/timeout
          // instead of burning 10-20s retrying an overloaded model bucket.
          text = await runWithModel(model);
          usedModel = model;
          break;
        } catch (err) {
          lastErr = err;
          const status = (err as { status?: number })?.status;
          console.warn(
            JSON.stringify({
              event: "gemini_vision_model_fallback",
              model,
              status: status ?? "timeout_or_network",
              error: err instanceof Error ? err.message.slice(0, 160) : String(err),
            })
          );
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
        input.languageHint,
        input.preprocessQuality,
        usedModel,
        extraCrops.length > 0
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
