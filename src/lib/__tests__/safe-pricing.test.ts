import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";
import {
  MANUAL_OVERRIDE_SKIP_REASON,
  PRICE_UNAVAILABLE_LABEL,
  PRICE_UNAVAILABLE_SKIP_REASON,
  applyManualPriceOverride,
  applyMarketPriceRefresh,
  formatCompactPrice,
  formatPriceLabel,
  formatPriceValue,
  formatTotalWithUnpriced,
  getEffectivePrice,
  getMarketPrice,
  getPriceStatus,
  marketPricePatch,
  sumPricedItems,
  validateManualPriceInput,
} from "@/lib/pricing/effective-price";
import {
  evaluateRepricingForItem,
  type RepricingRecommendation,
  type RepricingRuleRecord,
  type RepricingTargetItem,
} from "@/lib/repricing/engine";
import {
  applyPendingRepricingLog,
  logRepricingRecommendations,
} from "@/lib/repricing/service";
import { evaluateCardAgainstRules, summarizeSiftResults } from "@/lib/sift/engine";
import type { SiftRuleRecord, SiftTargetCard } from "@/lib/sift/types";
import { buildSiftTargetFromScanItem } from "@/lib/sift/targets";
import { persistRecognitionResult } from "@/lib/scanning/persist";
import type { RecognitionDecision } from "@/lib/scanning/types";
import { getPlanDefinition, type PlanKey } from "@/lib/billing/plans";

const mocks = vi.hoisted(() => ({
  fake: null as FakeSupabase | null,
  tenant: {
    status: "ready" as const,
    activeBusiness: { id: "biz-1" },
    activeRole: "owner" as const,
    user: { id: "user-1" },
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => mocks.fake?.client ?? null),
}));

vi.mock("@/lib/tenant/context", () => ({
  getTenantContext: vi.fn(async () => mocks.tenant),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => mocks.fake?.client ?? null,
}));

import { PATCH as patchPriceOverride } from "@/app/api/pricing/override/route";
import { PATCH as approveRepricing } from "@/app/api/repricing/evaluate/route";

const migration0037 = readFileSync(
  path.join(
    process.cwd(),
    "supabase/migrations/0037_safe_pricing_and_manual_overrides.sql"
  ),
  "utf8"
);

const NOW = new Date("2026-12-20T12:00:00.000Z");
const LOG_ID_1 = "11111111-1111-4111-8111-111111111111";
const LOG_ID_2 = "22222222-2222-4222-8222-222222222222";
const LOG_ID_3 = "33333333-3333-4333-8333-333333333333";
const ITEM_ID = "44444444-4444-4444-8444-444444444444";

function planEntitlementRow(planKey: PlanKey) {
  const plan = getPlanDefinition(planKey)!;
  return {
    id: "ent-1",
    business_id: "biz-1",
    plan_key: planKey,
    plan_name: plan.name,
    status: "active",
    monthly_scan_quota: plan.monthlyScanQuota,
    unlimited_scans: false,
    max_connected_marketplaces: plan.marketplaceLimit,
    max_users: plan.seatLimit,
    trial_ends_at: null,
    updated_at: new Date().toISOString(),
  };
}

function makeFake(tables: Record<string, Array<Record<string, unknown>>> = {}) {
  const fake = createFakeSupabase({
    tables: {
      business_entitlements: [planEntitlementRow("pro_seller")],
      ...tables,
    },
  });
  mocks.fake = fake;
  return fake;
}

