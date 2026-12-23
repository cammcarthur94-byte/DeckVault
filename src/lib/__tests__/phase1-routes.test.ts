import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  tenant: {
    status: "ready" as const,
    activeBusiness: { id: "biz-1" },
    activeRole: "owner" as const,
    user: { id: "user-1" },
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({ rpc: mocks.rpc })),
}));
vi.mock("@/lib/tenant/context", () => ({
  getTenantContext: vi.fn(async () => mocks.tenant),
}));

import { POST as createOrder } from "@/app/api/orders/route";
import { PATCH as patchOrder } from "@/app/api/orders/[orderId]/route";
import { DELETE as deleteInventory } from "@/app/api/inventory/[itemId]/route";

function jsonRequest(url: string, method: string, body: unknown) {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  mocks.rpc.mockReset();
});

afterEach(() => {
  mocks.rpc.mockReset();
});

describe("Phase 1 order routes use atomic RPCs", () => {
  const orderPayload = {
    marketplace: "ebay",
    external_order_id: "EXT-1",
    currency: "USD",
    items: [
      {
        inventory_item_id: "11111111-1111-4111-8111-111111111111",
        quantity: 1,
        unit_price: 10,
      },
    ],
  };

  it("creates orders through create_manual_order_atomic", async () => {
    mocks.rpc.mockResolvedValue({
      data: { duplicate: false, order: { id: "order-1" } },
      error: null,
    });
    const res = await createOrder(
      jsonRequest("http://localhost/api/orders", "POST", orderPayload)
    );
    const body = await res.json();
    expect(res.status).toBe(201);
    expect(body.order).toEqual({ id: "order-1" });
    expect(mocks.rpc).toHaveBeenCalledWith(
      "create_manual_order_atomic",
      expect.objectContaining({
        p_business_id: "biz-1",
        p_external_order_id: "EXT-1",
        p_actor_id: "user-1",
      })
    );
  });

  it("returns duplicate orders without treating them as a new reservation", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        duplicate: true,
        order: { id: "order-existing" },
        message: "Order already imported; duplicate stock deduction prevented.",
      },
      error: null,
    });
    const res = await createOrder(
      jsonRequest("http://localhost/api/orders", "POST", orderPayload)
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      duplicate: true,
      order: { id: "order-existing" },
    });
  });

  it("maps RPC stock failures to HTTP 409", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { message: "insufficient_stock: SKU-1 (Pikachu): Insufficient available stock" },
    });
    const res = await createOrder(
      jsonRequest("http://localhost/api/orders", "POST", orderPayload)
    );
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body.error).toContain("Insufficient available stock");
  });

  it("maps RPC authorization failures on status changes to HTTP 403", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "forbidden" },
    });
    const res = await patchOrder(
      jsonRequest(
        "http://localhost/api/orders/22222222-2222-4222-8222-222222222222",
        "PATCH",
        { order_status: "shipped" }
      ),
      { params: Promise.resolve({ orderId: "22222222-2222-4222-8222-222222222222" }) }
    );
    expect(res.status).toBe(403);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "transition_order_status_atomic",
      expect.objectContaining({
        p_order_id: "22222222-2222-4222-8222-222222222222",
        p_next_status: "shipped",
      })
    );
  });

  it("applies order status changes through transition_order_status_atomic", async () => {
    mocks.rpc.mockResolvedValue({
      data: { changed: true, order: { id: "order-1", order_status: "shipped" } },
      error: null,
    });
    const res = await patchOrder(
      jsonRequest(
        "http://localhost/api/orders/22222222-2222-4222-8222-222222222222",
        "PATCH",
        { order_status: "shipped" }
      ),
      { params: Promise.resolve({ orderId: "22222222-2222-4222-8222-222222222222" }) }
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.order).toMatchObject({ order_status: "shipped" });
  });
});

describe("Phase 1 inventory DELETE archives instead of deleting", () => {
  const itemId = "33333333-3333-4333-8333-333333333333";

  it("archives through archive_inventory_item and reports archival", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        ok: true,
        status: "archived",
        item: { id: itemId, archived_at: "2026-12-23T00:00:00Z" },
      },
      error: null,
    });
    const res = await deleteInventory(
      new Request(`http://localhost/api/inventory/${itemId}`, { method: "DELETE" }),
      { params: Promise.resolve({ itemId }) }
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ deleted: false, archived: true, status: "archived" });
    expect(mocks.rpc).toHaveBeenCalledWith(
      "archive_inventory_item",
      expect.objectContaining({
        p_business_id: "biz-1",
        p_item_id: itemId,
        p_actor_id: "user-1",
      })
    );
  });

  it("returns HTTP 409 when active listings or stock block archival", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        ok: false,
        code: "active_listings",
        error: "Cannot archive an inventory record with active or pending marketplace listings.",
      },
      error: null,
    });
    const res = await deleteInventory(
      new Request(`http://localhost/api/inventory/${itemId}`, { method: "DELETE" }),
      { params: Promise.resolve({ itemId }) }
    );
    expect(res.status).toBe(409);
  });
});
