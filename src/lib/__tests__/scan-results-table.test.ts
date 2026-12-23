import { describe, expect, it } from "vitest";
import {
  buildScanResultsCsv,
  computeImportSummary,
  isItemEligibleForInventory,
  resolveDisplayRecognitionStatus,
  resolveEffectiveCardFields,
  type CatalogCardRow,
  type ScanItemRecord,
} from "@/components/scanning/types";

const sampleCatalogCard: CatalogCardRow = {
  id: "11111111-1111-4111-8111-111111111111",
  game_slug: "pokemon",
  external_provider: "tcgdex",
  external_id: "base1-4",
  card_name: "Charizard",
  set_name: "Base Set",
  set_code: "BASE1",
  card_number: "4/102",
  rarity: "Rare Holo",
  language: "en",
  printing: "Unlimited",
  finish: "Holo",
  edition: null,
  image_url: "https://images.pokemontcg.io/base1/4_hires.png",
};

function makeItem(overrides: Partial<ScanItemRecord> = {}): ScanItemRecord {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    session_id: "33333333-3333-4333-8333-333333333333",
    source_type: "desktop_upload",
    front_image_path: "biz/sess/card.jpg",
    back_image_path: null,
    front_signed_url: "https://example.com/signed.jpg",
    back_signed_url: null,
    status: "matched",
    matched_catalog_id: sampleCatalogCard.id,
    matched_card: sampleCatalogCard,
    candidates: [],
    confidence_score: 0.96,
    condition_estimate: "near_mint",
    condition_override: null,
    finish_override: null,
    language_override: null,
    game_hint: null,
    target_location_id: null,
    market_price_snapshot: 325.5,
    currency: "USD",
    price_source: "tcgplayer",
    price_retrieved_at: "2026-12-20T12:00:00Z",
    image_quality_notes: null,
    review_reason: null,
    error_message: null,
    vision_raw: null,
    created_at: "2026-12-20T12:00:00Z",
    ...overrides,
  };
}

describe("Scan Results Table & Bulk Inventory Helpers", () => {
  it("resolves every individual column field accurately from matched catalog data", () => {
    const item = makeItem();
    const fields = resolveEffectiveCardFields(item);

    expect(fields.cardName).toBe("Charizard");
    expect(fields.gameSlug).toBe("pokemon");
    expect(fields.setName).toBe("Base Set");
    expect(fields.cardNumber).toBe("4/102");
    expect(fields.language).toBe("en");
    // Pokémon rarity is locked to the strict official enum.
    expect(fields.rarity).toBe("Rare");
    expect(fields.finish).toBe("Holo");
    expect(fields.condition).toBe("near_mint");
    expect(fields.quantity).toBe(1);
    expect(fields.hasAnyOverride).toBe(false);
  });

  it("applies manual inline overrides while flagging overridden fields and preserving catalog data", () => {
    const item = makeItem({
      condition_override: "lightly_played",
      finish_override: "Reverse Holo",
      language_override: "ja",
      vision_raw: {
        provider: "gemini",
        cardName: "Charizard",
        manualOverrides: {
          setName: "Base Set (Shadowless)",
          rarity: "Holo Rare",
          quantity: 3,
        },
      },
    });

    const fields = resolveEffectiveCardFields(item);
    expect(fields.setName).toBe("Base Set (Shadowless)");
    expect(fields.rarity).toBe("Rare");
    expect(fields.finish).toBe("Reverse Holo");
    expect(fields.language).toBe("ja");
    expect(fields.condition).toBe("lightly_played");
    expect(fields.quantity).toBe(3);
    expect(fields.hasAnyOverride).toBe(true);
    expect(fields.overriddenFields.setName).toBe(true);
    expect(fields.overriddenFields.finish).toBe(true);
    expect(fields.overriddenFields.language).toBe(true);
    expect(fields.overriddenFields.condition).toBe(true);
    expect(fields.overriddenFields.quantity).toBe(true);
    // Original catalog row remains untouched
    expect(item.matched_card?.set_name).toBe("Base Set");
    expect(item.matched_card?.finish).toBe("Holo");
  });

  it("enforces strict inventory eligibility so unverified and already-imported cards cannot bypass confirmation", () => {
    const verified = makeItem({ id: "a", status: "matched" });
    const verifiedMultiQty = makeItem({
      id: "b",
      status: "matched",
      vision_raw: { manualOverrides: { quantity: 4 } },
    });
    const withSuggestions = makeItem({
      id: "c",
      status: "needs_review",
      matched_catalog_id: null,
      matched_card: null,
      candidates: [
        {
          id: "cand-1",
          rank: 1,
          confidence_score: 0.72,
          distinguishing_notes: null,
          card: sampleCatalogCard,
        },
      ],
    });
    const partialNeedsReview = makeItem({
      id: "d",
      status: "needs_review",
      matched_catalog_id: null,
      matched_card: null,
      vision_raw: { cardName: "Pikachu" },
    });
    const unidentified = makeItem({
      id: "e",
      status: "needs_review",
      matched_catalog_id: null,
      matched_card: null,
      vision_raw: null,
    });
    const alreadyAdded = makeItem({
      id: "f",
      status: "added_to_inventory",
    });

    expect(isItemEligibleForInventory(verified)).toBe(true);
    expect(isItemEligibleForInventory(verifiedMultiQty)).toBe(true);
    expect(isItemEligibleForInventory(withSuggestions)).toBe(false);
    expect(isItemEligibleForInventory(partialNeedsReview)).toBe(false);
    expect(isItemEligibleForInventory(unidentified)).toBe(false);
    expect(isItemEligibleForInventory(alreadyAdded)).toBe(false);

    expect(resolveDisplayRecognitionStatus(verified).label).toBe("Identified");
    expect(resolveDisplayRecognitionStatus(withSuggestions).label).toBe(
      "Needs Review"
    );
    expect(resolveDisplayRecognitionStatus(partialNeedsReview).label).toBe(
      "Needs Review"
    );
    expect(resolveDisplayRecognitionStatus(unidentified).label).toBe(
      "Unidentified"
    );
    expect(resolveDisplayRecognitionStatus(alreadyAdded).label).toBe(
      "In Inventory"
    );

    const summary = computeImportSummary([
      verified,
      verifiedMultiQty,
      withSuggestions,
      partialNeedsReview,
      unidentified,
      alreadyAdded,
    ]);
    expect(summary).toEqual({
      total: 6,
      eligible: 2,
      needsReview: 3,
      alreadyInInventory: 1,
      willBeAdded: 2,
      totalUnitsToAdd: 5,
    });
  });

  it("exports effective attributes, quantity, and manual override flags to CSV", () => {
    const item = makeItem({
      finish_override: "Reverse Holo",
      vision_raw: { manualOverrides: { quantity: 2 } },
    });
    const csv = buildScanResultsCsv([item]);
    const lines = csv.split("\n");
    expect(lines[0]).toContain("Set,CardNumber,Language,Rarity,Finish,Condition");
    expect(lines[0]).toContain("Quantity");
    expect(lines[1]).toContain("Charizard");
    expect(lines[1]).toContain("Base Set");
    expect(lines[1]).toContain("Reverse Holo");
    expect(lines[1]).toContain(",325.5,USD,");
    expect(lines[1]).toContain(",96%,2,");
  });
});
