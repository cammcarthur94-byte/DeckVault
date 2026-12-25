import { describe, expect, it } from "vitest";
import { classifyCardFinish } from "@/lib/scanning/foil-detection";
import { resolveEffectiveFinish } from "@/lib/scanning/finish";
import { buildVisionExtractionPrompt } from "@/lib/scanning/vision";
import type { CatalogCardResult } from "@/lib/scanning/types";

function makeCard(
  overrides: Partial<CatalogCardResult> = {}
): CatalogCardResult {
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
      availableFinishes: ["normal", "holofoil", "reverseHolofoil"],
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

describe("Pokémon foil pattern taxonomy", () => {
  it("maps Cosmos with swirl to a normal holo finish and keeps swirl as metadata only", () => {
    const card = makeCard({
      setName: "Base Set 2",
      setCode: "B2",
      releaseYear: 2000,
      metadata: { availableFinishes: ["normal", "holofoil"] },
    });
    const result = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: card,
      visionCues: {
        foilLocation: "art_window",
        patternSubtype: "cosmos_galaxy",
        hasSwirl: true,
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(result.status).toBe("verified");
    expect(result.verification_status).toBe("verified");
    expect(result.finish_type).toBe("holo");
    expect(result.catalog_finish_label).toBe("holofoil");
    expect(result.pattern_subtype).toBe("cosmos_galaxy");
    expect(result.has_swirl).toBe(true);
    expect(result.catalog_finish_label?.toLowerCase()).not.toContain("swirl");
    expect(
      resolveEffectiveFinish({ vision_raw: { foilDetection: result } }, card)
    ).toBe("holofoil");
  });

  it("resolves Scarlet & Violet with an inverted set box to reverse holo even under glare", () => {
    const card = makeCard();
    const result = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: card,
      regionalAnalysis: weakGlareAnalysis(),
      visionCues: {
        foilLocation: "card_body",
        patternSubtype: "sv_tile_reverse",
        hasInvertedSetBox: true,
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(result.status).toBe("verified");
    expect(result.finish_type).toBe("reverse_holo");
    expect(result.catalog_finish_label).toBe("reverseHolofoil");
    expect(result.has_inverted_set_box).toBe(true);
  });

  it("resolves an EX-era reverse with a set-logo stamp to reverse holo, not standard holo", () => {
    const card = makeCard({
      setName: "EX Delta Species",
      setCode: "DS",
      releaseYear: 2005,
    });
    const result = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: card,
      visionCues: {
        foilLocation: "art_window",
        patternSubtype: "ex_stamped_art",
        hasSetLogoStamp: true,
        artworkFoil: true,
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(result.status).toBe("verified");
    expect(result.finish_type).toBe("reverse_holo");
    expect(result.catalog_finish_label).toBe("reverseHolofoil");
    expect(result.has_set_logo_stamp).toBe(true);
  });

  it("keeps glare-only ambiguous responses uncertain and does not overwrite with normal", () => {
    const card = makeCard();
    const result = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: card,
      visionCues: {
        finishHint: "non-foil",
        foilLocation: "uncertain",
        patternSubtype: "uncertain",
        classificationStatus: "uncertain",
      },
      isSingleImage: true,
    });

    expect(result.status).toBe("uncertain");
    expect(result.verification_status).toBe("needs_review");
    expect(result.catalog_finish_label).toBeNull();
    expect(
      resolveEffectiveFinish({ vision_raw: { foilDetection: result } }, card)
    ).toBe("unknown");
  });

  it("downgrades an era/pattern mismatch from verified to uncertain", () => {
    const baseSetCard = makeCard({
      setName: "Base Set",
      setCode: "BS",
      releaseYear: 1999,
    });
    const mismatch = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: baseSetCard,
      visionCues: {
        foilLocation: "card_body",
        patternSubtype: "sv_tile_reverse",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(mismatch.status).toBe("uncertain");
    expect(mismatch.verification_status).toBe("needs_review");
    expect(mismatch.review_reason).toContain("conflicts");
    expect(mismatch.catalog_finish_label).toBeNull();

    const svCard = makeCard();
    const lcOnSv = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: svCard,
      visionCues: {
        foilLocation: "card_body",
        patternSubtype: "lc_fireworks",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });
    expect(lcOnSv.status).toBe("uncertain");
    expect(lcOnSv.verification_status).toBe("needs_review");
    expect(lcOnSv.review_reason).toContain("conflicts");
  });

  it("records a warning note for textured full art with has_raised_texture false", () => {
    const card = makeCard();
    const result = classifyCardFinish({
      gameSlug: "pokemon",
      catalogCard: card,
      visionCues: {
        foilLocation: "full_card",
        patternSubtype: "textured_full_art",
        hasRaisedTexture: false,
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(result.has_raised_texture).toBe(false);
    expect(result.pattern_subtype).toBe("textured_full_art");
    expect(result.warning_notes.length).toBeGreaterThan(0);
    expect(result.warning_notes.join(" ").toLowerCase()).toContain("texture");
  });

  it("preserves a verified catalog finish label with the status alias and keeps manual override precedence", () => {
    const card = makeCard({ finish: "normal" });
    expect(
      resolveEffectiveFinish(
        {
          vision_raw: {
            foilDetection: {
              status: "verified",
              catalog_finish_label: "reverseHolofoil",
            },
          },
        },
        card
      )
    ).toBe("reverseHolofoil");
    expect(
      resolveEffectiveFinish(
        {
          finish_override: "holofoil",
          vision_raw: {
            foilDetection: {
              status: "verified",
              catalog_finish_label: "reverseHolofoil",
            },
          },
        },
        card
      )
    ).toBe("holofoil");
  });

  it("includes the Pokémon foil taxonomy and disambiguation rules in the Vision prompt", () => {
    const prompt = buildVisionExtractionPrompt("pokemon");
    expect(prompt).toContain("pokemonFoilClassification");
    expect(prompt).toContain("starlight_galaxy_star");
    expect(prompt).toContain("sv_tile_reverse");
    expect(prompt).toContain("hasInvertedSetBox");
    expect(prompt).toContain("hasSetLogoStamp");
    expect(prompt).toContain("Do NOT confuse flat sleeve glare");
  });
});
