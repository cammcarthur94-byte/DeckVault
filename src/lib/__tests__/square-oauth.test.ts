import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import {
  SQUARE_OAUTH_CALLBACK_PATH,
  SQUARE_OAUTH_SCOPES,
  buildSquareAuthorizationUrl,
  getSquareConfig,
  validateSquareRedirectUri,
} from "@/lib/marketplaces/square";
import { exchangeSquareAuthorizationCode } from "@/lib/marketplaces/square-api";
import { refreshSquareConnectionMetadata } from "@/lib/marketplaces/square-workflows";
import { encryptMarketplaceToken } from "@/lib/marketplaces/crypto";
import type { FetchLike } from "@/lib/marketplaces/ebay-api";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";

process.env.MARKETPLACE_ENCRYPTION_KEY =
  "test-encryption-key-for-unit-tests-only";

const ENV_KEYS = [
  "NEXT_PUBLIC_APP_URL",
  "SQUARE_APP_ID",
  "SQUARE_APP_SECRET",
  "SQUARE_ENV",
] as const;
const originalEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) originalEnv[key] = process.env[key];
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

function setProductionEnv(appUrl = "https://deckvault-seven.vercel.app") {
  process.env.NEXT_PUBLIC_APP_URL = appUrl;
  process.env.SQUARE_APP_ID = "sq0idp-test-app";
  process.env.SQUARE_APP_SECRET = "sq0csp-test-secret";
  process.env.SQUARE_ENV = "production";
}

describe("Square OAuth redirect URI and authorization URL", () => {
  it("generates the exact production callback URL and encodes it once", () => {
    setProductionEnv("https://deckvault-seven.vercel.app/");
    const cfg = getSquareConfig();

    expect(cfg.environment).toBe("production");
    expect(cfg.redirectUriValid).toBe(true);
    expect(cfg.redirectUriError).toBeNull();
    expect(cfg.redirectUri).toBe(
      `https://deckvault-seven.vercel.app${SQUARE_OAUTH_CALLBACK_PATH}`
    );
    expect(cfg.authBaseUrl).toBe(
      "https://connect.squareup.com/oauth2/authorize"
    );

    const raw = buildSquareAuthorizationUrl(cfg, "state-abc123");
    const authUrl = new URL(raw);
    expect(authUrl.origin).toBe("https://connect.squareup.com");
    expect(authUrl.pathname).toBe("/oauth2/authorize");
    expect(authUrl.searchParams.get("client_id")).toBe("sq0idp-test-app");
    expect(authUrl.searchParams.get("scope")).toBe(SQUARE_OAUTH_SCOPES);
    expect(authUrl.searchParams.get("redirect_uri")).toBe(cfg.redirectUri);
    expect(authUrl.searchParams.get("state")).toBe("state-abc123");
    expect(authUrl.searchParams.get("session")).toBe("false");
    // URLSearchParams encodes once; a double-encoded URL would contain %25.
    expect(raw).toContain(
      "redirect_uri=https%3A%2F%2Fdeckvault-seven.vercel.app%2Fapi%2Fmarketplaces%2Fsquare%2Foauth%2Fcallback"
    );
    expect(raw).not.toContain("%25");
  });

  it("rejects non-HTTPS and localhost production redirect URLs", () => {
    setProductionEnv("http://localhost:3000");
    const localCfg = getSquareConfig();
    expect(localCfg.redirectUriValid).toBe(false);
    expect(localCfg.redirectUriError).toContain("HTTPS");

    setProductionEnv("http://deckvault-seven.vercel.app");
    const httpCfg = getSquareConfig();
    expect(httpCfg.redirectUriValid).toBe(false);
    expect(httpCfg.redirectUriError).toContain("HTTPS");

    expect(
      validateSquareRedirectUri(
        "https://localhost:3000",
        "production"
      )
    ).toContain("localhost");
    expect(
      validateSquareRedirectUri("https://app.example.com/path?x=1", "production")
    ).toContain("query");
  });

  it("allows an HTTP localhost callback only in sandbox and omits session", () => {
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    process.env.SQUARE_APP_ID = "sandbox-sq0idb-test";
    process.env.SQUARE_APP_SECRET = "sandbox-secret";
    process.env.SQUARE_ENV = "sandbox";
    const cfg = getSquareConfig();

    expect(cfg.environment).toBe("sandbox");
    expect(cfg.redirectUriValid).toBe(true);
    expect(cfg.redirectUri).toBe(
      "http://localhost:3000/api/marketplaces/square/oauth/callback"
    );
    const authUrl = new URL(buildSquareAuthorizationUrl(cfg, "state-1"));
    expect(authUrl.origin).toBe("https://connect.squareupsandbox.com");
    expect(authUrl.searchParams.get("session")).toBeNull();
  });

  it("uses the same redirect_uri in the token exchange body", async () => {
    setProductionEnv();
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> = {};
    const fetchImpl: FetchLike = async (input, init) => {
      capturedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          access_token: "sq-access-token",
          refresh_token: "sq-refresh-token",
          token_type: "Bearer",
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
        }),
        { status: 200 }
      );
    };

    const result = await exchangeSquareAuthorizationCode("auth-code-1", fetchImpl);
    expect(result.ok).toBe(true);
    expect(capturedUrl).toContain("connect.squareup.com/oauth2/token");
    expect(capturedBody.grant_type).toBe("authorization_code");
    expect(capturedBody.code).toBe("auth-code-1");
    expect(capturedBody.redirect_uri).toBe(
      "https://deckvault-seven.vercel.app/api/marketplaces/square/oauth/callback"
    );
  });

  it("refuses token exchange when the redirect URI configuration is invalid", async () => {
    setProductionEnv("http://localhost:3000");
    let fetchCalled = false;
    const result = await exchangeSquareAuthorizationCode("auth-code-1", async () => {
      fetchCalled = true;
      return new Response("{}", { status: 200 });
    });
    expect(fetchCalled).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.status).toBe(503);
    expect(result.error?.message).toContain("redirect URI is invalid");
  });
});

