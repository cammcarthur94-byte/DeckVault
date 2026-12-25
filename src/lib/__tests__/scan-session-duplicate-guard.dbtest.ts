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

async function createSession(
  businessId: string,
  ownerId: string
): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.scan_sessions (id, business_id, created_by, name, status)
     values ($1::uuid, $2::uuid, $3::uuid, 'Test scan session', 'active')`,
    [id, businessId, ownerId]
  );
  return id;
}

async function createScanItem(params: {
  businessId: string;
  sessionId: string;
  catalogId: string;
}): Promise<string> {
  const id = randomUUID();
  await harness.query(
    `insert into public.scan_items
      (id, business_id, session_id, source_type, front_image_path, status,
       matched_catalog_id, idempotency_key,
       vision_raw)
     values ($1::uuid, $2::uuid, $3::uuid, 'mobile_qr', 'test/front.jpg', 'matched',
             $4::uuid, $5, $6::jsonb)`,
    [
      id,
      params.businessId,
      params.sessionId,
      params.catalogId,
      `idem-${id}`,
      JSON.stringify({
        language: "en",
        foilDetection: {
          verification_status: "verified",
          catalog_finish_label: "holofoil",
        },
      }),
    ]
  );
  return id;
}

function payload(sku: string, catalogId: string): string {
  return JSON.stringify({
    sku,
    card_catalog_id: catalogId,
    card_name: "Pikachu",
    game_slug: "pokemon",
    set_name: "Test Set",
    card_number: "25/100",
    language: "en",
    rarity: "Rare",
    finish: "holofoil",
    condition: "near_mint",
    currency: "USD",
  });
}

function callGuarded(params: {
  businessId: string;
  userId: string;
  scanItemId: string;
  catalogId: string;
  variantKey: string;
  sku: string;
  allowDuplicate?: boolean;
}) {
  return harness.withAuth({ role: "service_role" }, (client) =>
    client.query<{
      result: {
        status: string;
        existing_scan_item_id?: string;
        quantity?: number;
      };
    }>(
      `select public.add_scan_item_to_inventory_guarded(
         $1::uuid, $2::uuid, $3::uuid, $4, null, $5::jsonb, 1, null, $6, $7::boolean
       ) as result`,
      [
        params.businessId,
        params.userId,
        params.scanItemId,
        params.variantKey,
        payload(params.sku, params.catalogId),
        "test scan add",
        params.allowDuplicate ?? false,
      ]
    )
  );
}

describe("real PostgreSQL atomic session duplicate guard", () => {
  it("blocks a concurrent same-session same-variant save without adding stock", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const catalogId = await createCatalogCard();
    const sessionId = await createSession(businessId, owner);
    const itemA = await createScanItem({
      businessId,
      sessionId,
      catalogId,
    });
    const itemB = await createScanItem({
      businessId,
      sessionId,
      catalogId,
    });
    const variantKey = `${catalogId}|holofoil|en`;

    const [first, second] = await Promise.all([
      callGuarded({
        businessId,
        userId: owner,
        scanItemId: itemA,
        catalogId,
        variantKey,
        sku: "SCAN-DUP-A",
      }),
      callGuarded({
        businessId,
        userId: owner,
        scanItemId: itemB,
        catalogId,
        variantKey,
        sku: "SCAN-DUP-B",
      }),
    ]);

    const statuses = [
      first.rows[0].result.status,
      second.rows[0].result.status,
    ].sort();
    expect(statuses).toEqual(["added", "duplicate_blocked"]);

    const inventory = await harness.query<{ total: number; rows: number }>(
      `select coalesce(sum(quantity), 0)::int as total, count(*)::int as rows
       from public.inventory_items
       where business_id = $1::uuid and card_catalog_id = $2::uuid`,
      [businessId, catalogId]
    );
    expect(inventory.rows[0]).toEqual({ total: 1, rows: 1 });

    const movements = await harness.query<{ count: number }>(
      `select count(*)::int as count from public.inventory_movements
       where business_id = $1::uuid and reference_type = 'scan_item'
         and reference_id in ($2::uuid, $3::uuid)`,
      [businessId, itemA, itemB]
    );
    expect(movements.rows[0].count).toBe(1);

    // The blocked scan item stays matched so it can prompt the user instead.
    const blockedItemId =
      first.rows[0].result.status === "duplicate_blocked" ? itemA : itemB;
    const blockedRow = await harness.query<{ status: string }>(
      "select status from public.scan_items where id = $1::uuid",
      [blockedItemId]
    );
    expect(blockedRow.rows[0].status).toBe("matched");
  });

  it("allows an explicit duplicate copy and allows the same variant in another session", async () => {
    const owner = await createUser();
    const businessId = await createBusiness(owner);
    const catalogId = await createCatalogCard();
    const sessionId = await createSession(businessId, owner);
    const itemA = await createScanItem({ businessId, sessionId, catalogId });
    const itemB = await createScanItem({ businessId, sessionId, catalogId });
    const variantKey = `${catalogId}|holofoil|en`;

    await callGuarded({
      businessId,
      userId: owner,
      scanItemId: itemA,
      catalogId,
      variantKey,
      sku: "SCAN-ALLOW-A",
    });
    const blocked = await callGuarded({
      businessId,
      userId: owner,
      scanItemId: itemB,
      catalogId,
      variantKey,
      sku: "SCAN-ALLOW-B",
    });
    expect(blocked.rows[0].result.status).toBe("duplicate_blocked");

    const allowed = await callGuarded({
      businessId,
      userId: owner,
      scanItemId: itemB,
      catalogId,
      variantKey,
      sku: "SCAN-ALLOW-B",
      allowDuplicate: true,
    });
    expect(allowed.rows[0].result.status).toBe("added");

    const otherSessionId = await createSession(businessId, owner);
    const itemC = await createScanItem({
      businessId,
      sessionId: otherSessionId,
      catalogId,
    });
    const otherSession = await callGuarded({
      businessId,
      userId: owner,
      scanItemId: itemC,
      catalogId,
      variantKey,
      sku: "SCAN-ALLOW-C",
    });
    expect(otherSession.rows[0].result.status).toBe("added");

    const inventory = await harness.query<{ total: number }>(
      `select coalesce(sum(quantity), 0)::int as total
       from public.inventory_items
       where business_id = $1::uuid and card_catalog_id = $2::uuid`,
      [businessId, catalogId]
    );
    expect(inventory.rows[0].total).toBe(3);
  });
});
