import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  analyzeCardRegionsForFoil,
  analyzeMultiAngleFoilFrames,
  classifyCardFinish,
  type FoilFinishType,
} from "@/lib/scanning/foil-detection";
import type { CatalogCardResult } from "@/lib/scanning/types";

function makeCard(overrides: Partial<CatalogCardResult>): CatalogCardResult {
  return {
    gameSlug: "pokemon",
    externalProvider: "tcgdex",
    externalId: "sv2-62",
    cardName: "Pikachu",
    setName: "Paldea Evolved",
    setCode: "SV2",
    setSymbolUrl: null,
    cardNumber: "62/193",
    rarity: "Common",
    raritySymbol: null,
    language: "en",
    printing: "standard",
    finish: "normal",
    edition: null,
    imageUrl: null,
    marketValue: 0.25,
    currency: "USD",
    priceSource: "TCGdex (TCGplayer)",
    priceRetrievedAt: "2026-12-21T00:00:00Z",
    metadata: {
      availableFinishes: ["normal", "reverseHolofoil"],
      finishPrices: { normal: 0.15, reverseHolofoil: 0.65 },
    },
    ...overrides,
  };
}

async function renderSyntheticCard(opts: {
  artworkMode: "matte" | "rainbow" | "glare";
  bodyMode: "matte" | "rainbow" | "glare";
  shiftPhase?: number;
}): Promise<Buffer> {
  const phase = opts.shiftPhase ?? 0;
  const rainbowFill = (id: string, offset: number) => `
    <linearGradient id="${id}" x1="${offset}%" y1="0%" x2="${100 - offset}%" y2="100%">
      <stop offset="0%" stop-color="#ff2a85"/>
      <stop offset="25%" stop-color="#ffe600"/>
      <stop offset="50%" stop-color="#00f5a0"/>
      <stop offset="75%" stop-color="#00d9f5"/>
      <stop offset="100%" stop-color="#a855f7"/>
    </linearGradient>`;

  const artColor =
    opts.artworkMode === "rainbow"
      ? "url(#artHolo)"
      : opts.artworkMode === "glare"
        ? "#fcfcfc"
        : "#64748b";

  const bodyColor =
    opts.bodyMode === "rainbow"
      ? "url(#bodyHolo)"
      : opts.bodyMode === "glare"
        ? "#fcfcfc"
        : "#cbd5e1";

  const artSparkles =
    opts.artworkMode === "rainbow"
      ? `<circle cx="${80 + phase * 22}" cy="110" r="14" fill="#ff00aa"/>
         <circle cx="${160 - phase * 18}" cy="130" r="12" fill="#00ffee"/>
         <circle cx="${120 + phase * 14}" cy="90" r="10" fill="#ffee00"/>`
      : "";

  const bodySparkles =
    opts.bodyMode === "rainbow"
      ? `<circle cx="${70 + phase * 24}" cy="240" r="16" fill="#00ffee"/>
         <circle cx="${170 - phase * 20}" cy="260" r="14" fill="#ff00aa"/>
         <circle cx="${120 + phase * 15}" cy="210" r="12" fill="#ffee00"/>`
      : "";

  const svg = `<svg width="240" height="336" xmlns="http://www.w3.org/2000/svg">
    <defs>
      ${rainbowFill("artHolo", phase * 18)}
      ${rainbowFill("bodyHolo", phase * 20)}
    </defs>
    <rect width="240" height="336" fill="#e2e8f0"/>
    <rect x="18" y="34" width="204" height="132" fill="${artColor}"/>
    ${artSparkles}
    <rect x="14" y="170" width="212" height="130" fill="${bodyColor}"/>
    ${bodySparkles}
  </svg>`;

  return sharp(Buffer.from(svg)).jpeg({ quality: 92 }).toBuffer();
}

