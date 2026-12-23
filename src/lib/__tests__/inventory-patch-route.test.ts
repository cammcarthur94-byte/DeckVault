import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({
  fake: null as FakeSupabase | null,
  tenant: {
    status: "ready" as const,
    activeBusiness: { id: "biz-1" },
    activeRole: "owner" as const,
    user: { id: "user-1" },
  },
  queue: vi.fn(),
  processQueue: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => mocks.fake?.client ?? null),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(() => mocks.fake?.client ?? null),
}));
vi.mock("@/lib/tenant/context", () => ({
  getTenantContext: vi.fn(async () => mocks.tenant),
}));
vi.mock("@/lib/inventory/stock", () => ({
  queueInventorySyncForItem: mocks.queue,
}));
vi.mock("@/lib/inventory/sync-worker", () => ({
  processInventorySyncQueue: mocks.processQueue,
}));

import { PATCH } from "@/app/api/inventory/[itemId]/route";

const ITEM_ID = "11111111-1111-4111-8111-111111111111";
const LOCATION_ID = "22222222-2222-4222-8222-222222222222";

function makeRequest(body: unknown) {
  return new Request(`http://localhost/api/inventory/${ITEM_ID}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function makeFake(overrides: Record<string, Array<Record<string, unknown>>> = {}) {
  const fake = createFakeSupabase({
    tables: {
      inventory_items: [
        {
          id: ITEM_ID,
          business_id: "biz-1",
          sku: "PKM-065",
          card_name: "Pikachu",
          quantity: 5,
          reserved_quantity: 0,
          location_id: null,
          archived_at: null,
          merged_into_item_id: null,
        },
      ],
      inventory_locations: [
        {
          id: LOCATION_ID,
          business_id: "biz-1",
          is_archived: false,
        },
      ],
      inventory_movements: [],
      inventory_item_locations: [],
      inventory_conflicts: [],
      inventory_sync_queue: [],
      marketplace_listings: [],
      ...overrides,
    },
  });
  mocks.fake = fake;
  return fake;
}

beforeEach(() => {
  mocks.queue.mockReset();
  mocks.queue.mockResolvedValue({ ok: true, availableQuantity: 0, queued: [], skipped: [] });
  mocks.processQueue.mockReset();
  mocks.processQueue.mockResolvedValue({
    processed: 0,
    completed: 0,
    failed: 0,
    retried: 0,
    errors: [],
  });
});

afterEach(() => {
  mocks.fake = null;
});

describe("inventory PATCH concurrency safety", () => {
  it("returns 409 and preserves a concurrent sale instead of overwriting it", async () => {
    const fake = makeFake();
    const realFrom = fake.client.from.bind(fake.client);
    let mutated = false;
    (fake.client as unknown as { from: typeof fake.client.from }).from = ((table: string) => {
      const builder = realFrom(table);
      if (table !== "inventory_items") return builder;
      const thenable = builder as unknown as {
        then: (onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) => unknown;
      };
      const originalThen = thenable.then.bind(thenable);
      thenable.then = (onFulfilled, onRejected) =>
        originalThen((result: unknown) => {
          const res = result as { data?: unknown };
          if (
            !mutated &&
            res.data &&
            !Array.isArray(res.data) &&
            (res.data as { id?: string }).id === ITEM_ID
          ) {
            mutated = true;
            // A sale lands after the manual request read quantity 5.
            fake.tables.inventory_items[0].quantity = 4;
            fake.tables.inventory_items[0].reserved_quantity = 0;
          }
          return onFulfilled ? onFulfilled(result) : result;
        }, onRejected);
      return builder;
    }) as typeof fake.client.from;

    const res = await PATCH(makeRequest({ quantity: 4 }), {
      params: Promise.resolve({ itemId: ITEM_ID }),
    });
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error).toContain("Inventory changed");
    expect(fake.tables.inventory_items[0].quantity).toBe(4);
    expect(fake.tables.inventory_movements).toHaveLength(0);
    expect(mocks.queue).not.toHaveBeenCalled();
  });

  it("rejects a location that is not active in the same business", async () => {
    const fake = makeFake({
      inventory_locations: [
        { id: LOCATION_ID, business_id: "other-biz", is_archived: false },
      ],
    });

    const res = await PATCH(
      makeRequest({ quantity: 3, location_id: LOCATION_ID }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );

    expect(res.status).toBe(400);
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
  });

  it("updates quantity safely and records the stock movement", async () => {
    const fake = makeFake();

    const res = await PATCH(makeRequest({ quantity: 3, notes: "Counted shelf" }), {
      params: Promise.resolve({ itemId: ITEM_ID }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.item.quantity).toBe(3);
    expect(fake.tables.inventory_movements).toHaveLength(1);
    expect(fake.tables.inventory_movements[0]).toMatchObject({
      inventory_item_id: ITEM_ID,
      quantity_delta: -2,
      movement_type: "manual_adjustment",
    });
    expect(mocks.queue).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ inventoryItemId: ITEM_ID, mode: "sale" })
    );
  });
});
