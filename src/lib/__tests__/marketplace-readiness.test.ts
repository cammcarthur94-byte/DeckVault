import { describe, expect, it } from "vitest";
import {
  SHOPIFY_OAUTH_SCOPES_LIST,
  SHOPIFY_REQUIRED_WEBHOOK_TOPICS,
  evaluateShopifyWebhookRegistrations,
  getMissingShopifyScopes,
  parseShopifyScopes,
} from "@/lib/marketplaces/shopify";
import {
  evaluateEbayReadiness,
  getEbayDeploymentReadiness,
} from "@/lib/marketplaces/ebay-readiness";
import { evaluateConnectionDiagnostics } from "@/lib/marketplaces/diagnostics";
import { encryptMarketplaceToken } from "@/lib/marketplaces/crypto";
import {
  recordShopifyWebhookDelivery,
  verifyShopifyConnectionReadiness,
} from "@/lib/marketplaces/shopify-workflows";
import { recordMarketplaceSyncOutcome } from "@/lib/marketplaces/sync-jobs";
import { createFakeSupabase } from "./helpers/fake-supabase";
import type {
  EbayBusinessPolicyRecord,
  MarketplaceConnectionRecord,
} from "@/lib/marketplaces/types";

const CAPABILITIES: MarketplaceConnectionRecord["capabilities"] = {
  catalogMatching: true,
  productListing: true,
  inventorySynchronization: true,
  orderRetrieval: true,
  priceUpdates: true,
  listingUpdates: true,
  listingDeletion: true,
  csvExportFallback: true,
  authentication: "oauth",
};

function shopifyConnection(
  overrides: Partial<MarketplaceConnectionRecord> = {}
): MarketplaceConnectionRecord {
  return {
    id: "conn-shopify-1",
    business_id: "biz-1",
    provider: "shopify",
    region: "CA",
    status: "connected",
    account_identifier: "My Card Shop",
    shop_domain: "my-card-shop.myshopify.com",
    currency: "CAD",
    capabilities: CAPABILITIES,
    policies: {},
    settings: {
      shopDomain: "my-card-shop.myshopify.com",
      defaultLocationId: "gid://shopify/Location/100",
      scopeVerification: {
        verified: true,
        verifiedAt: "2026-12-23T00:00:00.000Z",
        grantedScopes: [...SHOPIFY_OAUTH_SCOPES_LIST],
        missingScopes: [],
        error: null,
      },
    },
    webhook_verified_at: "2026-12-23T00:00:00.000Z",
    webhook_status: {
      callbackUrl: "https://deckledger.example/api/marketplaces/shopify/webhooks",
      requiredTopics: SHOPIFY_REQUIRED_WEBHOOK_TOPICS.map((t) => t.restTopic),
      registeredTopics: SHOPIFY_REQUIRED_WEBHOOK_TOPICS.map((t) => t.restTopic),
      missingTopics: [],
      mismatchedTopics: [],
      healthy: true,
      error: null,
    },
    last_webhook_delivery_at: "2026-12-23T01:00:00.000Z",
    last_webhook_topic: "orders/create",
    last_successful_sync_at: "2026-12-23T01:05:00.000Z",
    last_synced_at: "2026-12-22T10:00:00.000Z",
    last_error: null,
    auth_error: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-22T10:00:00Z",
    ...overrides,
  };
}

function ebayConnection(
  overrides: Partial<MarketplaceConnectionRecord> = {}
): MarketplaceConnectionRecord {
  return {
    id: "conn-ebay-1",
    business_id: "biz-1",
    provider: "ebay",
    region: "CA",
    status: "connected",
    account_identifier: "ca-seller",
    currency: "CAD",
    environment: "production",
    capabilities: CAPABILITIES,
    policies: {},
    settings: {},
    last_synced_at: "2026-12-23T00:00:00Z",
    last_error: null,
    auth_error: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-23T00:00:00Z",
    ...overrides,
  };
}

function fullPolicies(): EbayBusinessPolicyRecord[] {
  return (["fulfillment", "return", "payment"] as const).map((type, index) => ({
    id: `p${index}`,
    business_id: "biz-1",
    connection_id: "conn-ebay-1",
    marketplace_id: "EBAY_CA",
    policy_type: type,
    policy_id: `${type}-ca-1`,
    name: `${type} CA`,
    description: null,
    category_types: [],
    policy_details: {},
    synced_at: "2026-12-23T00:00:00Z",
    created_at: "2026-12-23T00:00:00Z",
    updated_at: "2026-12-23T00:00:00Z",
  }));
}