function jsonRequest(url: string, method: string, body: unknown) {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function makeRepricingItem(
  overrides: Partial<RepricingTargetItem> = {}
): RepricingTargetItem {
  return {
    inventoryItemId: "inv-1",
    sku: "SKU-1",
    cardName: "Umbreon VMAX",
    gameSlug: "pokemon",
    cardCatalogId: "cat-1",
    currentListingPrice: 100,
    acquisitionCost: 50,
    marketValue: 105,
    priceSource: "Pokémon TCG API",
    priceRetrievedAt: "2026-12-20T06:00:00.000Z",
    currency: "USD",
    marketplace: "ebay",
    ambiguousListingMapping: false,
    ...overrides,
  };
}

function makeRepricingRule(
  overrides: Partial<RepricingRuleRecord> = {}
): RepricingRuleRecord {
  return {
    id: "rule-1",
    name: "Market Match",
    is_active: true,
    mode: "manual",
    strategy: "match_market",
    adjustment_value: 0,
    min_price: 1,
    max_price: 5000,
    min_profit_margin: null,
    max_percent_change: 100,
    stale_price_hours: 48,
    game_slug: null,
    marketplace: null,
    ...overrides,
  };
}

afterEach(() => {
  mocks.fake = null;
});

describe("effective price helper and price labels", () => {
  it("prefers manual override, then market price, then null", () => {
    expect(
      getEffectivePrice({ manual_price: 7.5, market_price: 12, price_status: "manual" })
    ).toBe(7.5);
    expect(getEffectivePrice({ manual_price: null, market_price: 12 })).toBe(12);
    expect(getEffectivePrice({ manual_price: null, market_price: null })).toBeNull();
    expect(getEffectivePrice({ manual_price: 0, market_price: 0 })).toBeNull();
    expect(getEffectivePrice({ market_price: -5 })).toBeNull();
  });

  it("renders Price unavailable (never $0.00, NaN, or undefined) for missing prices", () => {
    for (const item of [
      { market_price: null, manual_price: null },
      { market_price: 0, manual_price: 0 },
      { market_price: undefined },
      { market_price: Number.NaN },
    ]) {
      expect(formatPriceLabel(item)).toBe(PRICE_UNAVAILABLE_LABEL);
      expect(formatPriceLabel(item)).not.toContain("$0.00");
      expect(formatCompactPrice(item)).toBe("—");
    }
    expect(formatPriceValue(0)).toBe(PRICE_UNAVAILABLE_LABEL);
    expect(formatPriceValue(null)).toBe(PRICE_UNAVAILABLE_LABEL);
    expect(formatPriceValue(12.5)).toBe("$12.50");
  });

  it("sums only priced cards and notes excluded unpriced cards", () => {
    const summary = sumPricedItems([
      { market_price: 10, quantity: 2 },
      { manual_price: 5, market_price: 3, quantity: 1 },
      { market_price: null, quantity: 4 },
    ]);
    expect(summary).toEqual({ total: 25, pricedCount: 2, unpricedCount: 1 });
    expect(formatTotalWithUnpriced(summary.total, "USD", summary.unpricedCount)).toBe(
      "$25.00 (excludes 1 unpriced card)"
    );
    expect(formatTotalWithUnpriced(1240.5, "USD", 4)).toBe(
      "$1240.50 (excludes 4 unpriced cards)"
    );
  });

  it("validates manual price input to a rounded number above $0.00", () => {
    expect(validateManualPriceInput("5.555")).toEqual({ ok: true, price: 5.56 });
    expect(validateManualPriceInput(3)).toEqual({ ok: true, price: 3 });
    expect(validateManualPriceInput(0).ok).toBe(false);
    expect(validateManualPriceInput(-2).ok).toBe(false);
    expect(validateManualPriceInput("").ok).toBe(false);
    expect(validateManualPriceInput("abc").ok).toBe(false);
    expect(validateManualPriceInput(null).ok).toBe(false);
  });
});

describe("missing pricing API data saves as null and stays unavailable", () => {
  it("persists market_price null and price_status unavailable when price lookup fails or returns 0", async () => {
    const fake = makeFake({
      card_catalog: [],
      scan_candidates: [],
      scan_sessions: [
        {
          id: "sess-1",
          business_id: "biz-1",
          status: "active",
          total_items: 0,
          processed_items: 0,
          needs_review_items: 0,
        },
      ],
      scan_items: [
        {
          id: "item-1",
          business_id: "biz-1",
          session_id: "sess-1",
          status: "processing",
          market_price_snapshot: 99,
        },
      ],
    });
    const decision = {
      status: "matched",
      verificationTier: "verified_match",
      confidenceScore: 0.95,
      conditionEstimate: "near_mint",
      diagnosticReason: null,
      reviewReason: null,
      imageQualityNotes: null,
      uncertainFields: [],
      candidates: [],
      bestMatch: {
        gameSlug: "pokemon",
        externalProvider: "pokemontcg",
        externalId: "card-1",
        cardName: "Umbreon VMAX",
        setName: "Evolving Skies",
        setCode: "EVS",
        setSymbolUrl: null,
        cardNumber: "215/203",
        rarity: "Secret Rare",
        raritySymbol: null,
        language: "en",
        printing: "holo",
        finish: "holo",
        edition: null,
        imageUrl: null,
        // Pricing API returned no usable price (0 is not a price).
        marketValue: 0,
        currency: "USD",
        priceSource: "pokemontcg",
        priceRetrievedAt: null,
        metadata: {},
      },
      extraction: {
        provider: "vision",
        ocrLines: [],
        gameSlug: "pokemon",
        cardName: "Umbreon VMAX",
        cardNumber: "215/203",
        setName: "Evolving Skies",
        setCode: "EVS",
        setSymbolDescription: null,
        raritySymbol: null,
        language: "en",
        finishHint: "holo",
        editionHint: null,
        variantHints: [],
        copyrightYear: null,
        confidenceBreakdown: null,
        sportsMetadata: null,
        evidence: null,
        diagnosticReason: null,
      },
    } as unknown as RecognitionDecision;

    await persistRecognitionResult(fake.client, {
      businessId: "biz-1",
      sessionId: "sess-1",
      scanItemId: "item-1",
      decision,
    });

    const item = fake.tables.scan_items[0];
    expect(item.market_price).toBeNull();
    expect(item.market_price_snapshot).toBeNull();
    expect(item.price_status).toBe("unavailable");
    expect(item.status).toBe("matched");
    expect(item.matched_catalog_id).toBeTruthy();
    // Card identity fields remain saved in the catalog row.
    const catalog = fake.tables.card_catalog[0];
    expect(catalog.card_name).toBe("Umbreon VMAX");
    expect(catalog.card_number).toBe("215/203");
    expect(catalog.rarity).toBe("Secret Rare");
    expect(catalog.finish).toBe("holo");

    expect(marketPricePatch(0)).toMatchObject({
      market_price: null,
      price_status: "unavailable",
    });
    expect(
      formatPriceLabel({
        market_price: item.market_price as number | null,
        manual_price: item.manual_price as number | null,
      })
    ).toBe("Price unavailable");
  });
});

describe("manual price overrides", () => {
  it("persists through a simulated market refresh and clears on Reset to Market Price", () => {
    const item = { market_price: 10, manual_price: null };
    const overridden = { ...item, ...applyManualPriceOverride(item, 6.5) };
    expect(getEffectivePrice(overridden)).toBe(6.5);
    expect(getPriceStatus(overridden)).toBe("manual");

    // Background refresh updates market price and timestamp, never the override.
    const refreshed = {
      ...overridden,
      ...applyMarketPriceRefresh(overridden, 12.75, "2026-12-24T00:00:00.000Z"),
    };
    expect(refreshed.market_price).toBe(12.75);
    expect(refreshed.manual_price).toBe(6.5);
    expect(refreshed.price_status).toBe("manual");
    expect(refreshed.price_updated_at).toBe("2026-12-24T00:00:00.000Z");
    expect(getEffectivePrice(refreshed)).toBe(6.5);

    // Failed refresh keeps manual override and sets market to null.
    const failedRefresh = {
      ...refreshed,
      ...applyMarketPriceRefresh(refreshed, null, "2026-12-24T01:00:00.000Z"),
    };
    expect(failedRefresh.market_price).toBeNull();
    expect(failedRefresh.manual_price).toBe(6.5);
    expect(getEffectivePrice(failedRefresh)).toBe(6.5);

    // Explicit reset removes manual price and falls back to market price.
    const reset = { ...failedRefresh, ...applyManualPriceOverride(failedRefresh, null) };
    expect(reset.manual_price).toBeNull();
    expect(reset.price_status).toBe("unavailable");
    const resetWithMarket = {
      ...refreshed,
      ...applyManualPriceOverride(refreshed, null),
    };
    expect(resetWithMarket.manual_price).toBeNull();
    expect(resetWithMarket.price_status).toBe("market");
    expect(getEffectivePrice(resetWithMarket)).toBe(12.75);
  });

  it("sets and resets an inventory override through the API with validation", async () => {
    makeFake({
      inventory_items: [
        {
          id: ITEM_ID,
          business_id: "biz-1",
          market_price: 10,
          manual_price: null,
          price_status: "market",
          estimated_market_value: 10,
        },
      ],
    });

    const saved = await patchPriceOverride(
      jsonRequest("http://localhost/api/pricing/override", "PATCH", {
        target: "inventory_item",
        id: ITEM_ID,
        manual_price: "5.555",
      })
    );
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      manual_price: 5.56,
      effective_price: 5.56,
      price_status: "manual",
    });
    expect(mocks.fake!.tables.inventory_items[0]).toMatchObject({
      manual_price: 5.56,
      market_price: 10,
      price_status: "manual",
      estimated_market_value: 5.56,
    });

    for (const bad of [0, -3, "abc", ""]) {
      const res = await patchPriceOverride(
        jsonRequest("http://localhost/api/pricing/override", "PATCH", {
          target: "inventory_item",
          id: ITEM_ID,
          manual_price: bad,
        })
      );
      expect(res.status).toBe(400);
    }
    // Bad input did not change the saved override.
    expect(mocks.fake!.tables.inventory_items[0].manual_price).toBe(5.56);

    // Reset to Market Price clears manual_price and restores market price.
    const reset = await patchPriceOverride(
      jsonRequest("http://localhost/api/pricing/override", "PATCH", {
        target: "inventory_item",
        id: ITEM_ID,
        manual_price: null,
      })
    );
    expect(reset.status).toBe(200);
    expect(await reset.json()).toMatchObject({
      manual_price: null,
      effective_price: 10,
      price_status: "market",
    });
    expect(mocks.fake!.tables.inventory_items[0]).toMatchObject({
      manual_price: null,
      market_price: 10,
      price_status: "market",
      estimated_market_value: 10,
    });
    expect(getMarketPrice(mocks.fake!.tables.inventory_items[0])).toBe(10);
  });
});

