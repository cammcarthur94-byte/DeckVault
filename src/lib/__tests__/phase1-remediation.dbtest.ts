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

async function createUser(emailPrefix = "phase1"): Promise<string> {
  const id = randomUUID();
  await harness.query("insert into auth.users (id, email) values ($1::uuid, $2)", [
    id,
    `${emailPrefix}-${id.slice(0, 8)}@phase1.test`,
  ]);
  return id;
}

async function createBusiness(ownerId: string): Promise<string> {
  const id = randomUUID();
  await harness.query(
    "insert into public.businesses (id, name, slug, created_by) values ($1::uuid, $2, $3, $4::uuid)",
    [id, `Phase1 ${id.slice(0, 6)}`, `phase1-${id}`, ownerId]
  );
  await harness.query(
    "insert into public.business_members (business_id, user_id, role) values ($1::uuid, $2::uuid, 'owner')",
    [id, ownerId]
  );
  return id;
}

async function addMember(
  businessId: string,
  userId: string,
  role: "admin" | "staff" | "viewer"
): Promise<void> {
  await harness.query(
    "insert into public.business_members (business_id, user_id, role) values ($1::uuid, $2::uuid, $3)",
    [businessId, userId, role]
  );
}

async function createInventoryItem(params: {
  businessId: string;
  sku: string;
  quantity?: number;
  reserved?: number;
  cardName?: string;
}): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.inventory_items
      (id, business_id, sku, card_name, game_slug, quantity, reserved_quantity, currency, listing_status)
     values ($1::uuid, $2::uuid, $3, $4, 'pokemon', $5, $6, 'USD', 'unlisted')`,
    [
      id,
      params.businessId,
      params.sku,
      params.cardName ?? "Pikachu",
      params.quantity ?? 0,
      params.reserved ?? 0,
    ]
  );
  return id;
}

async function createOrderItem(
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

async function createOrderRow(
  businessId: string,
  externalOrderId: string
): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.orders
      (id, business_id, marketplace, external_order_id, order_date, total_value, order_status, fulfillment_status)
     values ($1::uuid, $2::uuid, 'ebay', $3, now(), 10, 'awaiting_fulfillment', 'unfulfilled')`,
    [id, businessId, externalOrderId]
  );
  return id;
}

async function createConnection(businessId: string): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.marketplace_connections (id, business_id, provider, region, status)
     values ($1::uuid, $2::uuid, 'ebay', $3, 'connected')`,
    [id, businessId, `region-${id.slice(0, 8)}`]
  );
  return id;
}

async function createListing(params: {
  businessId: string;
  connectionId: string;
  itemId: string;
  status: "draft" | "publishing" | "active" | "ended" | "error";
}): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.marketplace_listings
      (id, business_id, connection_id, inventory_item_id, sku, title, listing_price, quantity, status)
     values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, 'Test listing', 10, 0, $6)`,
    [
      id,
      params.businessId,
      params.connectionId,
      params.itemId,
      `LIST-${id.slice(0, 8)}`,
      params.status,
    ]
  );
  return id;
}

function orderCall(
  businessId: string,
  externalOrderId: string,
  items: Array<{ inventory_item_id: string; quantity: number; unit_price: number }>,
  actorId: string,
  marketplace = "ebay"
) {
  return harness.withAuth({ role: "service_role" }, (client) =>
    client.query<{ result: Record<string, unknown> }>(
      `select public.create_manual_order_atomic(
         $1::uuid, $2, $3, null, 'USD', $4::jsonb, $5::uuid
       ) as result`,
      [businessId, marketplace, externalOrderId, JSON.stringify(items), actorId]
    )
  );
}

function transitionCall(
  businessId: string,
  orderId: string,
  nextStatus: string,
  actorId: string
) {
  return harness.withAuth({ role: "service_role" }, (client) =>
    client.query<{ result: Record<string, unknown> }>(
      `select public.transition_order_status_atomic(
         $1::uuid, $2::uuid, $3, $4::uuid
       ) as result`,
      [businessId, orderId, nextStatus, actorId]
    )
  );
}

function withOwner<T>(
  userId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  return harness.withAuth({ role: "authenticated", userId }, fn);
}

