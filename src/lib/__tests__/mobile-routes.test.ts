import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";
import { buildSessionVariantKey } from "@/lib/scanning/finish";

const mocks = vi.hoisted(() => ({
  fake: null as FakeSupabase | null,
  user: null as { id: string } | null,
  adminEnabled: true,
  rateBlocked: null as Response | null,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(() =>
    mocks.adminEnabled && mocks.fake ? mocks.fake.client : null
  ),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => {
    if (!mocks.fake) return null;
    return {
      ...mocks.fake.client,
      auth: {
        getUser: async () => ({ data: { user: mocks.user } }),
      },
    };
  }),
}));

vi.mock("@/lib/api/rate-limit-guard", () => ({
  enforceRateLimit: vi.fn(async () => ({
    blocked: mocks.rateBlocked,
    headers: { "x-ratelimit-remaining": "9" },
    requestId: "req-1",
  })),
}));

vi.mock("@/lib/scanning/persist", () => ({
  recomputeSessionCounters: vi.fn(async () => undefined),
}));

vi.mock("@/lib/scanning/job-queue", () => ({
  enqueueScanRecognitionJob: vi.fn(async () => ({ ok: true })),
  processQueuedScanJobs: vi.fn(async () => undefined),
}));

vi.mock("@/lib/settings/preferences", () => ({
  getPreferencesForBusiness: vi.fn(() => ({})),
}));

vi.mock("@/lib/entitlements", () => ({
  consumeScanUsage: vi.fn(async () => ({ allowed: true })),
  scanQuotaExceededMessage: vi.fn(() => "Scan quota reached."),
}));

