import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({
  fake: null as FakeSupabase | null,
  publishRemoteListing: vi.fn(),
  updateRemoteListing: vi.fn(),
  archiveRemoteListing: vi.fn(),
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
vi.mock("@/lib/marketplaces/listing-limits", () => ({
  getConnectionListingLimitStatus: vi.fn(async () => ({
    effectiveRemaining: null,
  })),
  getListingLimitBlockMessage: vi.fn(() => "Listing limit reached."),
}));
vi.mock("@/lib/api/rate-limit-guard", () => ({
  enforceRateLimit: vi.fn(async () => ({
    blocked: null,
    headers: {},
    requestId: "req-1",
  })),
}));
vi.mock("@/lib/marketplaces/listing-management", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/marketplaces/listing-management")>();
  return {
    ...actual,
    publishRemoteListing: mocks.publishRemoteListing,
    updateRemoteListing: mocks.updateRemoteListing,
    archiveRemoteListing: mocks.archiveRemoteListing,
  };
});

import { PATCH, DELETE } from "@/app/api/listings/[listingId]/route";
import { POST } from "@/app/api/listings/route";

const LISTING_ID = "11111111-1111-4111-8111-111111111111";
const CONNECTION_ID = "22222222-2222-4222-8222-222222222222";
const ITEM_ID = "33333333-3333-4333-8333-333333333333";

function connectionFixture(provider = "square", overrides: Record<string, unknown> = {}) {
  return {
    id: CONNECTION_ID,
    business_id: "biz-1",
    provider,
    region: "US",
    status: "connected",
    account_identifier: "seller",
    capabilities: {},
    policies: {},
    settings: {},
    ...overrides,
  };
}

function inventoryFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: ITEM_ID,
    business_id: "biz-1",
    sku: "SKU-1",
    card_name: "Pikachu",
    game_slug: "pokemon",
    condition: "near_mint",
    language: "en",
    quantity: 5,
    reserved_quantity: 0,
    listing_price: 25,
    estimated_market_value: 30,
    currency: "USD",
    listing_status: "unlisted",
    ...overrides,
  };
}

function listingFixture(overrides: Record<string, unknown> = {}) {
  const conn = connectionFixture();
  const inv = inventoryFixture();
  return {
    id: LISTING_ID,
    business_id: "biz-1",
    connection_id: CONNECTION_ID,
    inventory_item_id: ITEM_ID,
    sku: "SKU-1",
    title: "Pikachu Card",
    listing_price: 25,
    currency: "USD",
    quantity: 2,
    status: "draft",
    external_listing_id: null,
    external_offer_id: null,
    external_product_id: null,
    external_variant_id: null,
    applied_policies: {},
    metadata: {},
    connection: conn,
    inventory_item: inv,
    ...overrides,
  };
}

function makeFake(listing: Record<string, unknown> | null, extra: Record<string, Array<Record<string, unknown>>> = {}) {
  const fake = createFakeSupabase({
    tables: {
      marketplace_listings: listing ? [listing] : [],
      marketplace_sync_logs: [],
      inventory_items: extra.inventory_items ?? [inventoryFixture()],
      marketplace_connections: extra.marketplace_connections ?? [connectionFixture()],
      ...extra,
    },
  });
  mocks.fake = fake;
  return fake;
}