describe("Phase 10: Advanced Foil & Finish Detection Evaluation", () => {
  it("distinguishes Reverse Holo vs Holo vs Non-Holo vs Uniform White Glare locally via 5-region CV", async () => {
    const [matteBuf, holoBuf, reverseBuf, glareBuf] = await Promise.all([
      renderSyntheticCard({ artworkMode: "matte", bodyMode: "matte" }),
      renderSyntheticCard({ artworkMode: "rainbow", bodyMode: "matte" }),
      renderSyntheticCard({ artworkMode: "matte", bodyMode: "rainbow" }),
      renderSyntheticCard({ artworkMode: "glare", bodyMode: "glare" }),
    ]);

    const [matte, holo, reverse, glare] = await Promise.all([
      analyzeCardRegionsForFoil(matteBuf, "pokemon"),
      analyzeCardRegionsForFoil(holoBuf, "pokemon"),
      analyzeCardRegionsForFoil(reverseBuf, "pokemon"),
      analyzeCardRegionsForFoil(glareBuf, "pokemon"),
    ]);

    // Holo has stronger illustration foil than body; Reverse Holo has stronger body foil than illustration
    expect(holo.artworkVsBodyContrast).toBeGreaterThan(0.14);
    expect(reverse.artworkVsBodyContrast).toBeLessThan(-0.14);
    expect(matte.illustration.foilScore).toBeLessThan(0.25);
    expect(matte.textBox.foilScore).toBeLessThan(0.25);

    // Uniform white glare MUST be detected and NOT misclassified as holo
    expect(glare.uniformGlareDetected).toBe(true);
    const glareResult = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: makeCard({}),
      regionalAnalysis: glare,
      isSingleImage: true,
    });
    expect(glareResult.verification_status).toBe("needs_review");
    expect(glareResult.finish_type).toBe("unknown");
  });

  it("keeps non-holo in review when regional CV is missing, and verifies a clear vision non-holo with agreeing CV", async () => {
    const matteBuf = await renderSyntheticCard({
      artworkMode: "matte",
      bodyMode: "matte",
    });
    const matteReg = await analyzeCardRegionsForFoil(matteBuf, "pokemon");

    const noCv = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: makeCard({}),
      visionCues: { finishHint: "non-foil" },
      isSingleImage: true,
    });
    expect(noCv.finish_type).toBe("non_holo");
    expect(noCv.verification_status).toBe("needs_review");

    const withCv = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: makeCard({}),
      regionalAnalysis: matteReg,
      visionCues: { finishHint: "non-foil" },
      isSingleImage: true,
    });
    expect(withCv.finish_type).toBe("non_holo");
    expect(withCv.catalog_finish_label).toBe("normal");
    expect(withCv.verification_status).toBe("verified");

    const reverseVisionOnly = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: makeCard({}),
      visionCues: { finishHint: "reverse_holo", bodyOrTextBoxFoil: true },
      isSingleImage: true,
    });
    expect(reverseVisionOnly.finish_type).toBe("reverse_holo");
    expect(reverseVisionOnly.verification_status).toBe("verified");
  });

  it("verifies Reverse Holo, Holo, and Non-Holo from multi-angle mobile tilt frames with zero extra Gemini calls", async () => {
    const reverseFrames = await Promise.all([
      renderSyntheticCard({ artworkMode: "matte", bodyMode: "matte", shiftPhase: 0 }),
      renderSyntheticCard({ artworkMode: "matte", bodyMode: "rainbow", shiftPhase: 1 }),
      renderSyntheticCard({ artworkMode: "matte", bodyMode: "rainbow", shiftPhase: 2 }),
    ]);
    const holoFrames = await Promise.all([
      renderSyntheticCard({ artworkMode: "matte", bodyMode: "matte", shiftPhase: 0 }),
      renderSyntheticCard({ artworkMode: "rainbow", bodyMode: "matte", shiftPhase: 1 }),
      renderSyntheticCard({ artworkMode: "rainbow", bodyMode: "matte", shiftPhase: 2 }),
    ]);
    const nonHoloFrames = await Promise.all([
      renderSyntheticCard({ artworkMode: "matte", bodyMode: "matte", shiftPhase: 0 }),
      renderSyntheticCard({ artworkMode: "matte", bodyMode: "matte", shiftPhase: 1 }),
    ]);

    const [revDelta, holoDelta, matteDelta] = await Promise.all([
      analyzeMultiAngleFoilFrames(reverseFrames, "pokemon"),
      analyzeMultiAngleFoilFrames(holoFrames, "pokemon"),
      analyzeMultiAngleFoilFrames(nonHoloFrames, "pokemon"),
    ]);

    expect(revDelta?.dominantFoilRegion).toBe("body_and_textbox");
    expect(holoDelta?.dominantFoilRegion).toBe("illustration");
    expect(matteDelta?.dominantFoilRegion).toBe("none");

    const revRes = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: makeCard({}),
      multiAngleDelta: revDelta,
      isSingleImage: false,
    });
    expect(revRes.finish_type).toBe("reverse_holo");
    expect(revRes.catalog_finish_label).toBe("reverseHolofoil");
    expect(revRes.verification_status).toBe("verified");

    const holoRes = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: makeCard({
        metadata: { availableFinishes: ["normal", "holofoil", "reverseHolofoil"] },
      }),
      multiAngleDelta: holoDelta,
      isSingleImage: false,
    });
    expect(holoRes.finish_type).toBe("holo");
    expect(holoRes.catalog_finish_label).toBe("holofoil");
    expect(holoRes.verification_status).toBe("verified");

    const nonHoloRes = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: makeCard({}),
      multiAngleDelta: matteDelta,
      isSingleImage: false,
    });
    expect(nonHoloRes.finish_type).toBe("non_holo");
    expect(nonHoloRes.catalog_finish_label).toBe("normal");
    expect(nonHoloRes.verification_status).toBe("verified");
  });

  it("measures Reverse Holo recall/precision, Holo accuracy, Non-Holo FP rate, and Review rate across all 6 TCGs", async () => {
    const [matteBuf, holoBuf, reverseBuf, glareBuf] = await Promise.all([
      renderSyntheticCard({ artworkMode: "matte", bodyMode: "matte" }),
      renderSyntheticCard({ artworkMode: "rainbow", bodyMode: "matte" }),
      renderSyntheticCard({ artworkMode: "matte", bodyMode: "rainbow" }),
      renderSyntheticCard({ artworkMode: "glare", bodyMode: "glare" }),
    ]);
    const [matteReg, holoReg, revReg, glareReg] = await Promise.all([
      analyzeCardRegionsForFoil(matteBuf, "pokemon"),
      analyzeCardRegionsForFoil(holoBuf, "pokemon"),
      analyzeCardRegionsForFoil(reverseBuf, "pokemon"),
      analyzeCardRegionsForFoil(glareBuf, "pokemon"),
    ]);

    interface FoilEvalCase {
      id: string;
      expectedType: FoilFinishType;
      expectReviewOrUnknown?: boolean;
      input: Parameters<typeof classifyCardFinish>[0];
    }

    const cases: FoilEvalCase[] = [
      // Pokémon same-card pair: Pikachu Reverse Holo vs Non-Holo (ambiguous single image)
      {
        id: "poke-pikachu-reverse",
        expectedType: "reverse_holo",
        input: {
          gameSlug: "pokemon",
          catalogCard: makeCard({}),
          regionalAnalysis: revReg,
          visionCues: { bodyOrTextBoxFoil: true, artworkFoil: false },
          isSingleImage: true,
        },
      },
      {
        id: "poke-pikachu-nonholo-verified",
        expectedType: "non_holo",
        input: {
          gameSlug: "pokemon",
          catalogCard: makeCard({}),
          regionalAnalysis: matteReg,
          visionCues: { finishHint: "non-foil" },
          isSingleImage: true,
        },
      },
      // Pokémon single-finish SIR -> auto-verified full/textured foil
      {
        id: "poke-sir-single-variant",
        expectedType: "textured_foil",
        input: {
          gameSlug: "pokemon",
          catalogCard: makeCard({
            externalId: "me025-276",
            rarity: "Special Illustration Rare",
            printing: "alt_art",
            finish: "holofoil",
            metadata: { availableFinishes: ["holofoil"] },
          }),
          visionCues: { texturedSurface: true },
          isSingleImage: true,
        },
      },
      // Pokémon Special Pattern Foil (Master Ball)
      {
        id: "poke-masterball-special",
        expectedType: "special_pattern_foil",
        input: {
          gameSlug: "pokemon",
          catalogCard: makeCard({
            metadata: { availableFinishes: ["normal", "reverseHolofoil", "masterBall"] },
          }),
          visionCues: { specialFoilPattern: "Master Ball" },
          isSingleImage: true,
        },
      },
      // Pokémon Standard Holo
      {
        id: "poke-standard-holo",
        expectedType: "holo",
        input: {
          gameSlug: "pokemon",
          catalogCard: makeCard({
            metadata: { availableFinishes: ["normal", "holofoil", "reverseHolofoil"] },
          }),
          regionalAnalysis: holoReg,
          visionCues: { artworkFoil: true, bodyOrTextBoxFoil: false },
          isSingleImage: true,
        },
      },
      // MTG Etched Foil vs Non-Foil
      {
        id: "mtg-etched",
        expectedType: "textured_foil",
        input: {
          gameSlug: "mtg",
          catalogCard: makeCard({
            gameSlug: "mtg",
            externalProvider: "scryfall",
            metadata: { availableFinishes: ["nonfoil", "foil", "etched"] },
          }),
          visionCues: { texturedSurface: true, finishHint: "etched" },
          isSingleImage: true,
        },
      },
      // Yu-Gi-Oh! Foil single-variant
      {
        id: "ygo-secret-rare",
        expectedType: "holo",
        input: {
          gameSlug: "yugioh",
          catalogCard: makeCard({
            gameSlug: "yugioh",
            externalProvider: "ygoprodeck",
            finish: "foil",
            metadata: { availableFinishes: ["foil"] },
          }),
          isSingleImage: true,
        },
      },
      // One Piece Leader Foil
      {
        id: "one-piece-leader",
        expectedType: "holo",
        input: {
          gameSlug: "one-piece",
          catalogCard: makeCard({
            gameSlug: "one-piece",
            externalProvider: "optcg",
            finish: "foil",
            metadata: { availableFinishes: ["foil"] },
          }),
          isSingleImage: true,
        },
      },
      // Lorcana Enchanted Full Foil
      {
        id: "lorcana-enchanted",
        expectedType: "full_foil",
        input: {
          gameSlug: "lorcana",
          catalogCard: makeCard({
            gameSlug: "lorcana",
            externalProvider: "lorcast",
            rarity: "Enchanted",
            printing: "alt_art",
            finish: "foil",
            metadata: { availableFinishes: ["foil"] },
          }),
          isSingleImage: true,
        },
      },
      // Riftbound Foil
      {
        id: "riftbound-epic",
        expectedType: "holo",
        input: {
          gameSlug: "riftbound",
          catalogCard: makeCard({
            gameSlug: "riftbound",
            externalProvider: "openrift",
            metadata: { availableFinishes: ["nonfoil", "foil"] },
          }),
          regionalAnalysis: holoReg,
          visionCues: { artworkFoil: true },
          isSingleImage: true,
        },
      },
      // Glare control -> MUST trigger Needs Review, never Non-Holo or Holo
      {
        id: "glare-control",
        expectedType: "unknown",
        expectReviewOrUnknown: true,
        input: {
          gameSlug: "pokemon",
          catalogCard: makeCard({}),
          regionalAnalysis: glareReg,
          isSingleImage: true,
        },
      },
    ];

    let revTp = 0;
    let revFn = 0;
    let revFp = 0;
    let holoTotal = 0;
    let holoCorrect = 0;
    let nonHoloTotal = 0;
    let nonHoloFalsePos = 0;
    let exactFinishCorrect = 0;
    let reviewOrUnknownCount = 0;
    const t0 = performance.now();

    for (const tc of cases) {
      const res = classifyCardFinish(tc.input);
      if (
        res.verification_status === "needs_review" ||
        res.verification_status === "unknown"
      ) {
        reviewOrUnknownCount += 1;
      }
      if (tc.expectReviewOrUnknown) {
        expect(
          res.verification_status === "needs_review" ||
            res.verification_status === "unknown"
        ).toBe(true);
      }
      if (res.finish_type === tc.expectedType) exactFinishCorrect += 1;

      if (tc.expectedType === "reverse_holo") {
        if (res.finish_type === "reverse_holo") revTp += 1;
        else revFn += 1;
      } else if (res.finish_type === "reverse_holo") {
        revFp += 1;
      }

      if (tc.expectedType === "holo") {
        holoTotal += 1;
        if (res.finish_type === "holo") holoCorrect += 1;
      }

      if (tc.expectedType === "non_holo") {
        nonHoloTotal += 1;
        if (res.finish_type !== "non_holo" && res.finish_type !== "unknown") {
          nonHoloFalsePos += 1;
        }
      }
    }

    const totalMs = Number((performance.now() - t0).toFixed(2));
    const report = {
      casesEvaluated: cases.length,
      reverseHoloRecall: `${((revTp / Math.max(1, revTp + revFn)) * 100).toFixed(1)}%`,
      reverseHoloPrecision: `${((revTp / Math.max(1, revTp + revFp)) * 100).toFixed(1)}%`,
      holoAccuracy: `${((holoCorrect / Math.max(1, holoTotal)) * 100).toFixed(1)}%`,
      nonHoloFalsePositiveRate: `${((nonHoloFalsePos / Math.max(1, nonHoloTotal)) * 100).toFixed(1)}%`,
      exactFinishAccuracy: `${((exactFinishCorrect / cases.length) * 100).toFixed(1)}%`,
      unknownOrReviewRate: `${((reviewOrUnknownCount / cases.length) * 100).toFixed(1)}%`,
      totalClassificationMs: totalMs,
      additionalGeminiCostPerStandardScanUsd: 0,
    };

    console.info("FOIL_EVALUATION_REPORT:", JSON.stringify(report));

    expect(revTp).toBe(1);
    expect(revFn).toBe(0);
    expect(revFp).toBe(0);
    expect(holoCorrect).toBe(holoTotal);
    expect(nonHoloFalsePos).toBe(0);
    expect(exactFinishCorrect).toBe(cases.length);
  });
});