vi.mock("@/lib/monitoring/logger", () => ({
  logEvent: vi.fn(),
  recordBackgroundJobFailure: vi.fn(),
  recordOperationalError: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

import { POST as saveMobileScan } from "@/app/api/scanning/mobile/[token]/save/route";
import { PATCH as endMobileSession } from "@/app/api/scanning/mobile/[token]/route";
import { GET as syncMobileScan } from "@/app/api/scanning/mobile/[token]/sync/route";

const BIZ_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const SCAN_A = "33333333-3333-4333-8333-333333333333";
const SCAN_B = "44444444-4444-4444-8444-444444444444";
const SCAN_C = "55555555-5555-4555-8555-555555555555";
const CAT_ID = "66666666-6666-4666-8666-666666666666";
const LONG_TOKEN = "a".repeat(40);
const SHORT_TOKEN = "short-token";

function freshSession(overrides: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  return {
    id: SESSION_ID,
    business_id: BIZ_ID,
    qr_token: LONG_TOKEN,
    status: "active",
    created_by: "creator-user-1",
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function scanItem(
  id: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    id,
    business_id: BIZ_ID,
    session_id: SESSION_ID,
    status: "matched",
    matched_catalog_id: CAT_ID,
    matched_card: {
      id: CAT_ID,
      card_name: "Pikachu",
      game_slug: "pokemon",
      set_name: "Base Set",
      card_number: "58/102",
      rarity: "Rare",
      finish: "holofoil",
      printing: "normal",
      language: "en",
      image_url: null,
    },
    vision_raw: { verificationTier: "verified" },
    condition_estimate: "near_mint",
    market_price_snapshot: 5,
    currency: "USD",
    ...overrides,
  };
}

function makeSaveFake(options?: {
  session?: Record<string, unknown> | null;
  items?: Record<string, unknown>[];
}) {
  const session =
    options && "session" in options ? options.session : freshSession();
  const items = options?.items ?? [scanItem(SCAN_A)];
  const fake = createFakeSupabase({
    tables: {
      scan_sessions: session ? [session] : [],
      businesses: [{ id: BIZ_ID, sku_prefix: "DL", base_currency: "USD" }],
      scan_items: items,
      inventory_items: [],
      inventory_movements: [],
    },
    rpc: (fn, args, tables) => {
      if (fn === "undo_scan_item_inventory_add") {
        const scan = tables.scan_items.find(
          (row) =>
            row.id === args.p_scan_item_id &&
            row.business_id === args.p_business_id
        );
        if (!scan) {
          return { data: { status: "not_found" }, error: null };
        }
        if (scan.status !== "added_to_inventory") {
          return { data: { status: "not_added" }, error: null };
        }
        const movementIndex = tables.inventory_movements.findIndex(
          (row) =>
            row.business_id === args.p_business_id &&
            row.reference_type === "scan_item" &&
            row.reference_id === args.p_scan_item_id
        );
        if (movementIndex < 0) {
          return { data: { status: "not_found" }, error: null };
        }
        const movement = tables.inventory_movements[movementIndex];
        const inventory = tables.inventory_items.find(
          (row) => row.id === movement.inventory_item_id
        );
        if (!inventory) {
          return { data: { status: "not_found" }, error: null };
        }
        if (Number(inventory.reserved_quantity ?? 0) > 0) {
          return { data: { status: "conflict" }, error: null };
        }
        const qty = Math.max(1, Number(movement.quantity_delta) || 1);
        inventory.quantity = Number(inventory.quantity ?? 0) - qty;
        tables.inventory_movements.splice(movementIndex, 1);
        if (Number(inventory.quantity) <= 0) {
          tables.inventory_items = tables.inventory_items.filter(
            (row) => row.id !== inventory.id
          );
        } else {
          tables.inventory_movements.push({
            id: `mv-undo-${tables.inventory_movements.length + 1}`,
            business_id: args.p_business_id,
            inventory_item_id: inventory.id,
            quantity_delta: -qty,
            movement_type: "manual_adjustment",
            reference_type: "scan_item_undo",
            reference_id: args.p_scan_item_id,
          });
        }
        scan.status = "matched";
        scan.inventory_item_id = null;
        return {
          data: {
            status: "undone",
            inventory_item_id: inventory.id,
            quantity: inventory.quantity,
          },
          error: null,
        };
      }
      if (
        fn !== "add_scan_item_to_inventory" &&
        fn !== "add_scan_item_to_inventory_guarded"
      ) {
        return { data: null, error: { message: `Unexpected RPC ${fn}` } };
      }
      const scan = tables.scan_items.find(
        (row) => row.id === args.p_scan_item_id && row.business_id === args.p_business_id
      );
      if (fn === "add_scan_item_to_inventory_guarded" && scan) {
        const variantKey =
          typeof args.p_variant_key === "string" && args.p_variant_key
            ? args.p_variant_key
            : null;
        if (variantKey && args.p_allow_duplicate !== true) {
          const duplicate = tables.scan_items.find((row) => {
            if (
              row.business_id !== args.p_business_id ||
              row.session_id !== scan.session_id ||
              row.id === scan.id ||
              row.status !== "added_to_inventory"
            ) {
              return false;
            }
            const card =
              (row.matched_card as Record<string, unknown> | null) ?? null;
            return (
              buildSessionVariantKey(
                row,
                card
                  ? {
                      id: card.id as string | null,
                      finish: card.finish as string | null,
                      language: card.language as string | null,
                      language_source:
                        (card.language_source as
                          | "provider_verified"
                          | "provider_default"
                          | "unknown"
                          | null) ?? null,
                    }
                  : null,
                (row.matched_catalog_id as string | null) ?? null
              ) === variantKey
            );
          });
          if (duplicate) {
            return {
              data: {
                status: "duplicate_blocked",
                existing_scan_item_id: duplicate.id,
                variant_key: variantKey,
                error: "Already scanned this card in this session.",
              },
              error: null,
            };
          }
        }
      }
      if (!scan) {
        return {
          data: { status: "not_found", error: "Scan item not found." },
          error: null,
        };
      }
      const existingMovement = tables.inventory_movements.find(
        (row) =>
          row.business_id === args.p_business_id &&
          row.reference_type === "scan_item" &&
          row.reference_id === args.p_scan_item_id
      );
      if (existingMovement || scan.status === "added_to_inventory") {
        scan.status = "added_to_inventory";
        const invId =
          existingMovement?.inventory_item_id ?? scan.inventory_item_id ?? null;
        if (invId) scan.inventory_item_id = invId;
        return {
          data: { status: "already_added", inventory_item_id: invId, quantity: 0 },
          error: null,
        };
      }
      const qty = Math.max(1, Number(args.p_quantity) || 1);
      let inventory = args.p_existing_inventory_item_id
        ? tables.inventory_items.find(
            (row) =>
              row.id === args.p_existing_inventory_item_id &&
              row.business_id === args.p_business_id
          )
        : undefined;
      if (inventory) {
        inventory.quantity = Number(inventory.quantity ?? 0) + qty;
      } else {
        const newItem = (args.p_new_item ?? {}) as Record<string, unknown>;
        inventory = {
          id: `inv-${tables.inventory_items.length + 1}`,
          business_id: args.p_business_id,
          ...newItem,
          quantity: qty,
          reserved_quantity: 0,
          location_id: args.p_location_id ?? null,
        };
        tables.inventory_items.push(inventory);
      }
      tables.inventory_movements.push({
        id: `mv-${tables.inventory_movements.length + 1}`,
        business_id: args.p_business_id,
        inventory_item_id: inventory.id,
        quantity_delta: qty,
        movement_type: "scan_in",
        reference_type: "scan_item",
        reference_id: args.p_scan_item_id,
        performed_by: args.p_user_id ?? null,
      });
      scan.status = "added_to_inventory";
      scan.inventory_item_id = inventory.id;
      return {
        data: {
          status: "added",
          inventory_item_id: inventory.id,
          sku: inventory.sku,
          quantity: qty,
        },
        error: null,
      };
    },
  });
  mocks.fake = fake;
  return fake;
}

function makeEndFake(
  session: Record<string, unknown> | null,
  items: Record<string, unknown>[] = []
) {
  const fake = createFakeSupabase({
    tables: {
      scan_sessions: session ? [session] : [],
      scan_items: items,
      inventory_items: [],
      inventory_movements: [],
    },
  });
  mocks.fake = fake;
  return fake;
}

function saveRequest(
  token: string,
  scanItemIds: string[],
  extra?: Record<string, unknown>
) {
  return new Request(`http://localhost/api/scanning/mobile/${token}/save`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...(scanItemIds.length > 0 ? { scanItemIds } : {}),
      ...extra,
    }),
  });
}

function endRequest(token: string, body: unknown = { status: "completed" }) {
  return new Request(`http://localhost/api/scanning/mobile/${token}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const saveContext = (token = LONG_TOKEN) => ({
  params: Promise.resolve({ token }),
});
const endContext = (token = LONG_TOKEN) => ({
  params: Promise.resolve({ token }),
});

beforeEach(() => {
  mocks.fake = null;
  mocks.user = null;
  mocks.adminEnabled = true;
  mocks.rateBlocked = null;
});

describe("POST mobile save route", () => {
  it("rejects missing authentication for a short token", async () => {
    const fake = makeSaveFake({ session: freshSession({ qr_token: SHORT_TOKEN }) });
    const res = await saveMobileScan(
      saveRequest(SHORT_TOKEN, [SCAN_A]),
      saveContext(SHORT_TOKEN)
    );
    expect(res.status).toBe(401);
    expect(fake.tables.inventory_items).toHaveLength(0);
  });

  it("rejects missing authentication when no admin client is configured", async () => {
    mocks.adminEnabled = false;
    makeSaveFake();
    const res = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A]),
      saveContext()
    );
    expect(res.status).toBe(401);
  });

  it("allows a signed-in user on a short token and saves a verified match", async () => {
    mocks.user = { id: "user-1" };
    const fake = makeSaveFake({ session: freshSession({ qr_token: SHORT_TOKEN }) });
    const res = await saveMobileScan(
      saveRequest(SHORT_TOKEN, [SCAN_A]),
      saveContext(SHORT_TOKEN)
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.results).toEqual([
      expect.objectContaining({
        scanItemId: SCAN_A,
        status: "added",
        inventoryItemId: "inv-1",
        variantKey: `${CAT_ID}|holofoil|en`,
      }),
    ]);
    expect(fake.tables.inventory_items).toHaveLength(1);
    expect(fake.tables.inventory_items[0].quantity).toBe(1);
    expect(fake.tables.scan_items[0].status).toBe("added_to_inventory");
    expect(res.headers.get("x-ratelimit-remaining")).toBe("9");
  });

  it.each([
    ["paused", 409],
    ["completed", 410],
    ["canceled", 410],
  ])("blocks saving when the session is %s", async (status, expected) => {
    const fake = makeSaveFake({ session: freshSession({ status }) });
    const res = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A]),
      saveContext()
    );
    expect(res.status).toBe(expected);
    expect(fake.tables.inventory_items).toHaveLength(0);
    expect(fake.tables.scan_items[0].status).toBe("matched");
  });

  it("blocks saving when the session has expired", async () => {
    const old = "2020-01-01T00:00:00.000Z";
    const fake = makeSaveFake({
      session: freshSession({ created_at: old, updated_at: old }),
    });
    const res = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A]),
      saveContext()
    );
    expect(res.status).toBe(410);
    expect(fake.tables.inventory_items).toHaveLength(0);
  });

  it("returns 404 for an unknown token and 400 for invalid input", async () => {
    makeSaveFake({ session: null });
    const missing = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A]),
      saveContext()
    );
    expect(missing.status).toBe(404);

    makeSaveFake();
    const invalid = await saveMobileScan(
      saveRequest(LONG_TOKEN, ["not-a-uuid"]),
      saveContext()
    );
    expect(invalid.status).toBe(400);
  });

  it("returns 429 from the rate limiter without touching inventory", async () => {
    mocks.rateBlocked = new Response(
      JSON.stringify({ error: "Too many requests." }),
      { status: 429, headers: { "content-type": "application/json" } }
    );
    const fake = makeSaveFake();
    const res = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A]),
      saveContext()
    );
    expect(res.status).toBe(429);
    expect(fake.tables.inventory_items).toHaveLength(0);
    expect(fake.tables.scan_items[0].status).toBe("matched");
  });

  it("routes low-confidence and review items to review without saving", async () => {
    const fake = makeSaveFake({
      items: [
        scanItem(SCAN_A, {
          status: "matched",
          vision_raw: { verificationTier: "possible_match" },
        }),
        scanItem(SCAN_B, {
          status: "matched",
          vision_raw: { verificationTier: "unidentified" },
        }),
        scanItem(SCAN_C, {
          status: "needs_review",
          review_reason: "Card number is not readable.",
        }),
      ],
    });
    const res = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A, SCAN_B, SCAN_C]),
      saveContext()
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.results.map((r: { scanItemId: string; status: string }) => r.status)).toEqual([
      "needs_review",
      "needs_review",
      "needs_review",
    ]);
    expect(body.results[0].error).toContain("Low-confidence");
    expect(body.results[2].error).toBe("Card number is not readable.");
    expect(fake.tables.inventory_items).toHaveLength(0);
    expect(fake.tables.inventory_movements).toHaveLength(0);
    expect(fake.tables.scan_items.every((row) => row.status !== "added_to_inventory")).toBe(
      true
    );
  });

  it("is idempotent when the same save request is sent twice at once", async () => {
    const fake = makeSaveFake();
    const [first, second] = await Promise.all([
      saveMobileScan(saveRequest(LONG_TOKEN, [SCAN_A]), saveContext()),
      saveMobileScan(saveRequest(LONG_TOKEN, [SCAN_A]), saveContext()),
    ]);
    const bodies = await Promise.all([first.json(), second.json()]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(
      bodies
        .map((body) => body.results[0].status)
        .sort()
    ).toEqual(["added", "already_added"]);
    expect(fake.tables.inventory_items).toHaveLength(1);
    expect(fake.tables.inventory_items[0].quantity).toBe(1);
    expect(fake.tables.inventory_movements).toHaveLength(1);
    expect(fake.tables.scan_items[0].status).toBe("added_to_inventory");
  });

  it("returns already_added on a sequential retry with no extra stock", async () => {
    const fake = makeSaveFake();
    const first = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A]),
      saveContext()
    );
    const second = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A]),
      saveContext()
    );
    expect((await first.json()).results[0].status).toBe("added");
    const retry = await second.json();
    expect(retry.results[0].status).toBe("already_added");
    expect(fake.tables.inventory_items[0].quantity).toBe(1);
    expect(fake.tables.inventory_movements).toHaveLength(1);
  });

  it("persists and merges a verified foil finish without finish_override", async () => {
    const catalogCard = {
      id: CAT_ID,
      card_name: "Pikachu",
      game_slug: "pokemon",
      set_name: "Base Set",
      card_number: "58/102",
      rarity: "Rare",
      finish: "normal",
      printing: "normal",
      language: "en",
      image_url: null,
    };
    const verifiedVision = {
      verificationTier: "verified",
      foilDetection: {
        verification_status: "verified",
        catalog_finish_label: "reverse_holo",
      },
    };
    const fake = makeSaveFake({
      items: [
        scanItem(SCAN_A, {
          matched_card: catalogCard,
          vision_raw: verifiedVision,
        }),
        scanItem(SCAN_B, {
          matched_card: catalogCard,
          vision_raw: verifiedVision,
        }),
      ],
    });

    const first = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A]),
      saveContext()
    );
    expect(first.status).toBe(200);
    expect((await first.json()).results[0].variantKey).toBe(
      `${CAT_ID}|reverse_holo|en`
    );
    expect(fake.tables.inventory_items).toHaveLength(1);
    expect(fake.tables.inventory_items[0].finish).toBe("reverse_holo");
    expect(fake.tables.scan_items[0].finish_override ?? null).toBeNull();

    const blocked = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_B]),
      saveContext()
    );
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).code).toBe("DUPLICATE_IN_SESSION");

    const allowed = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_B], { allowDuplicateInSession: true }),
      saveContext()
    );
    expect(allowed.status).toBe(200);
    expect((await allowed.json()).results[0].status).toBe("added");
    expect(fake.tables.inventory_items).toHaveLength(1);
    expect(fake.tables.inventory_items[0].finish).toBe("reverse_holo");
    expect(fake.tables.inventory_items[0].quantity).toBe(2);
  });

  it("persists a verified MTG technique finish on save and duplicate merge without finish_override", async () => {
    const catalogCard = {
      id: CAT_ID,
      card_name: "Lightning Bolt",
      game_slug: "mtg",
      set_name: "Foundations",
      card_number: "137",
      rarity: "Common",
      finish: "nonfoil",
      printing: "normal",
      language: "en",
      image_url: null,
    };
    const verifiedVision = {
      verificationTier: "verified",
      foilDetection: {
        status: "verified",
        verification_status: "verified",
        catalog_finish_label: "surge_foil",
        pattern_subtype: "surge",
        surface_type: "overlay_pattern",
      },
    };
    const fake = makeSaveFake({
      items: [
        scanItem(SCAN_A, {
          matched_card: catalogCard,
          vision_raw: verifiedVision,
        }),
        scanItem(SCAN_B, {
          matched_card: catalogCard,
          vision_raw: verifiedVision,
        }),
      ],
    });

    const first = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A]),
      saveContext()
    );
    expect(first.status).toBe(200);
    expect((await first.json()).results[0].variantKey).toBe(
      `${CAT_ID}|surge_foil|en`
    );
    expect(fake.tables.inventory_items).toHaveLength(1);
    expect(fake.tables.inventory_items[0].finish).toBe("surge_foil");
    expect(fake.tables.scan_items[0].finish_override ?? null).toBeNull();

    const allowed = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_B], { allowDuplicateInSession: true }),
      saveContext()
    );
    expect(allowed.status).toBe(200);
    expect(fake.tables.inventory_items).toHaveLength(1);
    expect(fake.tables.inventory_items[0].finish).toBe("surge_foil");
    expect(fake.tables.inventory_items[0].quantity).toBe(2);
  });

  it("records the session creator as the inventory movement operator", async () => {
    const fake = makeSaveFake();
    const res = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A]),
      saveContext()
    );
    expect(res.status).toBe(200);
    expect(fake.tables.inventory_movements[0].performed_by).toBe(
      "creator-user-1"
    );
  });

  it("returns 409 with accumulated results when a batch hits a duplicate", async () => {
    const card = {
      id: CAT_ID,
      card_name: "Pikachu",
      game_slug: "pokemon",
      set_name: "Base Set",
      card_number: "58/102",
      rarity: "Rare",
      finish: "normal",
      printing: "normal",
      language: "en",
      image_url: null,
    };
    const fake = makeSaveFake({
      items: [
        scanItem(SCAN_A, { matched_card: card }),
        scanItem(SCAN_B, { matched_card: card }),
      ],
    });
    const res = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A, SCAN_B]),
      saveContext()
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("DUPLICATE_IN_SESSION");
    expect(body.scanItemId).toBe(SCAN_B);
    expect(body.results.map((r: { status: string }) => r.status)).toEqual([
      "added",
      "duplicate_blocked",
    ]);
    expect(body.results[0].scanItemId).toBe(SCAN_A);
    expect(body.results[1].scanItemId).toBe(SCAN_B);
    expect(fake.tables.inventory_items).toHaveLength(1);
    expect(fake.tables.inventory_items[0].quantity).toBe(1);
    expect(
      fake.tables.scan_items.find((row) => row.id === SCAN_A)?.status
    ).toBe("added_to_inventory");
  });

  it("blocks the second of two concurrent same-variant saves with duplicate_blocked and adds stock once", async () => {
    const fake = makeSaveFake({
      items: [scanItem(SCAN_A), scanItem(SCAN_B)],
    });
    const [first, second] = await Promise.all([
      saveMobileScan(
        saveRequest(LONG_TOKEN, [SCAN_A]),
        saveContext()
      ),
      saveMobileScan(
        saveRequest(LONG_TOKEN, [SCAN_B]),
        saveContext()
      ),
    ]);
    const responses = [first, second];
    const statuses = responses.map((res) => res.status).sort();
    expect(statuses).toEqual([200, 409]);
    const blocked = responses.find((res) => res.status === 409)!;
    const blockedBody = await blocked.json();
    expect(blockedBody.code).toBe("DUPLICATE_IN_SESSION");
    expect(blockedBody.results[0].status).toBe("duplicate_blocked");
    expect(fake.tables.inventory_items).toHaveLength(1);
    expect(fake.tables.inventory_items[0].quantity).toBe(1);
    expect(fake.tables.inventory_movements).toHaveLength(1);
  });

  it("discards a duplicate scan without adding stock", async () => {
    const fake = makeSaveFake({
      items: [scanItem(SCAN_A), scanItem(SCAN_B)],
    });
    await saveMobileScan(saveRequest(LONG_TOKEN, [SCAN_A]), saveContext());
    const res = await saveMobileScan(
      saveRequest(LONG_TOKEN, [], { discardScanItemIds: [SCAN_B] }),
      saveContext()
    );
    expect(res.status).toBe(200);
    expect((await res.json()).discarded).toBe(1);
    expect(fake.tables.scan_items.find((row) => row.id === SCAN_B)?.status).toBe(
      "needs_review"
    );
    expect(fake.tables.inventory_items[0].quantity).toBe(1);
  });

  it("undoes a confirmed duplicate copy and restores stock", async () => {
    const fake = makeSaveFake({
      items: [scanItem(SCAN_A), scanItem(SCAN_B)],
    });
    await saveMobileScan(saveRequest(LONG_TOKEN, [SCAN_A]), saveContext());
    const added = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_B], { allowDuplicateInSession: true }),
      saveContext()
    );
    expect(added.status).toBe(200);
    expect(fake.tables.inventory_items[0].quantity).toBe(2);

    const undoRes = await saveMobileScan(
      saveRequest(LONG_TOKEN, [], { undoScanItemId: SCAN_B }),
      saveContext()
    );
    expect(undoRes.status).toBe(200);
    expect((await undoRes.json()).undo.status).toBe("undone");
    expect(fake.tables.inventory_items[0].quantity).toBe(1);
    expect(fake.tables.scan_items.find((row) => row.id === SCAN_B)?.status).toBe(
      "matched"
    );
  });
});

describe("POST mobile save language resolution", () => {
  it("saves a Japanese card as ja when the catalog language is only a provider default", async () => {
    const catalogCard = {
      id: CAT_ID,
      card_name: "リザードンex",
      game_slug: "pokemon",
      set_name: "Pokémon Card 151",
      card_number: "201/165",
      rarity: "Special Illustration Rare",
      finish: "normal",
      printing: "normal",
      language: "en",
      language_source: "provider_default",
      image_url: null,
    };
    const fake = makeSaveFake({
      items: [
        scanItem(SCAN_A, {
          matched_card: catalogCard,
          vision_raw: { verificationTier: "verified", language: "Japanese" },
        }),
      ],
    });
    const res = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A]),
      saveContext()
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.results[0].status).toBe("added");
    expect(body.results[0].variantKey).toBe(`${CAT_ID}|normal|ja`);
    expect(fake.tables.inventory_items[0].language).toBe("ja");
  });

  it("sends a verified language conflict to review instead of saving", async () => {
    const catalogCard = {
      id: CAT_ID,
      card_name: "Pikachu",
      game_slug: "pokemon",
      set_name: "Base Set",
      card_number: "58/102",
      rarity: "Rare",
      finish: "normal",
      printing: "normal",
      language: "en",
      language_source: "provider_verified",
      image_url: null,
    };
    const fake = makeSaveFake({
      items: [
        scanItem(SCAN_A, {
          matched_card: catalogCard,
          vision_raw: { verificationTier: "verified", language: "ja" },
        }),
      ],
    });
    const res = await saveMobileScan(
      saveRequest(LONG_TOKEN, [SCAN_A]),
      saveContext()
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.results[0].status).toBe("needs_review");
    expect(body.results[0].error).toContain("Language conflict");
    expect(fake.tables.inventory_items).toHaveLength(0);
    expect(fake.tables.scan_items[0].status).toBe("needs_review");
    expect(fake.tables.scan_items[0].review_reason).toContain("Language conflict");
  });
});

describe("GET mobile cursor sync route", () => {
  it("returns all 25 matched items with a cursor and no recent-list cap", async () => {
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    const items = Array.from({ length: 25 }, (_, index) =>
      scanItem(
        `33333333-3333-4333-8333-${String(index + 1).padStart(12, "0")}`,
        {
          updated_at: new Date(base + index * 1000).toISOString(),
          matched_catalog_id: CAT_ID,
          matched_card: {
            id: CAT_ID,
            card_name: "Pikachu",
            game_slug: "pokemon",
            set_name: "Base Set",
            card_number: "58/102",
            rarity: "Rare",
            finish: "normal",
            language: "en",
          },
          vision_raw: {
            verificationTier: "verified",
            foilDetection: {
              verification_status: "verified",
              catalog_finish_label: "reverse_holo",
            },
          },
        }
      )
    );
    const fake = createFakeSupabase({
      tables: { scan_sessions: [freshSession()], scan_items: items },
    });
    mocks.fake = fake;

    const res = await syncMobileScan(
      new Request(`http://localhost/api/scanning/mobile/${LONG_TOKEN}/sync`),
      endContext()
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(25);
    expect(body.hasMore).toBe(false);
    expect(typeof body.nextCursor).toBe("string");
    expect(body.items[0].variantKey).toBe(`${CAT_ID}|reverse_holo|en`);
    expect(body.items[24].finish).toBe("reverse_holo");

    const after = await syncMobileScan(
      new Request(
        `http://localhost/api/scanning/mobile/${LONG_TOKEN}/sync?after=${encodeURIComponent(body.nextCursor)}`
      ),
      endContext()
    );
    expect(after.status).toBe(200);
    expect((await after.json()).items).toHaveLength(0);
  });
});

