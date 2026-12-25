import { describe, expect, it } from "vitest";
import {
  normalizeGameFoilDetection,
  type NormalizedFoilDetection,
  type SupportedGame,
} from "@/lib/scanning/foil-detection";
import { resolveEffectiveFinish } from "@/lib/scanning/finish";

function normalize(
  game: SupportedGame,
  input: Parameters<typeof normalizeGameFoilDetection>[1]
): NormalizedFoilDetection {
  return normalizeGameFoilDetection(game, input);
}

describe("unified multi-game foil detection normalization", () => {
  it("normalizes Yu-Gi-Oh! rarity zones from name/art foil and pattern cues", () => {
    const rare = normalize("yugioh", { nameFoil: true, artFoil: false });
    expect(rare.status).toBe("verified");
    expect(rare.catalog_finish_label).toBe("rare");
    expect(rare.pattern_subtype).toBe("rare");

    const superRare = normalize("yugioh", { nameFoil: false, artFoil: true });
    expect(superRare.status).toBe("verified");
    expect(superRare.catalog_finish_label).toBe("super_rare");
    expect(superRare.pattern_subtype).toBe("super_rare");

    const ultraRare = normalize("yugioh", { nameFoil: true, artFoil: true });
    expect(ultraRare.status).toBe("verified");
    expect(ultraRare.catalog_finish_label).toBe("ultra_rare");
    expect(ultraRare.pattern_subtype).toBe("ultra_rare");

    const secretRare = normalize("yugioh", { artPattern: "diagonal_lines" });
    expect(secretRare.status).toBe("verified");
    expect(secretRare.catalog_finish_label).toBe("secret_rare");
    expect(secretRare.pattern_subtype).toBe("secret_rare");

    const quarterCentury = normalize("yugioh", {
      flags: { has_25th_watermark: true },
    });
    expect(quarterCentury.status).toBe("verified");
    expect(quarterCentury.catalog_finish_label).toBe(
      "quarter_century_secret_rare"
    );
    expect(quarterCentury.pattern_subtype).toBe(
      "quarter_century_secret_rare"
    );
    expect(quarterCentury.flags.has_25th_watermark).toBe(true);
  });

  it("normalizes Riftbound alternate art, overnumbered, and signature overnumbered", () => {
    const alternateArt = normalize("riftbound", {
      collectorNumber: "027a/298",
      rarity_marker: "hex_gem",
    });
    expect(alternateArt.status).toBe("verified");
    expect(alternateArt.catalog_finish_label).toBe("alternate_art");
    expect(alternateArt.pattern_subtype).toBe("alternate_art");
    expect(alternateArt.rarity_marker).toBe("hex_gem");

    const overnumbered = normalize("riftbound", {
      collectorNumber: "SFD-227/221",
      has_spot_uv_texture: true,
    });
    expect(overnumbered.status).toBe("verified");
    expect(overnumbered.catalog_finish_label).toBe("overnumbered");
    expect(overnumbered.pattern_subtype).toBe("overnumbered");
    expect(overnumbered.flags.is_overnumbered).toBe(true);
    expect(overnumbered.flags.has_spot_uv_texture).toBe(true);

    const signature = normalize("riftbound", {
      collectorNumber: "227*/221",
    });
    expect(signature.status).toBe("verified");
    expect(signature.catalog_finish_label).toBe("signature_overnumbered");
    expect(signature.pattern_subtype).toBe("signature_overnumbered");
    expect(signature.flags.is_overnumbered).toBe(true);
    expect(signature.flags.has_artist_foil_signature).toBe(true);
  });

  it("normalizes Disney Lorcana foil common, enchanted, and iconic without sheen inference", () => {
    const foilCommon = normalize("lorcana", {
      rarity_marker: "grey_circle",
      pattern_subtype: "cold_foil",
    });
    expect(foilCommon.status).toBe("verified");
    expect(foilCommon.catalog_finish_label).toBe("foil");
    expect(foilCommon.pattern_subtype).toBe("foil");

    const enchanted = normalize("lorcana", {
      rarity_marker: "rainbow_hexagon",
      flags: { is_borderless: true },
    });
    expect(enchanted.status).toBe("verified");
    expect(enchanted.catalog_finish_label).toBe("enchanted");
    expect(enchanted.pattern_subtype).toBe("enchanted");
    expect(enchanted.flags.is_borderless).toBe(true);

    const iconic = normalize("lorcana", {
      rarity_marker: "rainbow_octagon",
      flags: { has_3d_hot_stamp: true },
    });
    expect(iconic.status).toBe("verified");
    expect(iconic.catalog_finish_label).toBe("iconic");
    expect(iconic.pattern_subtype).toBe("iconic");
    expect(iconic.flags.has_3d_hot_stamp).toBe(true);

    const sheenOnly = normalize("lorcana", {
      rarity_marker: "grey_circle",
      pattern_subtype: "cold_foil",
      flags: { has_3d_hot_stamp: true },
      // A hot-stamp/sheen cue alone must not turn a normal cold foil into Iconic.
    });
    expect(sheenOnly.catalog_finish_label).toBe("foil");
  });

  it("routes Naruto with an unconfigured adapter to review while preserving metadata", () => {
    const result = normalize("naruto", {
      adapterConfigured: false,
      rarity_marker: "SSR",
      pattern_subtype: "gold_foil_stamp",
      detectedLanguage: "ja",
    });

    expect(result.status).toBe("needs_review");
    expect(result.review_reason).toBe("unconfigured_adapter");
    expect(result.pattern_subtype).toBe("gold_foil_stamp");
    expect(result.rarity_marker).toBe("SSR");
    expect(result.detected_language).toBe("ja");
  });

  it("lets verified DBS, One Piece, and Digimon finishes override stale catalog defaults", () => {
    const cases: Array<{
      game: SupportedGame;
      subtype: string;
      cardFinish: string;
    }> = [
      { game: "dragon_ball_super", subtype: "gold_stamp_foil", cardFinish: "non-foil" },
      { game: "one_piece", subtype: "manga_rare", cardFinish: "non-foil" },
      { game: "digimon", subtype: "textured_foil", cardFinish: "non-foil" },
    ];

    for (const { game, subtype, cardFinish } of cases) {
      const detection = normalize(game, { pattern_subtype: subtype });
      expect(detection.status).toBe("verified");
      expect(detection.catalog_finish_label).toBe(subtype);
      expect(
        resolveEffectiveFinish(
          { vision_raw: { foilDetection: detection } },
          { finish: cardFinish }
        )
      ).toBe(subtype);
    }
  });

  it("normalizes Star Wars: Unlimited hyperspace foil and prestige serialized", () => {
    const hyperspace = normalize("star_wars_unlimited", {
      frameTreatment: "hyperspace",
      isFoil: true,
    });
    expect(hyperspace.status).toBe("verified");
    expect(hyperspace.catalog_finish_label).toBe("hyperspace_foil");
    expect(hyperspace.pattern_subtype).toBe("hyperspace_foil");

    const prestigeSerialized = normalize("star_wars_unlimited", {
      frameTreatment: "prestige",
      serialNumberText: "042/250",
    });
    expect(prestigeSerialized.status).toBe("verified");
    expect(prestigeSerialized.catalog_finish_label).toBe("prestige_serialized");
    expect(prestigeSerialized.pattern_subtype).toBe("prestige_serialized");
    expect(prestigeSerialized.flags.is_serialized).toBe(true);
    expect(prestigeSerialized.flags.has_serial_number).toBe(true);
    expect(prestigeSerialized.flags.serial_number_text).toBe("042/250");
  });

  it("normalizes Flesh and Blood chromaticity and safely downgrades uncertain foils", () => {
    const rainbow = normalize("flesh_and_blood", {
      foil_chromaticity: "chromatic",
    });
    expect(rainbow.status).toBe("verified");
    expect(rainbow.catalog_finish_label).toBe("rainbow_foil");
    expect(rainbow.pattern_subtype).toBe("rainbow_foil");

    const cold = normalize("flesh_and_blood", {
      foil_chromaticity: "achromatic_metallic",
    });
    expect(cold.status).toBe("verified");
    expect(cold.catalog_finish_label).toBe("cold_foil");
    expect(cold.pattern_subtype).toBe("cold_foil");

    const uncertain = normalize("flesh_and_blood", {
      foil_chromaticity: "uncertain",
    });
    expect(uncertain.status).toBe("uncertain");
    expect(uncertain.catalog_finish_label).toBeNull();
    expect(uncertain.review_reason).toBe("uncertain_foil_chromaticity");
  });

  it("routes unmatched Sports parallels to review while preserving parallel, serial, autograph, and relic flags", () => {
    const result = normalize("sports", {
      matchedExactCatalogId: false,
      pattern_subtype: "cracked_ice",
      parallel_color: "gold",
      serial_number_text: "25/99",
      has_autograph: "on_card",
      has_relic_memorabilia: true,
    });

    expect(result.status).toBe("needs_review");
    expect(result.review_reason).toBe("unmatched_sports_parallel");
    expect(result.pattern_subtype).toBe("cracked_ice");
    expect(result.flags.parallel_color).toBe("gold");
    expect(result.flags.has_serial_number).toBe(true);
    expect(result.flags.serial_number_text).toBe("25/99");
    expect(result.flags.has_autograph).toBe("on_card");
    expect(result.flags.has_relic_memorabilia).toBe(true);
  });

  it("applies shared safety guards for overrides, glare, era mismatch, swirl, and missing texture", () => {
    const verifiedDetection = normalize("pokemon", {
      pattern_subtype: "cosmos_galaxy",
      flags: { has_swirl: true },
    });
    expect(verifiedDetection.status).toBe("verified");
    expect(verifiedDetection.catalog_finish_label).toBe("cosmos_holo");
    expect(verifiedDetection.pattern_subtype).toBe("cosmos_holo");
    expect(verifiedDetection.flags.has_swirl).toBe(true);
    expect(
      Object.keys(verifiedDetection.flags).some((key) => key.includes("swirl_finish"))
    ).toBe(false);

    expect(
      resolveEffectiveFinish(
        {
          finish_override: "etched",
          vision_raw: { foilDetection: verifiedDetection },
        },
        { finish: "non-foil" }
      )
    ).toBe("etched");

    const glare = normalize("pokemon", {
      glareOnly: true,
      pattern_subtype: "none",
      review_reason: undefined,
    });
    expect(glare.status).toBe("uncertain");
    expect(glare.catalog_finish_label).toBeNull();
    expect(glare.pattern_subtype).toBe("uncertain");
    expect(glare.foil_location).toBe("uncertain");
    expect(glare.surface_type).toBe("uncertain");
    expect(glare.review_reason).toBe("glare_only_ambiguous");
    expect(
      resolveEffectiveFinish(
        { vision_raw: { foilDetection: glare } },
        { finish: "non-foil" }
      )
    ).toBe("unknown");

    const eraMismatch = normalize("mtg", {
      pattern_subtype: "foil",
      eraMismatch: true,
    });
    expect(eraMismatch.status).toBe("uncertain");
    expect(eraMismatch.catalog_finish_label).toBeNull();
    expect(eraMismatch.review_reason).toBe("era_pattern_mismatch");

    const missingTexture = normalize("pokemon", {
      pattern_subtype: "textured_full_art",
      has_raised_texture: false,
    });
    expect(missingTexture.status).toBe("verified");
    expect(missingTexture.catalog_finish_label).toBe("etched_textured");
    expect(missingTexture.warnings).toContain("missing_expected_texture");
  });
});