const VALID_EBAY_ENV = {
  EBAY_ENV: "production",
  EBAY_CLIENT_ID: "client-id",
  EBAY_CLIENT_SECRET: "client-secret",
  EBAY_RU_NAME: "ru-name",
  NEXT_PUBLIC_APP_URL: "https://deckledger.example",
  EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN: "a".repeat(40),
  EBAY_ACCOUNT_DELETION_ENDPOINT:
    "https://deckledger.example/api/marketplaces/ebay/notifications/account-deletion",
};

describe("Shopify scope and webhook verification helpers", () => {
  it("treats write scopes as satisfying matching read scopes", () => {
    const missing = getMissingShopifyScopes([
      "write_products",
      "write_publications",
      "write_inventory",
      "read_locations",
      "read_orders",
      "write_fulfillments",
      "write_merchant_managed_fulfillment_orders",
      "write_assigned_fulfillment_orders",
      "write_third_party_fulfillment_orders",
    ]);
    expect(missing).toEqual([]);
    expect(parseShopifyScopes("read_orders, write_products")).toEqual([
      "read_orders",
      "write_products",
    ]);
  });

  it("reports missing required scopes", () => {
    expect(
      getMissingShopifyScopes(["read_orders", "write_products"])
    ).toContain("write_inventory");
  });

  it("never treats a shop domain as proof of webhook health", () => {
    const callback = "https://deckledger.example/api/marketplaces/shopify/webhooks";
    const onlyDelivery = evaluateShopifyWebhookRegistrations([], callback);
    expect(onlyDelivery.healthy).toBe(false);
    expect(onlyDelivery.missingTopics).toHaveLength(
      SHOPIFY_REQUIRED_WEBHOOK_TOPICS.length
    );

    const allSubscriptions = SHOPIFY_REQUIRED_WEBHOOK_TOPICS.map((topic) => ({
      id: `gid://shopify/WebhookSubscription/${topic.graphqlTopic}`,
      topic: topic.graphqlTopic,
      callbackUrl: callback,
    }));
    const good = evaluateShopifyWebhookRegistrations(
      allSubscriptions,
      `${callback}/`
    );
    expect(good.healthy).toBe(true);
    expect(good.registeredTopics).toHaveLength(
      SHOPIFY_REQUIRED_WEBHOOK_TOPICS.length
    );

    const mismatched = evaluateShopifyWebhookRegistrations(
      allSubscriptions.map((sub, index) =>
        index === 0 ? { ...sub, callbackUrl: "https://old.example/webhook" } : sub
      ),
      callback
    );
    expect(mismatched.healthy).toBe(false);
    expect(mismatched.mismatchedTopics).toHaveLength(1);
    expect(mismatched.mismatchedTopics[0].topic).toBe("orders/create");
  });
});

