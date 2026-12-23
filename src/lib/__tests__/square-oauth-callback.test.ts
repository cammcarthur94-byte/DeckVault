import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const cookieJar = new Map<string, string>();
  const cookies = vi.fn(async () => ({
    get: (name: string) =>
      cookieJar.has(name) ? { value: cookieJar.get(name)! } : undefined,
    delete: (name: string) => {
      cookieJar.delete(name);
    },
  }));
  const tenant = vi.fn();
  const exchange = vi.fn();
  const merchant = vi.fn();
  const locations = vi.fn();
  const saveCreds = vi.fn();
  const createSupabase = vi.fn();
  return {
    cookieJar,
    cookies,
    tenant,
    exchange,
    merchant,
    locations,
    saveCreds,
    createSupabase,
  };
});

vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("@/lib/tenant/context", () => ({ getTenantContext: mocks.tenant }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: mocks.createSupabase,
}));
vi.mock("@/lib/marketplaces/square-api", () => ({
  exchangeSquareAuthorizationCode: mocks.exchange,
  fetchSquareMerchant: mocks.merchant,
  fetchSquareLocations: mocks.locations,
}));
vi.mock("@/lib/marketplaces/credentials", () => ({
  saveEncryptedCredentials: mocks.saveCreds,
}));

import { GET } from "@/app/api/marketplaces/square/oauth/callback/route";
import { signOAuthState } from "@/lib/marketplaces/oauth-state";

const ENV_KEYS = [
  "NEXT_PUBLIC_APP_URL",
  "SQUARE_APP_ID",
  "SQUARE_APP_SECRET",
  "SQUARE_ENV",
  "OAUTH_STATE_SECRET",
] as const;
const originalEnv: Record<string, string | undefined> = {};

const supabaseChain = {
  from: () => supabaseChain,
  select: () => supabaseChain,
  insert: () => supabaseChain,
  update: () => supabaseChain,
  eq: () => supabaseChain,
  maybeSingle: async () => ({ data: null, error: null }),
  single: async () => ({ data: { id: "conn-square-new" }, error: null }),
};

beforeEach(() => {
  for (const key of ENV_KEYS) originalEnv[key] = process.env[key];
  process.env.NEXT_PUBLIC_APP_URL = "https://deckvault-seven.vercel.app";
  process.env.SQUARE_APP_ID = "sq0idp-test-app";
  process.env.SQUARE_APP_SECRET = "sq0csp-test-secret";
  process.env.SQUARE_ENV = "production";
  process.env.OAUTH_STATE_SECRET = "oauth-state-test-secret";
  mocks.cookieJar.clear();
  mocks.exchange.mockReset();
  mocks.merchant.mockReset();
  mocks.locations.mockReset();
  mocks.saveCreds.mockReset();
  mocks.createSupabase.mockReset();
  mocks.createSupabase.mockResolvedValue(supabaseChain);
  mocks.tenant.mockResolvedValue({
    status: "ready",
    user: { id: "user-1" },
    activeBusiness: { id: "biz-1" },
    memberships: [{ business_id: "biz-1", role: "owner" }],
  });
  mocks.exchange.mockResolvedValue({
    ok: true,
    status: 200,
    data: {
      access_token: "sq-access-token",
      refresh_token: "sq-refresh-token",
      token_type: "Bearer",
      merchant_id: "MERCH1",
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    },
  });
  mocks.merchant.mockResolvedValue({
    ok: true,
    status: 200,
    data: {
      id: "MERCH1",
      business_name: "Test Card Shop",
      country: "US",
      currency: "USD",
    },
  });
  mocks.locations.mockResolvedValue({
    ok: true,
    status: 200,
    data: [{ id: "LOC1", name: "Main Shop", status: "ACTIVE", currency: "USD" }],
  });
  mocks.saveCreds.mockResolvedValue({ ok: true });
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

describe("Square OAuth callback route", () => {
  it("exchanges the code, persists credentials with refresh token, and connects", async () => {
    const state = "state-1234567890abcdef";
    const signed = signOAuthState({
      provider: "square",
      state,
      businessId: "biz-1",
      userId: "user-1",
      region: "US",
    });
    expect(signed).toBeTruthy();
    mocks.cookieJar.set("square_oauth_state", signed!);

    const res = await GET(
      new Request(
        `https://deckvault-seven.vercel.app/api/marketplaces/square/oauth/callback?code=code-1&state=${state}`
      )
    );

    expect(mocks.cookieJar.has("square_oauth_state")).toBe(false);
    expect(res.headers.get("location")).toBe(
      "https://deckvault-seven.vercel.app/marketplaces?connected=square&connectionId=conn-square-new"
    );
    expect(mocks.exchange).toHaveBeenCalledWith("code-1");
    expect(mocks.saveCreds).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        businessId: "biz-1",
        connectionId: "conn-square-new",
        provider: "square",
        accessToken: "sq-access-token",
        refreshToken: "sq-refresh-token",
      })
    );
  });

  it("rejects a state mismatch before token exchange", async () => {
    const signed = signOAuthState({
      provider: "square",
      state: "state-1234567890abcdef",
      businessId: "biz-1",
      userId: "user-1",
    });
    mocks.cookieJar.set("square_oauth_state", signed!);

    const res = await GET(
      new Request(
        "https://deckvault-seven.vercel.app/api/marketplaces/square/oauth/callback?code=code-1&state=state-other-1234567890"
      )
    );

    expect(res.headers.get("location")).toBe(
      "https://deckvault-seven.vercel.app/marketplaces?error=square_oauth_state_mismatch"
    );
    expect(mocks.exchange).not.toHaveBeenCalled();
    expect(mocks.saveCreds).not.toHaveBeenCalled();
  });
});
