import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  ebayToken: vi.fn(),
  shopifyConnection: vi.fn(),
  submitEbay: vi.fn(),
  submitShopify: vi.fn(),
  tenant: {
    status: "ready" as const,
    activeBusiness: { id: "biz-1" },
    activeRole: "staff" as const,
    user: { id: "user-1" },
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    rpc: mocks.rpc,
    from: mocks.from,
  })),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(() => ({
    rpc: mocks.rpc,
  })),
}));
vi.mock("@/lib/tenant/context", () => ({
  getTenantContext: vi.fn(async () => mocks.tenant),
}));
vi.mock("@/lib/marketplaces/credentials", () => ({
  getValidEbayAccessToken: mocks.ebayToken,
}));
vi.mock("@/lib/marketplaces/shopify-workflows", () => ({
  getValidShopifyConnection: mocks.shopifyConnection,
}));
vi.mock("@/lib/marketplaces/fulfillment", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/marketplaces/fulfillment")>();
  return {
    ...actual,
    submitEbayFulfillment: mocks.submitEbay,
    submitShopifyFulfillment: mocks.submitShopify,
  };
});

import { POST } from "@/app/api/orders/[orderId]/fulfillment/route";

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const REQUEST_BODY = {
  request_key: "fulfill-request-key-1",
  carrier: "USPS",
  tracking_number: "TRACK-123",
  tracking_url: "https://track.example.com/TRACK-123",
};

function makeOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: ORDER_ID,
    business_id: "biz-1",
    connection_id: "conn-1",
    marketplace: "ebay",
    external_order_id: "12-34567-89012",
    order_status: "awaiting_fulfillment",
    fulfillment_status: "unfulfilled",
    stock_deducted: false,
    raw_payload: { id: "12-34567-89012" },
    local_fulfilled_at: null,
    marketplace_fulfillment_status: "not_submitted",
    marketplace_fulfilled_at: null,
    tracking_carrier: null,
    tracking_number: null,
    tracking_url: null,
    marketplace_fulfillment_id: null,
    fulfillment_error: null,
    ...overrides,
  };
}

function makeQuery(result: { data: unknown; error: unknown }) {
  const query: Record<string, unknown> = {};
  query.select = () => query;
  query.eq = () => query;
  query.order = () => query;
  query.limit = () => query;
  query.maybeSingle = async () => result;
  return query;
}

function setupFrom(options: {
  order?: Record<string, unknown>;
  connection?: Record<string, unknown> | null;
} = {}) {
  const order = options.order ?? makeOrder();
  mocks.from.mockImplementation((table: string) => {
    if (table === "orders") {
      return makeQuery({ data: order, error: null });
    }
    if (table === "marketplace_connections") {
      return makeQuery({
        data:
          options.connection === undefined
            ? { id: "conn-1", business_id: "biz-1", provider: "ebay" }
            : options.connection,
        error: null,
      });
    }
    return makeQuery({ data: null, error: null });
  });
  return order;
}

