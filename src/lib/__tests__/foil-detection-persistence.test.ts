import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";
import type { FoilDetectionResult } from "@/lib/scanning/foil-detection";
import { persistRecognitionResult } from "@/lib/scanning/persist";
import { resolveEffectiveFinish } from "@/lib/scanning/finish";
import type { RecognitionDecision } from "@/lib/scanning/types";

const mocks = vi.hoisted(() => ({
  fake: null as FakeSupabase | null,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => mocks.fake?.client ?? null,
}));

function makeFake(): FakeSupabase {
  const fake = createFakeSupabase({
    tables: {
      scan_items: [
        {
          id: "item-1",
          business_id: "biz-1",
          session_id: "sess-1",
          status: "processing",
        },
      ],
      scan_sessions: [
        {
          id: "sess-1",
          business_id: "biz-1",
          status: "active",
        },
      ],
      scan_candidates: [],
      card_catalog: [],
    },
  });
  mocks.fake = fake;
  return fake;
}

function legacyFoil(
  overrides: Partial<FoilDetectionResult> = {}
): FoilDetectionResult {
  return {
    finish_type: "holo",
    catalog_finish_label: "holofoil",
    finish_confidence: 0.95,
    finish_evidence: ["catalog match"],
    verification_status: "verified",
    status: "verified",
    available_finishes: ["normal", "holofoil"],
    catalog_coverage_complete: true,
    requires_multi_angle_hint: false,
    pattern_subtype: "holofoil",
    foil_location: "art_window",
    surface_type: "laminate_full",
    has_swirl: null,
    has_set_logo_stamp: null,
    has_inverted_set_box: null,
    has_raised_texture: null,
    has_shooting_star: null,
    has_overlay_symbol: null,
    has_dark_oil_sheen: null,
    is_serialized: null,
    is_retro_frame_no_art_foil: null,
    rarity_marker: null,
    flags: { has_swirl: null },
    has_artist_foil_signature: null,
    is_overnumbered: null,
    has_spot_uv_texture: null,
    is_borderless: null,
    has_3d_hot_stamp: null,
    rarity_symbol: null,
    has_alt_art_star: null,
    foil_chromaticity: null,
    parallel_color: null,
    has_serial_number: null,
    serial_number_text: null,
    has_autograph: null,
    has_relic_memorabilia: null,
    language: null,
    frame_treatment: null,
    warning_notes: [],
    review_reason: null,
    ...overrides,
  };
}

function makeDecision(params: {
  gameSlug: string;
  foilDetection: FoilDetectionResult;
  status?: "matched" | "needs_review" | "failed";
  reviewReason?: string | null;
}): RecognitionDecision {
  return {
    status: params.status ?? "matched",
    verificationTier: "verified_match",
    confidenceScore: 0.95,
    confidenceBreakdown: {
      cardIdentityConfidence: 0.95,
      setConfidence: 0.95,
      collectorNumberConfidence: 0.95,
      rarityConfidence: 0.95,
      exactVariantConfidence: 0.9,
      finishConfidence: 0.95,
      conditionConfidence: 0.9,
    },
    conditionEstimate: "near_mint",
    imageQualityNotes: "",
    reviewReason: params.reviewReason ?? null,
    uncertainFields: [],
    candidates: [],
    bestMatch: {
      gameSlug: params.gameSlug,
      externalProvider: "catalog",
      externalId: "card-1",
      cardName: "Test Card",
      setName: "Test Set",
      setCode: "TST",
      setSymbolUrl: null,
      cardNumber: "1/100",
      rarity: "Rare",
      raritySymbol: null,
      language: "en",
      printing: "normal",
      finish: "normal",
      edition: null,
      imageUrl: null,
      marketValue: 10,
      currency: "USD",
      priceSource: "catalog",
      priceRetrievedAt: null,
      metadata: {},
    },
    foilDetection: params.foilDetection,
    extraction: {
      provider: "vision",
      gameSlug: params.gameSlug,
      cardName: "Test Card",
      cardNumber: "1/100",
      setName: "Test Set",
      setCode: "TST",
      setSymbolDescription: null,
      raritySymbol: null,
      language: "ja",
      finishHint: "holo",
      editionHint: null,
      variantHints: [],
      copyrightYear: null,
      isGraded: false,
      ocrLines: [],
      conditionEstimate: "near_mint",
      imageQuality: {
        isAdequateForCondition: true,
        hasBackImage: false,
        notes: [],
      },
    },
    catalogProvider: "catalog",
  } as unknown as RecognitionDecision;
}

