import { describe, expect, it } from "vitest";
import { classifyCardFinish } from "@/lib/scanning/foil-detection";
import {
  buildSessionVariantKey,
  resolveEffectiveFinish,
} from "@/lib/scanning/finish";
import { buildVisionExtractionPrompt } from "@/lib/scanning/vision";
import type { CatalogCardResult } from "@/lib/scanning/types";

function makeCard(
  overrides: Partial<CatalogCardResult> = {}
): CatalogCardResult {
  return {
    gameSlug: "mtg",
    externalProvider: "scryfall",
    externalId: "fdn-137",
    cardName: "Lightning Bolt",
    setName: "Foundations",
    setCode: "FDN",
    setSymbolUrl: null,
    cardNumber: "137",
    rarity: "Common",
    raritySymbol: null,
    language: "en",
    printing: "normal",
    finish: "nonfoil",
    edition: null,
    imageUrl: null,
    marketValue: 0.5,
    currency: "USD",
    priceSource: "Scryfall",
    priceRetrievedAt: "2026-12-21T00:00:00Z",
    releaseYear: 2024,
    metadata: {
      availableFinishes: ["nonfoil", "foil"],
    },
    ...overrides,
  };
}

const SIGNAL = {
  highlightRatio: 0,
  achromaticGlareRatio: 0,
  iridescentChromaScore: 0,
  microTextureScore: 0,
  foilScore: 0,
};

function weakGlareAnalysis() {
  return {
    illustration: SIGNAL,
    background: SIGNAL,
    textBox: SIGNAL,
    borders: SIGNAL,
    specialPatternZone: SIGNAL,
    artworkVsBodyContrast: 0,
    uniformGlareDetected: true,
  };
}