describe("sifting rules route unpriced cards to Needs Price Review", () => {
  const valueRule: SiftRuleRecord = {
    id: "rule-bulk",
    name: "Bulk under $0.25",
    description: null,
    is_active: true,
    is_template: false,
    priority: 10,
    logic_operator: "AND",
    conditions: [{ field: "market_value", operator: "lt", value: 0.25 }],
    actions: [{ type: "mark_as_bulk" }],
  };

  function card(overrides: Partial<SiftTargetCard> = {}): SiftTargetCard {
    return {
      scanItemId: "scan-1",
      status: "matched",
      matchedCatalogId: "cat-1",
      cardName: "Promo Pikachu",
      gameSlug: "pokemon",
      setName: "Promo",
      rarity: "Promo",
      language: "en",
      finish: "holo",
      condition: "near_mint",
      edition: null,
      marketValue: null,
      confidenceScore: 0.95,
      ...overrides,
    };
  }

  it("never treats an unpriced card as $0.00 bulk and routes it to Needs Price Review", () => {
    const result = evaluateCardAgainstRules(card({ marketValue: null }), [valueRule]);
    expect(result.outcomeAction).toBe("flag_for_review");
    expect(result.outcomeAction).not.toBe("mark_as_bulk");
    expect(result.matchedRuleName).toBe("Needs Price Review");
    expect(result.priceReview).toBe(true);
    expect(result.safeguardTriggered).toBe(true);
    expect(result.safeguardReason).toContain("Price unavailable");
    expect(result.allActions).toEqual([{ type: "flag_for_review" }]);

    // Zero price is also unavailable, not bulk.
    expect(evaluateCardAgainstRules(card({ marketValue: 0 }), [valueRule]).priceReview).toBe(
      true
    );

    const summary = summarizeSiftResults([result]);
    expect(summary.needsPriceReviewCount).toBe(1);
    expect(summary.byAction.mark_as_bulk).toBe(0);
    expect(summary.byAction.flag_for_review).toBe(1);
  });

  it("still uses a manual override price for value rules and targets", () => {
    const target = buildSiftTargetFromScanItem({
      id: "scan-1",
      status: "matched",
      matched_catalog_id: "cat-1",
      matched_card: {
        card_name: "Umbreon VMAX",
        game_slug: "pokemon",
        set_name: "Evolving Skies",
        rarity: "Secret Rare",
        language: "en",
        finish: "holo",
      },
      condition_estimate: "near_mint",
      market_price: 2,
      manual_price: 400,
      market_price_snapshot: 2,
      confidence_score: 0.95,
    });
    expect(target.marketValue).toBe(400);
    expect(
      evaluateCardAgainstRules(target, [valueRule]).outcomeAction
    ).toBe("keep");

    // Normal low-value cards can still be marked as bulk.
    expect(
      evaluateCardAgainstRules(card({ marketValue: 0.1 }), [valueRule]).outcomeAction
    ).toBe("mark_as_bulk");
  });
});