function jsonRequest(body: unknown = REQUEST_BODY) {
  return new Request(`http://localhost/api/orders/${ORDER_ID}/fulfillment`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function rpcCallOrder() {
  return mocks.rpc.mock.calls.map(([fn]) => fn);
}

beforeEach(() => {
  mocks.rpc.mockReset();
  mocks.from.mockReset();
  mocks.ebayToken.mockReset();
  mocks.shopifyConnection.mockReset();
  mocks.submitEbay.mockReset();
  mocks.submitShopify.mockReset();
  mocks.tenant.activeRole = "staff";
});

afterEach(() => {
  mocks.rpc.mockReset();
});

describe("Phase 2 fulfillment route", () => {
  it("confirms eBay fulfillment with separate local and marketplace status", async () => {
    setupFrom();
    mocks.ebayToken.mockResolvedValue({ ok: true, accessToken: "ebay-token" });
    mocks.submitEbay.mockResolvedValue({
      ok: true,
      providerFulfillmentId: "FUL-1",
    });
    mocks.rpc.mockImplementation(async (fn: string) => {
      if (fn === "claim_order_fulfillment") {
        return {
          data: {
            ok: true,
            duplicate: false,
            status: "pending",
            fulfillment: { id: "ful-1", status: "pending", attempts: 1 },
            order: makeOrder({ marketplace_fulfillment_status: "pending" }),
          },
          error: null,
        };
      }
      if (fn === "transition_order_status_atomic") {
        return {
          data: {
            changed: true,
            order: makeOrder({
              order_status: "shipped",
              fulfillment_status: "shipped",
              stock_deducted: true,
              local_fulfilled_at: "2026-12-23T20:00:00Z",
            }),
          },
          error: null,
        };
      }
      if (fn === "complete_order_fulfillment") {
        return {
          data: {
            ok: true,
            status: "confirmed",
            fulfillment: {
              id: "ful-1",
              status: "confirmed",
              provider_fulfillment_id: "FUL-1",
            },
            order: makeOrder({
              order_status: "shipped",
              marketplace_fulfillment_status: "confirmed",
              marketplace_fulfilled_at: "2026-12-23T20:00:05Z",
              marketplace_fulfillment_id: "FUL-1",
              tracking_carrier: "USPS",
              tracking_number: "TRACK-123",
            }),
          },
          error: null,
        };
      }
      return { data: null, error: { message: `unexpected RPC ${fn}` } };
    });

    const res = await POST(jsonRequest(), {
      params: Promise.resolve({ orderId: ORDER_ID }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      localStatus: "shipped",
      marketplaceStatus: "confirmed",
      marketplaceConfirmed: true,
    });
    expect(mocks.submitEbay).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken: "ebay-token",
        externalOrderId: "12-34567-89012",
        carrier: "USPS",
        trackingNumber: "TRACK-123",
      })
    );
    expect(rpcCallOrder()).toEqual([
      "claim_order_fulfillment",
      "transition_order_status_atomic",
      "complete_order_fulfillment",
    ]);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "claim_order_fulfillment",
      expect.objectContaining({
        p_request_key: "fulfill-request-key-1",
        p_carrier: "USPS",
        p_tracking_number: "TRACK-123",
        p_tracking_url: "https://track.example.com/TRACK-123",
      })
    );
    expect(mocks.rpc).toHaveBeenCalledWith(
      "complete_order_fulfillment",
      expect.objectContaining({
        p_outcome: "confirmed",
        p_provider_fulfillment_id: "FUL-1",
      })
    );
  });

  it("saves local fulfillment and reports unsupported marketplaces without remote confirmation", async () => {
    setupFrom({
      order: makeOrder({
        marketplace: "square",
        connection_id: null,
        external_order_id: "SQ-ORDER-1",
      }),
    });
    mocks.rpc.mockImplementation(async (fn: string) => {
      if (fn === "claim_order_fulfillment") {
        return {
          data: {
            ok: true,
            duplicate: false,
            status: "pending",
            fulfillment: { id: "ful-2", status: "pending" },
            order: makeOrder({
              marketplace: "square",
              marketplace_fulfillment_status: "pending",
            }),
          },
          error: null,
        };
      }
      if (fn === "transition_order_status_atomic") {
        return {
          data: {
            changed: true,
            order: makeOrder({
              marketplace: "square",
              order_status: "shipped",
              fulfillment_status: "shipped",
              local_fulfilled_at: "2026-12-23T20:00:00Z",
            }),
          },
          error: null,
        };
      }
      if (fn === "complete_order_fulfillment") {
        return {
          data: {
            ok: true,
            status: "unsupported",
            fulfillment: { id: "ful-2", status: "failed" },
            order: makeOrder({
              marketplace: "square",
              order_status: "shipped",
              marketplace_fulfillment_status: "unsupported",
              tracking_carrier: "USPS",
              tracking_number: "TRACK-123",
            }),
          },
          error: null,
        };
      }
      return { data: null, error: { message: `unexpected RPC ${fn}` } };
    });

    const res = await POST(jsonRequest(), {
      params: Promise.resolve({ orderId: ORDER_ID }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      localStatus: "shipped",
      marketplaceStatus: "unsupported",
      marketplaceConfirmed: false,
    });
    expect(body.message).toContain("not supported");
    expect(mocks.submitEbay).not.toHaveBeenCalled();
    expect(mocks.submitShopify).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith(
      "complete_order_fulfillment",
      expect.objectContaining({ p_outcome: "unsupported" })
    );
  });

  it("returns an idempotent result for an already-confirmed duplicate request", async () => {
    setupFrom({
      order: makeOrder({
        order_status: "shipped",
        fulfillment_status: "shipped",
        local_fulfilled_at: "2026-12-23T20:00:00Z",
        marketplace_fulfillment_status: "confirmed",
        marketplace_fulfilled_at: "2026-12-23T20:00:05Z",
      }),
    });
    mocks.rpc.mockResolvedValue({
      data: {
        ok: true,
        duplicate: true,
        status: "confirmed",
        fulfillment: { id: "ful-1", status: "confirmed" },
        order: makeOrder({
          order_status: "shipped",
          marketplace_fulfillment_status: "confirmed",
          marketplace_fulfilled_at: "2026-12-23T20:00:05Z",
        }),
      },
      error: null,
    });

    const res = await POST(jsonRequest(), {
      params: Promise.resolve({ orderId: ORDER_ID }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      duplicate: true,
      localStatus: "shipped",
      marketplaceStatus: "confirmed",
      marketplaceConfirmed: true,
    });
    expect(rpcCallOrder()).toEqual(["claim_order_fulfillment"]);
    expect(mocks.submitEbay).not.toHaveBeenCalled();
  });

  it("does not mark the order shipped when the marketplace call fails, then recovers on retry", async () => {
    setupFrom();
    mocks.ebayToken.mockResolvedValue({ ok: true, accessToken: "ebay-token" });
    let claimCount = 0;
    mocks.rpc.mockImplementation(async (fn: string, args?: Record<string, unknown>) => {
      if (fn === "claim_order_fulfillment") {
        claimCount += 1;
        return {
          data: {
            ok: true,
            duplicate: false,
            retry: claimCount > 1,
            status: "pending",
            fulfillment: { id: "ful-1", status: "pending", attempts: claimCount },
            order: makeOrder({ marketplace_fulfillment_status: "pending" }),
          },
          error: null,
        };
      }
      if (fn === "transition_order_status_atomic") {
        return {
          data: {
            changed: false,
            order: makeOrder({
              order_status: "shipped",
              fulfillment_status: "shipped",
              stock_deducted: true,
              local_fulfilled_at: "2026-12-23T20:00:00Z",
            }),
          },
          error: null,
        };
      }
      if (fn === "complete_order_fulfillment") {
        const failed = args?.p_outcome === "failed";
        return {
          data: {
            ok: true,
            status: failed ? "failed" : "confirmed",
            fulfillment: { id: "ful-1", status: failed ? "failed" : "confirmed" },
            order: makeOrder({
              order_status: "shipped",
              marketplace_fulfillment_status: failed ? "failed" : "confirmed",
              fulfillment_error: failed ? "eBay temporary failure" : null,
            }),
          },
          error: null,
        };
      }
      return { data: null, error: { message: `unexpected RPC ${fn}` } };
    });

    mocks.submitEbay.mockResolvedValueOnce({
      ok: false,
      error: "eBay temporary failure",
      retryable: true,
    });
    const first = await POST(jsonRequest(), {
      params: Promise.resolve({ orderId: ORDER_ID }),
    });
    const firstBody = await first.json();
    expect(first.status).toBe(502);
    expect(firstBody).toMatchObject({
      ok: false,
      localStatus: "awaiting_fulfillment",
      marketplaceStatus: "failed",
      marketplaceConfirmed: false,
      retryable: true,
      error: "eBay temporary failure",
    });
    expect(rpcCallOrder()).toEqual([
      "claim_order_fulfillment",
      "complete_order_fulfillment",
    ]);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "complete_order_fulfillment",
      expect.objectContaining({ p_outcome: "failed", p_error: "eBay temporary failure" })
    );

    mocks.submitEbay.mockResolvedValueOnce({
      ok: true,
      providerFulfillmentId: "FUL-2",
    });
    const second = await POST(jsonRequest(), {
      params: Promise.resolve({ orderId: ORDER_ID }),
    });
    const secondBody = await second.json();
    expect(second.status).toBe(200);
    expect(secondBody).toMatchObject({
      ok: true,
      localStatus: "shipped",
      marketplaceStatus: "confirmed",
      marketplaceConfirmed: true,
    });
    expect(mocks.submitEbay).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "claim_order_fulfillment",
      expect.objectContaining({ p_request_key: "fulfill-request-key-1" })
    );
  });

  it("rejects fulfillment when no connected marketplace account exists", async () => {
    setupFrom({ connection: null });
    const res = await POST(jsonRequest(), {
      params: Promise.resolve({ orderId: ORDER_ID }),
    });
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body.localStatus).toBe("awaiting_fulfillment");
    expect(body.marketplaceStatus).toBe("not_submitted");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects canceled orders and missing request keys", async () => {
    setupFrom({ order: makeOrder({ order_status: "canceled" }) });
    const canceled = await POST(jsonRequest(), {
      params: Promise.resolve({ orderId: ORDER_ID }),
    });
    expect(canceled.status).toBe(409);
    expect(mocks.rpc).not.toHaveBeenCalled();

    setupFrom();
    const invalid = await POST(
      jsonRequest({ carrier: "USPS", tracking_number: "TRACK-1" }),
      { params: Promise.resolve({ orderId: ORDER_ID }) }
    );
    expect(invalid.status).toBe(400);
  });

  it("rejects users without operational write permission", async () => {
    setupFrom();
    mocks.tenant.activeRole = "viewer" as never;
    const res = await POST(jsonRequest(), {
      params: Promise.resolve({ orderId: ORDER_ID }),
    });
    expect(res.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("returns 503 when service-role credentials are unavailable for fulfillment RPCs", async () => {
    setupFrom();
    const adminModule = await import("@/lib/supabase/admin");
    vi.mocked(adminModule.createSupabaseAdminClient).mockReturnValueOnce(null);
    const res = await POST(jsonRequest(), {
      params: Promise.resolve({ orderId: ORDER_ID }),
    });
    expect(res.status).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