async function persist(
  gameSlug: string,
  foilDetection: FoilDetectionResult
): Promise<FakeSupabase> {
  const fake = makeFake();
  await persistRecognitionResult(fake.client, {
    businessId: "biz-1",
    sessionId: "sess-1",
    scanItemId: "item-1",
    decision: makeDecision({ gameSlug, foilDetection }),
  });
  return fake;
}

afterEach(() => {
  mocks.fake = null;
});

describe("persistRecognitionResult normalized foil detection", () => {
  it("persists canonical normalized fields alongside legacy fields for a verified finish", async () => {
    const fake = await persist(
      "pokemon",
      legacyFoil({
        finish_type: "reverse_holo",
        catalog_finish_label: "reverse_holofoil",
        pattern_subtype: "plain_reverse",
        foil_location: "card_body",
        surface_type: "laminate_full",
        has_inverted_set_box: true,
        has_swirl: true,
        flags: { has_swirl: true, has_inverted_set_box: true },
        language: "ja",
        review_reason: null,
      })
    );

    const item = fake.tables.scan_items[0];
    const vision = item.vision_raw as Record<string, unknown>;
    const persisted = vision.foilDetection as Record<string, unknown>;

    expect(persisted.game).toBe("pokemon");
    expect(persisted.status).toBe("verified");
    expect(persisted.catalog_finish_label).toBe("reverse_holofoil");
    expect(persisted.pattern_subtype).toBe("reverse_holofoil");
    expect(persisted.foil_location).toBe("card_body");
    expect(persisted.surface_type).toBe("laminate_full");
    expect(persisted.detected_language).toBe("ja");
    expect(persisted.flags).toMatchObject({
      has_swirl: true,
      has_inverted_set_box: true,
    });
    expect(persisted.review_reason).toBeNull();

    // Legacy fields remain available for older UI consumers.
    expect(persisted.finish_type).toBe("reverse_holo");
    expect(persisted.finish_confidence).toBe(0.95);
    expect(persisted.finish_evidence).toEqual(["catalog match"]);
    expect(persisted.verification_status).toBe("verified");
    expect(persisted.available_finishes).toEqual(["normal", "holofoil"]);
    expect(persisted.catalog_coverage_complete).toBe(true);
    expect(persisted.requires_multi_angle_hint).toBe(false);

    expect(vision.verifiedFinish).toBe("reverse_holofoil");
    expect(resolveEffectiveFinish(item, { finish: "normal" })).toBe(
      "reverse_holofoil"
    );
    expect(
      resolveEffectiveFinish(
        { ...item, finish_override: "holofoil" },
        { finish: "normal" }
      )
    ).toBe("holofoil");
  });

  it("persists an uncertain glare result with a null catalog label and review reason", async () => {
    const fake = await persist(
      "pokemon",
      legacyFoil({
        finish_type: "unknown",
        catalog_finish_label: null,
        finish_confidence: 0.3,
        verification_status: "needs_review",
        status: "uncertain",
        pattern_subtype: "uncertain",
        foil_location: "uncertain",
        surface_type: "uncertain",
        flags: { has_swirl: true },
        warning_notes: ["Glare may hide the foil pattern."],
        review_reason: "Glare hides the foil pattern.",
      })
    );

    const item = fake.tables.scan_items[0];
    const vision = item.vision_raw as Record<string, unknown>;
    const persisted = vision.foilDetection as Record<string, unknown>;

    expect(persisted.status).toBe("uncertain");
    expect(persisted.catalog_finish_label).toBeNull();
    expect(persisted.pattern_subtype).toBe("uncertain");
    expect(persisted.review_reason).toBe("Glare hides the foil pattern.");
    expect(persisted.verification_status).toBe("needs_review");
    expect(persisted.flags).toMatchObject({ has_swirl: true });
    expect(persisted.finish_type).toBe("unknown");
    expect(persisted.warning_notes).toEqual(["Glare may hide the foil pattern."]);
    expect(vision.verifiedFinish).toBeNull();
    expect(resolveEffectiveFinish(item, { finish: "normal" })).toBe("unknown");
  });

  it("routes an unconfigured Naruto adapter to review without clearing metadata", async () => {
    const fake = await persist(
      "naruto",
      legacyFoil({
        finish_type: "textured_foil",
        catalog_finish_label: null,
        finish_confidence: 0.45,
        verification_status: "needs_review",
        status: "uncertain",
        pattern_subtype: "gold_foil_stamp",
        rarity_marker: "SSR",
        flags: { has_raised_texture: true },
        has_raised_texture: true,
        language: "ja",
        review_reason: "unconfigured_adapter",
      })
    );

    const item = fake.tables.scan_items[0];
    const vision = item.vision_raw as Record<string, unknown>;
    const persisted = vision.foilDetection as Record<string, unknown>;

    expect(persisted.game).toBe("naruto");
    expect(persisted.status).toBe("needs_review");
    expect(persisted.review_reason).toBe("unconfigured_adapter");
    expect(persisted.pattern_subtype).toBe("gold_foil_stamp");
    expect(persisted.rarity_marker).toBe("SSR");
    expect(persisted.detected_language).toBe("ja");
    expect(persisted.flags).toMatchObject({ has_raised_texture: true });
    expect(persisted.verification_status).toBe("needs_review");
    expect(persisted.catalog_finish_label).toBe("gold_foil_stamp");
    expect(persisted.finish_type).toBe("textured_foil");

    // Item is routed to review, but extracted identity/rarity metadata is kept.
    expect(item.status).toBe("needs_review");
    expect(item.review_reason).toBe("unconfigured_adapter");
    expect((vision.language as string) ?? null).toBe("ja");
  });

  it("routes unmatched Sports parallels to review while preserving parallel, serial, autograph, and relic flags", async () => {
    const fake = await persist(
      "sports",
      legacyFoil({
        finish_type: "special_pattern_foil",
        catalog_finish_label: null,
        finish_confidence: 0.45,
        verification_status: "needs_review",
        status: "uncertain",
        pattern_subtype: "red_refractor",
        rarity_marker: "Rookie",
        flags: {
          parallel_color: "red",
          has_serial_number: true,
          serial_number_text: "12/25",
          has_autograph: "on_card",
          has_relic_memorabilia: false,
        },
        parallel_color: "red",
        has_serial_number: true,
        serial_number_text: "12/25",
        has_autograph: "on_card",
        has_relic_memorabilia: false,
        review_reason:
          "No exact sports parallel ID matched; confirm variant from the extracted parallel, serial, autograph, and relic details.",
      })
    );

    const item = fake.tables.scan_items[0];
    const persisted = (item.vision_raw as Record<string, unknown>)
      .foilDetection as Record<string, unknown>;

    expect(persisted.game).toBe("sports");
    expect(persisted.status).toBe("needs_review");
    expect(persisted.pattern_subtype).toBe("red_refractor");
    expect(persisted.review_reason).toContain("No exact sports parallel ID matched");
    expect(persisted.flags).toMatchObject({
      parallel_color: "red",
      has_serial_number: true,
      serial_number_text: "12/25",
      has_autograph: "on_card",
      has_relic_memorabilia: false,
    });
    expect(persisted.verification_status).toBe("needs_review");
    expect(item.status).toBe("needs_review");
  });
});