describe("MTG foil pattern taxonomy", () => {
  it("resolves a Pre-Modern shooting star to foil even with subtle glare", () => {
    const card = makeCard({
      setName: "Urza's Legacy",
      setCode: "ULG",
      releaseYear: 1999,
      metadata: { availableFinishes: ["nonfoil", "foil"] },
    });
    const result = classifyCardFinish({
      gameSlug: "mtg",
      catalogCard: card,
      regionalAnalysis: weakGlareAnalysis(),
      visionCues: {
        surfaceType: "laminate_full",
        patternSubtype: "pre_modern",
        hasShootingStar: true,
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(result.status).toBe("verified");
    expect(result.verification_status).toBe("verified");
    expect(result.finish_type).toBe("holo");
    expect(result.catalog_finish_label).toBe("foil");
    expect(result.pattern_subtype).toBe("pre_modern");
    expect(result.surface_type).toBe("laminate_full");
    expect(result.has_shooting_star).toBe(true);
  });

  it("maps a retro-frame no-art-foil card to etched instead of nonfoil", () => {
    const card = makeCard({
      metadata: { availableFinishes: ["nonfoil", "foil", "etched"] },
    });
    const result = classifyCardFinish({
      gameSlug: "mtg",
      catalogCard: card,
      visionCues: {
        surfaceType: "etched_grainy",
        patternSubtype: "none",
        isRetroFrameNoArtFoil: true,
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(result.status).toBe("verified");
    expect(result.finish_type).toBe("textured_foil");
    expect(result.catalog_finish_label).toBe("etched");
    expect(result.catalog_finish_label).not.toBe("nonfoil");
    expect(result.is_retro_frame_no_art_foil).toBe(true);
    expect(result.pattern_subtype).toBe("foil_etched");
  });

  it("maps each special MTG finish to its normalized catalog label", () => {
    const cases: Array<{
      pattern: string;
      label: string;
      cues: Record<string, unknown>;
    }> = [
      {
        pattern: "surge",
        label: "surge_foil",
        cues: { surfaceType: "overlay_pattern", patternSubtype: "surge" },
      },
      {
        pattern: "galaxy",
        label: "galaxy_foil",
        cues: { surfaceType: "overlay_pattern", patternSubtype: "galaxy" },
      },
      {
        pattern: "confetti",
        label: "confetti_foil",
        cues: { surfaceType: "overlay_pattern", patternSubtype: "confetti" },
      },
      {
        pattern: "step_and_compleat",
        label: "step_and_compleat",
        cues: {
          surfaceType: "overlay_pattern",
          patternSubtype: "step_and_compleat",
          hasOverlaySymbol: true,
        },
      },
      {
        pattern: "oil_slick_raised",
        label: "oil_slick_raised",
        cues: {
          surfaceType: "raised_embossed",
          patternSubtype: "oil_slick_raised",
          hasDarkOilSheen: true,
        },
      },
      {
        pattern: "ampersand",
        label: "ampersand_foil",
        cues: {
          surfaceType: "overlay_pattern",
          patternSubtype: "ampersand",
          hasOverlaySymbol: true,
        },
      },
    ];

    for (const entry of cases) {
      const card = makeCard();
      const result = classifyCardFinish({
        gameSlug: "mtg",
        catalogCard: card,
        visionCues: {
          ...entry.cues,
          classificationStatus: "verified",
        },
        isSingleImage: true,
      });

      expect(result.status).toBe("verified");
      expect(result.finish_type).toBe("special_pattern_foil");
      expect(result.catalog_finish_label).toBe(entry.label);
      expect(result.pattern_subtype).toBe(entry.pattern);
    }
  });

  it("keeps glare-only ambiguous responses uncertain and avoids overwriting with nonfoil", () => {
    const card = makeCard();
    const result = classifyCardFinish({
      gameSlug: "mtg",
      catalogCard: card,
      regionalAnalysis: weakGlareAnalysis(),
      visionCues: {
        finishHint: "non-foil",
        surfaceType: "uncertain",
        patternSubtype: "uncertain",
        classificationStatus: "uncertain",
      },
      isSingleImage: true,
    });

    expect(result.status).toBe("uncertain");
    expect(result.verification_status).toBe("needs_review");
    expect(result.catalog_finish_label).toBeNull();
    expect(result.review_reason).toContain("Glare");
    expect(
      resolveEffectiveFinish({ vision_raw: { foilDetection: result } }, card)
    ).toBe("unknown");
  });

  it("downgrades era/set mismatches to uncertain with a review reason", () => {
    const preModernCard = makeCard({
      setName: "Urza's Legacy",
      setCode: "ULG",
      releaseYear: 1999,
    });
    const galaxyOnPreModern = classifyCardFinish({
      gameSlug: "mtg",
      catalogCard: preModernCard,
      visionCues: {
        surfaceType: "overlay_pattern",
        patternSubtype: "galaxy",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });
    expect(galaxyOnPreModern.status).toBe("uncertain");
    expect(galaxyOnPreModern.verification_status).toBe("needs_review");
    expect(galaxyOnPreModern.review_reason).toContain("conflicts");
    expect(galaxyOnPreModern.catalog_finish_label).toBeNull();

    const modernCard = makeCard();
    const shootingStarOnModern = classifyCardFinish({
      gameSlug: "mtg",
      catalogCard: modernCard,
      visionCues: {
        surfaceType: "laminate_full",
        patternSubtype: "pre_modern",
        hasShootingStar: true,
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });
    expect(shootingStarOnModern.status).toBe("uncertain");
    expect(shootingStarOnModern.verification_status).toBe("needs_review");
    expect(shootingStarOnModern.review_reason).toContain("conflicts");
    expect(shootingStarOnModern.catalog_finish_label).toBeNull();
  });

  it("preserves a verified MTG finish for save and merge keys without finish_override", () => {
    const card = makeCard({ finish: "nonfoil" });
    const result = classifyCardFinish({
      gameSlug: "mtg",
      catalogCard: card,
      visionCues: {
        surfaceType: "overlay_pattern",
        patternSubtype: "surge",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });
    const item = { vision_raw: { foilDetection: result } };

    expect(result.status).toBe("verified");
    expect(result.catalog_finish_label).toBe("surge_foil");
    expect(resolveEffectiveFinish(item, card)).toBe("surge_foil");
    expect(
      buildSessionVariantKey(item, { ...card, id: "fdn-137" })
    ).toBe("fdn-137|surge_foil|en");
    expect(
      resolveEffectiveFinish(
        { ...item, finish_override: "foil" },
        card
      )
    ).toBe("foil");
  });

  it("includes the MTG foil taxonomy and disambiguation rules in the Vision prompt", () => {
    const prompt = buildVisionExtractionPrompt("mtg");
    expect(prompt).toContain("mtgFoilClassification");
    expect(prompt).toContain("surfaceType");
    expect(prompt).toContain("step_and_compleat");
    expect(prompt).toContain("is_retro_frame_no_art_foil");
    expect(prompt).toContain("has_shooting_star");
    expect(prompt).toContain("shooting star");
    expect(prompt).toContain("Do NOT confuse flat sleeve glare");
  });
});
