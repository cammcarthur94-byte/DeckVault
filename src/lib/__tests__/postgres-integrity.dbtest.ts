import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { allocateSharedListingStock } from "@/lib/inventory/listing-allocation";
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

async function createUser(): Promise<string> {
  const id = randomUUID();
  await harness.query(
    "insert into auth.users (id, email) values ($1::uuid, $2)",
    [id, `${id.slice(0, 8)}@test.local`]
  );
  return id;
}

async function createBusiness(ownerId: string): Promise<string> {
  const id = randomUUID();
  await harness.query(
    "insert into public.businesses (id, name, slug, created_by) values ($1::uuid, $2, $3, $4::uuid)",
    [id, `Test Business ${id.slice(0, 6)}`, `test-${id}`, ownerId]
  );
  await harness.query(
    "insert into public.business_members (business_id, user_id, role) values ($1::uuid, $2::uuid, 'owner')",
    [id, ownerId]
  );
  return id;
}

async function createLocation(
  businessId: string,
  code: string
): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.inventory_locations
      (id, business_id, name, code, location_type, path)
     values ($1::uuid, $2::uuid, $3, $4, 'box', $4)`,
    [id, businessId, code, code]
  );
  return id;
}

async function createCatalogCard(): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.card_catalog
      (id, game_slug, external_provider, external_id, card_name, set_name, card_number, rarity, finish, printing)
     values ($1::uuid, 'pokemon', 'test', $2, 'Pikachu', 'Test Set', '25/100', 'Rare', 'holofoil', 'normal')`,
    [id, `test-${id}`]
  );
  return id;
}

