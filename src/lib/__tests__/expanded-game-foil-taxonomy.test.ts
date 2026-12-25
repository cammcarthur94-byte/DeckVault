import { describe, expect, it } from "vitest";
import { classifyCardFinish } from "@/lib/scanning/foil-detection";
import { resolveEffectiveFinish } from "@/lib/scanning/finish";
import { buildVisionExtractionPrompt } from "@/lib/scanning/vision";
import type { CatalogCardResult } from "@/lib/scanning/types";

function makeCard(
  gameSlug: string,
  overrides: Partial<CatalogCardResult> = {}
): CatalogCardResult {
  return {
    gameSlug,
    externalProvider: "test-provider",
    externalId: `${gameSlug}-1`,
    cardName: "Test Card",
    setName: "Test Set",
    setCode: "TST",
    setSymbolUrl: null,
    cardNumber: "001/100",
    rarity: "Common",
    raritySymbol: null,
    language: "en",
    printing: "standard",
    finish: "non-foil",
    edition: null,
    imageUrl: null,
    marketValue: 1,
    currency: "USD",
    priceSource: "Test",
    priceRetrievedAt: "2026-12-21T00:00:00Z",
    metadata: { availableFinishes: ["non-foil", "foil"] },
    ...overrides,
  };
}

describe("expanded game rarity and foil taxonomy", () => {
  it("separates Yu-Gi-Oh! Rare, Super Rare, Ultra Rare, and Secret Rare zones", () => {
    const card = makeCard("yugioh", {
      metadata: { availableFinishes: ["non-foil", "foil", "etched"] },
    });
    const rare = classifyCardFinish({
      gameSlug: "yugioh",
      catalogCard: card,
      visionCues: { patternSubtype: "rare", classificationStatus: "verified" },
      isSingleImage: true,
    });
    const superRare = classifyCardFinish({
      gameSlug: "yugioh",
      catalogCard: card,
      visionCues: {
        patternSubtype: "super_rare",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });
    const ultraRare = classifyCardFinish({
      gameSlug: "yugioh",
      catalogCard: card,
      visionCues: {
        patternSubtype: "ultra_rare",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });
    const secretRare = classifyCardFinish({
      gameSlug: "yugioh",
      catalogCard: card,
      visionCues: {
        patternSubtype: "secret_rare",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(rare.status).toBe("verified");
    expect(rare.finish_type).toBe("holo");
    expect(rare.pattern_subtype).toBe("rare");
    expect(superRare.pattern_subtype).toBe("super_rare");
    expect(superRare.finish_type).toBe("holo");
    expect(ultraRare.pattern_subtype).toBe("ultra_rare");
    expect(ultraRare.finish_type).toBe("holo");
    expect(secretRare.pattern_subtype).toBe("secret_rare");
    expect(secretRare.finish_type).toBe("special_pattern_foil");
    expect(secretRare.catalog_finish_label).toBe("foil");
  });

  it("distinguishes Riftbound Overnumbered, Signature, and Alternate Art number formats", () => {
    const over = classifyCardFinish({
      gameSlug: "riftbound",
      catalogCard: makeCard("riftbound", { cardNumber: "SFD-227/221" }),
      visionCues: { finishHint: "foil", classificationStatus: "verified" },
      isSingleImage: true,
    });
    const signature = classifyCardFinish({
      gameSlug: "riftbound",
      catalogCard: makeCard("riftbound", { cardNumber: "SFD-227*/221" }),
      visionCues: { finishHint: "foil", classificationStatus: "verified" },
      isSingleImage: true,
    });
    const altArt = classifyCardFinish({
      gameSlug: "riftbound",
      catalogCard: makeCard("riftbound", { cardNumber: "OGN-027a/298" }),
      visionCues: { finishHint: "foil", classificationStatus: "verified" },
      isSingleImage: true,
    });

    expect(over.status).toBe("verified");
    expect(over.pattern_subtype).toBe("overnumbered");
    expect(over.is_overnumbered).toBe(true);
    expect(over.has_artist_foil_signature).toBe(false);
    expect(over.has_spot_uv_texture).toBe(true);

    expect(signature.pattern_subtype).toBe("signature_overnumbered");
    expect(signature.is_overnumbered).toBe(true);
    expect(signature.has_artist_foil_signature).toBe(true);
    expect(signature.has_spot_uv_texture).toBe(true);

    expect(altArt.pattern_subtype).toBe("alt_art");
    expect(altArt.is_overnumbered).toBe(false);
    expect(altArt.has_artist_foil_signature).toBe(false);
  });

  it("distinguishes Lorcana Foil Common, Enchanted, and Iconic with symbols and hot stamp flags", () => {
    const card = makeCard("lorcana");
    const foilCommon = classifyCardFinish({
      gameSlug: "lorcana",
      catalogCard: card,
      visionCues: {
        patternSubtype: "common",
        finishHint: "foil",
        rarityMarker: "grey circle",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });
    const enchanted = classifyCardFinish({
      gameSlug: "lorcana",
      catalogCard: card,
      visionCues: {
        patternSubtype: "enchanted",
        rarityMarker: "rainbow hexagon",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });
    const iconic = classifyCardFinish({
      gameSlug: "lorcana",
      catalogCard: card,
      visionCues: {
        patternSubtype: "iconic",
        raritySymbol: "rainbow octagon",
        has3dHotStamp: true,
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(foilCommon.status).toBe("verified");
    expect(foilCommon.catalog_finish_label).toBe("foil");
    expect(foilCommon.pattern_subtype).toBe("common");
    expect(foilCommon.rarity_symbol).toBe("grey circle");

    expect(enchanted.status).toBe("verified");
    expect(enchanted.finish_type).toBe("full_foil");
    expect(enchanted.pattern_subtype).toBe("enchanted");
    expect(enchanted.is_borderless).toBe(true);
    expect(enchanted.rarity_symbol).toBe("rainbow hexagon");

    expect(iconic.status).toBe("verified");
    expect(iconic.finish_type).toBe("special_pattern_foil");
    expect(iconic.pattern_subtype).toBe("iconic");
    expect(iconic.has_3d_hot_stamp).toBe(true);
    expect(iconic.is_borderless).toBe(true);
    expect(iconic.rarity_symbol).toBe("rainbow octagon");
  });

  it("routes Naruto safely to review while preserving rarity, pattern, and language", () => {
    const result = classifyCardFinish({
      gameSlug: "naruto",
      catalogCard: makeCard("naruto"),
      visionCues: {
        patternSubtype: "gold_foil_stamp",
        rarityMarker: "SR",
        language: "ja",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(result.status).toBe("uncertain");
    expect(result.verification_status).toBe("needs_review");
    expect(result.review_reason).toBe("unconfigured_adapter");
    expect(result.catalog_finish_label).toBeNull();
    expect(result.pattern_subtype).toBe("gold_foil_stamp");
    expect(result.rarity_marker).toBe("SR");
    expect(result.language).toBe("ja");
    expect(result.flags.language).toBe("ja");
  });

  it("normalizes Star Wars: Unlimited Hyperspace Foil and Prestige Serialized variants", () => {
    const card = makeCard("star-wars-unlimited");
    const hyperspaceFoil = classifyCardFinish({
      gameSlug: "star-wars-unlimited",
      catalogCard: card,
      visionCues: {
        frameTreatment: "hyperspace",
        finishHint: "foil",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });
    const prestigeSerialized = classifyCardFinish({
      gameSlug: "star-wars-unlimited",
      catalogCard: card,
      visionCues: {
        patternSubtype: "prestige",
        isSerialized: true,
        serialNumberText: "042/250",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(hyperspaceFoil.status).toBe("verified");
    expect(hyperspaceFoil.pattern_subtype).toBe("hyperspace_foil");
    expect(hyperspaceFoil.catalog_finish_label).toBe("hyperspace_foil");
    expect(hyperspaceFoil.frame_treatment).toBe("hyperspace");

    expect(prestigeSerialized.status).toBe("verified");
    expect(prestigeSerialized.pattern_subtype).toBe("prestige_serialized");
    expect(prestigeSerialized.catalog_finish_label).toBe("prestige_serialized");
    expect(prestigeSerialized.is_serialized).toBe(true);
    expect(prestigeSerialized.frame_treatment).toBe("prestige");
  });

  it("separates Flesh and Blood Rainbow Foil from Cold Foil by chromatic behavior", () => {
    const card = makeCard("flesh-and-blood", {
      metadata: {
        availableFinishes: ["non-foil", "rainbow-foil", "cold-foil"],
      },
    });
    const rainbow = classifyCardFinish({
      gameSlug: "flesh-and-blood",
      catalogCard: card,
      visionCues: {
        finishHint: "foil",
        foilChromaticity: "chromatic",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });
    const cold = classifyCardFinish({
      gameSlug: "flesh-and-blood",
      catalogCard: card,
      visionCues: {
        finishHint: "foil",
        foilChromaticity: "achromatic_metallic",
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(rainbow.status).toBe("verified");
    expect(rainbow.pattern_subtype).toBe("rainbow_foil");
    expect(rainbow.catalog_finish_label).toBe("rainbow_foil");
    expect(rainbow.foil_chromaticity).toBe("chromatic");

    expect(cold.status).toBe("verified");
    expect(cold.pattern_subtype).toBe("cold_foil");
    expect(cold.catalog_finish_label).toBe("cold_foil");
    expect(cold.foil_chromaticity).toBe("achromatic_metallic");
  });

  it("lets verified textured One Piece, DBS, and Digimon SR/SEC finishes override adapter defaults", () => {
    const onePiece = classifyCardFinish({
      gameSlug: "one-piece",
      catalogCard: makeCard("one-piece", {
        finish: "non-foil",
        metadata: { availableFinishes: ["non-foil"] },
      }),
      visionCues: {
        patternSubtype: "super_rare",
        rarityMarker: "SR",
        texturedSurface: true,
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });
    const dbs = classifyCardFinish({
      gameSlug: "dragon-ball-super",
      catalogCard: makeCard("dragon-ball-super", {
        finish: "non-foil",
        metadata: { availableFinishes: ["non-foil"] },
      }),
      visionCues: {
        patternSubtype: "secret_rare",
        rarityMarker: "SCR",
        texturedSurface: true,
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });
    const digimon = classifyCardFinish({
      gameSlug: "digimon",
      catalogCard: makeCard("digimon", {
        finish: "non-foil",
        metadata: { availableFinishes: ["non-foil"] },
      }),
      visionCues: {
        patternSubtype: "secret_rare",
        rarityMarker: "SEC",
        texturedSurface: true,
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    for (const [result, label] of [
      [onePiece, "textured_foil"],
      [dbs, "textured_foil"],
      [digimon, "textured_foil"],
    ] as const) {
      expect(result.status).toBe("verified");
      expect(result.finish_type).toBe("textured_foil");
      expect(result.catalog_finish_label).toBe(label);
      expect(
        resolveEffectiveFinish(
          { vision_raw: { foilDetection: result } },
          { finish: "non-foil" }
        )
      ).toBe(label);
    }
    expect(onePiece.pattern_subtype).toBe("super_rare");
    expect(dbs.pattern_subtype).toBe("secret_rare");
    expect(digimon.pattern_subtype).toBe("secret_rare");
  });

  it("preserves sports serial-numbered color parallel, autograph, and relic metadata on review", () => {
    const result = classifyCardFinish({
      gameSlug: "sports",
      catalogCard: makeCard("sports", {
        finish: "Base",
        metadata: { availableFinishes: ["Base"] },
      }),
      visionCues: {
        patternSubtype: "patterned_parallel",
        parallelColor: "gold",
        hasSerialNumber: true,
        serialNumberText: "25/99",
        hasAutograph: "on_card",
        hasRelicMemorabilia: true,
        classificationStatus: "verified",
      },
      isSingleImage: true,
    });

    expect(result.status).toBe("uncertain");
    expect(result.verification_status).toBe("needs_review");
    expect(result.review_reason).toContain("No exact sports parallel ID");
    expect(result.pattern_subtype).toBe("patterned_parallel");
    expect(result.parallel_color).toBe("gold");
    expect(result.has_serial_number).toBe(true);
    expect(result.serial_number_text).toBe("25/99");
    expect(result.has_autograph).toBe("on_card");
    expect(result.has_relic_memorabilia).toBe(true);
    expect(result.flags.parallel_color).toBe("gold");
    expect(result.flags.has_autograph).toBe("on_card");
    expect(result.flags.has_relic_memorabilia).toBe(true);
  });

  it("routes glare-only expanded-game responses to uncertain instead of nonfoil", () => {
    const result = classifyCardFinish({
      gameSlug: "lorcana",
      catalogCard: makeCard("lorcana"),
      visionCues: {
        patternSubtype: "legendary",
        finishHint: "non-foil",
        classificationStatus: "uncertain",
      },
      isSingleImage: true,
    });

    expect(result.status).toBe("uncertain");
    expect(result.verification_status).toBe("needs_review");
    expect(result.catalog_finish_label).toBeNull();
    expect(result.review_reason?.toLowerCase()).toContain("glare");
  });

  it("adds modular per-game rarity and foil prompts keyed by game", () => {
    const expectedTerms: Array<[string, string[]]> = [
      ["yugioh", ["card name text color", "diagonal sparkling", "three-zone"]],
      ["riftbound", ["227*/221", "027a/298", "hasArtistFoilSignature", "hasSpotUvTexture"]],
      ["lorcana", ["rainbow hexagon", "rainbow octagon", "has3dHotStamp", "isBorderless"]],
      ["naruto", ["unconfigured", "gold_foil_stamp", "zh-hans"]],
      ["dragon-ball-super", ["GDR", "hasAltArtStar", "gold_stamp_foil"]],
      ["one-piece", ["manga_rare", "gold_foil_stamp", "sp_textured"]],
      ["star-wars-unlimited", ["hyperspace_foil", "prestige_serialized", "XXX/250"]],
      ["digimon", ["alternate_art", "gold_stamp_foil", "SEC"]],
      ["flesh-and-blood", ["rainbow_foil", "cold_foil", "achromatic_metallic"]],
      ["sports", ["cracked ice", "parallelColor", "serialNumberText", "hasRelicMemorabilia"]],
    ];
    for (const [slug, terms] of expectedTerms) {
      const prompt = buildVisionExtractionPrompt(slug);
      expect(prompt).toContain("gameFoilClassification");
      for (const term of terms) {
        expect(prompt, `${slug} missing ${term}`).toContain(term);
      }
    }
  });
});