function patchRequest(body: unknown) {
  return new Request(`http://localhost/api/listings/${LISTING_ID}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function params() {
  return { params: Promise.resolve({ listingId: LISTING_ID }) };
}

beforeEach(() => {
  mocks.fake = null;
  mocks.publishRemoteListing.mockReset();
  mocks.updateRemoteListing.mockReset();
  mocks.archiveRemoteListing.mockReset();
});

describe("PATCH /api/listings/[listingId] publishing", () => {
  it("publishes remotely and marks the listing active only after remote success", async () => {
    const fake = makeFake(listingFixture({ status: "draft" }));
    let statusDuringPublish: unknown = null;
    mocks.publishRemoteListing.mockImplementation(async () => {
      statusDuringPublish = fake.tables.marketplace_listings[0].status;
      return { ok: true, externalListingId: "SQ-1", externalOfferId: "SQ-V1" };
    });

    const res = await PATCH(
      patchRequest({ action: "publish", listing_price: 30, quantity: 2 }),
      params()
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(statusDuringPublish).toBe("publishing");
    expect(body.listing).toMatchObject({
      status: "active",
      external_listing_id: "SQ-1",
      external_offer_id: "SQ-V1",
      listing_price: 30,
    });
    expect(mocks.publishRemoteListing).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        businessId: "biz-1",
        patch: { title: "Pikachu Card", price: 30, quantity: 2 },
      })
    );
  });

  it("saves a recoverable error and does not mark active when remote publish fails", async () => {
    const fake = makeFake(listingFixture({ status: "draft" }));
    mocks.publishRemoteListing.mockResolvedValue({
      ok: false,
      error: "Square catalog unavailable",
    });

    const res = await PATCH(patchRequest({ action: "publish" }), params());
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body.error).toContain("Square catalog unavailable");
    expect(fake.tables.marketplace_listings[0]).toMatchObject({
      status: "error",
      last_error: "Square catalog unavailable",
    });
  });

  it("rejects duplicate publish of an active listing unless explicitly allowed", async () => {
    makeFake(
      listingFixture({
        status: "active",
        external_listing_id: "SQ-1",
      })
    );
    const res = await PATCH(patchRequest({ action: "publish" }), params());
    expect(res.status).toBe(409);
    expect(mocks.publishRemoteListing).not.toHaveBeenCalled();
    expect(mocks.updateRemoteListing).not.toHaveBeenCalled();
  });

  it("rejects providers without a publish workflow without changing local status", async () => {
    const fake = makeFake(
      listingFixture({
        status: "draft",
        connection: connectionFixture("tcgplayer"),
      })
    );
    const res = await PATCH(patchRequest({ action: "publish" }), params());
    expect(res.status).toBe(400);
    expect(mocks.publishRemoteListing).not.toHaveBeenCalled();
    expect(fake.tables.marketplace_listings[0].status).toBe("draft");
  });
});

describe("PATCH /api/listings/[listingId] editing", () => {
  it("updates the remote listing before reconciling local fields", async () => {
    const fake = makeFake(
      listingFixture({
        status: "active",
        external_listing_id: "SQ-1",
        applied_policies: { squareItemId: "SQ-1" },
      })
    );
    mocks.updateRemoteListing.mockResolvedValue({ ok: true });

    const res = await PATCH(
      patchRequest({ action: "update", title: "New Title", listing_price: 35 }),
      params()
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.listing).toMatchObject({ title: "New Title", listing_price: 35 });
    expect(fake.tables.marketplace_listings[0]).toMatchObject({
      title: "New Title",
      listing_price: 35,
      last_error: null,
    });
    expect(mocks.updateRemoteListing).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        patch: { title: "New Title", price: 35, quantity: 2 },
      })
    );
  });

  it("leaves local fields unchanged and records the error when remote edit fails", async () => {
    const fake = makeFake(
      listingFixture({
        status: "active",
        external_listing_id: "SQ-1",
      })
    );
    mocks.updateRemoteListing.mockResolvedValue({
      ok: false,
      error: "Square rejected price",
    });

    const res = await PATCH(
      patchRequest({ action: "update", listing_price: 99 }),
      params()
    );
    expect(res.status).toBe(502);
    expect(fake.tables.marketplace_listings[0]).toMatchObject({
      title: "Pikachu Card",
      listing_price: 25,
      last_error: "Square rejected price",
    });
  });

  it("returns a manual-action conflict for unsupported remote edits", async () => {
    const fake = makeFake(
      listingFixture({ status: "active", external_offer_id: "OFFER-1" })
    );
    mocks.updateRemoteListing.mockResolvedValue({
      ok: false,
      unsupported: true,
      error: "Update title in eBay Seller Hub.",
    });

    const res = await PATCH(
      patchRequest({ action: "update", title: "New Title" }),
      params()
    );
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body.manualAction).toBe(true);
    expect(fake.tables.marketplace_listings[0].title).toBe("Pikachu Card");
  });
});

describe("PATCH /api/listings/[listingId] ending", () => {
  it("calls the remote archive first and does not mark ended locally on failure", async () => {
    const fake = makeFake(
      listingFixture({ status: "active", external_listing_id: "WN-1" })
    );
    mocks.archiveRemoteListing.mockResolvedValue({
      ok: false,
      unsupported: true,
      error: "Whatnot does not support automatic ending.",
    });

    const res = await PATCH(patchRequest({ action: "end" }), params());
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body.manualAction).toBe(true);
    expect(fake.tables.marketplace_listings[0].status).toBe("active");
    expect(fake.tables.marketplace_listings[0].last_error).toContain("Whatnot");
  });

  it("marks ended only after the remote archive succeeds, observing remote-first order", async () => {
    const fake = makeFake(
      listingFixture({ status: "active", external_listing_id: "WIX-1" })
    );
    let statusDuringArchive: unknown = null;
    mocks.archiveRemoteListing.mockImplementation(async () => {
      statusDuringArchive = fake.tables.marketplace_listings[0].status;
      return { ok: true };
    });

    const res = await PATCH(patchRequest({ action: "end" }), params());
    expect(res.status).toBe(200);
    expect(statusDuringArchive).toBe("active");
    expect(fake.tables.marketplace_listings[0].status).toBe("ended");
  });
});

describe("DELETE /api/listings/[listingId]", () => {
  it("blocks deletion of a listing with marketplace references or history", async () => {
    const fake = makeFake(
      listingFixture({
        status: "active",
        external_listing_id: "SQ-1",
      })
    );
    const res = await DELETE(
      new Request(`http://localhost/api/listings/${LISTING_ID}`, { method: "DELETE" }),
      params()
    );
    expect(res.status).toBe(409);
    expect(fake.tables.marketplace_listings).toHaveLength(1);
  });

  it("blocks deletion of ended local history", async () => {
    const fake = makeFake(listingFixture({ status: "ended" }));
    const res = await DELETE(
      new Request(`http://localhost/api/listings/${LISTING_ID}`, { method: "DELETE" }),
      params()
    );
    expect(res.status).toBe(409);
    expect(fake.tables.marketplace_listings).toHaveLength(1);
  });

  it("deletes a local draft that has no remote references", async () => {
    const fake = makeFake(listingFixture({ status: "draft" }));
    const res = await DELETE(
      new Request(`http://localhost/api/listings/${LISTING_ID}`, { method: "DELETE" }),
      params()
    );
    expect(res.status).toBe(200);
    expect(fake.tables.marketplace_listings).toHaveLength(0);
  });
});

