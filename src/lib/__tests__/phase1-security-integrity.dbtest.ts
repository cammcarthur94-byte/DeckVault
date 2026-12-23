import { randomUUID } from "node:crypto";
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

async function createUser(prefix = "integrity"): Promise<string> {
  const id = randomUUID();
  await harness.query("insert into auth.users (id, email) values ($1::uuid, $2)", [
    id,
    `${prefix}-${id.slice(0, 8)}@phase1.test`,
  ]);
  return id;
}

async function createBusiness(ownerId: string): Promise<string> {
  const id = randomUUID();
  await harness.query(
    "insert into public.businesses (id, name, slug, created_by) values ($1::uuid, $2, $3, $4::uuid)",
    [id, `Integrity ${id.slice(0, 6)}`, `integrity-${id}`, ownerId]
  );
  await harness.query(
    "insert into public.business_members (business_id, user_id, role) values ($1::uuid, $2::uuid, 'owner')",
    [id, ownerId]
  );
  return id;
}

async function createItem(params: {
  businessId: string;
  sku: string;
  quantity?: number;
  reserved?: number;
}): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.inventory_items
      (id, business_id, sku, card_name, game_slug, quantity, reserved_quantity, currency, listing_status)
     values ($1::uuid, $2::uuid, $3, 'Pikachu', 'pokemon', $4, $5, 'USD', 'unlisted')`,
    [
      id,
      params.businessId,
      params.sku,
      params.quantity ?? 0,
      params.reserved ?? 0,
    ]
  );
  return id;
}

async function createOrder(
  businessId: string,
  externalOrderId: string,
  status = "awaiting_fulfillment"
): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.orders
      (id, business_id, marketplace, external_order_id, order_date, total_value,
       order_status, fulfillment_status, stock_deducted)
     values ($1::uuid, $2::uuid, 'ebay', $3, now(), 10, $4, 'unfulfilled', false)`,
    [id, businessId, externalOrderId, status]
  );
  return id;
}

async function addOrderItem(
  businessId: string,
  orderId: string,
  itemId: string,
  quantity: number
): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.order_items
      (id, business_id, order_id, inventory_item_id, sku, card_name, quantity, unit_price)
     values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'SKU', 'Pikachu', $5, 10)`,
    [id, businessId, orderId, itemId, quantity]
  );
  return id;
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

function printCall(
  businessId: string,
  pickListId: string,
  actorId: string
) {
  return harness.withAuth({ role: "authenticated", userId: actorId }, (client) =>
    client.query<{ result: Record<string, unknown> }>(
      `select public.register_pick_list_print_atomic(
         $1::uuid, $2::uuid, $3::uuid
       ) as result`,
      [businessId, pickListId, actorId]
    )
  );
}

async function seedPickList(
  businessId: string,
  orderId: string,
  orderItemId: string,
  itemId: string
): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.pick_lists (id, business_id, name, status)
     values ($1::uuid, $2::uuid, 'Integrity batch', 'open')`,
    [id, businessId]
  );
  await harness.query(
    `insert into public.pick_list_items
      (business_id, pick_list_id, order_id, order_item_id, inventory_item_id, quantity_required)
     values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 1)`,
    [businessId, id, orderId, orderItemId, itemId]
  );
  await harness.query(
    `insert into public.pick_batch_orders
      (business_id, pick_list_id, order_id, is_active)
     values ($1::uuid, $2::uuid, $3::uuid, true)`,
    [businessId, id, orderId]
  );
  return id;
}

