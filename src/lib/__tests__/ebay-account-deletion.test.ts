import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeSupabase } from "./helpers/fake-supabase";

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  fake: null as FakeSupabase | null,
}));

vi.mock("@/lib/marketplaces/ebay-notifications", () => ({
  verifyEbayNotificationRequest: mocks.verify,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(() => mocks.fake?.client ?? null),
}));

import { POST } from "@/app/api/marketplaces/ebay/notifications/account-deletion/route";

const VALID_PAYLOAD = {
  metadata: {
    topic: "MARKETPLACE_ACCOUNT_DELETION",
    schemaVersion: "1.0",
  },
  notification: {
    notificationId: "notif-123",
    data: { username: "buyer1", userId: "user-1" },
  },
};

function makeFake(): FakeSupabase {
  const fake = createFakeSupabase({
    tables: {
      orders: [
        {
          id: "order-1",
          marketplace: "ebay",
          customer_reference: "buyer1",
        },
      ],
      marketplace_connections: [
        {
          id: "conn-1",
          business_id: "biz-1",
          provider: "ebay",
          account_key: "ebay:buyer1",
          status: "connected",
          account_identifier: "buyer1",
        },
      ],
      marketplace_credentials: [
        {
          id: "cred-1",
          connection_id: "conn-1",
          encrypted_access_token: "secret",
        },
      ],
    },
  });
  mocks.fake = fake;
  return fake;
}

function makeRequest(payload: unknown, signatureHeader?: string | null) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (signatureHeader) headers.set("x-ebay-signature", signatureHeader);
  return new Request(
    "https://deckledger.example/api/marketplaces/ebay/notifications/account-deletion",
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    }
  );
}

beforeEach(() => {
  mocks.verify.mockReset();
  mocks.fake = null;
});

afterEach(() => {
  mocks.fake = null;
});

describe("eBay account deletion notification security", () => {
  it("rejects unverified requests with 412 before any database writes", async () => {
    const fake = makeFake();
    mocks.verify.mockResolvedValue({
      ok: false,
      status: 412,
      error: "eBay notification signature verification failed.",
    });

    const res = await POST(makeRequest(VALID_PAYLOAD, "invalid-sig"));
    expect(res.status).toBe(412);
    expect(mocks.verify).toHaveBeenCalledWith(
      expect.any(Buffer),
      "invalid-sig"
    );
    expect(fake.tables.orders[0].customer_reference).toBe("buyer1");
    expect(fake.tables.marketplace_connections[0].status).toBe("connected");
    await expect(res.json()).resolves.toMatchObject({
      error: "eBay notification signature verification failed.",
    });
  });

  it("rejects verified but unsupported notification topics before writes", async () => {
    const fake = makeFake();
    mocks.verify.mockResolvedValue({ ok: true, kid: "key-1" });

    const res = await POST(
      makeRequest(
        {
          ...VALID_PAYLOAD,
          metadata: { topic: "SOME_OTHER_TOPIC", schemaVersion: "1.0" },
        },
        "valid-header"
      )
    );
    expect(res.status).toBe(400);
    expect(fake.tables.orders[0].customer_reference).toBe("buyer1");
    expect(fake.tables.marketplace_credentials).toHaveLength(1);
  });

  it("rejects verified payloads without a deletion identifier before writes", async () => {
    const fake = makeFake();
    mocks.verify.mockResolvedValue({ ok: true, kid: "key-1" });

    const res = await POST(
      makeRequest(
        {
          metadata: { topic: "MARKETPLACE_ACCOUNT_DELETION" },
          notification: { notificationId: "notif-1", data: {} },
        },
        "valid-header"
      )
    );
    expect(res.status).toBe(400);
    expect(fake.tables.marketplace_credentials).toHaveLength(1);
  });

  it("scrubs the verified account only after signature validation", async () => {
    const fake = makeFake();
    mocks.verify.mockResolvedValue({ ok: true, kid: "key-1" });

    const res = await POST(makeRequest(VALID_PAYLOAD, "valid-header"));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      acknowledged: true,
      notificationId: "notif-123",
    });
    expect(fake.tables.orders[0].customer_reference).toBe("[deleted-ebay-user]");
    expect(fake.tables.marketplace_credentials).toHaveLength(0);
    expect(fake.tables.marketplace_connections[0].status).toBe("disconnected");
    expect(fake.tables.marketplace_connections[0].account_identifier).toBe(
      "[deleted-ebay-user]"
    );
  });
});
