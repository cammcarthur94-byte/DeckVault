import { describe, expect, it } from "vitest";
import type { CardIdentificationCandidate } from "@/config/games/types";
import type { CatalogCardResult } from "@/lib/scanning/types";
import {
  applyCandidateToItem,
  buildCandidateSelectionPayload,
  candidateDisplayPrice,
  getTopCandidates,
  isCandidatePickerAvailable,
} from "@/components/scanning/candidate-selection";
import {
  resolveEffectiveCardFields,
  type ScanItemRecord,
} from "@/components/scanning/types";

const topCandidate: CardIdentificationCandidate = {
  game: "Disney Lorcana",
  name: "Elsa - Spirit of Winter",
  card_number: "207/204",
  set: "Shimmering Skies",
  set_code: "5",
  rarity: "Enchanted",
  year: 2024,
  finish: "Foil",
  confidence_score: 0.72,
  market_value: 515.5,
  currency: "USD",
  price_source: "TCGCSV (TCGplayer)",
  external_provider: "tcgcsv",
  external_id: "71:30001:7001",
  image_url: "https://img.example/elsa.jpg",
};

function makeItem(overrides: Partial<ScanItemRecord> = {}): ScanItemRecord {
  return {
    id: "item-1",
    session_id: "session-1",
    source_type: "desktop_upload",
    front_image_path: "front.jpg",
    back_image_path: null,
    front_signed_url: "https://signed.example/front.jpg",
    back_signed_url: null,
    status: "needs_review",
    matched_catalog_id: null,
    matched_card: null,
    candidates: [],
    confidence_score: 0.72,
    condition_estimate: "near_mint",
    condition_override: null,
    finish_override: "non-foil",
    language_override: null,
    game_hint: null,
    market_price_snapshot: null,
    currency: null,
    price_source: null,
    price_retrieved_at: null,
    image_quality_notes: null,
    review_reason: "Tier 2 fallback: confirm the set",
    error_message: null,
    batch_index: 0,
    vision_raw: {
      gameSlug: "lorcana",
      cardName: "Elsa",
      cardNumber: "207/204",
      setName: "Shimmering Skies",
      setCode: "5",
      raritySymbol: "Enchanted",
      finishHint: "Foil",
      language: "en",
      manualOverrides: {
        cardName: "Wrong Name",
        gameSlug: "mtg",
        setName: "Wrong Set",
        cardNumber: "000/000",
        rarity: "Common",
        quantity: 2,
        acquisitionCost: 10,
      },
      cardIdentification: {
        game: "Disney Lorcana",
        name: "Elsa",
        card_number: "207/204",
        set: "Shimmering Skies",
        set_code: "5",
        rarity: "Enchanted",
        year: 2024,
        finish: "Foil",
        condition: "NM",
        confidence_score: 0.72,
        needs_manual_review: true,
        review_reason: "Tier 2 fallback: confirm the set",
        top_candidates: [topCandidate],
      },
    },
    created_at: "2026-12-24T00:00:00Z",
    ...overrides,
  };
}

