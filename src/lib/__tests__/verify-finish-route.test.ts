import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({
  admin: null as FakeSupabase | null,
  server: null as FakeSupabase | null,
  tenant: {
    status: "ready" as const,
    activeBusiness: { id: "biz-1" },
    activeRole: "staff" as const,
    user: { id: "user-1" },
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(() => mocks.admin?.client ?? null),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => mocks.server?.client ?? null),
}));

vi.mock("@/lib/tenant/context", () => ({
  getTenantContext: vi.fn(async () => mocks.tenant),
}));

import { POST } from "@/app/api/scanning/items/[itemId]/verify-finish/route";

const TOKEN = "q".repeat(48);
const ITEM_ID = "item-1";
const NOW = new Date().toISOString();

function makeItem(overrides: Record<string, unknown> = {}) {
  return {
    id: ITEM_ID,
    business_id: "biz-1",
    session_id: "sess-1",
    status: "needs_review",
    finish_override: null,
    market_price_snapshot: null,
    currency: null,
    price_source: null,
    price_retrieved_at: null,
    matched_catalog_id: null,
    vision_raw: {
      foilDetection: {
        available_finishes: ["normal", "holofoil"],
        requires_multi_angle_hint: true,
      },
    },
    ...overrides,
  };
}

function makeFake(options?: {
  session?: Record<string, unknown> | null;
  item?: Record<string, unknown> | null;
}): FakeSupabase {
  const session =
    options?.session === undefined
      ? {
          id: "sess-1",
          business_id: "biz-1",
          status: "active",
          qr_token: TOKEN,
          created_at: NOW,
          updated_at: NOW,
        }
      : options.session;
  const item = options?.item === undefined ? makeItem() : options.item;
  const fake = createFakeSupabase({
    tables: {
      scan_sessions: session ? [session] : [],
      scan_items: item ? [item] : [],
    },
  });
  mocks.admin = fake;
  mocks.server = fake;
  return fake;
}

function makeRequest(fields: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return new Request(
    `http://localhost/api/scanning/items/${ITEM_ID}/verify-finish`,
    { method: "POST", body: form }
  );
}

beforeEach(() => {
  mocks.admin = null;
  mocks.server = null;
});

afterEach(() => {
  mocks.admin = null;
  mocks.server = null;
});

function makeFailingUpdateFake(): FakeSupabase {
  const fake = makeFake();
  const originalClient = fake.client;
  const failingClient = {
    ...originalClient,
    from(table: string) {
      const builder = originalClient.from(table);
      if (table !== "scan_items") return builder;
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
  return { ...fake, client: failingClient as unknown as typeof fake.client };
}

describe("mobile finish verification authorization", () => {
  it("rejects a completed QR session before reading or updating items", async () => {
    const fake = makeFake({
      session: {
        id: "sess-1",
        business_id: "biz-1",
        status: "completed",
        qr_token: TOKEN,
        created_at: NOW,
        updated_at: NOW,
      },
    });

    const res = await POST(
      makeRequest({ qrToken: TOKEN, manualFinish: "holofoil" }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );
    expect(res.status).toBe(410);
    expect(fake.tables.scan_items[0].finish_override).toBeNull();
  });

  it("rejects an item that does not belong to the QR token session", async () => {
    const fake = makeFake({
      item: makeItem({ session_id: "sess-other" }),
    });

    const res = await POST(
      makeRequest({ qrToken: TOKEN, manualFinish: "holofoil" }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );
    expect(res.status).toBe(404);
    expect(fake.tables.scan_items[0].finish_override).toBeNull();
  });

  it("rejects a manual finish outside the item's available finishes", async () => {
    const fake = makeFake();

    const res = await POST(
      makeRequest({ qrToken: TOKEN, manualFinish: "starlight rare" }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );
    expect(res.status).toBe(400);
    expect(fake.tables.scan_items[0].finish_override).toBeNull();
  });

  it("allows a valid manual finish for an item in the active QR session", async () => {
    const fake = makeFake();

    const res = await POST(
      makeRequest({ qrToken: TOKEN, manualFinish: "holofoil" }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      verified: true,
      finish: "holofoil",
    });
    expect(fake.tables.scan_items[0].finish_override).toBe("holofoil");
  });

  it("returns 500 when the manual finish update fails", async () => {
    const failing = makeFailingUpdateFake();
    mocks.admin = failing;
    mocks.server = failing;

    const res = await POST(
      makeRequest({ qrToken: TOKEN, manualFinish: "holofoil" }),
      { params: Promise.resolve({ itemId: ITEM_ID }) }
    );
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({
      error: "update failed",
    });
  });
});
