import { beforeEach, describe, expect, it, vi } from "vitest";

const { searchCatalogByGame } = vi.hoisted(() => ({
  searchCatalogByGame: vi.fn(),
}));

vi.mock("@/lib/scanning/catalog-adapters", () => ({
  searchCatalogByGame,
}));

import { matchImportRow } from "@/lib/inventory/import/matching";
import {
  computeImportFingerprint,
  decideDuplicateAction,
  findDuplicateInInventory,
} from "@/lib/inventory/import/duplicates";
import type { NormalizedImportRow } from "@/lib/inventory/import/types";
import type { CatalogCardResult } from "@/lib/scanning/types";

function makeCard(overrides: Partial<CatalogCardResult> = {}): CatalogCardResult {
  return {
    gameSlug: "mtg",
    externalProvider: "scryfall",
    externalId: "card-1",
    cardName: "Lightning Bolt",
    setName: "Magic 2010",
    setCode: "M10",
    setSymbolUrl: null,
    cardNumber: "146",
    rarity: "common",
    raritySymbol: null,
    language: "en",
    printing: "standard",
    finish: "non-foil",
    edition: null,
    imageUrl: null,
    marketValue: 2.5,
    currency: "USD",
    priceSource: "Scryfall (TCGplayer)",
    priceRetrievedAt: null,
    metadata: {},
    ...overrides,
  };
}

function makeRow(overrides: Partial<NormalizedImportRow> = {}): NormalizedImportRow {
  return {
    rowIndex: 2,
    rawRow: [],
    rawValues: {},
    cardName: "Lightning Bolt",
    gameSlug: "mtg",
    setName: "Magic 2010",
    setCode: "M10",
    collectorNumber: "146",
    rarity: "common",
    language: "en",
    finish: "non-foil",
    printing: "standard",
    edition: null,
    condition: "near_mint",
    quantity: 1,
    sku: null,
    productId: null,
    tcgplayerProductId: null,
    tcgplayerSkuId: null,
    scryfallId: null,
    marketPrice: null,
    listingPrice: null,
    acquisitionCost: null,
    currency: "USD",
    location: null,
    imageUrl: null,
    marketplaceListingId: null,
    errors: [],
    warnings: [],
    importFingerprint: "",
    ...overrides,
  };
}

function okResponse(cards: CatalogCardResult[]) {
  return {
    gameSlug: "mtg",
    provider: "scryfall",
    providerStatus: "ok" as const,
    cards,
    totalCount: cards.length,
  };
}