describe("POST /api/listings draft creation", () => {
  it("reports a failed draft insert instead of silently skipping it", async () => {
    const fake = makeFake(null, {
      marketplace_connections: [connectionFixture()],
      inventory_items: [inventoryFixture()],
      marketplace_listings: [],
    });
    const realFrom = fake.client.from.bind(fake.client);
    (fake.client as unknown as { from: typeof fake.client.from }).from = ((table: string) => {
      const builder = realFrom(table);
      if (table !== "marketplace_listings") return builder;
      // Only the insert path fails; the earlier existing-draft lookup still works.
      (builder as unknown as { insert: typeof builder.insert }).insert = (() => ({
        select: () => ({
          single: async () => ({
            data: null,
            error: { message: "duplicate key value violates unique constraint" },
          }),
        }),
      })) as unknown as typeof builder.insert;
      return builder;
    }) as typeof fake.client.from;

    const res = await POST(
      new Request("http://localhost/api/listings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          connectionId: CONNECTION_ID,
          inventoryItemIds: [ITEM_ID],
        }),
      })
    );
    const body = await res.json();
    expect(res.status).toBe(500);
    expect(body.createdCount).toBe(0);
    expect(body.failedDrafts).toEqual([
      expect.objectContaining({
        sku: "SKU-1",
        error: expect.stringContaining("duplicate key"),
      }),
    ]);
  });
});
