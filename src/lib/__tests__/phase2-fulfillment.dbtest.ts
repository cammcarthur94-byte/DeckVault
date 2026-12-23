import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  startPglitePostgres,
  type PglitePostgresHarness,
} from "./helpers/pglite-postgres";

let harness: PglitePostgresHarness;

beforeAll(async () => {
  harness = await startPglitePostgres();
});

afterAll(async () => {
  await harness?.close();
});

async function createUser(prefix = "fulfill"): Promise<string> {
  const id = randomUUID();
  await harness.query("insert into auth.users (id, email) values ($1::uuid, $2)", [
    id,
    `${prefix}-${id.slice(0, 8)}@phase2.test`,
  ]);
  return id;
}

async function createBusiness(ownerId: string): Promise<string> {
  const id = randomUUID();
  await harness.query(
    "insert into public.businesses (id, name, slug, created_by) values ($1::uuid, $2, $3, $4::uuid)",
    [id, `Fulfill ${id.slice(0, 6)}`, `fulfill-${id}`, ownerId]
  );
  await harness.query(
    "insert into public.business_members (business_id, user_id, role) values ($1::uuid, $2::uuid, 'owner')",
    [id, ownerId]
  );
  return id;
}

async function createInventoryItem(params: {
  businessId: string;
  sku: string;
  quantity: number;
  reserved?: number;
}): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.inventory_items
      (id, business_id, sku, card_name, game_slug, quantity, reserved_quantity, currency, listing_status)
     values ($1::uuid, $2::uuid, $3, 'Pikachu', 'pokemon', $4, $5, 'USD', 'unlisted')`,
    [id, params.businessId, params.sku, params.quantity, params.reserved ?? 0]
  );
  return id;
}

async function createOrder(params: {
  businessId: string;
  externalOrderId: string;
  marketplace?: string;
  status?: string;
  stockDeducted?: boolean;
  rawPayload?: unknown;
}): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.orders
      (id, business_id, marketplace, external_order_id, order_date, total_value,
       order_status, fulfillment_status, stock_deducted, raw_payload)
     values ($1::uuid, $2::uuid, $3, $4, now(), 20, $5,
             case when $5 = 'shipped' then 'shipped' else 'unfulfilled' end,
             $6, $7::jsonb)`,
    [
      id,
      params.businessId,
      params.marketplace ?? "ebay",
      params.externalOrderId,
      params.status ?? "awaiting_fulfillment",
      params.stockDeducted ?? false,
      params.rawPayload ? JSON.stringify(params.rawPayload) : null,
    ]
  );
  return id;
}

async function addOrderItem(
  businessId: string,
  orderId: string,
  itemId: string,
  quantity: number
): Promise<void> {
  await harness.query(
    `insert into public.order_items
      (business_id, order_id, inventory_item_id, sku, card_name, quantity, unit_price)
     values ($1::uuid, $2::uuid, $3::uuid, 'SKU', 'Pikachu', $4, 10)`,
    [businessId, orderId, itemId, quantity]
  );
}

function withOwner<T>(
  userId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  return harness.withAuth({ role: "authenticated", userId }, fn);
}

// Fulfillment RPCs are service-role only. Server callers pass the verified
// acting user ID, which the RPC validates against tenant membership and role.
function withService<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  return harness.withAuth({ role: "service_role" }, fn);
}