describe("Universal importer: matching priority and conflict rejection", () => {
  beforeEach(() => {
    searchCatalogByGame.mockReset();
  });

  it("matches exact Scryfall ID first and rejects contradictory imported variants", async () => {
    const card = makeCard({ externalId: "5f8287b1-5bb6-4d0f-9f1e-2a6f6c8f9a11" });
    searchCatalogByGame.mockResolvedValue(okResponse([card]));
    const result = await matchImportRow(
      makeRow({
        scryfallId: "5f8287b1-5bb6-4d0f-9f1e-2a6f6c8f9a11",
        cardName: "Lightning Bolt",
      })
    );
    expect(searchCatalogByGame).toHaveBeenCalledWith(
      expect.objectContaining({ externalId: "5f8287b1-5bb6-4d0f-9f1e-2a6f6c8f9a11" })
    );
    expect(result.status).toBe("matched");
    expect(result.matchMethod).toBe("scryfall_id");
    expect(result.bestMatch?.externalId).toBe(card.externalId);

    searchCatalogByGame.mockResolvedValue(okResponse([card]));
    const conflict = await matchImportRow(
      makeRow({
        scryfallId: "5f8287b1-5bb6-4d0f-9f1e-2a6f6c8f9a11",
        collectorNumber: "999",
        cardName: "Lightning Bolt",
      })
    );
    expect(conflict.status).toBe("needs_review");
    expect(conflict.bestMatch).toBeNull();
    expect(conflict.reason).toMatch(/conflict/i);
    expect(conflict.candidates.length).toBe(1);
  });

  it("uses game+set+number before name-only searches and resolves an exact printing", async () => {
    const card = makeCard();
    searchCatalogByGame.mockResolvedValue(okResponse([card]));
    const result = await matchImportRow(
      makeRow({
        cardName: "Lightning Bolt",
        setName: "Magic 2010",
        setCode: "M10",
        collectorNumber: "146",
      })
    );
    const firstCall = searchCatalogByGame.mock.calls[0][0];
    expect(firstCall.cardNumber).toBe("146");
    expect(firstCall.setCode).toBe("M10");
    expect(firstCall.query).toBe("");
    expect(result.status).toBe("matched");
    expect(result.matchMethod).toBe("game_set_number");
    expect(result.bestMatch?.cardNumber).toBe("146");
  });

  it("falls back to name search and fuzzy search when set/number are missing", async () => {
    const card = makeCard({ cardNumber: "146" });
    searchCatalogByGame
      .mockResolvedValueOnce(okResponse([]))
      .mockResolvedValueOnce(okResponse([card]));
    const result = await matchImportRow(
      makeRow({
        setName: null,
        setCode: null,
        collectorNumber: null,
        printing: null,
      })
    );
    expect(result.status).toBe("needs_review");
    expect(result.matchMethod).toBe("fuzzy_name");
    expect(result.candidates.length).toBe(1);
    expect(searchCatalogByGame.mock.calls.some((call) => call[0].fuzzy === true)).toBe(true);
  });

  it("returns unmatched when no catalog card exists and needs_review on provider failure", async () => {
    searchCatalogByGame.mockResolvedValue(okResponse([]));
    const unmatched = await matchImportRow(
      makeRow({ collectorNumber: "999", cardName: "Nonexistent Card" })
    );
    expect(unmatched.status).toBe("unmatched");
    expect(unmatched.bestMatch).toBeNull();

    searchCatalogByGame.mockReset();
    searchCatalogByGame.mockResolvedValue({
      gameSlug: "mtg",
      provider: "scryfall",
      providerStatus: "rate_limited",
      cards: [],
      message: "Scryfall API rate limit reached. Retry shortly.",
    });
    const failed = await matchImportRow(makeRow());
    expect(failed.status).toBe("needs_review");
    expect(failed.reason).toContain("rate limit");
  });

  it("requires review for multiple equally plausible printings and never auto-approves a conflicting finish", async () => {
    const standard = makeCard({ externalId: "card-standard", finish: "foil", printing: "standard" });
    const altArt = makeCard({ externalId: "card-alt", finish: "foil", printing: "alt_art" });
    searchCatalogByGame.mockResolvedValue(okResponse([standard, altArt]));
    const ambiguous = await matchImportRow(makeRow({ finish: "foil", printing: null }));
    expect(ambiguous.status).toBe("needs_review");
    expect(ambiguous.bestMatch).toBeNull();
    expect(ambiguous.candidates.length).toBe(2);
    expect(ambiguous.candidates.length).toBeLessThanOrEqual(5);

    const nonFoilOnly = makeCard({ externalId: "card-nonfoil", finish: "non-foil" });
    searchCatalogByGame.mockResolvedValue(okResponse([nonFoilOnly]));
    const conflictingFinish = await matchImportRow(makeRow({ finish: "foil" }));
    expect(conflictingFinish.status).toBe("needs_review");
    expect(conflictingFinish.bestMatch).toBeNull();
  });

  it("allows explicit manual confirmation and rejects a manual candidate from the wrong game", async () => {
    const card = makeCard();
    const confirmed = await matchImportRow(
      makeRow({
        manualCandidate: card,
        manualConfirmed: true,
      })
    );
    expect(confirmed.status).toBe("matched");
    expect(confirmed.matchMethod).toBe("manual");
    expect(confirmed.bestMatch?.externalId).toBe(card.externalId);

    const wrongGame = await matchImportRow(
      makeRow({
        gameSlug: "pokemon",
        manualCandidate: card,
        manualConfirmed: true,
      })
    );
    expect(wrongGame.status).toBe("needs_review");
    expect(wrongGame.bestMatch).toBeNull();
  });

  it("refuses a Scryfall ID on a non-Magic row", async () => {
    const result = await matchImportRow(
      makeRow({
        gameSlug: "pokemon",
        scryfallId: "5f8287b1-5bb6-4d0f-9f1e-2a6f6c8f9a11",
      })
    );
    expect(result.status).toBe("needs_review");
    expect(result.reason).toMatch(/Magic identifier/i);
  });
});