describe("Square connection health", () => {
  it("refreshes Square merchant metadata and clears auth errors", async () => {
    setProductionEnv();
    const future = new Date(Date.now() + 3600_000).toISOString();
    const fake = createFakeSupabase({
      tables: {
      marketplace_credentials: [
        {
          id: "cred-square",
          business_id: "biz-1",
          connection_id: "conn-square",
          provider: "square",
          encrypted_access_token: encryptMarketplaceToken("sq-access-token"),
          encrypted_refresh_token: null,
          token_type: "Bearer",
          scopes: [],
          access_token_expires_at: future,
          key_version: 1,
        },
      ],
      marketplace_connections: [
        {
          id: "conn-square",
          business_id: "biz-1",
          provider: "square",
          status: "error",
          auth_error: "Old auth error",
          settings: { merchantId: "MERCH1" },
        },
      ],
      },
    });
    const connection = fake.tables.marketplace_connections[0] as unknown as MarketplaceConnectionRecord;
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes("/v2/merchants/MERCH1")) {
        return new Response(
          JSON.stringify({
            merchant: {
              id: "MERCH1",
              business_name: "Test Card Shop",
              country: "US",
              currency: "USD",
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/v2/locations")) {
        return new Response(
          JSON.stringify({
            locations: [
              { id: "LOC1", name: "Main Shop", status: "ACTIVE", currency: "USD" },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const result = await refreshSquareConnectionMetadata(fake.client, {
      businessId: "biz-1",
      connection,
      fetchImpl,
    });

    expect(result.ok).toBe(true);
    expect(result.merchantName).toBe("Test Card Shop");
    expect(result.locations).toHaveLength(1);
    expect(fake.tables.marketplace_connections[0].status).toBe("connected");
    expect(fake.tables.marketplace_connections[0].auth_error).toBeNull();
    expect(
      (fake.tables.marketplace_connections[0].settings as Record<string, unknown>)
        .defaultLocationId
    ).toBe("LOC1");
  });
});