describe("Phase 1 second-audit security regressions", () => {
  it("blocks authenticated and anonymous execution of fulfillment RPCs", async () => {
    const owner = await createUser();
    const outsider = await createUser();
    const businessId = await createBusiness(owner);
    const orderId = await createOrder(businessId, "RPC-LOCK-1");

    await expect(
      harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
        client.query(
          `select public.claim_order_fulfillment(
             $1::uuid, $2::uuid, 'direct-key-0001', 'USPS', 'TRACK-1', null, null
           )`,
          [businessId, orderId]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    await expect(
      harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
        client.query(
          `select public.complete_order_fulfillment(
             $1::uuid, $2::uuid, 'direct-key-0001', 'confirmed', null, null, null
           )`,
          [businessId, orderId]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    await expect(
      harness.withAuth({ role: "anon", userId: null }, (client) =>
        client.query(
          `select public.claim_order_fulfillment(
             $1::uuid, $2::uuid, 'anon-key-0001', 'USPS', 'TRACK-1', null, null
           )`,
          [businessId, orderId]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    // Service-role callers must still name a valid tenant member as the actor.
    await expect(
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query(
          `select public.claim_order_fulfillment(
             $1::uuid, $2::uuid, 'outsider-key-0001', 'USPS', 'TRACK-1', null, $3::uuid
           )`,
          [businessId, orderId, outsider]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    const unchanged = await harness.query<{
      marketplace_fulfillment_status: string;
    }>(
      "select marketplace_fulfillment_status from public.orders where id = $1::uuid",
      [orderId]
    );
    expect(unchanged.rows[0].marketplace_fulfillment_status).toBe("not_submitted");
  });

  it("rejects direct client inserts on server-managed tables while preserving reads", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);

    const lockedTables = [
      "orders",
      "order_items",
      "inventory_items",
      "inventory_movements",
      "inventory_locations",
      "inventory_item_locations",
      "pick_lists",
      "pick_list_items",
      "pick_batch_orders",
      "pick_batch_events",
      "marketplace_connections",
      "marketplace_credentials",
      "marketplace_listings",
      "marketplace_sync_jobs",
      "marketplace_sync_logs",
      "marketplace_publish_claims",
      "inventory_imports",
      "inventory_import_rows",
      "inventory_merges",
      "inventory_cost_lots",
      "repricing_rules",
      "repricing_logs",
      "repricing_settings",
      "background_jobs",
    ];

    for (const table of lockedTables) {
      await expect(
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(
            `insert into public.${table} (business_id) values ($1::uuid)`,
            [businessId]
          )
        )
      ).rejects.toMatchObject({ code: "42501" });
    }

    for (const table of lockedTables.filter(
      (name) => name !== "marketplace_credentials"
    )) {
      await expect(
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query(`select count(*)::integer as count from public.${table}`)
        )
      ).resolves.toBeTruthy();
    }

    // Browser roles must never read encrypted marketplace credentials.
    await expect(
      harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
        client.query(
          "select count(*)::integer as count from public.marketplace_credentials"
        )
      )
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      harness.withAuth({ role: "anon", userId: null }, (client) =>
        client.query(
          "select count(*)::integer as count from public.marketplace_credentials"
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    // Service-role writes remain available for server-side operations.
    const locationId = randomUUID();
    await harness.withAuth({ role: "service_role" }, (client) =>
      client.query(
        `insert into public.inventory_locations (id, business_id, name, code, path)
         values ($1::uuid, $2::uuid, 'Shelf', 'SH-1', 'Warehouse / Shelf')`,
        [locationId, businessId]
      )
    );
    const inserted = await harness.query(
      "select id from public.inventory_locations where id = $1::uuid",
      [locationId]
    );
    expect(inserted.rows).toHaveLength(1);
  });

  it("rejects direct update and delete attempts on locked tables and hides cross-tenant rows", async () => {
    const owner = await createUser();
    const outsider = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createItem({ businessId, sku: "LOCK-ITEM", quantity: 2 });
    const orderId = await createOrder(businessId, "LOCK-ORDER");
    const orderItemId = await addOrderItem(businessId, orderId, itemId, 1);
    const pickListId = await seedPickList(businessId, orderId, orderItemId, itemId);
    const connectionId = randomUUID();
    await harness.query(
      `insert into public.marketplace_connections (id, business_id, provider, region, status)
       values ($1::uuid, $2::uuid, 'ebay', $3, 'connected')`,
      [connectionId, businessId, `region-${connectionId.slice(0, 8)}`]
    );
    const listingId = randomUUID();
    await harness.query(
      `insert into public.marketplace_listings
        (id, business_id, connection_id, inventory_item_id, sku, title, listing_price, quantity, status)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'LOCK-SKU', 'Locked listing', 10, 1, 'active')`,
      [listingId, businessId, connectionId, itemId]
    );
    const movementId = randomUUID();
    await harness.query(
      `insert into public.inventory_movements
        (id, business_id, inventory_item_id, quantity_delta, movement_type, notes)
       values ($1::uuid, $2::uuid, $3::uuid, 0, 'manual_adjustment', 'seed')`,
      [movementId, businessId, itemId]
    );
    const locationId = randomUUID();
    await harness.query(
      `insert into public.inventory_locations (id, business_id, name, code, path)
       values ($1::uuid, $2::uuid, 'Shelf A', 'A-1', 'Warehouse / A')`,
      [locationId, businessId]
    );
    const itemLocationId = randomUUID();
    await harness.query(
      `insert into public.inventory_item_locations
        (id, business_id, inventory_item_id, location_id, quantity)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 2)`,
      [itemLocationId, businessId, itemId, locationId]
    );
    const eventId = randomUUID();
    await harness.query(
      `insert into public.pick_batch_events (id, business_id, pick_list_id, action, details)
       values ($1::uuid, $2::uuid, $3::uuid, 'seed', '{}'::jsonb)`,
      [eventId, businessId, pickListId]
    );
    const importId = randomUUID();
    await harness.query(
      `insert into public.inventory_imports (id, business_id, file_hash)
       values ($1::uuid, $2::uuid, 'seed-hash')`,
      [importId, businessId]
    );
    const importRowId = randomUUID();
    await harness.query(
      `insert into public.inventory_import_rows (id, import_id, business_id, row_index)
       values ($1::uuid, $2::uuid, $3::uuid, 0)`,
      [importRowId, importId, businessId]
    );
    const costLotId = randomUUID();
    await harness.query(
      `insert into public.inventory_cost_lots
        (id, business_id, inventory_item_id, quantity, unit_cost)
       values ($1::uuid, $2::uuid, $3::uuid, 1, 5)`,
      [costLotId, businessId, itemId]
    );
    const mergeId = randomUUID();
    await harness.query(
      `insert into public.inventory_merges
        (id, business_id, request_key, canonical_inventory_item_id, source_inventory_item_ids,
         location_strategy, combined_quantity, final_quantity)
       values ($1::uuid, $2::uuid, 'seed-merge', $3::uuid, array[$3::uuid], 'keep', 0, 0)`,
      [mergeId, businessId, itemId]
    );

    const mutations: Array<() => Promise<unknown>> = [
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("update public.orders set order_status = 'completed' where id = $1::uuid", [orderId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("delete from public.order_items where id = $1::uuid", [orderItemId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("update public.inventory_movements set notes = 'tampered' where id = $1::uuid", [movementId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("update public.pick_lists set status = 'completed' where id = $1::uuid", [pickListId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("delete from public.pick_list_items where pick_list_id = $1::uuid", [pickListId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("delete from public.pick_batch_orders where pick_list_id = $1::uuid", [pickListId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("delete from public.pick_batch_events where id = $1::uuid", [eventId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("update public.marketplace_listings set quantity = 99 where id = $1::uuid", [listingId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("update public.inventory_imports set status = 'completed' where id = $1::uuid", [importId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("delete from public.inventory_import_rows where id = $1::uuid", [importRowId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("update public.inventory_merges set undone_at = now() where id = $1::uuid", [mergeId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("update public.inventory_cost_lots set quantity = 0 where id = $1::uuid", [costLotId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("delete from public.inventory_locations where id = $1::uuid", [locationId])
        ),
      () =>
        harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
          client.query("delete from public.inventory_item_locations where id = $1::uuid", [itemLocationId])
        ),
    ];

    for (const mutate of mutations) {
      await expect(mutate()).rejects.toMatchObject({ code: "42501" });
    }

    const own = await harness.withAuth(
      { role: "authenticated", userId: owner },
      async (client) => {
        const tables = [
          "orders",
          "order_items",
          "inventory_movements",
          "pick_lists",
          "pick_list_items",
          "pick_batch_orders",
          "pick_batch_events",
          "marketplace_listings",
          "inventory_imports",
          "inventory_import_rows",
          "inventory_merges",
          "inventory_cost_lots",
          "inventory_locations",
          "inventory_item_locations",
        ];
        const counts: Record<string, number> = {};
        for (const table of tables) {
          const res = await client.query<{ count: number }>(
            `select count(*)::integer as count from public.${table} where business_id = $1::uuid`,
            [businessId]
          );
          counts[table] = res.rows[0].count;
        }
        return counts;
      }
    );
    expect(Object.values(own).every((count) => count > 0)).toBe(true);

    const outsiderCounts = await harness.withAuth(
      { role: "authenticated", userId: outsider },
      async (client) => {
        const result: number[] = [];
        for (const table of ["orders", "inventory_items", "pick_batch_events", "marketplace_listings"]) {
          const res = await client.query<{ count: number }>(
            `select count(*)::integer as count from public.${table} where business_id = $1::uuid`,
            [businessId]
          );
          result.push(res.rows[0].count);
        }
        return result;
      }
    );
    expect(outsiderCounts).toEqual([0, 0, 0, 0]);

    // No rejected mutation changed its row.
    const intact = await harness.query<{
      order_status: string;
      listing_quantity: number;
      movement_notes: string;
      print_status: string;
    }>(
      `select o.order_status,
              l.quantity as listing_quantity,
              m.notes as movement_notes,
              p.status as print_status
       from public.orders o
       join public.marketplace_listings l on l.id = $2::uuid
       join public.inventory_movements m on m.id = $3::uuid
       join public.pick_lists p on p.id = $4::uuid
       where o.id = $1::uuid`,
      [orderId, listingId, movementId, pickListId]
    );
    expect(intact.rows[0]).toEqual({
      order_status: "awaiting_fulfillment",
      listing_quantity: 1,
      movement_notes: "seed",
      print_status: "open",
    });
  });

  it("rejects invalid transitions and never restores inventory twice", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createItem({ businessId, sku: "TRANS-ITEM", quantity: 5, reserved: 1 });
    const orderId = await createOrder(businessId, "TRANS-SHIP-1");
    await addOrderItem(businessId, orderId, itemId, 1);

    const shipped = await transitionCall(businessId, orderId, "shipped", owner);
    expect(shipped.rows[0].result.changed).toBe(true);

    // Shipped orders cannot be canceled or moved backward.
    const cancelShipped = await transitionCall(businessId, orderId, "canceled", owner);
    expect(cancelShipped.rows[0].result.changed).toBe(false);
    expect(cancelShipped.rows[0].result.error).toMatch(/^invalid_transition:/);
    const reverseShipped = await transitionCall(businessId, orderId, "picking", owner);
    expect(reverseShipped.rows[0].result.error).toMatch(/^invalid_transition:/);

    const itemAfterShip = await harness.query<{ quantity: number; reserved_quantity: number }>(
      "select quantity, reserved_quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(itemAfterShip.rows[0]).toEqual({ quantity: 4, reserved_quantity: 0 });
    const shipMovements = await harness.query<{ quantity_delta: number }>(
      `select quantity_delta from public.inventory_movements
       where reference_id = $1::uuid and movement_type = 'order_fulfill'`,
      [orderId]
    );
    expect(shipMovements.rows).toEqual([{ quantity_delta: -1 }]);

    // Same status is idempotent and creates no additional audit movement.
    const repeatShip = await transitionCall(businessId, orderId, "shipped", owner);
    expect(repeatShip.rows[0].result.changed).toBe(false);
    expect(
      (
        await harness.query(
          `select id from public.inventory_movements
           where reference_id = $1::uuid and movement_type = 'order_fulfill'`,
          [orderId]
        )
      ).rows
    ).toHaveLength(1);

    // Shipped can complete, and completed is terminal.
    const completed = await transitionCall(businessId, orderId, "completed", owner);
    expect(completed.rows[0].result.changed).toBe(true);
    const completedCancel = await transitionCall(businessId, orderId, "canceled", owner);
    expect(completedCancel.rows[0].result.error).toMatch(/^invalid_transition:/);
    const completedReverse = await transitionCall(businessId, orderId, "shipped", owner);
    expect(completedReverse.rows[0].result.error).toMatch(/^invalid_transition:/);

    // Canceled is terminal and cannot restore or deduct stock twice.
    const cancelItem = await createItem({ businessId, sku: "TRANS-CANCEL", quantity: 5, reserved: 1 });
    const cancelOrder = await createOrder(businessId, "TRANS-CANCEL-1");
    await addOrderItem(businessId, cancelOrder, cancelItem, 1);
    const canceled = await transitionCall(businessId, cancelOrder, "canceled", owner);
    expect(canceled.rows[0].result.changed).toBe(true);
    const cancelAfterCancel = await transitionCall(businessId, cancelOrder, "shipped", owner);
    expect(cancelAfterCancel.rows[0].result.error).toMatch(/^invalid_transition:/);
    const cancelItemAfter = await harness.query<{ quantity: number; reserved_quantity: number }>(
      "select quantity, reserved_quantity from public.inventory_items where id = $1::uuid",
      [cancelItem]
    );
    expect(cancelItemAfter.rows[0]).toEqual({ quantity: 5, reserved_quantity: 0 });
    expect(
      (
        await harness.query(
          `select id from public.inventory_movements
           where reference_id = $1::uuid and movement_type = 'order_cancel'`,
          [cancelOrder]
        )
      ).rows
    ).toHaveLength(1);

    // Forward moves still work, and backward nonterminal moves are rejected.
    const flowId = await createItem({ businessId, sku: "TRANS-FLOW", quantity: 3, reserved: 1 });
    const flowOrder = await createOrder(businessId, "TRANS-FLOW-1");
    await addOrderItem(businessId, flowOrder, flowId, 1);
    expect((await transitionCall(businessId, flowOrder, "picking", owner)).rows[0].result.changed).toBe(true);
    const back = await transitionCall(businessId, flowOrder, "awaiting_fulfillment", owner);
    expect(back.rows[0].result.error).toMatch(/^invalid_transition:/);
    expect((await transitionCall(businessId, flowOrder, "packed", owner)).rows[0].result.changed).toBe(true);
  });

  it("handles concurrent stock deductions exactly once per order", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createItem({ businessId, sku: "CONCURRENT-STOCK", quantity: 5, reserved: 2 });
    const orderA = await createOrder(businessId, "CONCURRENT-ORDER-A");
    const orderB = await createOrder(businessId, "CONCURRENT-ORDER-B");
    await addOrderItem(businessId, orderA, itemId, 1);
    await addOrderItem(businessId, orderB, itemId, 1);

    const results = await Promise.all([
      transitionCall(businessId, orderA, "shipped", owner),
      transitionCall(businessId, orderB, "shipped", owner),
    ]);
    expect(results.every((res) => res.rows[0].result.changed === true)).toBe(true);

    const inv = await harness.query<{ quantity: number; reserved_quantity: number }>(
      "select quantity, reserved_quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(inv.rows[0]).toEqual({ quantity: 3, reserved_quantity: 0 });

    const movements = await harness.query<{ reference_id: string; quantity_delta: number }>(
      `select reference_id, quantity_delta from public.inventory_movements
       where inventory_item_id = $1::uuid and movement_type = 'order_fulfill'
       order by reference_id`,
      [itemId]
    );
    expect(movements.rows).toHaveLength(2);
    expect(movements.rows.map((row) => row.quantity_delta)).toEqual([-1, -1]);
    expect(new Set(movements.rows.map((row) => row.reference_id))).toEqual(
      new Set([orderA, orderB])
    );
  });

  it("increments print counts atomically under concurrency without changing picking or fulfillment", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createItem({ businessId, sku: "PRINT-ITEM", quantity: 2, reserved: 1 });
    const orderId = await createOrder(businessId, "PRINT-ORDER-1");
    const orderItemId = await addOrderItem(businessId, orderId, itemId, 1);
    const pickListId = await seedPickList(businessId, orderId, orderItemId, itemId);

    const results = await Promise.all(
      Array.from({ length: 6 }, () => printCall(businessId, pickListId, owner))
    );
    expect(results.every((res) => res.rows[0].result.ok === true)).toBe(true);
    expect(results.map((res) => Number(res.rows[0].result.printCount)).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);

    const list = await harness.query<{
      status: string;
      print_count: number;
      printed_at: string | null;
      started_at: string | null;
    }>(
      "select status, print_count, printed_at, started_at from public.pick_lists where id = $1::uuid",
      [pickListId]
    );
    expect(list.rows[0].status).toBe("open");
    expect(list.rows[0].print_count).toBe(6);
    expect(list.rows[0].printed_at).toBeTruthy();
    expect(list.rows[0].started_at).toBeNull();

    const events = await harness.query<{
      action: string;
      performed_by: string;
      details: Record<string, unknown>;
    }>(
      `select action, performed_by, details from public.pick_batch_events
       where pick_list_id = $1::uuid and action = 'register_print'
       order by created_at asc, id asc`,
      [pickListId]
    );
    expect(events.rows).toHaveLength(6);
    expect(events.rows.every((row) => row.performed_by === owner)).toBe(true);
    expect(events.rows.every((row) => row.details.startedPicking === false)).toBe(true);
    expect(
      events.rows.map((row) => Number(row.details.printCount)).sort((a, b) => a - b)
    ).toEqual([1, 2, 3, 4, 5, 6]);

    const order = await harness.query<{
      order_status: string;
      fulfillment_status: string;
      picking_status: string;
    }>(
      "select order_status, fulfillment_status, picking_status from public.orders where id = $1::uuid",
      [orderId]
    );
    expect(order.rows[0]).toEqual({
      order_status: "awaiting_fulfillment",
      fulfillment_status: "unfulfilled",
      picking_status: "ready",
    });
    const batchOrder = await harness.query<{ is_active: boolean }>(
      "select is_active from public.pick_batch_orders where pick_list_id = $1::uuid and order_id = $2::uuid",
      [pickListId, orderId]
    );
    expect(batchOrder.rows[0].is_active).toBe(true);
  });

  it("rejects cross-tenant transitioning and printing", async () => {
    const owner = await createUser();
    const outsider = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createItem({ businessId, sku: "CROSS-ITEM", quantity: 2, reserved: 1 });
    const orderId = await createOrder(businessId, "CROSS-ORDER");
    const orderItemId = await addOrderItem(businessId, orderId, itemId, 1);
    const pickListId = await seedPickList(businessId, orderId, orderItemId, itemId);

    await expect(
      harness.withAuth({ role: "authenticated", userId: outsider }, (client) =>
        client.query(
          "select public.transition_order_status_atomic($1::uuid, $2::uuid, 'shipped', null)",
          [businessId, orderId]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    await expect(
      harness.withAuth({ role: "authenticated", userId: outsider }, (client) =>
        client.query(
          "select public.register_pick_list_print_atomic($1::uuid, $2::uuid, null)",
          [businessId, pickListId]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    await expect(
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query(
          "select public.register_pick_list_print_atomic($1::uuid, $2::uuid, $3::uuid)",
          [businessId, pickListId, outsider]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });

    const unchanged = await harness.query<{ print_count: number; status: string }>(
      "select print_count, status from public.pick_lists where id = $1::uuid",
      [pickListId]
    );
    expect(unchanged.rows[0]).toEqual({ print_count: 0, status: "open" });
  });
});
