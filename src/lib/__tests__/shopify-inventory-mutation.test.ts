import { describe, expect, it } from "vitest";
import { setShopifyInventoryQuantity } from "@/lib/marketplaces/shopify-api";

type GraphqlCall = { query: string; variables: Record<string, unknown> };

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function stateResponse(params: {
  tracked?: boolean;
  level?: { quantity: number | null } | null;
  available?: number;
}) {
  const nodes = params.level
    ? [
        {
          id: "gid://shopify/InventoryLevel/1",
          location: { id: "gid://shopify/Location/1" },
          quantities: [
            { name: "available", quantity: params.level.quantity },
          ],
        },
      ]
    : [];
  return jsonResponse({
    data: {
      inventoryItem: {
        id: "gid://shopify/InventoryItem/1",
        tracked: params.tracked ?? true,
        inventoryLevels: { nodes },
      },
    },
  });
}

function makeFetch(
  handler: (call: GraphqlCall, index: number) => Response | Promise<Response>
) {
  const calls: GraphqlCall[] = [];
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as GraphqlCall;
    calls.push(body);
    return handler(body, calls.length - 1);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function expectNoDeprecatedInventoryFields(call: GraphqlCall) {
  const input = call.variables.input as Record<string, unknown> | undefined;
  const quantities = Array.isArray(input?.quantities)
    ? (input.quantities as Array<Record<string, unknown>>)
    : [];
  expect(call.query).not.toContain("ignoreCompareQuantity");
  expect(call.query).not.toContain("compareQuantity");
  expect(input).not.toHaveProperty("ignoreCompareQuantity");
  expect(input).not.toHaveProperty("compareQuantity");
  for (const item of quantities) {
    expect(item).not.toHaveProperty("ignoreCompareQuantity");
    expect(item).not.toHaveProperty("compareQuantity");
    expect(Object.prototype.hasOwnProperty.call(item, "changeFromQuantity")).toBe(
      true
    );
  }
}

describe("Shopify inventorySetQuantities 2026-10 contract", () => {
  it("reads the current quantity and sends changeFromQuantity with an idempotency key", async () => {
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("InventoryItemState")) {
        return stateResponse({ level: { quantity: 5 } });
      }
      return jsonResponse({
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: { createdAt: "2026-12-23T00:00:00Z", reason: "correction" },
            userErrors: [],
          },
        },
      });
    });

    const res = await setShopifyInventoryQuantity(
      "test.myshopify.com",
      "token",
      "gid://shopify/InventoryItem/1",
      "gid://shopify/Location/1",
      4,
      fetchImpl
    );

    expect(res.ok).toBe(true);
    expect(res.data?.updated).toBe(true);
    expect(res.data?.previousQuantity).toBe(5);
    expect(calls).toHaveLength(2);
    const setCall = calls[1];
    expect(setCall.query).toContain("@idempotent(key: $idempotencyKey)");
    expectNoDeprecatedInventoryFields(setCall);
    const quantities = (
      setCall.variables.input as { quantities: Array<Record<string, unknown>> }
    ).quantities;
    expect(quantities[0]).toEqual({
      inventoryItemId: "gid://shopify/InventoryItem/1",
      locationId: "gid://shopify/Location/1",
      quantity: 4,
      changeFromQuantity: 5,
    });
    expect(typeof setCall.variables.idempotencyKey).toBe("string");
    expect(String(setCall.variables.idempotencyKey).length).toBeGreaterThan(8);
  });

  it("skips the mutation when Shopify already has the target quantity", async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      stateResponse({ level: { quantity: 4 } })
    );

    const res = await setShopifyInventoryQuantity(
      "test.myshopify.com",
      "token",
      "gid://shopify/InventoryItem/1",
      "gid://shopify/Location/1",
      4,
      fetchImpl
    );

    expect(res.ok).toBe(true);
    expect(res.data?.updated).toBe(false);
    expect(res.data?.skipped).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("returns a conflict instead of overwriting when changeFromQuantity is stale", async () => {
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("InventoryItemState")) {
        // First read sees 5; the re-read after the stale error sees 3.
        const stateCalls = calls.filter((c) => c.query.includes("InventoryItemState")).length;
        return stateResponse({ level: { quantity: stateCalls === 1 ? 5 : 3 } });
      }
      return jsonResponse({
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: null,
            userErrors: [
              {
                field: ["input", "quantities", "0", "changeFromQuantity"],
                message: "The changeFromQuantity value does not match the persisted value.",
                code: "CHANGE_FROM_QUANTITY_STALE",
              },
            ],
          },
        },
      });
    });

    const res = await setShopifyInventoryQuantity(
      "test.myshopify.com",
      "token",
      "gid://shopify/InventoryItem/1",
      "gid://shopify/Location/1",
      4,
      fetchImpl
    );

    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe("SHOPIFY_INVENTORY_CONFLICT");
    expect(res.error?.retryable).toBe(false);
    expect(res.error?.details?.observedQuantity).toBe(3);
    expect(res.error?.details?.targetQuantity).toBe(4);
    // One state read, one set attempt, one re-read. No blind overwrite retry.
    expect(calls.filter((c) => c.query.includes("SetCardInventory"))).toHaveLength(1);
    expect(calls).toHaveLength(3);
  });

  it("treats a stale error as success when the re-read already equals the target", async () => {
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("InventoryItemState")) {
        const stateCalls = calls.filter((c) => c.query.includes("InventoryItemState")).length;
        return stateResponse({ level: { quantity: stateCalls === 1 ? 5 : 4 } });
      }
      return jsonResponse({
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: null,
            userErrors: [
              { message: "stale", code: "CHANGE_FROM_QUANTITY_STALE" },
            ],
          },
        },
      });
    });

    const res = await setShopifyInventoryQuantity(
      "test.myshopify.com",
      "token",
      "gid://shopify/InventoryItem/1",
      "gid://shopify/Location/1",
      4,
      fetchImpl
    );

    expect(res.ok).toBe(true);
    expect(res.data?.skipped).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it("refuses to overwrite an unexpected external change against the baseline", async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      stateResponse({ level: { quantity: 3 } })
    );

    const res = await setShopifyInventoryQuantity(
      "test.myshopify.com",
      "token",
      "gid://shopify/InventoryItem/1",
      "gid://shopify/Location/1",
      4,
      fetchImpl,
      { expectedQuantity: 5 }
    );

    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe("SHOPIFY_INVENTORY_CONFLICT");
    expect(res.error?.details?.baselineQuantity).toBe(5);
    expect(res.error?.details?.observedQuantity).toBe(3);
    expect(calls).toHaveLength(1);
  });

  it("activates a missing location with an idempotent key and no available override", async () => {
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("InventoryItemState")) {
        const stateCalls = calls.filter((c) => c.query.includes("InventoryItemState")).length;
        return stateResponse({ level: stateCalls === 1 ? null : { quantity: 0 } });
      }
      if (call.query.includes("ActivateInventoryAtLocation")) {
        return jsonResponse({
          data: {
            inventoryActivate: {
              inventoryLevel: { id: "gid://shopify/InventoryLevel/1" },
              userErrors: [],
            },
          },
        });
      }
      return jsonResponse({
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: { createdAt: "2026-12-23T00:00:00Z", reason: "correction" },
            userErrors: [],
          },
        },
      });
    });

    const res = await setShopifyInventoryQuantity(
      "test.myshopify.com",
      "token",
      "gid://shopify/InventoryItem/1",
      "gid://shopify/Location/1",
      3,
      fetchImpl
    );

    expect(res.ok).toBe(true);
    expect(res.data?.updated).toBe(true);
    const activateCall = calls.find((c) => c.query.includes("ActivateInventoryAtLocation"));
    expect(activateCall).toBeTruthy();
    expect(activateCall!.query).toContain("@idempotent(key: $idempotencyKey)");
    expect(activateCall!.variables.available).toBeUndefined();
    expect(activateCall!.variables.onHand).toBeUndefined();
    expect(String(activateCall!.variables.idempotencyKey)).toContain(":activate");
    const setCall = calls.find((c) => c.query.includes("SetCardInventory"));
    expect(setCall).toBeTruthy();
    expectNoDeprecatedInventoryFields(setCall!);
    expect(setCall!.variables.idempotencyKey).not.toBe(activateCall!.variables.idempotencyKey);
    const quantities = (
      setCall!.variables.input as { quantities: Array<Record<string, unknown>> }
    ).quantities;
    expect(quantities[0].changeFromQuantity).toBe(0);
  });

  it("enables tracking only when Shopify reports it is off", async () => {
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("InventoryItemState")) {
        return stateResponse({ tracked: false, level: { quantity: 2 } });
      }
      if (call.query.includes("EnableInventoryTracking")) {
        return jsonResponse({
          data: {
            inventoryItemUpdate: {
              inventoryItem: { id: "gid://shopify/InventoryItem/1", tracked: true },
              userErrors: [],
            },
          },
        });
      }
      return jsonResponse({
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: { createdAt: "2026-12-23T00:00:00Z", reason: "correction" },
            userErrors: [],
          },
        },
      });
    });

    const res = await setShopifyInventoryQuantity(
      "test.myshopify.com",
      "token",
      "gid://shopify/InventoryItem/1",
      "gid://shopify/Location/1",
      2,
      fetchImpl
    );

    expect(res.ok).toBe(true);
    expect(res.data?.skipped).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0].query).toContain("InventoryItemState");
    expect(calls[1].query).toContain("EnableInventoryTracking");
  });

  it("reuses the same idempotency key when a network retry repeats the mutation", async () => {
    let setAttempts = 0;
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("InventoryItemState")) {
        return stateResponse({ level: { quantity: 5 } });
      }
      setAttempts += 1;
      if (setAttempts === 1) throw new Error("socket hang up");
      return jsonResponse({
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: { createdAt: "2026-12-23T00:00:00Z", reason: "correction" },
            userErrors: [],
          },
        },
      });
    });

    const res = await setShopifyInventoryQuantity(
      "test.myshopify.com",
      "token",
      "gid://shopify/InventoryItem/1",
      "gid://shopify/Location/1",
      2,
      fetchImpl
    );

    expect(res.ok).toBe(true);
    const setCalls = calls.filter((c) => c.query.includes("SetCardInventory"));
    expect(setCalls).toHaveLength(2);
    expect(setCalls[0].variables.idempotencyKey).toBe(setCalls[1].variables.idempotencyKey);
  });

  it("verifies the remote quantity after a successful mutation when requested", async () => {
    let stateReads = 0;
    const { fetchImpl, calls } = makeFetch((call) => {
      if (call.query.includes("InventoryItemState")) {
        stateReads += 1;
        return stateResponse({ level: { quantity: stateReads === 1 ? 5 : 4 } });
      }
      return jsonResponse({
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: { createdAt: "2026-12-23T00:00:00Z", reason: "correction" },
            userErrors: [],
          },
        },
      });
    });

    const res = await setShopifyInventoryQuantity(
      "test.myshopify.com",
      "token",
      "gid://shopify/InventoryItem/1",
      "gid://shopify/Location/1",
      4,
      fetchImpl,
      { verifyQuantity: true }
    );

    expect(res.ok).toBe(true);
    expect(res.data?.quantity).toBe(4);
    expect(calls).toHaveLength(3);
    expect(calls[2].query).toContain("InventoryItemState");
  });

  it("fails without reporting success when Shopify does not confirm the requested quantity", async () => {
    let stateReads = 0;
    const { fetchImpl } = makeFetch((call) => {
      if (call.query.includes("InventoryItemState")) {
        stateReads += 1;
        return stateResponse({ level: { quantity: stateReads === 1 ? 5 : 2 } });
      }
      return jsonResponse({
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: { createdAt: "2026-12-23T00:00:00Z", reason: "correction" },
            userErrors: [],
          },
        },
      });
    });

    const res = await setShopifyInventoryQuantity(
      "test.myshopify.com",
      "token",
      "gid://shopify/InventoryItem/1",
      "gid://shopify/Location/1",
      4,
      fetchImpl,
      { verifyQuantity: true }
    );

    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe("SHOPIFY_INVENTORY_VERIFY_ERROR");
    expect(res.error?.message).toContain("did not save the local quantity");
  });
});