describe("Shopify live verification workflow (mocked Shopify API)", () => {
  it("verifies scopes, registers missing webhooks, fixes mismatched URLs, and records delivery", async () => {
    process.env.MARKETPLACE_ENCRYPTION_KEY = "test-encryption-key-for-unit-tests-only";
    const fake = createFakeSupabase({
      tables: {
        marketplace_connections: [
          {
            id: "conn-1",
            business_id: "biz-1",
            provider: "shopify",
            status: "connected",
            shop_domain: "test-store.myshopify.com",
            environment: "sandbox",
            settings: { autoSyncInventory: true },
          },
        ],
        marketplace_credentials: [
          {
            id: "cred-1",
            connection_id: "conn-1",
            business_id: "biz-1",
            provider: "shopify",
            encrypted_access_token: encryptMarketplaceToken("access-token"),
            access_token_expires_at: "2099-01-01T00:00:00.000Z",
            scopes: [],
          },
        ],
      },
    });

    const callback = "http://localhost:3000/api/marketplaces/shopify/webhooks";
    const subscriptions = SHOPIFY_REQUIRED_WEBHOOK_TOPICS.map((topic) => ({
      id: `gid://shopify/WebhookSubscription/${topic.graphqlTopic}`,
      topic: topic.graphqlTopic,
      callbackUrl: callback,
    }));
    subscriptions[0] = {
      ...subscriptions[0],
      callbackUrl: "https://old.example/hook",
    };
    // Remove one subscription to simulate a missing registration.
    subscriptions.splice(2, 1);

    const calls: Array<{ query: string; variables?: Record<string, unknown> }> = [];
    const mockFetch = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      calls.push({ query: body.query, variables: body.variables });
      const query = String(body.query);
      if (query.includes("currentAppInstallation")) {
        return new Response(
          JSON.stringify({
            data: {
              currentAppInstallation: {
                accessScopes: [...SHOPIFY_OAUTH_SCOPES_LIST].map((handle) => ({
                  handle,
                  description: null,
                })),
              },
            },
          }),
          { status: 200 }
        );
      }
      if (query.includes("WebhookSubscriptionsList")) {
        return new Response(
          JSON.stringify({
            data: {
              webhookSubscriptions: {
                nodes: subscriptions.map((sub) => ({
                  id: sub.id,
                  topic: sub.topic,
                  endpoint: { __typename: "WebhookHttpEndpoint", callbackUrl: sub.callbackUrl },
                })),
              },
            },
          }),
          { status: 200 }
        );
      }
      if (query.includes("CreateWebhookSubscription")) {
        const vars = body.variables as {
          topic: string;
          webhookSubscription: { callbackUrl: string };
        };
        const id = `gid://shopify/WebhookSubscription/${vars.topic}`;
        subscriptions.push({
          id,
          topic: vars.topic,
          callbackUrl: vars.webhookSubscription.callbackUrl,
        });
        return new Response(
          JSON.stringify({
            data: {
              webhookSubscriptionCreate: {
                webhookSubscription: { id },
                userErrors: [],
              },
            },
          }),
          { status: 200 }
        );
      }
      if (query.includes("UpdateWebhookSubscription")) {
        const vars = body.variables as {
          id: string;
          webhookSubscription: { callbackUrl: string };
        };
        const target = subscriptions.find((sub) => sub.id === vars.id);
        if (target) target.callbackUrl = vars.webhookSubscription.callbackUrl;
        return new Response(
          JSON.stringify({
            data: {
              webhookSubscriptionUpdate: {
                webhookSubscription: { id: vars.id },
                userErrors: [],
              },
            },
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected Shopify query: ${query}`);
    }) as unknown as typeof fetch;

    const result = await verifyShopifyConnectionReadiness(
      fake.client,
      "biz-1",
      "conn-1",
      { registerMissing: true, fetchImpl: mockFetch }
    );

    expect(result.ok).toBe(true);
    expect(result.scopes.verified).toBe(true);
    expect(result.scopes.missingScopes).toEqual([]);
    expect(result.registeredTopics).toEqual(["orders/updated"]);
    expect(result.updatedTopics).toEqual(["orders/create"]);
    expect(result.webhooks.registeredTopics).toEqual(
      SHOPIFY_REQUIRED_WEBHOOK_TOPICS.map((topic) => topic.restTopic)
    );
    expect(
      calls.some((call) => call.query.includes("CreateWebhookSubscription"))
    ).toBe(true);
    expect(
      calls.some((call) => call.query.includes("UpdateWebhookSubscription"))
    ).toBe(true);

    const row = fake.tables.marketplace_connections[0];
    expect(row.environment).toBe("production");
    expect(row.webhook_verified_at).toBeTruthy();
    expect((row.webhook_status as { healthy?: boolean }).healthy).toBe(true);
    expect(
      (row.settings as { scopeVerification?: { verified?: boolean } })
        .scopeVerification?.verified
    ).toBe(true);

    await recordShopifyWebhookDelivery(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-1",
      topic: "orders/create",
    });
    expect(fake.tables.marketplace_connections[0].last_webhook_delivery_at).toBeTruthy();
    expect(fake.tables.marketplace_connections[0].last_webhook_topic).toBe(
      "orders/create"
    );

    await recordMarketplaceSyncOutcome(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-1",
      ok: false,
    });
    const attemptAt = fake.tables.marketplace_connections[0].last_sync_attempt_at;
    expect(attemptAt).toBeTruthy();
    expect(fake.tables.marketplace_connections[0].last_successful_sync_at).toBeUndefined();

    await recordMarketplaceSyncOutcome(fake.client, {
      businessId: "biz-1",
      connectionId: "conn-1",
      ok: true,
      at: "2026-12-23T12:00:00.000Z",
    });
    expect(fake.tables.marketplace_connections[0].last_successful_sync_at).toBe(
      "2026-12-23T12:00:00.000Z"
    );
  });

  it("does not register webhooks when verification only is requested", async () => {
    process.env.MARKETPLACE_ENCRYPTION_KEY = "test-encryption-key-for-unit-tests-only";
    const fake = createFakeSupabase({
      tables: {
        marketplace_connections: [
          {
            id: "conn-1",
            business_id: "biz-1",
            provider: "shopify",
            status: "connected",
            shop_domain: "test-store.myshopify.com",
            settings: {},
          },
        ],
        marketplace_credentials: [
          {
            id: "cred-1",
            connection_id: "conn-1",
            business_id: "biz-1",
            encrypted_access_token: encryptMarketplaceToken("access-token"),
            access_token_expires_at: "2099-01-01T00:00:00.000Z",
            scopes: [],
          },
        ],
      },
    });
    let createCalls = 0;
    const mockFetch = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      const query = String(body.query);
      if (query.includes("currentAppInstallation")) {
        return new Response(
          JSON.stringify({
            data: {
              currentAppInstallation: {
                accessScopes: ["read_orders"].map((handle) => ({
                  handle,
                  description: null,
                })),
              },
            },
          }),
          { status: 200 }
        );
      }
      if (query.includes("WebhookSubscriptionsList")) {
        return new Response(
          JSON.stringify({
            data: { webhookSubscriptions: { nodes: [] } },
          }),
          { status: 200 }
        );
      }
      if (query.includes("CreateWebhookSubscription")) {
        createCalls += 1;
      }
      throw new Error("Unexpected mutation during verify-only");
    }) as unknown as typeof fetch;

    const result = await verifyShopifyConnectionReadiness(
      fake.client,
      "biz-1",
      "conn-1",
      { registerMissing: false, fetchImpl: mockFetch }
    );
    expect(result.ok).toBe(false);
    expect(result.webhooks.missingTopics).toHaveLength(
      SHOPIFY_REQUIRED_WEBHOOK_TOPICS.length
    );
    expect(result.scopes.missingScopes).toContain("write_products");
    expect(createCalls).toBe(0);
  });
});

describe("Diagnostics reflect verified webhook, scope, token, and sync state", () => {
  it("passes only verified webhooks and verified scopes and uses last successful sync", () => {
    const report = evaluateConnectionDiagnostics({
      connection: shopifyConnection(),
      hasValidCredentials: true,
      scopes: [...SHOPIFY_OAUTH_SCOPES_LIST],
      listings: [],
      pendingSyncJobs: 0,
      failedSyncJobs: 0,
    });
    expect(report.healthStatus).toBe("connected");
    const webhooks = report.checks.find((check) => check.id === "webhooks");
    expect(webhooks?.status).toBe("pass");
    expect(webhooks?.summary).toContain(
      `All ${SHOPIFY_REQUIRED_WEBHOOK_TOPICS.length} required`
    );
    expect(webhooks?.detail).toContain("orders/create");
    const scopes = report.checks.find((check) => check.id === "scopes");
    expect(scopes?.status).toBe("pass");
    expect(report.lastSuccessfulSync).toBe("2026-12-23T01:05:00.000Z");
  });

  it("fails webhook health when verified registrations are missing even with a shop domain", () => {
    const report = evaluateConnectionDiagnostics({
      connection: shopifyConnection({
        webhook_status: {
          healthy: false,
          missingTopics: ["refunds/create"],
          mismatchedTopics: [],
          requiredTopics: ["refunds/create"],
          registeredTopics: [],
          error: null,
        },
      }),
      hasValidCredentials: true,
      scopes: [...SHOPIFY_OAUTH_SCOPES_LIST],
      listings: [],
      pendingSyncJobs: 0,
      failedSyncJobs: 0,
    });
    expect(report.healthStatus).toBe("configuration_required");
    const webhooks = report.checks.find((check) => check.id === "webhooks");
    expect(webhooks?.status).toBe("fail");
    expect(webhooks?.summary).toContain("missing");
  });

  it("warns when webhooks and scopes were never verified against Shopify", () => {
    const report = evaluateConnectionDiagnostics({
      connection: shopifyConnection({
        webhook_verified_at: null,
        webhook_status: undefined,
        settings: { shopDomain: "my-card-shop.myshopify.com" },
      }),
      hasValidCredentials: true,
      scopes: [...SHOPIFY_OAUTH_SCOPES_LIST],
      listings: [],
      pendingSyncJobs: 0,
      failedSyncJobs: 0,
    });
    expect(report.checks.find((c) => c.id === "webhooks")?.status).toBe("warning");
    expect(report.checks.find((c) => c.id === "webhooks")?.summary).toContain(
      "not verified"
    );
    expect(report.checks.find((c) => c.id === "scopes")?.status).toBe("warning");
  });

  it("treats an expired access token with a valid refresh token as healthy auth", () => {
    const report = evaluateConnectionDiagnostics({
      connection: shopifyConnection(),
      hasValidCredentials: true,
      tokenExpiresAt: "2026-12-22T00:00:00.000Z",
      hasRefreshToken: true,
      refreshTokenExpiresAt: "2027-03-22T00:00:00.000Z",
      scopes: [...SHOPIFY_OAUTH_SCOPES_LIST],
      listings: [],
      pendingSyncJobs: 0,
      failedSyncJobs: 0,
    });
    expect(report.checks.find((c) => c.id === "auth")?.status).toBe("pass");
    expect(report.healthStatus).toBe("connected");

    const reconnect = evaluateConnectionDiagnostics({
      connection: shopifyConnection(),
      hasValidCredentials: true,
      tokenExpiresAt: "2026-12-22T00:00:00.000Z",
      hasRefreshToken: true,
      refreshTokenExpiresAt: "2026-12-22T12:00:00.000Z",
      scopes: [...SHOPIFY_OAUTH_SCOPES_LIST],
      listings: [],
      pendingSyncJobs: 0,
      failedSyncJobs: 0,
    });
    expect(reconnect.checks.find((c) => c.id === "auth")?.status).toBe("fail");
  });
});

describe("eBay deployment and connection readiness", () => {
  it("passes deployment readiness for a complete production configuration", () => {
    const readiness = getEbayDeploymentReadiness(VALID_EBAY_ENV);
    expect(readiness.environment).toBe("production");
    expect(readiness.blockers).toEqual([]);
    expect(readiness.checks.every((check) => check.status === "pass")).toBe(true);
  });

  it("blocks publishing when callback URLs are localhost or deletion config is missing", () => {
    const readiness = getEbayDeploymentReadiness({
      ...VALID_EBAY_ENV,
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN: "",
      EBAY_ACCOUNT_DELETION_ENDPOINT: "",
    });
    expect(readiness.blockers.length).toBeGreaterThanOrEqual(3);
    expect(readiness.callbackUrl).toContain("localhost");
    expect(readiness.setupInstructions.some((step) => step.includes("NEXT_PUBLIC_APP_URL"))).toBe(true);
  });

  it("requires valid policies and merchant location before eBay publishing is ready", () => {
    const deployment = getEbayDeploymentReadiness(VALID_EBAY_ENV);
    const missing = evaluateEbayReadiness({
      deployment,
      connection: ebayConnection(),
      cachedPolicies: [],
      hasValidCredentials: true,
    });
    expect(missing.readyForPublishing).toBe(false);
    expect(missing.blockers.some((b) => b.includes("policy"))).toBe(true);
    expect(missing.setupInstructions.some((s) => s.includes("Selling Policies"))).toBe(true);

    const ready = evaluateEbayReadiness({
      deployment,
      connection: ebayConnection({
        policies: {
          shippingPolicyId: "fulfillment-ca-1",
          returnPolicyId: "return-ca-1",
          paymentPolicyId: "payment-ca-1",
          merchantLocationKey: "MAIN_CA",
        },
      }),
      cachedPolicies: fullPolicies(),
      hasValidCredentials: true,
    });
    expect(ready.readyForPublishing).toBe(true);
    expect(ready.policiesValid).toBe(true);
    expect(ready.merchantLocationReady).toBe(true);
  });

  it("adds eBay configuration blockers to connection diagnostics", () => {
    const deployment = getEbayDeploymentReadiness({
      ...VALID_EBAY_ENV,
      EBAY_CLIENT_SECRET: "",
    });
    const report = evaluateConnectionDiagnostics({
      connection: ebayConnection(),
      hasValidCredentials: true,
      listings: [],
      pendingSyncJobs: 0,
      failedSyncJobs: 0,
      cachedEbayPolicies: fullPolicies(),
      defaultEbayProfile: null,
      ebayDeploymentReadiness: deployment,
    });
    expect(report.checks.find((c) => c.id === "configuration")?.status).toBe("fail");
    expect(report.healthStatus).toBe("configuration_required");
    expect(report.issues.some((i) => i.title.includes("Publishing Configuration"))).toBe(true);
  });
});
