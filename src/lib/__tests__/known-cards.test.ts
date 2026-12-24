import { describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({
  server: null as FakeSupabase | null,
  tenant: {
    status: "ready" as const,
    activeBusiness: { id: "biz-1" },
    activeRole: "staff" as const,
    user: { id: "user-1" },
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => mocks.server?.client ?? null),
}));

vi.mock("@/lib/tenant/context", () => ({
  getTenantContext: vi.fn(async () => mocks.tenant),
}));

import {
  fillKnownCardFields,
  lookupKnownCard,
  normalizeKnownCardName,
  normalizeKnownCardNumber,
  rememberKnownCard,
} from "@/lib/scanning/known-cards";
import { PATCH } from "@/app/api/scanning/items/[itemId]/route";
import type { VisionExtractionResult } from "@/lib/scanning/types";

function makeExtraction(
  overrides: Partial<VisionExtractionResult> = {}
): VisionExtractionResult {
  return {
    provider: "gemini",
    gameSlug: "mtg",
    cardName: "SpongeBob SquarePants",
    cardNumber: "1932",
    setName: null,
    setCode: null,
    raritySymbol: null,
    language: "en",
    finishHint: null,
    editionHint: null,
    isGraded: false,
    ocrLines: [],
    conditionEstimate: "near_mint",
    imageQuality: {
      isAdequateForCondition: true,
      hasBackImage: false,
      notes: [],
    },
    evidence: {
      visibleCardName: "SpongeBob SquarePants",
      visibleCollectorNumber: "1932",
      visibleSetCode: null,
      visibleSetSymbol: null,
      visibleRaritySymbol: null,
      visibleCopyright: null,
      uncertainFields: ["set", "raritySymbol"],
    },
    ...overrides,
  };
}

describe("known card keys", () => {
  it("normalizes names and collector numbers to stable keys", () => {
    expect(normalizeKnownCardName("  SpongeBob  SquarePants ")).toBe(
      "spongebob squarepants"
    );
    expect(normalizeKnownCardName("Pokémon")).toBe("pokemon");
    expect(normalizeKnownCardNumber(" 001/198 ")).toBe("1/198");
    expect(normalizeKnownCardNumber("OP05-119")).toBe("op05-119");
  });
});

describe("known card correction memory", () => {
  it("saves a manual fix and finds it with different case and spacing", async () => {
    const fake = createFakeSupabase({ tables: { known_cards: [] } });

    await rememberKnownCard(fake.client, {
      gameSlug: "mtg",
      cardName: "SpongeBob SquarePants",
      cardNumber: "1932",
      setName: "Secret Lair Drop",
      rarity: "Mythic Rare",
    });

    expect(fake.tables.known_cards).toHaveLength(1);
    expect(fake.tables.known_cards[0]).toMatchObject({
      game_slug: "mtg",
      set_name: "Secret Lair Drop",
      rarity: "Mythic Rare",
    });

    const found = await lookupKnownCard(fake.client, {
      gameSlug: "mtg",
      cardName: "spongebob  squarepants",
      cardNumber: "001932",
    });
    expect(found).toEqual({
      setName: "Secret Lair Drop",
      rarity: "Mythic Rare",
    });
  });

  it("updates an existing row instead of creating a duplicate", async () => {
    const fake = createFakeSupabase({
      tables: {
        known_cards: [
          {
            id: "kc-1",
            game_slug: "mtg",
            card_name: "SpongeBob SquarePants",
            card_number: "1932",
            card_name_key: "spongebob squarepants",
            card_number_key: "1932",
            set_name: "Secret Lair Drop",
            rarity: "Rare",
          },
        ],
      },
    });

    await rememberKnownCard(fake.client, {
      gameSlug: "mtg",
      cardName: "SpongeBob SquarePants",
      cardNumber: "1932",
      setName: "Secret Lair Drop",
      rarity: "Mythic Rare",
    });

    expect(fake.tables.known_cards).toHaveLength(1);
    expect(fake.tables.known_cards[0].rarity).toBe("Mythic Rare");
  });

  it("ignores an empty fix that has neither set nor rarity", async () => {
    const fake = createFakeSupabase({ tables: { known_cards: [] } });
    await rememberKnownCard(fake.client, {
      gameSlug: "mtg",
      cardName: "SpongeBob SquarePants",
      cardNumber: "1932",
      setName: null,
      rarity: "  ",
    });
    expect(fake.tables.known_cards).toHaveLength(0);
  });

  it("auto-fills empty set and rarity and clears them from uncertain fields", async () => {
    const fake = createFakeSupabase({
      tables: {
        known_cards: [
          {
            id: "kc-1",
            game_slug: "mtg",
            card_name: "SpongeBob SquarePants",
            card_number: "1932",
            card_name_key: "spongebob squarepants",
            card_number_key: "1932",
            set_name: "Secret Lair Drop",
            rarity: "Mythic Rare",
          },
        ],
      },
    });
    const extraction = makeExtraction();

    const result = await fillKnownCardFields(fake.client, extraction);

    expect(result).toEqual({ setFilled: true, rarityFilled: true });
    expect(extraction.setName).toBe("Secret Lair Drop");
    expect(extraction.raritySymbol).toBe("Mythic Rare");
    expect(extraction.evidence?.uncertainFields).toEqual([]);
  });

  it("does not overwrite set or rarity that Vision already returned", async () => {
    const fake = createFakeSupabase({
      tables: {
        known_cards: [
          {
            id: "kc-1",
            game_slug: "mtg",
            card_name: "SpongeBob SquarePants",
            card_number: "1932",
            card_name_key: "spongebob squarepants",
            card_number_key: "1932",
            set_name: "Secret Lair Drop",
            rarity: "Mythic Rare",
          },
        ],
      },
    });
    const extraction = makeExtraction({
      setName: "Foundations",
      raritySymbol: "Rare",
    });

    const result = await fillKnownCardFields(fake.client, extraction);

    expect(result).toEqual({ setFilled: false, rarityFilled: false });
    expect(extraction.setName).toBe("Foundations");
    expect(extraction.raritySymbol).toBe("Rare");
  });
});