describe("repricing queue zero-price protection", () => {
  it("skips unpriced cards and cards without a valid calculated target", () => {
    const rule = makeRepricingRule();
    for (const marketValue of [null, 0, -4]) {
      const res = evaluateRepricingForItem(
        makeRepricingItem({ marketValue }),
        [rule],
        NOW
      );
      expect(res.status).toBe("blocked_safeguard");
      expect(res.blockReason).toBe(PRICE_UNAVAILABLE_SKIP_REASON);
      expect(res.proposedPrice).toBeNull();
    }

    const tooLow = evaluateRepricingForItem(
      makeRepricingItem({ marketValue: 5, currentListingPrice: 100 }),
      [makeRepricingRule({ strategy: "fixed_below", adjustment_value: 10 })],
      NOW
    );
    expect(tooLow.status).toBe("blocked_safeguard");
    expect(tooLow.blockReason).toBe(PRICE_UNAVAILABLE_SKIP_REASON);
  });

  it("skips manually priced cards unless the user opts in", () => {
    const item = makeRepricingItem({ marketValue: 10, manualPrice: 40 });
    const skipped = evaluateRepricingForItem(item, [makeRepricingRule()], NOW);
    expect(skipped.status).toBe("blocked_safeguard");
    expect(skipped.blockReason).toBe(MANUAL_OVERRIDE_SKIP_REASON);

    const included = evaluateRepricingForItem(item, [makeRepricingRule()], NOW, {
      includeManualPrices: true,
    });
    expect(included.status).toBe("pending_approval");
    expect(included.proposedPrice).toBe(40);
  });

  it("flags a proposed drop of more than 50% with a large-drop warning", () => {
    const bigDrop = evaluateRepricingForItem(
      makeRepricingItem({ currentListingPrice: 100, marketValue: 40 }),
      [makeRepricingRule()],
      NOW
    );
    expect(bigDrop.proposedPrice).toBe(40);
    expect(bigDrop.largeDropWarning).toBe(true);

    const smallDrop = evaluateRepricingForItem(
      makeRepricingItem({ currentListingPrice: 100, marketValue: 80 }),
      [makeRepricingRule()],
      NOW
    );
    expect(smallDrop.largeDropWarning).toBe(false);
  });

  it("logs skipped recommendations and large-drop flags in the queue", async () => {
    const fake = makeFake({ repricing_logs: [] });
    const skipped = {
      inventoryItemId: "inv-1",
      listingId: "listing-1",
      connectionId: "conn-1",
      provider: "ebay",
      sku: "SKU-1",
      cardName: "Card",
      ruleId: "rule-1",
      ruleName: "Rule",
      mode: "manual",
      strategy: "match_market",
      previousPrice: 100,
      marketValue: null,
      priceDiff: null,
      percentDiff: null,
      proposedPrice: null,
      status: "blocked_safeguard",
      blockReason: PRICE_UNAVAILABLE_SKIP_REASON,
      currency: "USD",
    } as RepricingRecommendation;
    const largeDrop = {
      ...skipped,
      inventoryItemId: "inv-2",
      listingId: "listing-2",
      marketValue: 40,
      proposedPrice: 40,
      status: "pending_approval",
      blockReason: null,
      largeDropWarning: true,
    } as RepricingRecommendation;

    const result = await logRepricingRecommendations(
      fake.client,
      "biz-1",
      [skipped, largeDrop],
      []
    );
    expect(result.pendingLogged).toBe(1);
    const rows = fake.tables.repricing_logs;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      status: "blocked_safeguard",
      block_reason: PRICE_UNAVAILABLE_SKIP_REASON,
      large_drop_warning: false,
    });
    expect(rows[1]).toMatchObject({
      status: "pending_approval",
      large_drop_warning: true,
      proposed_price: 40,
    });
  });

  it("rejects $0.00, negative, and null proposed prices at the push API with 400", async () => {
    makeFake({
      repricing_logs: [
        { id: LOG_ID_1, business_id: "biz-1", status: "pending_approval", proposed_price: 0, listing_id: "listing-1" },
        { id: LOG_ID_2, business_id: "biz-1", status: "pending_approval", proposed_price: -5, listing_id: "listing-1" },
        { id: LOG_ID_3, business_id: "biz-1", status: "pending_approval", proposed_price: null, listing_id: "listing-1" },
      ],
    });
    for (const logId of [LOG_ID_1, LOG_ID_2, LOG_ID_3]) {
      const res = await approveRepricing(
        jsonRequest("http://localhost/api/repricing/evaluate", "PATCH", {
          logId,
          decision: "applied",
        })
      );
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain("greater than $0.00");
    }
    // Nothing was marked applied.
    for (const row of mocks.fake!.tables.repricing_logs) {
      expect(row.status).toBe("pending_approval");
    }
  });

  it("service push gate also rejects zero prices, automatic pushes, and unpending logs", async () => {
    const log = {
      id: LOG_ID_1,
      business_id: "biz-1",
      status: "pending_approval",
      listing_id: "listing-1",
      proposed_price: 0,
    };
    const fake = makeFake({ repricing_logs: [log], marketplace_listings: [] });
    const zero = await applyPendingRepricingLog(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      log,
    });
    expect(zero).toMatchObject({ ok: false, status: 400 });

    const negative = await applyPendingRepricingLog(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      log: { ...log, proposed_price: -2 },
    });
    expect(negative).toMatchObject({ ok: false, status: 400 });

    const auto = await applyPendingRepricingLog(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      log: { ...log, proposed_price: 12 },
      auto: true,
    });
    expect(auto).toMatchObject({ ok: false, status: 400 });
    expect(auto.error).toContain("Explicit approval");

    // A log that is no longer pending cannot be claimed and pushed.
    fake.tables.repricing_logs[0].status = "applied";
    const alreadyApplied = await applyPendingRepricingLog(fake.client, {
      businessId: "biz-1",
      userId: "user-1",
      log: { ...log, status: "applied", proposed_price: 12 },
    });
    expect(alreadyApplied.ok).toBe(false);
    expect(alreadyApplied.status).toBeGreaterThanOrEqual(400);
    expect(alreadyApplied.error).toBeTruthy();
  });
});

describe("migration 0037", () => {
  it("adds price columns, positive-price checks, effective price function, and triggers on both tables", () => {
    expect(migration0037).toContain("add column if not exists market_price numeric(12, 2)");
    expect(migration0037).toContain("add column if not exists manual_price numeric(12, 2)");
    expect(migration0037).toContain("add column if not exists price_status text");
    expect(migration0037).toContain("add column if not exists price_updated_at timestamptz");
    expect(migration0037).toContain("check (market_price is null or market_price > 0)");
    expect(migration0037).toContain("check (manual_price is null or manual_price > 0)");
    expect(migration0037).toContain("create or replace function public.get_effective_price");
    expect(migration0037).toContain("create or replace function public.sync_item_price_fields");
    expect(migration0037).toContain("trg_inventory_items_sync_price");
    expect(migration0037).toContain("trg_scan_items_sync_price");
    expect(migration0037).toContain("large_drop_warning");
    expect(migration0037).toContain("'skipped'");
  });
});