describe("one-click candidate selection helpers", () => {
  it("shows the picker only for review/unidentified rows with top candidates", () => {
    const item = makeItem();
    expect(getTopCandidates(item)).toHaveLength(1);
    expect(isCandidatePickerAvailable(item)).toBe(true);

    expect(
      isCandidatePickerAvailable(
        makeItem({
          vision_raw: { ...item.vision_raw, cardIdentification: null },
        })
      )
    ).toBe(false);

    const selected = applyCandidateToItem(item, topCandidate);
    expect(isCandidatePickerAvailable(selected)).toBe(false);
  });

  it("always saves a selectedCatalogCard so pricing and overrides use one path", () => {
    const item = makeItem({
      candidates: [
        {
          id: "scan-candidate-1",
          rank: 1,
          confidence_score: 0.72,
          distinguishing_notes: null,
          card: {
            id: "catalog-row-1",
            game_slug: "lorcana",
            external_provider: "tcgcsv",
            external_id: "71:30001:7001",
            card_name: "Elsa - Spirit of Winter",
            set_name: "Shimmering Skies",
            set_code: "5",
            card_number: "207/204",
            rarity: "Enchanted",
            language: "en",
            printing: "standard",
            finish: "foil",
            edition: null,
            image_url: "https://img.example/elsa.jpg",
            metadata: {},
          },
        },
      ],
    });

    const payload = buildCandidateSelectionPayload(item, topCandidate);
    expect(payload).toMatchObject({
      action: "update",
      selectedCatalogCard: {
        gameSlug: "lorcana",
        externalProvider: "tcgcsv",
        externalId: "71:30001:7001",
        cardName: "Elsa - Spirit of Winter",
        cardNumber: "207/204",
        rarity: "Enchanted",
        finish: "Foil",
        marketValue: 515.5,
      },
    });
    expect(payload.matchedCatalogId).toBeUndefined();
  });

  it("saves a full selectedCatalogCard when no local candidate ID exists", () => {
    const item = makeItem();
    const payload = buildCandidateSelectionPayload(item, topCandidate);
    expect(payload).toMatchObject({
      action: "update",
      selectedCatalogCard: {
        gameSlug: "lorcana",
        externalProvider: "tcgcsv",
        externalId: "71:30001:7001",
        cardName: "Elsa - Spirit of Winter",
        setName: "Shimmering Skies",
        cardNumber: "207/204",
        rarity: "Enchanted",
        finish: "Foil",
        marketValue: 515.5,
        currency: "USD",
        priceSource: "TCGCSV (TCGplayer)",
      },
    });
  });

  it("immediately updates row fields, price, and clears the review warning", () => {
    const item = makeItem();
    const updated = applyCandidateToItem(item, topCandidate);
    const fields = resolveEffectiveCardFields(updated);

    expect(candidateDisplayPrice(topCandidate)).toBe(515.5);
    expect(updated.status).toBe("matched");
    expect(updated.review_reason).toBeNull();
    expect(updated.finish_override).toBeNull();
    expect(updated.market_price_snapshot).toBe(515.5);
    expect(updated.currency).toBe("USD");
    expect(updated.price_source).toBe("TCGCSV (TCGplayer)");
    expect(updated.matched_card).toMatchObject({
      game_slug: "lorcana",
      card_name: "Elsa - Spirit of Winter",
      set_name: "Shimmering Skies",
      card_number: "207/204",
      rarity: "Enchanted",
      finish: "Foil",
    });
    expect(updated.vision_raw?.cardIdentification).toMatchObject({
      game: "Disney Lorcana",
      needs_manual_review: false,
      review_reason: null,
      name: "Elsa - Spirit of Winter",
      card_number: "207/204",
      rarity: "Enchanted",
      finish: "Foil",
    });

    expect(fields).toMatchObject({
      cardName: "Elsa - Spirit of Winter",
      gameSlug: "lorcana",
      setName: "Shimmering Skies",
      cardNumber: "207/204",
      rarity: "Enchanted",
      finish: "Foil",
      quantity: 2,
      acquisitionCost: 10,
      isSuggestedOnly: false,
    });
    expect(fields.overriddenFields.cardName).toBe(false);
    expect(fields.overriddenFields.gameSlug).toBe(false);
    expect(fields.overriddenFields.setName).toBe(false);
    expect(fields.overriddenFields.cardNumber).toBe(false);
    expect(fields.overriddenFields.rarity).toBe(false);
    expect(fields.overriddenFields.finish).toBe(false);
  });

  it("applies a manual catalog search result over the top candidate", () => {
    const item = makeItem();
    const manualCard: CatalogCardResult = {
      gameSlug: "lorcana",
      externalProvider: "tcgcsv",
      externalId: "71:30001:7999",
      cardName: "Elsa - Snow Queen",
      setName: "Shimmering Skies",
      setCode: "5",
      setSymbolUrl: null,
      cardNumber: "038/204",
      rarity: "Legendary",
      raritySymbol: "Legendary",
      language: "en",
      printing: "standard",
      finish: "non-foil",
      edition: null,
      imageUrl: "https://img.example/snow-queen.jpg",
      releaseYear: 2024,
      marketValue: 12.25,
      currency: "USD",
      priceSource: "TCGCSV (TCGplayer)",
      priceRetrievedAt: "2026-12-24T00:00:00Z",
      metadata: {},
    };

    const payload = buildCandidateSelectionPayload(item, topCandidate, manualCard);
    expect(payload).toMatchObject({
      action: "update",
      selectedCatalogCard: manualCard,
    });

    const fields = resolveEffectiveCardFields(
      applyCandidateToItem(item, topCandidate, manualCard)
    );
    expect(fields).toMatchObject({
      cardName: "Elsa - Snow Queen",
      cardNumber: "038/204",
      rarity: "Legendary",
      finish: "non-foil",
    });
    const updated = applyCandidateToItem(item, topCandidate, manualCard);
    expect(updated.market_price_snapshot).toBe(12.25);
  });
});
