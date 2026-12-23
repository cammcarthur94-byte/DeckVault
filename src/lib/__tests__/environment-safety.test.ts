import { describe, expect, it } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import {
  PRODUCTION_SUPABASE_PROJECT_REF,
  checkProductionDataWriteAllowed,
  isNonProductionRuntime,
  isProductionSupabaseUrl,
} from "@/lib/config/environment-safety";
import {
  wrapBrowserClientReadOnly,
  wrapClientForRestrictedWrites,
} from "@/lib/supabase/restricted-writes";

const PROD_URL = `https://${PRODUCTION_SUPABASE_PROJECT_REF}.supabase.co`;
const STAGING_URL = "https://stagingrefnotproduction.supabase.co";

function testEnv(values: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return values as unknown as NodeJS.ProcessEnv;
}

describe("environment safety guard", () => {
  it("identifies the production Supabase project by URL", () => {
    expect(isProductionSupabaseUrl(PROD_URL)).toBe(true);
    expect(isProductionSupabaseUrl("https://whcyjgllndyorrqvrzbd.supabase.co/")).toBe(true);
    expect(isProductionSupabaseUrl(STAGING_URL)).toBe(false);
    expect(isProductionSupabaseUrl("http://localhost:54321")).toBe(false);
    expect(isProductionSupabaseUrl(null)).toBe(false);
  });

  it("blocks preview and development runtimes from writing production", () => {
    const base = { NEXT_PUBLIC_SUPABASE_URL: PROD_URL };

    expect(
      checkProductionDataWriteAllowed(
        PROD_URL,
        testEnv({
          ...base,
          VERCEL_ENV: "production",
          NODE_ENV: "production",
        })
      )
    ).toEqual({ allowed: true });
    // Unknown production marker must not disable live production writes.
    expect(
      checkProductionDataWriteAllowed(
        PROD_URL,
        testEnv({ ...base, NODE_ENV: "production" })
      )
    ).toEqual({ allowed: true });

    for (const env of [
      testEnv({ ...base, VERCEL_ENV: "preview", NODE_ENV: "production" }),
      testEnv({ ...base, VERCEL_ENV: "development", NODE_ENV: "development" }),
      testEnv({ ...base, NODE_ENV: "development" }),
      testEnv({ ...base, NEXT_PUBLIC_VERCEL_ENV: "preview", NODE_ENV: "production" }),
    ]) {
      const result = checkProductionDataWriteAllowed(PROD_URL, env);
      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason).toContain("production Supabase project");
      }
    }
  });

  it("allows preview and local runtimes that use an isolated staging project", () => {
    const env = testEnv({
      VERCEL_ENV: "preview",
      NODE_ENV: "production",
      NEXT_PUBLIC_SUPABASE_URL: STAGING_URL,
    });
    expect(checkProductionDataWriteAllowed(STAGING_URL, env)).toEqual({
      allowed: true,
    });
    expect(isNonProductionRuntime(env)).toBe(true);
  });

  it("requires an explicit override to permit production writes outside production", () => {
    const env = testEnv({
      VERCEL_ENV: "preview",
      NODE_ENV: "production",
      ALLOW_PRODUCTION_DATA_MUTATIONS: "true",
    });
    expect(checkProductionDataWriteAllowed(PROD_URL, env)).toEqual({
      allowed: true,
    });
  });
});

describe("restricted table server write routing", () => {
  it("routes restricted table writes to admin while keeping reads and other tables on the user client", async () => {
    const userFake = createFakeSupabase({
      tables: {
        orders: [{ id: "user-order", business_id: "biz-1" }],
        customers: [],
      },
    });
    const adminFake = createFakeSupabase({
      tables: { orders: [{ id: "admin-order", business_id: "biz-1" }] },
    });

    const wrapped = wrapClientForRestrictedWrites(
      userFake.client,
      () => adminFake.client
    );

    // Restricted writes use the admin client.
    await wrapped.from("orders").insert({ id: "new-order", business_id: "biz-1" });
    expect(adminFake.tables.orders.map((r) => r.id)).toContain("new-order");
    expect(userFake.tables.orders.map((r) => r.id)).not.toContain("new-order");

    await wrapped
      .from("inventory_items")
      .update({ quantity: 0 })
      .eq("id", "x");
    expect(adminFake.tables.inventory_items).toBeDefined();

    // Reads stay on the RLS user client.
    const read = await wrapped.from("orders").select("*");
    expect((read.data as Array<{ id: string }>).map((r) => r.id)).toEqual([
      "user-order",
    ]);

    // Tables outside the restricted list keep using the user client.
    await wrapped.from("customers").insert({ id: "customer-1" });
    expect(userFake.tables.customers.map((r) => r.id)).toContain("customer-1");
  });

  it("routes credential reads to admin while keeping credentials hidden from the user client", async () => {
    const userFake = createFakeSupabase({
      tables: {
        marketplace_credentials: [
          { id: "user-credential", business_id: "biz-1" },
        ],
      },
    });
    const adminFake = createFakeSupabase({
      tables: {
        marketplace_credentials: [
          { id: "admin-credential", business_id: "biz-1" },
        ],
      },
    });

    const wrapped = wrapClientForRestrictedWrites(
      userFake.client,
      () => adminFake.client
    );

    const read = await wrapped
      .from("marketplace_credentials")
      .select("id")
      .eq("business_id", "biz-1")
      .maybeSingle();
    expect((read.data as { id: string } | null)?.id).toBe("admin-credential");

    const directUserRead = await userFake.client
      .from("marketplace_credentials")
      .select("id");
    expect((directUserRead.data as Array<{ id: string }>).map((r) => r.id)).toEqual([
      "user-credential",
    ]);
  });

  it("fails closed for credential reads when no admin client is available", async () => {
    const userFake = createFakeSupabase({
      tables: { marketplace_credentials: [] },
    });
    const wrapped = wrapClientForRestrictedWrites(userFake.client, () => null);
    const read = await wrapped
      .from("marketplace_credentials")
      .select("id");
    expect(read.data).toEqual([]);
  });

  it("falls back to the user client when no admin client is available", async () => {
    const userFake = createFakeSupabase({ tables: { pick_lists: [] } });
    const wrapped = wrapClientForRestrictedWrites(userFake.client, () => null);
    await wrapped.from("pick_lists").insert({ id: "pick-1" });
    // In production RLS rejects this write; the wrapper never silently creates
    // an admin client, and the fallback is observable on the user client.
    expect(userFake.tables.pick_lists.map((r) => r.id)).toContain("pick-1");
  });
});

describe("preview browser read-only guard", () => {
  it("blocks direct table writes and RPCs while allowing reads", async () => {
    const fake = createFakeSupabase({
      tables: { inventory_items: [{ id: "item-1" }] },
      rpc: () => ({ data: { ok: true }, error: null }),
    });
    const wrapped = wrapBrowserClientReadOnly(fake.client, "blocked in preview");

    expect(() =>
      wrapped.from("inventory_items").insert({ id: "item-2" })
    ).toThrow(/blocked in preview/);
    expect(() =>
      wrapped.from("orders").update({ order_status: "shipped" })
    ).toThrow(/blocked in preview/);
    expect(() => wrapped.rpc("some_write_rpc", {})).toThrow(/blocked in preview/);
    await expect(wrapped.from("inventory_items").select("*")).resolves.toMatchObject({
      data: [{ id: "item-1" }],
    });
  });
});
