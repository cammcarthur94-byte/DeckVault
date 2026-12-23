import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyInventoryStockEvent } from "@/lib/inventory/stock";
import {
  isPublicIpAddress,
  normalizeWooCommerceStoreUrl,
} from "@/lib/marketplaces/woocommerce";
import {
  oauthStateStringsMatch,
  signOAuthState,
  verifyOAuthState,
} from "@/lib/marketplaces/oauth-state";
import {
  decodeEbaySignatureHeader,
  verifyEbayNotificationRequest,
  verifyEbaySignatureBytes,
} from "@/lib/marketplaces/ebay-notifications";
import { verifyWooCommerceCredentials } from "@/lib/marketplaces/woocommerce-api";
import { createFakeSupabase } from "@/lib/__tests__/helpers/fake-supabase";

const migrationSql = readFileSync(
  path.join(process.cwd(), "supabase/migrations/0012_security_hardening.sql"),
  "utf8"
);

describe("inventory stock RPC authorization", () => {
  it("removes PUBLIC/anon/authenticated execute before granting authorized roles", () => {
    expect(migrationSql).toMatch(
      /revoke all on function public\.apply_inventory_stock_event\([\s\S]*?\) from public, anon, authenticated;/i
    );
    expect(migrationSql).toMatch(
      /grant execute on function public\.apply_inventory_stock_event\([\s\S]*?\) to authenticated, service_role;/i
    );
  });

  it("checks tenant membership before writing the stock event", () => {
    const guard = migrationSql.search(/has_business_role\(p_business_id/);
    const eventInsert = migrationSql.search(
      /insert into public\.inventory_order_events/
    );
    expect(guard).toBeGreaterThan(-1);
    expect(eventInsert).toBeGreaterThan(guard);
    expect(migrationSql).toContain("auth.role()");
    expect(migrationSql).toContain("'service_role'");
    expect(migrationSql).toContain("array['owner', 'admin', 'staff']");
  });

  it("rejects anonymous RPC permission errors without fallback inventory writes", async () => {
    const fake = createFakeSupabase({
      tables: {
        inventory_items: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            business_id: "biz-a",
            quantity: 3,
            reserved_quantity: 0,
            sold_quantity: 0,
          },
        ],
        inventory_order_events: [],
      },
      rpc: () => ({
        data: null,
        error: { message: "permission denied for function apply_inventory_stock_event" },
      }),
    });

    const result = await applyInventoryStockEvent(fake.client, {
      businessId: "biz-a",
      marketplace: "ebay",
      externalOrderId: "ORDER-ANON",
      eventType: "sale",
      items: [
        {
          inventory_item_id: "11111111-1111-4111-8111-111111111111",
          quantity: 1,
        },
      ],
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("failed");
    expect(fake.tables.inventory_items[0].quantity).toBe(3);
    expect(fake.tables.inventory_order_events).toHaveLength(0);
  });

  it("surfaces a cross-tenant Forbidden response without fallback writes", async () => {
    const fake = createFakeSupabase({
      tables: {
        inventory_items: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            business_id: "biz-b",
            quantity: 2,
            reserved_quantity: 0,
            sold_quantity: 0,
          },
        ],
        inventory_order_events: [],
      },
      rpc: () => ({
        data: { status: "failed", error: "Forbidden" },
        error: null,
      }),
    });

    const result = await applyInventoryStockEvent(fake.client, {
      businessId: "biz-b",
      marketplace: "shopify",
      externalOrderId: "ORDER-CROSS",
      eventType: "sale",
      items: [
        {
          inventory_item_id: "11111111-1111-4111-8111-111111111111",
          quantity: 1,
        },
      ],
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("failed");
    expect(result.error).toBe("Forbidden");
    expect(fake.tables.inventory_items[0].quantity).toBe(2);
    expect(fake.tables.inventory_order_events).toHaveLength(0);
  });

  it("preserves legitimate RPC stock event operations", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const fake = createFakeSupabase({
      rpc: (fn, args) => {
        expect(fn).toBe("apply_inventory_stock_event");
        calls.push(args);
        const items = args.p_items as
          | Array<{ inventory_item_id?: string }>
          | undefined;
        return {
          data: {
            status: "processed",
            event_key: args.p_event_key,
            lines: [
              {
                inventory_item_id: items?.[0]?.inventory_item_id,
                quantity: 1,
                available_after: 1,
                status: "applied",
              },
            ],
            oversold_quantity: 0,
          },
          error: null,
        };
      },
    });

    const result = await applyInventoryStockEvent(fake.client, {
      businessId: "biz-a",
      marketplace: "ebay",
      externalOrderId: "ORDER-OK",
      connectionId: "conn-1",
      orderId: "order-1",
      eventType: "sale",
      items: [
        {
          inventory_item_id: "11111111-1111-4111-8111-111111111111",
          quantity: 1,
        },
      ],
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("processed");
    expect(result.lines[0]?.status).toBe("applied");
    expect(calls).toHaveLength(1);
    expect(calls[0].p_business_id).toBe("biz-a");
    expect(calls[0].p_event_type).toBe("sale");
  });
});

describe("database catalog and SECURITY DEFINER hardening migration", () => {
  it("restricts global catalog and market price writes to service role", () => {
    expect(migrationSql).toContain(
      'drop policy if exists "card_catalog_insert_authenticated" on public.card_catalog;'
    );
    expect(migrationSql).toContain(
      'drop policy if exists "card_catalog_update_authenticated" on public.card_catalog;'
    );
    expect(migrationSql).toContain(
      'drop policy if exists "market_prices_insert_authenticated" on public.market_prices;'
    );
    expect(migrationSql).toMatch(
      /revoke insert, update, delete, truncate on public\.card_catalog from public, anon, authenticated;/i
    );
    expect(migrationSql).toMatch(
      /revoke insert, update, delete, truncate on public\.market_prices from public, anon, authenticated;/i
    );
  });

  it("removes PUBLIC and anon execute from privileged write RPCs", () => {
    for (const fn of [
      "apply_inventory_import_row",
      "rollback_inventory_import_row",
      "combine_inventory_items",
      "undo_inventory_merge",
    ]) {
      expect(migrationSql).toMatch(
        new RegExp(
          `revoke all on function public\\.${fn}\\([\\s\\S]*?\\) from public, anon, authenticated;`,
          "i"
        )
      );
      expect(migrationSql).toMatch(
        new RegExp(
          `grant execute on function public\\.${fn}\\([\\s\\S]*?\\) to authenticated, service_role;`,
          "i"
        )
      );
    }
  });
});

describe("OAuth state signing and user binding helpers", () => {
  const keys = [
    "OAUTH_STATE_SECRET",
    "SUPABASE_SECRET_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "MARKETPLACE_ENCRYPTION_KEY",
  ] as const;
  const saved: Record<string, string | undefined> = {};

  beforeAll(() => {
    for (const key of keys) saved[key] = process.env[key];
    process.env.OAUTH_STATE_SECRET = "test-oauth-state-secret-value";
  });

  afterAll(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  const basePayload = {
    provider: "ebay",
    state: "a".repeat(48),
    businessId: "biz-1",
    userId: "user-1",
  };

  it("signs and verifies provider-bound state with user and business IDs", () => {
    const token = signOAuthState(basePayload);
    expect(token).toBeTruthy();
    const decoded = verifyOAuthState(token, "ebay");
    expect(decoded).toMatchObject({
      provider: "ebay",
      businessId: "biz-1",
      userId: "user-1",
      state: basePayload.state,
    });
  });

  it("rejects tampered, wrong-provider, and expired state", () => {
    const token = signOAuthState(basePayload)!;
    expect(verifyOAuthState(`${token}tampered`, "ebay")).toBeNull();
    expect(verifyOAuthState(token, "square")).toBeNull();
    expect(verifyOAuthState(signOAuthState(basePayload, -1000), "ebay")).toBeNull();
    expect(oauthStateStringsMatch(basePayload.state, `${basePayload.state}x`)).toBe(false);
    expect(oauthStateStringsMatch(basePayload.state, basePayload.state)).toBe(true);
  });

  it("fails closed when no signing secret is configured", () => {
    const previous = process.env.OAUTH_STATE_SECRET;
    delete process.env.OAUTH_STATE_SECRET;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.MARKETPLACE_ENCRYPTION_KEY;
    try {
      expect(signOAuthState(basePayload)).toBeNull();
      expect(verifyOAuthState("anything", "ebay")).toBeNull();
    } finally {
      if (previous !== undefined) process.env.OAUTH_STATE_SECRET = previous;
    }
  });
});

describe("eBay notification signature verification", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const body = Buffer.from(
    JSON.stringify({
      metadata: { topic: "MARKETPLACE_ACCOUNT_DELETION" },
      notification: { notificationId: "n-1", data: { username: "buyer1" } },
    })
  );
  const signature = sign("sha1", body, privateKey).toString("base64");
  const header = Buffer.from(
    JSON.stringify({ kid: "key-1", alg: "ECDSA", digest: "SHA1", signature })
  ).toString("base64");

  it("accepts a valid ECDSA/SHA1 signature over the raw body", () => {
    expect(decodeEbaySignatureHeader(header)?.kid).toBe("key-1");
    expect(
      verifyEbaySignatureBytes(body, header, publicPem, {
        algorithm: "ECDSA",
        digest: "SHA1",
      })
    ).toBe(true);
  });

  it("rejects tampered bodies, wrong signatures, malformed headers, and non-ECDSA metadata", () => {
    const tampered = Buffer.from(body);
    tampered[tampered.length - 2] ^= 0x01;
    expect(
      verifyEbaySignatureBytes(tampered, header, publicPem, {
        algorithm: "ECDSA",
        digest: "SHA1",
      })
    ).toBe(false);
    expect(
      verifyEbaySignatureBytes(body, `${header}AAAA`, publicPem, {
        algorithm: "ECDSA",
        digest: "SHA1",
      })
    ).toBe(false);
    expect(verifyEbaySignatureBytes(body, "not-base64!", publicPem)).toBe(false);
    expect(
      verifyEbaySignatureBytes(body, header, publicPem, {
        algorithm: "RSA",
        digest: "SHA1",
      })
    ).toBe(false);
  });

  it("rejects missing or malformed signatures with HTTP 412 before key lookup", async () => {
    await expect(verifyEbayNotificationRequest(body, null)).resolves.toMatchObject({
      ok: false,
      status: 412,
    });
    await expect(
      verifyEbayNotificationRequest(body, "not-base64!")
    ).resolves.toMatchObject({ ok: false, status: 412 });
  });
});

describe("WooCommerce URL validation and fail-closed signing", () => {
  const keys = [
    "OAUTH_STATE_SECRET",
    "MARKETPLACE_ENCRYPTION_KEY",
    "SUPABASE_SECRET_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
  ] as const;
  const saved: Record<string, string | undefined> = {};

  beforeAll(() => {
    for (const key of keys) saved[key] = process.env[key];
    process.env.OAUTH_STATE_SECRET = "test-oauth-state-secret-value";
  });

  afterAll(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it("accepts only public HTTPS hosts and rejects SSRF targets", () => {
    expect(normalizeWooCommerceStoreUrl("https://shop.example.com/store/")).toBe(
      "https://shop.example.com/store"
    );
    expect(normalizeWooCommerceStoreUrl("https://shop.example.com./")).toBe(
      "https://shop.example.com"
    );
    for (const bad of [
      "http://shop.example.com",
      "https://localhost",
      "https://localhost.",
      "https://127.0.0.1",
      "https://10.0.0.5",
      "https://172.16.0.4",
      "https://192.168.1.4",
      "https://169.254.169.254",
      "https://100.64.0.1",
      "https://[::1]",
      "https://[fe80::1]",
      "https://[fc00::1]",
      "https://[::ffff:127.0.0.1]",
      "https://metadata.google.internal",
      "https://printer.local",
      "https://shop.example.com:8443",
      "https://user:pass@shop.example.com",
    ]) {
      expect(normalizeWooCommerceStoreUrl(bad), bad).toBeNull();
    }
    expect(isPublicIpAddress("8.8.8.8")).toBe(true);
    expect(isPublicIpAddress("1.1.1.1")).toBe(true);
    expect(isPublicIpAddress("127.0.0.1")).toBe(false);
    expect(isPublicIpAddress("169.254.169.254")).toBe(false);
    expect(isPublicIpAddress("::1")).toBe(false);
    expect(isPublicIpAddress("fd00:1234::1")).toBe(false);
  });

  it("rejects unsafe store URLs before any outbound fetch", async () => {
    let fetched = false;
    const res = await verifyWooCommerceCredentials({
      storeUrl: "https://169.254.169.254",
      consumerKey: "ck_test123456",
      consumerSecret: "cs_test123456",
      fetchImpl: async () => {
        fetched = true;
        return new Response("[]", { status: 200 });
      },
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
    expect(fetched).toBe(false);
  });

  it("fails closed for WooCommerce state signing when no secret exists", async () => {
    const { signWooCommerceAuthState, verifyWooCommerceAuthState } = await import(
      "@/lib/marketplaces/woocommerce"
    );
    const previous = process.env.OAUTH_STATE_SECRET;
    delete process.env.OAUTH_STATE_SECRET;
    delete process.env.MARKETPLACE_ENCRYPTION_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      expect(
        signWooCommerceAuthState({
          businessId: "biz-1",
          storeUrl: "https://shop.example.com",
        })
      ).toBeNull();
      expect(verifyWooCommerceAuthState("token.signature")).toBeNull();
    } finally {
      if (previous !== undefined) process.env.OAUTH_STATE_SECRET = previous;
    }
  });
});