describe("Phase 1 direct client write lockdown", () => {
  it("rejects direct writes to restricted tables while preserving tenant reads and server writes", async () => {
    const owner = await createUser();
    const other = await createUser();
    const businessId = await createBusiness(owner);
    const connectionId = await createConnection(businessId);
    const itemId = await createInventoryItem({
      businessId,
      sku: "RLS-1",
      quantity: 3,
    });
    const listingId = await createListing({
      businessId,
      connectionId,
      itemId,
      status: "ended",
    });

    // Build a real order through the authorized RPC path.
    const created = await withOwner(owner, (client) =>
      client.query<{ result: Record<string, unknown> }>(
        `select public.create_manual_order_atomic(
           $1::uuid, 'ebay', 'RLS-ORDER-1', null, 'USD', $2::jsonb, null
         ) as result`,
        [
          businessId,
          JSON.stringify([
            { inventory_item_id: itemId, quantity: 1, unit_price: 12 },
          ]),
        ]
      )
    );
    expect(created.rows[0].result.error).toBeUndefined();
    const orderId = (created.rows[0].result.order as { id: string }).id;
    const pickListId = randomUUID();
    await harness.query(
      `insert into public.pick_lists (id, business_id, name) values ($1::uuid, $2::uuid, 'RLS batch')`,
      [pickListId, businessId]
    );

    const directWrites: Array<() => Promise<unknown>> = [
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            `insert into public.orders
              (business_id, marketplace, external_order_id, order_date, total_value)
             values ($1::uuid, 'ebay', 'DIRECT-INSERT', now(), 1)`,
            [businessId]
          )
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            "update public.orders set order_status = 'completed' where id = $1::uuid",
            [orderId]
          )
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("delete from public.orders where id = $1::uuid", [orderId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            `insert into public.pick_lists (business_id, name) values ($1::uuid, 'Direct')`,
            [businessId]
          )
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            "update public.pick_lists set status = 'completed' where id = $1::uuid",
            [pickListId]
          )
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("delete from public.pick_lists where id = $1::uuid", [
            pickListId,
          ])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            "insert into public.pick_batch_events (business_id) values ($1::uuid)",
            [businessId]
          )
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            "update public.inventory_items set quantity = 99 where id = $1::uuid",
            [itemId]
          )
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("delete from public.inventory_items where id = $1::uuid", [
            itemId,
          ])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            `insert into public.inventory_items
              (business_id, sku, card_name, game_slug, quantity, reserved_quantity, currency, listing_status)
             values ($1::uuid, 'DIRECT-ITEM', 'Pikachu', 'pokemon', 1, 0, 'USD', 'unlisted')`,
            [businessId]
          )
        ),
    ];

    for (const mutate of directWrites) {
      await expect(mutate()).rejects.toMatchObject({ code: "42501" });
    }

    // Reads remain tenant-scoped for valid members and hidden from outsiders.
    const ownRead = await withOwner(owner, async (client) => {
      const orders = await client.query(
        "select id from public.orders where business_id = $1::uuid",
        [businessId]
      );
      const items = await client.query(
        "select id from public.inventory_items where business_id = $1::uuid",
        [businessId]
      );
      const lists = await client.query(
        "select id from public.pick_lists where business_id = $1::uuid",
        [businessId]
      );
      return { orders: orders.rows.length, items: items.rows.length, lists: lists.rows.length };
    });
    expect(ownRead).toEqual({ orders: 1, items: 1, lists: 1 });

    const crossRead = await withOwner(other, async (client) => {
      const orders = await client.query(
        "select id from public.orders where business_id = $1::uuid",
        [businessId]
      );
      const items = await client.query(
        "select id from public.inventory_items where business_id = $1::uuid",
        [businessId]
      );
      return { orders: orders.rows.length, items: items.rows.length };
    });
    expect(crossRead).toEqual({ orders: 0, items: 0 });

    // Service role retains full access for server operations.
    const serviceUpdate = await harness.withAuth(
      { role: "service_role" },
      (client) =>
        client.query(
          "update public.inventory_items set listing_status = 'unlisted' where id = $1::uuid returning id",
          [itemId]
        )
    );
    expect(serviceUpdate.rows).toHaveLength(1);

    // Unchanged data is intact after rejected direct writes.
    const unchanged = await harness.query<{
      quantity: number;
      reserved_quantity: number;
    }>(
      "select quantity, reserved_quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(unchanged.rows[0]).toEqual({ quantity: 3, reserved_quantity: 1 });
    expect(
      (
        await harness.query("select id from public.orders where id = $1::uuid", [
          orderId,
        ])
      ).rows
    ).toHaveLength(1);
    expect(
      (
        await harness.query("select id from public.marketplace_listings where id = $1::uuid", [
          listingId,
        ])
      ).rows
    ).toHaveLength(1);
  });

  it("enforces role and tenant authorization on the new RPCs", async () => {
    const owner = await createUser();
    const staff = await createUser();
    const outsider = await createUser();
    const businessId = await createBusiness(owner);
    await addMember(businessId, staff, "staff");
    const itemId = await createInventoryItem({
      businessId,
      sku: "AUTH-1",
      quantity: 5,
    });

    // Staff may create an order.
    const staffOrder = await withOwner(staff, (client) =>
      client.query<{ result: Record<string, unknown> }>(
        `select public.create_manual_order_atomic(
           $1::uuid, 'ebay', 'STAFF-ORDER', null, 'USD', $2::jsonb, null
         ) as result`,
        [
          businessId,
          JSON.stringify([
            { inventory_item_id: itemId, quantity: 1, unit_price: 5 },
          ]),
        ]
      )
    );
    expect(staffOrder.rows[0].result.duplicate).toBe(false);

    // Staff cannot archive inventory (admin/owner only).
    await expect(
      withOwner(staff, (client) =>
        client.query(
          "select public.archive_inventory_item($1::uuid, $2::uuid, null) as result",
          [businessId, itemId]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    // Non-members cannot create orders, transition status, or archive.
    await expect(
      withOwner(outsider, (client) =>
        client.query(
          `select public.create_manual_order_atomic(
             $1::uuid, 'ebay', 'OUTSIDER-ORDER', null, 'USD', $2::jsonb, null
           )`,
          [
            businessId,
            JSON.stringify([
              { inventory_item_id: itemId, quantity: 1, unit_price: 5 },
            ]),
          ]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    const orderId = (staffOrder.rows[0].result.order as { id: string }).id;
    await expect(
      withOwner(outsider, (client) =>
        client.query(
          "select public.transition_order_status_atomic($1::uuid, $2::uuid, 'canceled', null)",
          [businessId, orderId]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    // Service-role server calls must name a valid actor in the tenant.
    await expect(
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query(
          `select public.create_manual_order_atomic(
             $1::uuid, 'ebay', 'SERVICE-BAD-ACTOR', null, 'USD', $2::jsonb, $3::uuid
           )`,
          [
            businessId,
            JSON.stringify([
              { inventory_item_id: itemId, quantity: 1, unit_price: 5 },
            ]),
            outsider,
          ]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    // Anonymous clients cannot execute the new privileged RPCs.
    await expect(
      harness.withAuth({ role: "anon", userId: null }, (client) =>
        client.query(
          "select public.archive_inventory_item($1::uuid, $2::uuid, null)",
          [businessId, itemId]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });
  });
});

describe("Phase 1 atomic manual orders", () => {
  it("handles duplicate lines, duplicate retries, and oversell rejection", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const itemA = await createInventoryItem({
      businessId,
      sku: "ATOM-A",
      quantity: 5,
    });
    const itemB = await createInventoryItem({
      businessId,
      sku: "ATOM-B",
      quantity: 2,
    });

    // Duplicate lines for the same item are aggregated: 3 + 3 > 5.
    const oversell = await orderCall(
      businessId,
      "ORDER-OVERSELL",
      [
        { inventory_item_id: itemA, quantity: 3, unit_price: 10 },
        { inventory_item_id: itemA, quantity: 3, unit_price: 10 },
      ],
      owner
    );
    expect(oversell.rows[0].result.error).toMatch(/^insufficient_stock:/);
    expect(
      (
        await harness.query("select id from public.orders where business_id = $1::uuid", [
          businessId,
        ])
      ).rows
    ).toHaveLength(0);
    expect(
      (
        await harness.query(
          "select reserved_quantity from public.inventory_items where id = $1::uuid",
          [itemA]
        )
      ).rows[0].reserved_quantity
    ).toBe(0);
    expect(
      (
        await harness.query(
          "select id from public.inventory_movements where business_id = $1::uuid",
          [businessId]
        )
      ).rows
    ).toHaveLength(0);

    // Successful order with duplicate lines: A x2, A x1, B x1.
    const created = await orderCall(
      businessId,
      "ORDER-OK",
      [
        { inventory_item_id: itemA, quantity: 2, unit_price: 10 },
        { inventory_item_id: itemA, quantity: 1, unit_price: 10 },
        { inventory_item_id: itemB, quantity: 1, unit_price: 5 },
      ],
      owner
    );
    const result = created.rows[0].result;
    expect(result.duplicate).toBe(false);
    const order = result.order as {
      id: string;
      total_value: string | number;
      order_status: string;
    };
    expect(Number(order.total_value)).toBe(35);
    expect(order.order_status).toBe("awaiting_fulfillment");
    expect(
      (
        await harness.query(
          "select quantity, unit_price from public.order_items where order_id = $1::uuid order by created_at, quantity desc",
          [order.id]
        )
      ).rows
    ).toHaveLength(3);
    expect(
      (
        await harness.query<{ id: string; reserved_quantity: number }>(
          "select id, reserved_quantity from public.inventory_items where business_id = $1::uuid order by sku",
          [businessId]
        )
      ).rows
    ).toEqual([
      { id: itemA, reserved_quantity: 3 },
      { id: itemB, reserved_quantity: 1 },
    ]);
    expect(
      (
        await harness.query(
          "select id from public.inventory_movements where business_id = $1::uuid and movement_type = 'order_reserve'",
          [businessId]
        )
      ).rows
    ).toHaveLength(2);

    // Direct RPC input is validated like the API schema.
    const tooManyLines = await orderCall(
      businessId,
      "ORDER-TOO-LARGE",
      Array.from({ length: 201 }, () => ({
        inventory_item_id: itemA,
        quantity: 1,
        unit_price: 1,
      })),
      owner
    );
    expect(tooManyLines.rows[0].result.error).toMatch(/^invalid_items:/);

    const tooManyPerLine = await orderCall(
      businessId,
      "ORDER-QTY-LIMIT",
      [{ inventory_item_id: itemA, quantity: 1001, unit_price: 1 }],
      owner
    );
    expect(tooManyPerLine.rows[0].result.error).toMatch(/^invalid_items:/);

    const longReference = await harness.withAuth({ role: "service_role" }, (client) =>
      client.query<{ result: Record<string, unknown> }>(
        `select public.create_manual_order_atomic(
           $1::uuid, 'ebay', 'ORDER-LONG-REF', $2, 'USD', $3::jsonb, $4::uuid
         ) as result`,
        [
          businessId,
          "x".repeat(121),
          JSON.stringify([
            { inventory_item_id: itemA, quantity: 1, unit_price: 1 },
          ]),
          owner,
        ]
      )
    );
    expect(longReference.rows[0].result.error).toMatch(/^invalid_items:/);

    // Retry with the same external order ID is idempotent.
    const retry = await orderCall(
      businessId,
      "ORDER-OK",
      [
        { inventory_item_id: itemA, quantity: 2, unit_price: 10 },
        { inventory_item_id: itemA, quantity: 1, unit_price: 10 },
        { inventory_item_id: itemB, quantity: 1, unit_price: 5 },
      ],
      owner
    );
    expect(retry.rows[0].result.duplicate).toBe(true);
    expect((retry.rows[0].result.order as { id: string }).id).toBe(order.id);
    expect(
      (
        await harness.query("select id from public.orders where business_id = $1::uuid", [
          businessId,
        ])
      ).rows
    ).toHaveLength(1);
    expect(
      (
        await harness.query<{ id: string; reserved_quantity: number }>(
          "select id, reserved_quantity from public.inventory_items where business_id = $1::uuid order by sku",
          [businessId]
        )
      ).rows
    ).toEqual([
      { id: itemA, reserved_quantity: 3 },
      { id: itemB, reserved_quantity: 1 },
    ]);
    expect(
      (
        await harness.query(
          "select id from public.inventory_movements where business_id = $1::uuid and movement_type = 'order_reserve'",
          [businessId]
        )
      ).rows
    ).toHaveLength(2);
  });

  it("prevents overselling under concurrent order creation", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createInventoryItem({
      businessId,
      sku: "CONCURRENT-1",
      quantity: 5,
    });
    const items = [
      { inventory_item_id: itemId, quantity: 3, unit_price: 10 },
    ];

    const [first, second] = await Promise.all([
      orderCall(businessId, "CONC-ORDER-A", items, owner),
      orderCall(businessId, "CONC-ORDER-B", items, owner),
    ]);
    const results = [first.rows[0].result, second.rows[0].result];
    const successes = results.filter((r) => r.duplicate === false && !r.error);
    const failures = results.filter(
      (r) => typeof r.error === "string" && r.error.startsWith("insufficient_stock:")
    );
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);

    const inv = await harness.query<{
      quantity: number;
      reserved_quantity: number;
    }>(
      "select quantity, reserved_quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(inv.rows[0]).toEqual({ quantity: 5, reserved_quantity: 3 });
    expect(
      (
        await harness.query("select id from public.orders where business_id = $1::uuid", [
          businessId,
        ])
      ).rows
    ).toHaveLength(1);
    expect(
      (
        await harness.query(
          "select id from public.inventory_movements where business_id = $1::uuid and inventory_item_id = $2::uuid",
          [businessId, itemId]
        )
      ).rows
    ).toHaveLength(1);
  });

  it("rolls back the whole order transaction when a database write fails", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createInventoryItem({
      businessId,
      sku: "ROLLBACK-1",
      quantity: 4,
    });

    await harness.query(`
      create or replace function public.test_fail_order_item_insert()
      returns trigger language plpgsql as $$
      begin
        raise exception 'injected order item failure';
      end;
      $$;
      create trigger test_fail_order_item_insert
        before insert on public.order_items
        for each row execute function public.test_fail_order_item_insert();
    `);

    try {
      await expect(
        orderCall(
          businessId,
          "ROLLBACK-ORDER",
          [{ inventory_item_id: itemId, quantity: 2, unit_price: 10 }],
          owner
        )
      ).rejects.toThrow(/injected order item failure/);
    } finally {
      await harness.query(`
        drop trigger if exists test_fail_order_item_insert on public.order_items;
        drop function if exists public.test_fail_order_item_insert();
      `);
    }

    const inv = await harness.query<{
      quantity: number;
      reserved_quantity: number;
    }>(
      "select quantity, reserved_quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(inv.rows[0]).toEqual({ quantity: 4, reserved_quantity: 0 });
    expect(
      (
        await harness.query("select id from public.orders where business_id = $1::uuid", [
          businessId,
        ])
      ).rows
    ).toHaveLength(0);
    expect(
      (
        await harness.query(
          "select id from public.inventory_movements where business_id = $1::uuid",
          [businessId]
        )
      ).rows
    ).toHaveLength(0);
  });
});

describe("Phase 1 atomic order status transitions", () => {
  it("transitions duplicate order lines once and makes repeated requests idempotent", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createInventoryItem({
      businessId,
      sku: "STATUS-1",
      quantity: 5,
    });

    const created = await orderCall(
      businessId,
      "STATUS-ORDER",
      [
        { inventory_item_id: itemId, quantity: 2, unit_price: 10 },
        { inventory_item_id: itemId, quantity: 1, unit_price: 10 },
      ],
      owner
    );
    const orderId = (created.rows[0].result.order as { id: string }).id;

    // Non-stock status change is still recorded on the order, with no movement.
    const picking = await transitionCall(businessId, orderId, "picking", owner);
    expect(picking.rows[0].result.changed).toBe(true);
    expect((picking.rows[0].result.order as { fulfillment_status: string }).fulfillment_status).toBe(
      "picking"
    );
    expect(
      (
        await harness.query(
          "select id from public.inventory_movements where reference_id = $1::uuid and movement_type <> 'order_reserve'",
          [orderId]
        )
      ).rows
    ).toHaveLength(0);

    // Shipping deducts aggregated quantity once and clears the reservation.
    const shipped = await transitionCall(businessId, orderId, "shipped", owner);
    expect(shipped.rows[0].result.changed).toBe(true);
    expect(shipped.rows[0].result.order).toMatchObject({
      order_status: "shipped",
      fulfillment_status: "shipped",
    });
    const invAfterShip = await harness.query<{
      quantity: number;
      reserved_quantity: number;
      listing_status: string;
    }>(
      "select quantity, reserved_quantity, listing_status from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(invAfterShip.rows[0]).toEqual({
      quantity: 2,
      reserved_quantity: 0,
      listing_status: "unlisted",
    });
    const fulfillMovements = await harness.query<{
      quantity_delta: number;
      movement_type: string;
    }>(
      "select quantity_delta, movement_type from public.inventory_movements where reference_id = $1::uuid and movement_type = 'order_fulfill'",
      [orderId]
    );
    expect(fulfillMovements.rows).toEqual([
      { quantity_delta: -3, movement_type: "order_fulfill" },
    ]);

    // Repeating the same status request changes nothing and adds no audit rows.
    const repeat = await transitionCall(businessId, orderId, "shipped", owner);
    expect(repeat.rows[0].result.changed).toBe(false);
    expect(repeat.rows[0].result.order).toMatchObject({ order_status: "shipped" });
    expect(
      (
        await harness.query(
          "select id from public.inventory_movements where reference_id = $1::uuid and movement_type = 'order_fulfill'",
          [orderId]
        )
      ).rows
    ).toHaveLength(1);
    const invAfterRepeat = await harness.query<{
      quantity: number;
      reserved_quantity: number;
    }>(
      "select quantity, reserved_quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(invAfterRepeat.rows[0]).toEqual({ quantity: 2, reserved_quantity: 0 });

    // Cancelling an active order releases the reservation without deducting stock.
    const cancelItem = await createInventoryItem({
      businessId,
      sku: "STATUS-CANCEL",
      quantity: 5,
    });
    const cancelOrder = await orderCall(
      businessId,
      "STATUS-CANCEL-ORDER",
      [{ inventory_item_id: cancelItem, quantity: 2, unit_price: 10 }],
      owner
    );
    const cancelOrderId = (cancelOrder.rows[0].result.order as { id: string }).id;
    const canceled = await transitionCall(
      businessId,
      cancelOrderId,
      "canceled",
      owner
    );
    expect(canceled.rows[0].result.changed).toBe(true);
    expect(canceled.rows[0].result.order).toMatchObject({
      order_status: "canceled",
      fulfillment_status: "canceled",
    });
    const cancelInv = await harness.query<{
      quantity: number;
      reserved_quantity: number;
    }>(
      "select quantity, reserved_quantity from public.inventory_items where id = $1::uuid",
      [cancelItem]
    );
    expect(cancelInv.rows[0]).toEqual({ quantity: 5, reserved_quantity: 0 });
    const cancelMovements = await harness.query<{
      quantity_delta: number;
      movement_type: string;
    }>(
      "select quantity_delta, movement_type from public.inventory_movements where reference_id = $1::uuid and movement_type = 'order_cancel'",
      [cancelOrderId]
    );
    expect(cancelMovements.rows).toEqual([
      { quantity_delta: 0, movement_type: "order_cancel" },
    ]);

    const cancelRepeat = await transitionCall(
      businessId,
      cancelOrderId,
      "canceled",
      owner
    );
    expect(cancelRepeat.rows[0].result.changed).toBe(false);
    expect(
      (
        await harness.query(
          "select id from public.inventory_movements where reference_id = $1::uuid and movement_type = 'order_cancel'",
          [cancelOrderId]
        )
      ).rows
    ).toHaveLength(1);

    const invalid = await transitionCall(
      businessId,
      orderId,
      "not-a-status",
      owner
    );
    expect(invalid.rows[0].result.error).toMatch(/^invalid_status:/);
  });

  it("rolls back stock and order changes if the status update fails", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createInventoryItem({
      businessId,
      sku: "STATUS-ROLLBACK",
      quantity: 5,
    });

    // Create the order through the RPC, then install a failing trigger only
    // for the subsequent status update.
    const created = await orderCall(
      businessId,
      "STATUS-FAIL",
      [{ inventory_item_id: itemId, quantity: 2, unit_price: 10 }],
      owner
    );
    const orderId = (created.rows[0].result.order as { id: string }).id;
    const movementsBefore = await harness.query(
      "select id from public.inventory_movements where reference_id = $1::uuid",
      [orderId]
    );

    await harness.query(`
      create or replace function public.test_fail_order_status_update()
      returns trigger language plpgsql as $$
      begin
        raise exception 'injected status update failure';
      end;
      $$;
      create trigger test_fail_order_status_update
        before update on public.orders
        for each row execute function public.test_fail_order_status_update();
    `);

    try {
      await expect(
        transitionCall(businessId, orderId, "shipped", owner)
      ).rejects.toThrow(/injected status update failure/);
    } finally {
      await harness.query(`
        drop trigger if exists test_fail_order_status_update on public.orders;
        drop function if exists public.test_fail_order_status_update();
      `);
    }

    const inv = await harness.query<{
      quantity: number;
      reserved_quantity: number;
    }>(
      "select quantity, reserved_quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(inv.rows[0]).toEqual({ quantity: 5, reserved_quantity: 2 });
    const order = await harness.query<{ order_status: string }>(
      "select order_status from public.orders where id = $1::uuid",
      [orderId]
    );
    expect(order.rows[0].order_status).toBe("awaiting_fulfillment");
    const movementsAfter = await harness.query(
      "select id from public.inventory_movements where reference_id = $1::uuid",
      [orderId]
    );
    expect(movementsAfter.rows).toHaveLength(movementsBefore.rows.length);
  });
});

describe("Phase 1 safe inventory archival", () => {
  it("blocks archival with stock, reserved stock, or active listings and preserves history", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const connectionId = await createConnection(businessId);

    const availableItem = await createInventoryItem({
      businessId,
      sku: "ARCH-AVAILABLE",
      quantity: 2,
    });
    const availableResult = await withOwner(owner, (client) =>
      client.query<{ result: Record<string, unknown> }>(
        "select public.archive_inventory_item($1::uuid, $2::uuid, null) as result",
        [businessId, availableItem]
      )
    );
    expect(availableResult.rows[0].result).toMatchObject({
      ok: false,
      code: "available_stock",
    });

    const reservedItem = await createInventoryItem({
      businessId,
      sku: "ARCH-RESERVED",
      quantity: 1,
      reserved: 1,
    });
    const reservedResult = await withOwner(owner, (client) =>
      client.query<{ result: Record<string, unknown> }>(
        "select public.archive_inventory_item($1::uuid, $2::uuid, null) as result",
        [businessId, reservedItem]
      )
    );
    expect(reservedResult.rows[0].result).toMatchObject({
      ok: false,
      code: "reserved_stock",
    });

    const listedItem = await createInventoryItem({
      businessId,
      sku: "ARCH-LISTED",
      quantity: 0,
    });
    const listingId = await createListing({
      businessId,
      connectionId,
      itemId: listedItem,
      status: "active",
    });
    const listedResult = await withOwner(owner, (client) =>
      client.query<{ result: Record<string, unknown> }>(
        "select public.archive_inventory_item($1::uuid, $2::uuid, null) as result",
        [businessId, listedItem]
      )
    );
    expect(listedResult.rows[0].result).toMatchObject({
      ok: false,
      code: "active_listings",
    });

    // Direct hard delete attempts are blocked by the database trigger.
    for (const itemId of [availableItem, reservedItem, listedItem]) {
      await expect(
        harness.withAuth({ role: "service_role" }, (client) =>
          client.query("delete from public.inventory_items where id = $1::uuid", [
            itemId,
          ])
        )
      ).rejects.toMatchObject({ code: "P0001" });
    }
    expect(
      (
        await harness.query(
          "select id from public.marketplace_listings where id = $1::uuid",
          [listingId]
        )
      ).rows
    ).toHaveLength(1);

    // A zero-stock item with an ended listing can be archived; references stay.
    const endedItem = await createInventoryItem({
      businessId,
      sku: "ARCH-ENDED",
      quantity: 0,
    });
    const endedListingId = await createListing({
      businessId,
      connectionId,
      itemId: endedItem,
      status: "ended",
    });
    const archived = await withOwner(owner, (client) =>
      client.query<{ result: Record<string, unknown> }>(
        "select public.archive_inventory_item($1::uuid, $2::uuid, null) as result",
        [businessId, endedItem]
      )
    );
    expect(archived.rows[0].result).toMatchObject({
      ok: true,
      status: "archived",
    });
    const archivedRow = await harness.query<{
      archived_at: string | null;
      archived_by: string | null;
      quantity: number;
    }>(
      "select archived_at, archived_by, quantity from public.inventory_items where id = $1::uuid",
      [endedItem]
    );
    expect(archivedRow.rows[0].archived_at).toBeTruthy();
    expect(archivedRow.rows[0].archived_by).toBe(owner);
    expect(archivedRow.rows[0].quantity).toBe(0);
    expect(
      (
        await harness.query(
          "select id from public.marketplace_listings where id = $1::uuid and inventory_item_id = $2::uuid",
          [endedListingId, endedItem]
        )
      ).rows
    ).toHaveLength(1);
    expect(
      (
        await harness.query(
          "select id from public.inventory_movements where inventory_item_id = $1::uuid and movement_type = 'manual_adjustment'",
          [endedItem]
        )
      ).rows
    ).toHaveLength(1);

    // Repeat archive is idempotent and does not add another movement.
    const archivedAgain = await withOwner(owner, (client) =>
      client.query<{ result: Record<string, unknown> }>(
        "select public.archive_inventory_item($1::uuid, $2::uuid, null) as result",
        [businessId, endedItem]
      )
    );
    expect(archivedAgain.rows[0].result).toMatchObject({
      ok: true,
      status: "already_archived",
    });
    expect(
      (
        await harness.query(
          "select id from public.inventory_movements where inventory_item_id = $1::uuid and movement_type = 'manual_adjustment'",
          [endedItem]
        )
      ).rows
    ).toHaveLength(1);

    // Archived items remain readable but cannot receive new orders.
    const orderArchived = await orderCall(
      businessId,
      "ARCH-ORDER",
      [{ inventory_item_id: endedItem, quantity: 1, unit_price: 5 }],
      owner
    );
    expect(orderArchived.rows[0].result.error).toMatch(/^archived_inventory:/);
  });

  it("blocks hard deletion of inventory with order, pick-list, movement, or merge history", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);

    const orderItem = await createInventoryItem({
      businessId,
      sku: "HARD-ORDER",
      quantity: 0,
    });
    const orderId = await createOrderRow(businessId, "HARD-DELETE-ORDER");
    await createOrderItem(businessId, orderId, orderItem, 1);
    await expect(
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query("delete from public.inventory_items where id = $1::uuid", [
          orderItem,
        ])
      )
    ).rejects.toMatchObject({ code: "P0001" });

    const movementItem = await createInventoryItem({
      businessId,
      sku: "HARD-MOVEMENT",
      quantity: 0,
    });
    await harness.query(
      `insert into public.inventory_movements
        (business_id, inventory_item_id, quantity_delta, movement_type)
       values ($1::uuid, $2::uuid, 0, 'manual_adjustment')`,
      [businessId, movementItem]
    );
    await expect(
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query("delete from public.inventory_items where id = $1::uuid", [
          movementItem,
        ])
      )
    ).rejects.toMatchObject({ code: "P0001" });

    const pickItem = await createInventoryItem({
      businessId,
      sku: "HARD-PICK",
      quantity: 0,
    });
    const pickOrderId = await createOrderRow(businessId, "HARD-PICK-ORDER");
    const pickOrderItemId = randomUUID();
    await harness.query(
      `insert into public.order_items
        (id, business_id, order_id, inventory_item_id, sku, card_name, quantity, unit_price)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'PICK', 'Pikachu', 1, 10)`,
      [pickOrderItemId, businessId, pickOrderId, pickItem]
    );
    const pickListId = randomUUID();
    await harness.query(
      "insert into public.pick_lists (id, business_id, name) values ($1::uuid, $2::uuid, 'Pick')",
      [pickListId, businessId]
    );
    await harness.query(
      `insert into public.pick_list_items
        (business_id, pick_list_id, order_id, order_item_id, inventory_item_id, quantity_required)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 1)`,
      [businessId, pickListId, pickOrderId, pickOrderItemId, pickItem]
    );
    await expect(
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query("delete from public.inventory_items where id = $1::uuid", [
          pickItem,
        ])
      )
    ).rejects.toMatchObject({ code: "P0001" });

    // Even a zero-stock item with no references cannot be hard deleted.
    const emptyItem = await createInventoryItem({
      businessId,
      sku: "HARD-EMPTY",
      quantity: 0,
    });
    await expect(
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query("delete from public.inventory_items where id = $1::uuid", [
          emptyItem,
        ])
      )
    ).rejects.toMatchObject({ code: "P0001" });

    const mergeItem = await createInventoryItem({
      businessId,
      sku: "HARD-MERGE",
      quantity: 0,
    });
    const canonicalItem = await createInventoryItem({
      businessId,
      sku: "HARD-MERGE-CANON",
      quantity: 0,
    });
    await harness.query(
      `insert into public.inventory_merges
        (business_id, request_key, canonical_inventory_item_id, source_inventory_item_ids,
         location_strategy, combined_quantity, final_quantity)
       values ($1::uuid, $2, $3::uuid, array[$4::uuid], 'keep', 0, 0)`,
      [businessId, `merge-${mergeItem}`, canonicalItem, mergeItem]
    );
    await expect(
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query("delete from public.inventory_items where id = $1::uuid", [
          mergeItem,
        ])
      )
    ).rejects.toMatchObject({ code: "P0001" });
  });
});