describe("Phase 2 local vs marketplace fulfillment schema", () => {
  it("marks local shipping and avoids a second stock deduction after inbound sync", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createInventoryItem({
      businessId,
      sku: "FUL-SHIP",
      quantity: 5,
      reserved: 2,
    });
    const orderId = await createOrder({
      businessId,
      externalOrderId: "LOCAL-SHIP-1",
    });
    await addOrderItem(businessId, orderId, itemId, 2);

    const shipped = await withOwner(owner, (client) =>
      client.query<{ result: Record<string, unknown> }>(
        "select public.transition_order_status_atomic($1::uuid, $2::uuid, 'shipped', null) as result",
        [businessId, orderId]
      )
    );
    expect(shipped.rows[0].result.changed).toBe(true);

    const order = await harness.query<{
      order_status: string;
      stock_deducted: boolean;
      local_fulfilled_at: string | null;
      marketplace_fulfillment_status: string;
    }>(
      `select order_status, stock_deducted, local_fulfilled_at, marketplace_fulfillment_status
       from public.orders where id = $1::uuid`,
      [orderId]
    );
    expect(order.rows[0].order_status).toBe("shipped");
    expect(order.rows[0].stock_deducted).toBe(true);
    expect(order.rows[0].local_fulfilled_at).toBeTruthy();
    expect(order.rows[0].marketplace_fulfillment_status).toBe("not_submitted");

    const inv = await harness.query<{
      quantity: number;
      reserved_quantity: number;
    }>(
      "select quantity, reserved_quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(inv.rows[0]).toEqual({ quantity: 3, reserved_quantity: 0 });
    const movements = await harness.query<{ quantity_delta: number }>(
      "select quantity_delta from public.inventory_movements where reference_id = $1::uuid and movement_type = 'order_fulfill'",
      [orderId]
    );
    expect(movements.rows).toEqual([{ quantity_delta: -2 }]);

    // Simulate an order whose stock was already deducted by inbound marketplace
    // sale sync. Local shipping must release reservation without deducting again.
    const syncedItem = await createInventoryItem({
      businessId,
      sku: "FUL-SYNCED",
      quantity: 5,
      reserved: 2,
    });
    const syncedOrder = await createOrder({
      businessId,
      externalOrderId: "SYNC-SHIP-1",
      stockDeducted: true,
    });
    await addOrderItem(businessId, syncedOrder, syncedItem, 2);
    const syncedShip = await withOwner(owner, (client) =>
      client.query<{ result: Record<string, unknown> }>(
        "select public.transition_order_status_atomic($1::uuid, $2::uuid, 'shipped', null) as result",
        [businessId, syncedOrder]
      )
    );
    expect(syncedShip.rows[0].result.changed).toBe(true);

    const syncedInv = await harness.query<{
      quantity: number;
      reserved_quantity: number;
    }>(
      "select quantity, reserved_quantity from public.inventory_items where id = $1::uuid",
      [syncedItem]
    );
    expect(syncedInv.rows[0]).toEqual({ quantity: 5, reserved_quantity: 0 });
    expect(
      (
        await harness.query(
          "select id from public.inventory_movements where reference_id = $1::uuid and movement_type = 'order_fulfill'",
          [syncedOrder]
        )
      ).rows
    ).toHaveLength(0);
  });

  it("claims idempotently, records failures, retries, confirms, and blocks duplicate fulfillment", async () => {
    const owner = await createUser();
    const outsider = await createUser();
    const businessId = await createBusiness(owner);
    const orderId = await createOrder({
      businessId,
      externalOrderId: "EBAY-FUL-1",
    });

    const claim = (key: string, userId: string) =>
      withService((client) =>
        client.query<{ result: Record<string, unknown> }>(
          `select public.claim_order_fulfillment(
             $1::uuid, $2::uuid, $3, 'USPS', 'TRACK-1', 'https://track.example.com/1', $4::uuid
           ) as result`,
          [businessId, orderId, key, userId]
        )
      );

    const first = await claim("fulfill-key-0001", owner);
    expect(first.rows[0].result).toMatchObject({
      ok: true,
      duplicate: false,
      status: "pending",
    });
    expect(
      (first.rows[0].result.fulfillment as { attempts: number }).attempts
    ).toBe(1);

    const pendingOrder = await harness.query<{
      marketplace_fulfillment_status: string;
      tracking_carrier: string;
      tracking_number: string;
      tracking_url: string;
    }>(
      `select marketplace_fulfillment_status, tracking_carrier, tracking_number, tracking_url
       from public.orders where id = $1::uuid`,
      [orderId]
    );
    expect(pendingOrder.rows[0]).toEqual({
      marketplace_fulfillment_status: "pending",
      tracking_carrier: "USPS",
      tracking_number: "TRACK-1",
      tracking_url: "https://track.example.com/1",
    });

    const inProgress = await claim("fulfill-key-0001", owner);
    expect(inProgress.rows[0].result).toMatchObject({
      ok: false,
      code: "in_progress",
    });

    const failed = await withService((client) =>
      client.query<{ result: Record<string, unknown> }>(
        `select public.complete_order_fulfillment(
           $1::uuid, $2::uuid, 'fulfill-key-0001', 'failed', null, 'Marketplace timed out', $3::uuid
         ) as result`,
        [businessId, orderId, owner]
      )
    );
    expect(failed.rows[0].result).toMatchObject({ ok: true, status: "failed" });
    expect(
      (
        await harness.query<{ marketplace_fulfillment_status: string }>(
          "select marketplace_fulfillment_status from public.orders where id = $1::uuid",
          [orderId]
        )
      ).rows[0].marketplace_fulfillment_status
    ).toBe("failed");

    // Retrying the same request key is allowed and increments attempts.
    const retry = await claim("fulfill-key-0001", owner);
    expect(retry.rows[0].result).toMatchObject({
      ok: true,
      duplicate: false,
      retry: true,
      status: "pending",
    });
    expect(
      (retry.rows[0].result.fulfillment as { attempts: number }).attempts
    ).toBe(2);

    const confirmed = await withService((client) =>
      client.query<{ result: Record<string, unknown> }>(
        `select public.complete_order_fulfillment(
           $1::uuid, $2::uuid, 'fulfill-key-0001', 'confirmed', 'PROVIDER-FUL-1', null, $3::uuid
         ) as result`,
        [businessId, orderId, owner]
      )
    );
    expect(confirmed.rows[0].result).toMatchObject({
      ok: true,
      status: "confirmed",
    });
    const confirmedOrder = await harness.query<{
      marketplace_fulfillment_status: string;
      marketplace_fulfilled_at: string | null;
      marketplace_fulfillment_id: string | null;
      fulfillment_error: string | null;
      tracking_carrier: string;
      tracking_number: string;
    }>(
      `select marketplace_fulfillment_status, marketplace_fulfilled_at,
              marketplace_fulfillment_id, fulfillment_error, tracking_carrier, tracking_number
       from public.orders where id = $1::uuid`,
      [orderId]
    );
    expect(confirmedOrder.rows[0]).toMatchObject({
      marketplace_fulfillment_status: "confirmed",
      marketplace_fulfillment_id: "PROVIDER-FUL-1",
      fulfillment_error: null,
      tracking_carrier: "USPS",
      tracking_number: "TRACK-1",
    });
    expect(confirmedOrder.rows[0].marketplace_fulfilled_at).toBeTruthy();

    // Same key is idempotent; a new key cannot confirm a second fulfillment.
    const duplicate = await claim("fulfill-key-0001", owner);
    expect(duplicate.rows[0].result).toMatchObject({
      ok: true,
      duplicate: true,
      status: "confirmed",
    });
    const secondKey = await claim("fulfill-key-0002", owner);
    expect(secondKey.rows[0].result).toMatchObject({
      ok: false,
      code: "already_fulfilled",
    });

    // Direct client writes to the fulfillment table are rejected.
    await expect(
      withOwner(owner, (client) =>
        client.query(
          "update public.order_fulfillments set status = 'failed' where order_id = $1::uuid",
          [orderId]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      withOwner(owner, (client) =>
        client.query(
          `insert into public.order_fulfillments
            (business_id, order_id, request_key, provider)
           values ($1::uuid, $2::uuid, 'direct-key-0001', 'ebay')`,
          [businessId, orderId]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    // Tenant reads work; outsiders see nothing and cannot claim.
    const ownerRows = await withOwner(owner, (client) =>
      client.query("select id from public.order_fulfillments where business_id = $1::uuid", [
        businessId,
      ])
    );
    expect(ownerRows.rows).toHaveLength(1);
    const outsiderRows = await withOwner(outsider, (client) =>
      client.query("select id from public.order_fulfillments where business_id = $1::uuid", [
        businessId,
      ])
    );
    expect(outsiderRows.rows).toHaveLength(0);
    await expect(claim("fulfill-key-0003", outsider)).rejects.toMatchObject({
      code: "42501",
    });
  });

  it("allows a stale pending fulfillment request to recover after a crash", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const orderId = await createOrder({
      businessId,
      externalOrderId: "EBAY-STALE-1",
    });
    const claim = () =>
      withService((client) =>
        client.query<{ result: Record<string, unknown> }>(
          `select public.claim_order_fulfillment(
             $1::uuid, $2::uuid, 'stale-key-0001', 'USPS', 'TRACK-STALE', null, $3::uuid
           ) as result`,
          [businessId, orderId, owner]
        )
      );

    const first = await claim();
    expect(first.rows[0].result.ok).toBe(true);
    const fresh = await claim();
    expect(fresh.rows[0].result).toMatchObject({
      ok: false,
      code: "in_progress",
    });

    await harness.query(
      "alter table public.order_fulfillments disable trigger set_updated_at"
    );
    await harness.query(
      "update public.order_fulfillments set updated_at = now() - interval '10 minutes' where order_id = $1::uuid",
      [orderId]
    );
    await harness.query(
      "alter table public.order_fulfillments enable trigger set_updated_at"
    );
    const recovered = await claim();
    expect(recovered.rows[0].result).toMatchObject({
      ok: true,
      retry: true,
      status: "pending",
    });
    expect(
      (recovered.rows[0].result.fulfillment as { attempts: number }).attempts
    ).toBe(2);
  });

  it("records unsupported marketplaces as local-only without remote confirmation", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const orderId = await createOrder({
      businessId,
      externalOrderId: "SQ-FUL-1",
      marketplace: "square",
    });

    const claimed = await withService((client) =>
      client.query<{ result: Record<string, unknown> }>(
        `select public.claim_order_fulfillment(
           $1::uuid, $2::uuid, 'square-key-0001', 'FedEx', 'TRACK-SQ', null, $3::uuid
         ) as result`,
        [businessId, orderId, owner]
      )
    );
    expect(claimed.rows[0].result.ok).toBe(true);

    const completed = await withService((client) =>
      client.query<{ result: Record<string, unknown> }>(
        `select public.complete_order_fulfillment(
           $1::uuid, $2::uuid, 'square-key-0001', 'unsupported', null,
           'Automatic marketplace fulfillment is not supported for square.', $3::uuid
         ) as result`,
        [businessId, orderId, owner]
      )
    );
    expect(completed.rows[0].result).toMatchObject({
      ok: true,
      status: "unsupported",
    });

    const order = await harness.query<{
      marketplace_fulfillment_status: string;
      marketplace_fulfilled_at: string | null;
      tracking_carrier: string;
      tracking_number: string;
      fulfillment_error: string;
    }>(
      `select marketplace_fulfillment_status, marketplace_fulfilled_at,
              tracking_carrier, tracking_number, fulfillment_error
       from public.orders where id = $1::uuid`,
      [orderId]
    );
    expect(order.rows[0]).toMatchObject({
      marketplace_fulfillment_status: "unsupported",
      marketplace_fulfilled_at: null,
      tracking_carrier: "FedEx",
      tracking_number: "TRACK-SQ",
    });
    expect(order.rows[0].fulfillment_error).toContain("not supported");
    const row = await harness.query<{
      status: string;
      provider_fulfillment_id: string | null;
    }>(
      "select status, provider_fulfillment_id from public.order_fulfillments where order_id = $1::uuid",
      [orderId]
    );
    expect(row.rows[0]).toEqual({ status: "failed", provider_fulfillment_id: null });
  });
});