describe("Universal importer: duplicate prevention and fingerprints", () => {
  const existingBase = {
    id: "inv-1",
    sku: "SKU-1",
    card_catalog_id: "cat-1",
    card_name: "Lightning Bolt",
    game_slug: "mtg",
    set_name: "Magic 2010",
    set_code: "M10",
    card_number: "146",
    printing: "standard",
    finish: "non-foil",
    language: "en",
    condition: "near_mint",
    quantity: 1,
    reserved_quantity: 0,
    location_id: "loc-1",
    import_fingerprint: null,
  };

  it("creates deterministic fingerprints for repeated files and distinguishes rows", () => {
    const row = makeRow({ sku: "SKU-1", location: "Box 1" });
    const a = computeImportFingerprint({ fileHash: "file-a", platform: "tcgplayer", row });
    const b = computeImportFingerprint({ fileHash: "file-a", platform: "tcgplayer", row });
    const c = computeImportFingerprint({ fileHash: "file-b", platform: "tcgplayer", row });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a.startsWith("csvimp:")).toBe(true);
    const otherRow = computeImportFingerprint({
      fileHash: "file-a",
      platform: "tcgplayer",
      row: makeRow({ sku: "SKU-1", location: "Box 1", rowIndex: 3 }),
    });
    expect(a).not.toBe(otherRow);
  });

  it("finds exact compatible duplicates by catalog ID and refuses name-only matching", () => {
    const exact = findDuplicateInInventory(
      {
        row: makeRow({ sku: "SKU-1" }),
        catalogId: "cat-1",
        resolvedLocationId: "loc-1",
      },
      [existingBase]
    );
    expect(exact.kind).toBe("exact");
    expect(exact.existingItemId).toBe("inv-1");

    const nameOnly = findDuplicateInInventory(
      {
        row: makeRow({ sku: "DIFFERENT", setCode: "OTHER", collectorNumber: "1" }),
        catalogId: null,
        resolvedLocationId: "loc-1",
      },
      [existingBase]
    );
    expect(nameOnly.kind).toBe("none");
  });

  it("reports potential duplicates for variant, condition, SKU, or location mismatches", () => {
    const finishMismatch = findDuplicateInInventory(
      {
        row: makeRow({ finish: "foil", sku: "SKU-1" }),
        catalogId: "cat-1",
        resolvedLocationId: "loc-1",
      },
      [existingBase]
    );
    expect(finishMismatch.kind).toBe("potential");
    expect(finishMismatch.reasons).toContain("Finish differs");

    const conditionMismatch = findDuplicateInInventory(
      {
        row: makeRow({ condition: "lightly_played", sku: "SKU-1" }),
        catalogId: "cat-1",
        resolvedLocationId: "loc-1",
      },
      [existingBase]
    );
    expect(conditionMismatch.kind).toBe("potential");
    expect(conditionMismatch.reasons).toContain("Condition differs");

    const locationMismatch = findDuplicateInInventory(
      {
        row: makeRow({ sku: "SKU-1" }),
        catalogId: "cat-1",
        resolvedLocationId: "loc-2",
      },
      [existingBase]
    );
    expect(locationMismatch.kind).toBe("potential");
    expect(locationMismatch.reasons).toContain("Location differs");

    const skuMismatch = findDuplicateInInventory(
      {
        row: makeRow({ sku: "SKU-OTHER" }),
        catalogId: "cat-1",
        resolvedLocationId: "loc-1",
      },
      [existingBase]
    );
    expect(skuMismatch.kind).toBe("potential");
    expect(skuMismatch.reasons).toContain("SKU differs");
  });

  it("treats a repeated deterministic import fingerprint as exact and skips safely", () => {
    const fp = "csvimp:abc";
    const duplicate = findDuplicateInInventory(
      {
        row: makeRow(),
        catalogId: "cat-1",
        importFingerprint: fp,
        resolvedLocationId: "loc-1",
      },
      [{ ...existingBase, import_fingerprint: fp }]
    );
    expect(duplicate.kind).toBe("exact");
    expect(duplicate.reasons.join(" ")).toMatch(/deterministic/i);
    expect(decideDuplicateAction(duplicate, "add_new")).toBe("skip");
    expect(decideDuplicateAction(duplicate, "merge")).toBe("skip");
    expect(decideDuplicateAction(duplicate, "skip")).toBe("skip");
  });

  it("applies duplicate strategies without unsafe merges", () => {
    const exact = { kind: "exact" as const, existingItemId: "inv-1", reasons: ["Same catalog card"] };
    const skuExact = { kind: "exact" as const, existingItemId: "inv-1", reasons: ["Same SKU"] };
    const potential = { kind: "potential" as const, existingItemId: null, reasons: ["Finish differs"] };
    expect(decideDuplicateAction(exact, "skip")).toBe("skip");
    expect(decideDuplicateAction(exact, "merge")).toBe("merge");
    expect(decideDuplicateAction(exact, "add_new")).toBe("add");
    expect(decideDuplicateAction(skuExact, "add_new")).toBe("review");
    expect(decideDuplicateAction(potential, "merge")).toBe("review");
    expect(decideDuplicateAction(potential, "add_new")).toBe("add");
    expect(decideDuplicateAction(potential, "skip")).toBe("skip");
  });
});
