import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({
  fake: null as FakeSupabase | null,
  tenant: {
    status: "ready" as const,
    activeBusiness: { id: "biz-1", sku_prefix: "DL" },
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
vi.mock("@/lib/scanning/persist", () => ({
  recomputeSessionCounters: vi.fn(async () => undefined),
}));
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

import { POST } from "@/app/api/scanning/items/bulk/route";

const SCAN_ITEM_ID = "33333333-3333-4333-8333-333333333333";
const SESSION_ID = "44444444-4444-4444-8444-444444444444";

function makeRequest() {
  return new Request("http://localhost/api/scanning/items/bulk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ itemIds: [SCAN_ITEM_ID] }),
  });
}

function makeFake(
  rpcOverride?: (fn: string, args: Record<string, unknown>) => { data: unknown; error: { message: string } | null }
) {
  const fake = createFakeSupabase({
    tables: {
      scan_items: [
        {
          id: SCAN_ITEM_ID,
          business_id: "biz-1",
          session_id: SESSION_ID,
          status: "matched",
          matched_catalog_id: "cat-1",
          matched_card: {
            id: "cat-1",
            card_name: "Pikachu",
            game_slug: "pokemon",
            set_name: "Base Set",
            card_number: "58/102",
            rarity: "Rare",
            finish: "holofoil",
            printing: "normal",
            language: "en",
            image_url: "https://example.test/pikachu.png",
          },
          vision_raw: {},
          market_price_snapshot: 5,
          currency: "USD",
        },
      ],
      inventory_items: [],
      inventory_movements: [],
      inventory_locations: [],
      inventory_item_locations: [],
    },
    rpc: (fn, args, tables) => {
      if (rpcOverride) return rpcOverride(fn, args);
      if (fn !== "add_scan_item_to_inventory") {
        return { data: null, error: { message: `Unexpected RPC ${fn}` } };
      }
      const scan = tables.scan_items.find(
        (row) => row.id === args.p_scan_item_id && row.business_id === args.p_business_id
      );
      if (!scan) {
        return { data: { status: "not_found", error: "Scan item not found." }, error: null };
      }
      const existingMovement = tables.inventory_movements.find(
        (row) =>
          row.business_id === args.p_business_id &&
          row.reference_type === "scan_item" &&
          row.reference_id === args.p_scan_item_id
      );
      if (existingMovement || scan.status === "added_to_inventory") {
        scan.status = "added_to_inventory";
        return { data: { status: "already_added", quantity: 0 }, error: null };
      }
      const qty = Math.max(1, Number(args.p_quantity) || 1);
      const newItem = (args.p_new_item ?? {}) as Record<string, unknown>;
      const inv = {
        id: `inv-${tables.inventory_items.length + 1}`,
        business_id: args.p_business_id,
        ...newItem,
        quantity: qty,
        reserved_quantity: 0,
        location_id: args.p_location_id ?? null,
      };
      tables.inventory_items.push(inv);
      tables.inventory_movements.push({
        id: `mv-${tables.inventory_movements.length + 1}`,
        business_id: args.p_business_id,
        inventory_item_id: inv.id,
        quantity_delta: qty,
        movement_type: "scan_in",
        reference_type: "scan_item",
        reference_id: args.p_scan_item_id,
      });
      scan.status = "added_to_inventory";
      scan.inventory_item_id = inv.id;
      return {
        data: {
          status: "added",
          inventory_item_id: inv.id,
          sku: newItem.sku,
          quantity: qty,
        },
        error: null,
      };
    },
  });
  mocks.fake = fake;
  return fake;
}

beforeEach(() => {
  mocks.fake = null;
});

afterEach(() => {
  mocks.fake = null;
});

describe("bulk scan add-to-inventory atomicity", () => {
  it("adds one scan item only once during concurrent requests", async () => {
    const fake = makeFake();

    const [first, second] = await Promise.all([
      POST(makeRequest()),
      POST(makeRequest()),
    ]);
    const firstBody = await first.json();
    const secondBody = await second.json();

    const bodies = [firstBody, secondBody];
    expect(bodies.reduce((sum, body) => sum + (body.addedCount ?? 0), 0)).toBe(1);
    expect(bodies.reduce((sum, body) => sum + (body.skippedCount ?? 0), 0)).toBe(1);
    expect(fake.tables.inventory_items).toHaveLength(1);
    expect(fake.tables.inventory_items[0].quantity).toBe(1);
    expect(fake.tables.inventory_movements).toHaveLength(1);
    expect(fake.tables.scan_items[0].status).toBe("added_to_inventory");
  });

  it("fails safely with migration-required error and does not use fallback writes", async () => {
    const fake = makeFake(() => ({
      data: null,
      error: {
        message:
          "Could not find the function public.add_scan_item_to_inventory(...) in the schema cache",
      },
    }));

    const res = await POST(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({
      code: "INVENTORY_MIGRATION_REQUIRED",
      addedCount: 0,
      failedCount: 1,
    });
    expect(body.error).toContain("migration 0013");
    expect(body.failed[0].reason).toContain("preserved for retry");
    expect(fake.tables.inventory_items).toHaveLength(0);
    expect(fake.tables.inventory_movements).toHaveLength(0);
    expect(fake.tables.scan_items[0].status).toBe("matched");
    expect(fake.tables.scan_items[0].inventory_item_id).toBeUndefined();
  });

  it("reports database failures and never falls back to partial inventory writes", async () => {
    const fake = makeFake(() => ({
      data: null,
      error: { message: "connection terminated while updating inventory" },
    }));

    const res = await POST(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      addedCount: 0,
      failedCount: 1,
    });
    expect(body.failed[0].reason).toContain("connection terminated");
    expect(fake.tables.inventory_items).toHaveLength(0);
    expect(fake.tables.inventory_movements).toHaveLength(0);
    expect(fake.tables.scan_items[0].status).toBe("matched");
  });

  it("reports an empty RPC result as a retryable failure", async () => {
    const fake = makeFake(() => ({ data: null, error: null }));

    const res = await POST(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ addedCount: 0, failedCount: 1 });
    expect(body.failed[0].reason).toContain("returned no result");
    expect(fake.tables.inventory_items).toHaveLength(0);
    expect(fake.tables.inventory_movements).toHaveLength(0);
    expect(fake.tables.scan_items[0].status).toBe("matched");
  });
});