describe("Needs Review manual fix route", () => {
  const ITEM_ID = "item-1";

  function makeFake(status: string): FakeSupabase {
    const fake = createFakeSupabase({
      tables: {
        scan_sessions: [{ id: "sess-1", business_id: "biz-1" }],
        scan_items: [
          {
            id: ITEM_ID,
            business_id: "biz-1",
            session_id: "sess-1",
            status,
            vision_raw: {
              gameSlug: "mtg",
              cardName: "SpongeBob SquarePants",
              cardNumber: "1932",
              setName: null,
              raritySymbol: null,
            },
          },
        ],
        known_cards: [],
      },
    });
    mocks.server = fake;
    return fake;
  }

  it("saves the fixed set and rarity when a Needs Review card is edited", async () => {
    const fake = makeFake("needs_review");
    const res = await PATCH(
      new Request(`http://localhost/api/scanning/items/${ITEM_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          manualOverrides: {
            setName: "Secret Lair Drop",
            rarity: "Mythic Rare",
          },
        }),
      }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );

    expect(res.status).toBe(200);
    expect(fake.tables.known_cards).toHaveLength(1);
    expect(fake.tables.known_cards[0]).toMatchObject({
      game_slug: "mtg",
      card_name: "SpongeBob SquarePants",
      card_number: "1932",
      set_name: "Secret Lair Drop",
      rarity: "Mythic Rare",
    });
  });

  it("does not save on a quantity-only edit that sends null identity fields", async () => {
    const fake = makeFake("needs_review");
    const res = await PATCH(
      new Request(`http://localhost/api/scanning/items/${ITEM_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          manualOverrides: {
            cardName: null,
            gameSlug: null,
            setName: null,
            cardNumber: null,
            rarity: null,
            quantity: 2,
          },
        }),
      }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );

    expect(res.status).toBe(200);
    expect(fake.tables.known_cards).toHaveLength(0);
  });

  it("does not save when the card is not in Needs Review", async () => {
    const fake = makeFake("matched");
    const res = await PATCH(
      new Request(`http://localhost/api/scanning/items/${ITEM_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          manualOverrides: { setName: "Secret Lair Drop" },
        }),
      }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );

    expect(res.status).toBe(200);
    expect(fake.tables.known_cards).toHaveLength(0);
  });
});