async function createInventoryItem(params: {
  businessId: string;
  sku: string;
  quantity: number;
  locationId?: string | null;
  cardName?: string;
  finish?: string;
}): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.inventory_items
      (id, business_id, sku, card_name, game_slug, set_name, card_number,
       language, rarity, finish, condition, quantity, reserved_quantity,
       currency, location_id, listing_status, acquisition_cost,
       estimated_market_value)
     values
      ($1::uuid, $2::uuid, $3, $4, 'pokemon', 'Test Set', '25/100',
       'en', 'Rare', $5, 'near_mint', $6, 0, 'USD', $7::uuid, 'unlisted', 1.50, 5.00)`,
    [
      id,
      params.businessId,
      params.sku,
      params.cardName ?? "Pikachu",
      params.finish ?? "holofoil",
      params.quantity,
      params.locationId ?? null,
    ]
  );
  return id;
}

async function createScanItem(params: {
  businessId: string;
  catalogId: string;
  status?: string;
}): Promise<{ sessionId: string; scanItemId: string }> {
  const sessionId = randomUUID();
  await harness.query(
    `insert into public.scan_sessions (id, business_id, name, status)
     values ($1::uuid, $2::uuid, 'Test scan session', 'active')`,
    [sessionId, params.businessId]
  );
  const scanItemId = randomUUID();
  await harness.query(
    `insert into public.scan_items
      (id, business_id, session_id, source_type, front_image_path, status,
       matched_catalog_id, idempotency_key)
     values ($1::uuid, $2::uuid, $3::uuid, 'desktop_upload', 'test/front.jpg', $4,
             $5::uuid, $6)`,
    [
      scanItemId,
      params.businessId,
      sessionId,
      params.status ?? "matched",
      params.catalogId,
      `idem-${scanItemId}`,
    ]
  );
  return { sessionId, scanItemId };
}

function newScanItemPayload(sku: string): string {
  return JSON.stringify({
    sku,
    card_name: "Pikachu",
    game_slug: "pokemon",
    set_name: "Test Set",
    card_number: "25/100",
    language: "en",
    rarity: "Rare",
    finish: "holofoil",
    condition: "near_mint",
    currency: "USD",
    acquisition_cost: 1.5,
    estimated_market_value: 5,
  });
}

describe("real PostgreSQL inventory integrity", () => {
  it("serializes concurrent scan additions for one scan item", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const locationId = await createLocation(businessId, "CONC-1");
    const catalogId = await createCatalogCard();
    const { scanItemId } = await createScanItem({ businessId, catalogId });

    const call = () =>
      harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
        client.query<{ result: { status: string; quantity: number; sku?: string } }>(
          `select public.add_scan_item_to_inventory(
             $1::uuid, $2::uuid, $3::uuid, null, $4::jsonb, 1, $5::uuid, $6
           ) as result`,
          [
            businessId,
            owner,
            scanItemId,
            newScanItemPayload("SCAN-CONCURRENT"),
            locationId,
            "concurrent scan add",
          ]
        )
      );

    const [first, second] = await Promise.all([call(), call()]);
    const statuses = [first.rows[0].result.status, second.rows[0].result.status].sort();
    expect(statuses).toEqual(["added", "already_added"]);

    const inventory = await harness.query<{
      quantity: number;
      location_id: string;
    }>(
      "select quantity, location_id from public.inventory_items where business_id = $1::uuid",
      [businessId]
    );
    expect(inventory.rows).toHaveLength(1);
    expect(inventory.rows[0].quantity).toBe(1);
    expect(inventory.rows[0].location_id).toBe(locationId);

    const movements = await harness.query<{ count: string }>(
      `select count(*) from public.inventory_movements
       where business_id = $1::uuid and reference_type = 'scan_item' and reference_id = $2::uuid`,
      [businessId, scanItemId]
    );
    expect(Number(movements.rows[0].count)).toBe(1);

    const scan = await harness.query<{
      status: string;
      inventory_item_id: string | null;
    }>(
      "select status, inventory_item_id from public.scan_items where id = $1::uuid",
      [scanItemId]
    );
    expect(scan.rows[0].status).toBe("added_to_inventory");
    expect(scan.rows[0].inventory_item_id).toBeTruthy();
  });

  it("merges two concurrent scan saves for the same card variant into one stock row", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const locationId = await createLocation(businessId, "VARIANT-1");
    const catalogId = await createCatalogCard();
    const scanA = await createScanItem({ businessId, catalogId });
    const scanB = await createScanItem({ businessId, catalogId });

    const add = (scanItemId: string, sku: string) =>
      harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
        client.query<{
          result: { status: string; inventory_item_id: string; quantity: number };
        }>(
          `select public.add_scan_item_to_inventory(
             $1::uuid, $2::uuid, $3::uuid, null, $4::jsonb, 1, $5::uuid, $6
           ) as result`,
          [
            businessId,
            owner,
            scanItemId,
            newScanItemPayload(sku),
            locationId,
            "concurrent variant save",
          ]
        )
      );

    const [first, second] = await Promise.all([
      add(scanA.scanItemId, "VARIANT-A"),
      add(scanB.scanItemId, "VARIANT-B"),
    ]);
    expect(first.rows[0].result.status).toBe("added");
    expect(second.rows[0].result.status).toBe("added");
    expect(first.rows[0].result.inventory_item_id).toBe(
      second.rows[0].result.inventory_item_id
    );

    const inventory = await harness.query<{
      id: string;
      quantity: number;
      scan_variant_key: string | null;
    }>(
      "select id, quantity, scan_variant_key from public.inventory_items where business_id = $1::uuid",
      [businessId]
    );
    expect(inventory.rows).toHaveLength(1);
    expect(inventory.rows[0].quantity).toBe(2);
    expect(inventory.rows[0].scan_variant_key).toBeTruthy();

    const scans = await harness.query<{
      status: string;
      inventory_item_id: string | null;
    }>(
      "select status, inventory_item_id from public.scan_items where id = any($1::uuid[])",
      [[scanA.scanItemId, scanB.scanItemId]]
    );
    expect(scans.rows).toHaveLength(2);
    for (const row of scans.rows) {
      expect(row.status).toBe("added_to_inventory");
      expect(row.inventory_item_id).toBe(inventory.rows[0].id);
    }

    const movements = await harness.query<{ count: string }>(
      `select count(*) from public.inventory_movements
       where business_id = $1::uuid and reference_type = 'scan_item'
         and reference_id = any($2::uuid[])`,
      [businessId, [scanA.scanItemId, scanB.scanItemId]]
    );
    expect(Number(movements.rows[0].count)).toBe(2);
  });

  it("blocks duplicate scan variant keys but keeps manual duplicates for combine", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const catalogId = await createCatalogCard();
    const scan = await createScanItem({ businessId, catalogId });

    await harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
      client.query(
        `select public.add_scan_item_to_inventory(
           $1::uuid, $2::uuid, $3::uuid, null, $4::jsonb, 1, null, 'scan key seed'
         )`,
        [businessId, owner, scan.scanItemId, newScanItemPayload("KEY-SEED")]
      )
    );
    const seeded = await harness.query<{ scan_variant_key: string }>(
      "select scan_variant_key from public.inventory_items where business_id = $1::uuid",
      [businessId]
    );
    expect(seeded.rows[0].scan_variant_key).toBeTruthy();

    // A second scan-created row with the same variant key is rejected.
    await expect(
      harness.query(
        `insert into public.inventory_items
          (business_id, sku, card_name, game_slug, set_name, card_number,
           language, rarity, finish, condition, quantity, reserved_quantity,
           currency, listing_status, scan_variant_key)
         values ($1::uuid, 'KEY-DUP', 'Pikachu', 'pokemon', 'Test Set', '25/100',
           'en', 'Rare', 'holofoil', 'near_mint', 1, 0, 'USD', 'unlisted', $2)`,
        [businessId, seeded.rows[0].scan_variant_key]
      )
    ).rejects.toMatchObject({ code: "23505" });

    // Manual rows stay unkeyed, so legacy duplicates and combine still work.
    const manualA = await createInventoryItem({
      businessId,
      sku: "MANUAL-A",
      quantity: 1,
      finish: "reverse_holo",
    });
    const manualB = await createInventoryItem({
      businessId,
      sku: "MANUAL-B",
      quantity: 1,
      finish: "reverse_holo",
    });
    expect(manualA).toBeTruthy();
    expect(manualB).toBeTruthy();
  });

  it("applies duplicate marketplace stock events only once concurrently", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createInventoryItem({
      businessId,
      sku: "STOCK-1",
      quantity: 5,
    });
    const items = JSON.stringify([
      { inventory_item_id: itemId, quantity: 2 },
    ]);

    const call = () =>
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query<{ result: { status: string; oversold_quantity?: number } }>(
          `select public.apply_inventory_stock_event(
             $1::uuid, $2, 'ebay', 'ORDER-1', null, null, 'sale', $3::jsonb
           ) as result`,
          [businessId, "ebay:order:ORDER-1:sale", items]
        )
      );

    const [first, second] = await Promise.all([call(), call()]);
    const statuses = [first.rows[0].result.status, second.rows[0].result.status].sort();
    expect(statuses).toEqual(["duplicate", "processed"]);

    const inventory = await harness.query<{
      quantity: number;
      sold_quantity: number;
    }>(
      "select quantity, sold_quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(inventory.rows[0]).toEqual({ quantity: 3, sold_quantity: 2 });

    const movements = await harness.query<{ count: string }>(
      "select count(*) from public.inventory_movements where inventory_item_id = $1::uuid",
      [itemId]
    );
    expect(Number(movements.rows[0].count)).toBe(1);

    const events = await harness.query<{ count: string }>(
      "select count(*) from public.inventory_order_events where business_id = $1::uuid",
      [businessId]
    );
    expect(Number(events.rows[0].count)).toBe(1);
  });

  it("keeps simultaneous inventory edits and handles failures as atomic rollbacks", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const locationId = await createLocation(businessId, "EDIT-1");
    const catalogId = await createCatalogCard();
    const itemId = await createInventoryItem({
      businessId,
      sku: "EDIT-1",
      quantity: 10,
      locationId,
    });

    // Direct client writes are blocked by migration 0026; server operations
    // use the service-role client after authorization.
    const increment = () =>
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query(
          `update public.inventory_items
           set quantity = quantity + 1
           where id = $1::uuid and business_id = $2::uuid`,
          [itemId, businessId]
        )
      );
    await Promise.all([increment(), increment()]);

    const afterEdits = await harness.query<{ quantity: number }>(
      "select quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(afterEdits.rows[0].quantity).toBe(12);

    // Bind two scan items to the same existing inventory row concurrently.
    const scanA = await createScanItem({ businessId, catalogId });
    const scanB = await createScanItem({ businessId, catalogId });
    const addExisting = (scanItemId: string) =>
      harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
        client.query<{ result: { status: string; quantity: number } }>(
          `select public.add_scan_item_to_inventory(
             $1::uuid, $2::uuid, $3::uuid, $4::uuid, null, 1, $5::uuid, 'existing item'
           ) as result`,
          [businessId, owner, scanItemId, itemId, locationId]
        )
      );
    const adds = await Promise.all([
      addExisting(scanA.scanItemId),
      addExisting(scanB.scanItemId),
    ]);
    expect(adds.map((r) => r.rows[0].result.status)).toEqual(["added", "added"]);

    const afterAdds = await harness.query<{ quantity: number }>(
      "select quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(afterAdds.rows[0].quantity).toBe(14);

    // Force the movement insert to fail after the inventory quantity update.
    // The RPC must roll back the quantity, movement, and scan status together.
    const rollbackScan = await createScanItem({ businessId, catalogId });
    await harness.query(
      `create or replace function public.test_fail_scan_movement()
       returns trigger language plpgsql as $$
       begin
         raise exception 'forced movement failure';
       end;
       $$`
    );
    await harness.query(
      `create trigger test_fail_scan_movement
       before insert on public.inventory_movements
       for each row
       when (new.reference_type = 'scan_item' and new.reference_id = '${rollbackScan.scanItemId}'::uuid)
       execute function public.test_fail_scan_movement()`
    );

    await expect(addExisting(rollbackScan.scanItemId)).rejects.toThrow(
      /forced movement failure/i
    );
    await harness.query("drop trigger test_fail_scan_movement on public.inventory_movements");

    const afterRollback = await harness.query<{ quantity: number }>(
      "select quantity from public.inventory_items where id = $1::uuid",
      [itemId]
    );
    expect(afterRollback.rows[0].quantity).toBe(14);

    const rollbackMovements = await harness.query<{ count: string }>(
      `select count(*) from public.inventory_movements
       where reference_type = 'scan_item' and reference_id = $1::uuid`,
      [rollbackScan.scanItemId]
    );
    expect(Number(rollbackMovements.rows[0].count)).toBe(0);

    const rollbackItem = await harness.query<{
      status: string;
      inventory_item_id: string | null;
    }>(
      "select status, inventory_item_id from public.scan_items where id = $1::uuid",
      [rollbackScan.scanItemId]
    );
    expect(rollbackItem.rows[0]).toEqual({
      status: "matched",
      inventory_item_id: null,
    });
  });

  it("merges duplicate inventory atomically, idempotently, and preserves marketplace mappings", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const locA = await createLocation(businessId, "MERGE-A");
    const locB = await createLocation(businessId, "MERGE-B");
    const canonicalId = await createInventoryItem({
      businessId,
      sku: "MERGE-1",
      quantity: 2,
      locationId: locA,
    });
    const sourceId = await createInventoryItem({
      businessId,
      sku: "MERGE-2",
      quantity: 3,
      locationId: locB,
    });

    const connectionId = randomUUID();
    await harness.query(
      `insert into public.marketplace_connections
        (id, business_id, provider, region, status)
       values ($1::uuid, $2::uuid, 'ebay', 'US', 'connected')`,
      [connectionId, businessId]
    );
    const listingId = randomUUID();
    await harness.query(
      `insert into public.marketplace_listings
        (id, business_id, connection_id, inventory_item_id, external_listing_id, sku, title, listing_price, quantity, status)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'ext-merge-1', 'MERGE-2', 'Pikachu', 5, 3, 'active')`,
      [listingId, businessId, connectionId, sourceId]
    );

    const requestKey = `merge-${randomUUID()}`;
    const merge = () =>
      harness.withAuth({ role: "authenticated", userId: owner }, (client) =>
        client.query<{
          result: {
            status: string;
            duplicate_request?: boolean;
            finalQuantity?: number;
          };
        }>(
          `select public.combine_inventory_items(
             $1::uuid, $2::uuid, $3, $4::uuid[], $5::uuid, 'keep', null, '{}'::jsonb
           ) as result`,
          [businessId, owner, requestKey, [canonicalId, sourceId], canonicalId]
        )
      );

    const [first, second] = await Promise.all([merge(), merge()]);
    const results = [first.rows[0].result, second.rows[0].result];
    expect(results.every((result) => result.status === "ok")).toBe(true);
    expect(results.map((result) => Boolean(result.duplicate_request)).sort()).toEqual([
      false,
      true,
    ]);

    const items = await harness.query<{
      id: string;
      quantity: number;
      archived_at: string | null;
      merged_into_item_id: string | null;
    }>(
      `select id, quantity, archived_at, merged_into_item_id
       from public.inventory_items
       where business_id = $1::uuid order by id`,
      [businessId]
    );
    const canonical = items.rows.find((row) => row.id === canonicalId);
    const source = items.rows.find((row) => row.id === sourceId);
    expect(canonical).toMatchObject({ quantity: 5, archived_at: null, merged_into_item_id: null });
    expect(source).toMatchObject({ quantity: 0, merged_into_item_id: canonicalId });
    expect(source?.archived_at).toBeTruthy();

    const merges = await harness.query<{ count: string }>(
      "select count(*) from public.inventory_merges where business_id = $1::uuid and request_key = $2",
      [businessId, requestKey]
    );
    expect(Number(merges.rows[0].count)).toBe(1);

    const allocations = await harness.query<{
      location_id: string;
      quantity: number;
    }>(
      `select location_id, quantity from public.inventory_item_locations
       where business_id = $1::uuid and inventory_item_id = $2::uuid
       order by quantity desc`,
      [businessId, canonicalId]
    );
    expect(allocations.rows).toEqual([
      { location_id: locB, quantity: 3 },
      { location_id: locA, quantity: 2 },
    ]);

    const listing = await harness.query<{ inventory_item_id: string }>(
      "select inventory_item_id from public.marketplace_listings where id = $1::uuid",
      [listingId]
    );
    expect(listing.rows[0].inventory_item_id).toBe(canonicalId);
  });

  it("enforces one active marketplace publish claim per target and tenant isolation", async () => {
    const ownerA = await createUser();
    const ownerB = await createUser();
    const businessA = await createBusiness(ownerA);
    const connectionA = randomUUID();
    await harness.query(
      `insert into public.marketplace_connections
        (id, business_id, provider, region, status)
       values ($1::uuid, $2::uuid, 'ebay', 'US', 'connected')`,
      [connectionA, businessA]
    );
    const itemA = await createInventoryItem({
      businessId: businessA,
      sku: "CLAIM-ITEM",
      quantity: 1,
    });
    const listingA = randomUUID();
    await harness.query(
      `insert into public.marketplace_listings
        (id, business_id, connection_id, inventory_item_id, external_listing_id, sku, title, listing_price, quantity, status)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, null, 'CLAIM-ITEM', 'Pikachu', 5, 1, 'draft')`,
      [listingA, businessA, connectionA, itemA]
    );

    // Publish claims are server-managed; server operations write as service_role
    // while tenant reads remain scoped by RLS.
    const insertClaim = (idempotencyKey: string) =>
      harness.withAuth({ role: "service_role" }, (client) =>
        client.query<{ id: string }>(
          `insert into public.marketplace_publish_claims
            (business_id, connection_id, provider, marketplace_id, inventory_item_id,
             listing_id, sku, idempotency_key, status, attempts, lease_expires_at)
           values
            ($1::uuid, $2::uuid, 'ebay', 'EBAY_US', $3::uuid, $4::uuid,
             'CLAIM-ITEM', $5, 'claimed', 1, now() + interval '2 minutes')
           returning id`,
          [businessA, connectionA, itemA, listingA, idempotencyKey]
        )
      );

    const settled = await Promise.allSettled([
      insertClaim("claim-key-a"),
      insertClaim("claim-key-b"),
    ]);
    expect(settled.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejection = settled.find((result) => result.status === "rejected");
    expect(rejection && rejection.status === "rejected" ? (rejection.reason as { code?: string }).code : null).toBe(
      "23505"
    );

    const claimsA = await harness.query<{ count: string }>(
      "select count(*) from public.marketplace_publish_claims where business_id = $1::uuid",
      [businessA]
    );
    expect(Number(claimsA.rows[0].count)).toBe(1);

    const visibleToB = await harness.withAuth(
      { role: "authenticated", userId: ownerB },
      (client) =>
        client.query<{ count: string }>(
          "select count(*) from public.marketplace_publish_claims where business_id = $1::uuid",
          [businessA]
        )
    );
    expect(Number(visibleToB.rows[0].count)).toBe(0);

    await expect(
      harness.withAuth({ role: "authenticated", userId: ownerB }, (client) =>
        client.query(
          `insert into public.marketplace_publish_claims
            (business_id, connection_id, provider, marketplace_id, inventory_item_id,
             listing_id, sku, idempotency_key, status, attempts, lease_expires_at)
           values
            ($1::uuid, $2::uuid, 'ebay', 'EBAY_US', $3::uuid, $4::uuid,
             'CLAIM-ITEM', 'cross-tenant-claim', 'claimed', 1, now() + interval '2 minutes')`,
          [businessA, connectionA, itemA, listingA]
        )
      )
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("allocates shared stock across listings and enforces queue uniqueness", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const itemId = await createInventoryItem({
      businessId,
      sku: "SHARED-1",
      quantity: 5,
    });

    const connection1 = randomUUID();
    const connection2 = randomUUID();
    for (const [connectionId, provider] of [
      [connection1, "ebay"],
      [connection2, "shopify"],
    ] as const) {
      await harness.query(
        `insert into public.marketplace_connections
          (id, business_id, provider, region, status)
         values ($1::uuid, $2::uuid, $3, 'US', 'connected')`,
        [connectionId, businessId, provider]
      );
    }

    const listing1 = randomUUID();
    const listing2 = randomUUID();
    const duplicateListing = randomUUID();
    for (const [id, connectionId, externalId, sku] of [
      [listing1, connection1, "ext-1", "SHARED-1-A"],
      [listing2, connection2, "ext-2", "SHARED-1-B"],
      [duplicateListing, connection1, null, "SHARED-1-C"],
    ] as const) {
      await harness.query(
        `insert into public.marketplace_listings
          (id, business_id, connection_id, inventory_item_id, external_listing_id, sku, title, listing_price, quantity, status)
         values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, 'Pikachu', 5, 5, 'active')`,
        [id, businessId, connectionId, itemId, externalId, sku]
      );
    }

    const targets = allocateSharedListingStock({
      availableQuantity: 5,
      listings: [
        { id: listing1, connection_id: connection1, inventory_item_id: itemId, status: "active", external_listing_id: "ext-1" },
        { id: listing2, connection_id: connection2, inventory_item_id: itemId, status: "active", external_listing_id: "ext-2" },
        { id: duplicateListing, connection_id: connection1, inventory_item_id: itemId, status: "active", external_listing_id: null },
      ],
    });

    const canonicalTargets = targets.filter((target) => target.canonical);
    expect(canonicalTargets).toHaveLength(2);
    expect(canonicalTargets.reduce((sum, target) => sum + target.targetQuantity, 0)).toBe(5);
    expect(canonicalTargets.map((target) => target.targetQuantity).sort((a, b) => a - b)).toEqual([2, 3]);
    expect(canonicalTargets.every((target) => target.action === "set_quantity")).toBe(true);

    const duplicateTarget = targets.find((target) => target.listingId === duplicateListing);
    expect(duplicateTarget).toMatchObject({
      targetQuantity: 0,
      isDuplicate: true,
      reason: "duplicate_listing_stock_guard",
    });

    const queueInsert = (listingId: string, targetQuantity: number) =>
      harness.query(
        `insert into public.inventory_sync_queue
          (business_id, connection_id, listing_id, inventory_item_id, provider,
           action, target_quantity, reason, status)
         values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'ebay',
                 'set_quantity', $5, 'shared_stock_test', 'pending')
         returning id`,
        [
          businessId,
          listingId === listing2 ? connection2 : connection1,
          listingId,
          itemId,
          targetQuantity,
        ]
      );

    await Promise.all(
      canonicalTargets.map((target) => queueInsert(target.listingId, target.targetQuantity))
    );
    await expect(
      queueInsert(listing1, canonicalTargets.find((t) => t.listingId === listing1)?.targetQuantity ?? 0)
    ).rejects.toMatchObject({ code: "23505" });

    const queueSum = await harness.query<{ total: string }>(
      `select coalesce(sum(target_quantity), 0) as total
       from public.inventory_sync_queue
       where business_id = $1::uuid and status = 'pending' and action = 'set_quantity'`,
      [businessId]
    );
    expect(Number(queueSum.rows[0].total)).toBe(5);
  });
});