describe("PATCH mobile end route", () => {
  it("rejects missing authentication for a short token", async () => {
    makeEndFake(freshSession({ qr_token: SHORT_TOKEN }));
    const res = await endMobileSession(
      endRequest(SHORT_TOKEN),
      endContext(SHORT_TOKEN)
    );
    expect(res.status).toBe(401);
  });

  it("ends an active session and fills in counters", async () => {
    const fake = makeEndFake(freshSession());
    const res = await endMobileSession(endRequest(LONG_TOKEN), endContext());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      status: "completed",
      summary: { totalScans: 0, saved: 0, needsReview: 0, failed: 0 },
    });
    expect(fake.tables.scan_sessions[0].status).toBe("completed");
    expect(res.headers.get("x-ratelimit-remaining")).toBe("9");
  });

  it("returns 409 while scans are pending unless force is true", async () => {
    const fake = makeEndFake(freshSession(), [
      scanItem(SCAN_A, { status: "queued" }),
      scanItem(SCAN_B, { status: "processing" }),
      scanItem(SCAN_C, { status: "matched" }),
    ]);
    const blocked = await endMobileSession(
      endRequest(LONG_TOKEN, { status: "completed" }),
      endContext()
    );
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toEqual({
      error: "Session still has pending scans. Finish them before ending.",
      code: "SESSION_PENDING",
      pendingUploads: 1,
      pendingRecognition: 1,
      pendingSaves: 1,
    });
    expect(fake.tables.scan_sessions[0].status).toBe("active");

    const forced = await endMobileSession(
      endRequest(LONG_TOKEN, { status: "completed", force: true }),
      endContext()
    );
    expect(forced.status).toBe(200);
    expect((await forced.json()).summary.totalScans).toBe(3);
    expect(fake.tables.scan_sessions[0].status).toBe("completed");
  });

  it("recomputes saved, review, and failed summary from database rows", async () => {
    makeEndFake(freshSession(), [
      scanItem(SCAN_A, { status: "added_to_inventory" }),
      scanItem(SCAN_B, { status: "needs_review" }),
      scanItem(SCAN_C, { status: "failed" }),
    ]);
    const res = await endMobileSession(endRequest(LONG_TOKEN), endContext());
    expect(res.status).toBe(200);
    expect((await res.json()).summary).toEqual({
      totalScans: 3,
      saved: 1,
      needsReview: 1,
      failed: 1,
    });
  });

  it("ends a paused session from mobile", async () => {
    const fake = makeEndFake(freshSession({ status: "paused" }));
    const res = await endMobileSession(endRequest(LONG_TOKEN), endContext());
    expect(res.status).toBe(200);
    expect(fake.tables.scan_sessions[0].status).toBe("completed");
  });

  it.each([
    ["completed", 410],
    ["canceled", 410],
  ])("refuses to end a %s session again", async (status, expected) => {
    const fake = makeEndFake(freshSession({ status }));
    const res = await endMobileSession(endRequest(LONG_TOKEN), endContext());
    expect(res.status).toBe(expected);
    expect(fake.tables.scan_sessions[0].status).toBe(status);
  });

  it("refuses to end an expired session", async () => {
    const old = "2020-01-01T00:00:00.000Z";
    const fake = makeEndFake(
      freshSession({ created_at: old, updated_at: old })
    );
    const res = await endMobileSession(endRequest(LONG_TOKEN), endContext());
    expect(res.status).toBe(410);
    expect(fake.tables.scan_sessions[0].status).toBe("active");
  });

  it("returns 400 for other statuses, 404 for an unknown token, and 429 when rate limited", async () => {
    makeEndFake(freshSession());
    const badStatus = await endMobileSession(
      endRequest(LONG_TOKEN, { status: "active" }),
      endContext()
    );
    expect(badStatus.status).toBe(400);

    makeEndFake(null);
    const missing = await endMobileSession(endRequest(LONG_TOKEN), endContext());
    expect(missing.status).toBe(404);

    mocks.rateBlocked = new Response(
      JSON.stringify({ error: "Too many requests." }),
      { status: 429, headers: { "content-type": "application/json" } }
    );
    const fake = makeEndFake(freshSession());
    const limited = await endMobileSession(endRequest(LONG_TOKEN), endContext());
    expect(limited.status).toBe(429);
    expect(fake.tables.scan_sessions[0].status).toBe("active");
  });

  it("reports a 500 when the session update fails", async () => {
    const session = freshSession();
    const fake = createFakeSupabase({
      tables: { scan_sessions: [session] },
    });
    const originalClient = fake.client;
    const failingClient = {
      ...originalClient,
      from(table: string) {
        const builder = originalClient.from(table);
        if (table !== "scan_sessions") return builder;
        return new Proxy(builder, {
          get(target, prop, receiver) {
            if (prop === "update") {
              return () => ({
                eq() {
                  return {
                    eq: async () => ({ error: { message: "update failed" } }),
                  };
                },
              });
            }
            return Reflect.get(target, prop, receiver);
          },
        });
      },
    };
    mocks.fake = { ...fake, client: failingClient as unknown as typeof fake.client };
    const res = await endMobileSession(endRequest(LONG_TOKEN), endContext());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("update failed");
  });
});
