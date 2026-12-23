import type { EbayConfigStatus } from "@/lib/marketplaces/ebay";
import { validateEbayConnectionPolicies } from "@/lib/marketplaces/ebay-workflows";
import type {
  EbayBusinessPolicyRecord,
  EbaySellingProfileRecord,
  MarketplaceConnectionRecord,
} from "@/lib/marketplaces/types";

export type ReadinessStatus = "pass" | "warning" | "fail";

export interface ReadinessCheck {
  id: string;
  label: string;
  status: ReadinessStatus;
  detail: string;
}

export interface EbayDeploymentReadiness {
  environment: "sandbox" | "production";
  oauthConfigured: boolean;
  callbackUrl: string;
  accountDeletionEndpoint: string;
  publicAppUrl: boolean;
  callbackUrlValid: boolean;
  accountDeletionTokenValid: boolean;
  accountDeletionEndpointValid: boolean;
  checks: ReadinessCheck[];
  blockers: string[];
  setupInstructions: string[];
}

export interface EbayConnectionReadiness {
  readyForPublishing: boolean;
  environment: "sandbox" | "production";
  callbackUrl: string;
  accountDeletionEndpoint: string;
  checks: ReadinessCheck[];
  blockers: string[];
  setupInstructions: string[];
  oauthReady: boolean;
  policiesValid: boolean;
  merchantLocationReady: boolean;
}

function isPublicHttpsUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.endsWith(".local") ||
      host.endsWith(".trycloudflare.com")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function normalizeUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "").toLowerCase();
}

export function getEbayDeploymentReadiness(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
  configOverride?: EbayConfigStatus
): EbayDeploymentReadiness {
  const envRaw = (env.EBAY_ENV || "sandbox").trim().toLowerCase();
  const environment = envRaw === "production" ? "production" : "sandbox";
  const clientId = (env.EBAY_CLIENT_ID || "").trim() || null;
  const clientSecret = (env.EBAY_CLIENT_SECRET || "").trim() || null;
  const ruName = (env.EBAY_RU_NAME || "").trim() || null;
  const ebay: EbayConfigStatus = configOverride ?? {
    isConfigured: Boolean(clientId && clientSecret && ruName),
    environment,
    authBaseUrl:
      environment === "production"
        ? "https://auth.ebay.com/oauth2/authorize"
        : "https://auth.sandbox.ebay.com/oauth2/authorize",
    apiBaseUrl:
      environment === "production"
        ? "https://api.ebay.com"
        : "https://api.sandbox.ebay.com",
    clientId,
    ruName,
  };

  const appUrlRaw = (env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/+$/, "");
  const callbackUrl = appUrlRaw
    ? `${appUrlRaw}/api/marketplaces/ebay/oauth/callback`
    : "/api/marketplaces/ebay/oauth/callback";
  const publicAppUrl = isPublicHttpsUrl(appUrlRaw);
  const callbackUrlValid = publicAppUrl && ebay.isConfigured;
  const deletionToken =
    (env.EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN || "").trim();
  const accountDeletionTokenValid =
    deletionToken.length >= 32 && deletionToken.length <= 80;
  const configuredEndpoint = (
    env.EBAY_ACCOUNT_DELETION_ENDPOINT || ""
  ).trim();
  const derivedEndpoint = appUrlRaw
    ? `${appUrlRaw}/api/marketplaces/ebay/notifications/account-deletion`
    : "/api/marketplaces/ebay/notifications/account-deletion";
  const accountDeletionEndpoint = configuredEndpoint || derivedEndpoint;
  const accountDeletionEndpointValid =
    isPublicHttpsUrl(accountDeletionEndpoint) &&
    publicAppUrl &&
    normalizeUrl(accountDeletionEndpoint) === normalizeUrl(derivedEndpoint);

  const checks: ReadinessCheck[] = [];
  const blockers: string[] = [];
  const setupInstructions: string[] = [];

  checks.push({
    id: "ebay_oauth_credentials",
    label: "eBay OAuth credentials",
    status: ebay.isConfigured ? "pass" : "fail",
    detail: ebay.isConfigured
      ? `EBAY_CLIENT_ID, EBAY_CLIENT_SECRET, and EBAY_RU_NAME are set for ${ebay.environment}.`
      : "Set EBAY_CLIENT_ID, EBAY_CLIENT_SECRET, and EBAY_RU_NAME.",
  });
  if (!ebay.isConfigured) {
    blockers.push("eBay OAuth credentials are incomplete.");
    setupInstructions.push(
      "Add EBAY_CLIENT_ID, EBAY_CLIENT_SECRET, and EBAY_RU_NAME to the production environment, then redeploy."
    );
  }

  checks.push({
    id: "ebay_public_app_url",
    label: "Public HTTPS application URL",
    status: publicAppUrl ? "pass" : "fail",
    detail: publicAppUrl
      ? `Callbacks use ${appUrlRaw}.`
      : "NEXT_PUBLIC_APP_URL must be a public HTTPS URL. Localhost and temporary tunnels are not valid production callbacks.",
  });
  if (!publicAppUrl) {
    blockers.push("NEXT_PUBLIC_APP_URL is not a public HTTPS URL.");
    setupInstructions.push(
      "Set NEXT_PUBLIC_APP_URL to the public production HTTPS domain and redeploy."
    );
  }

  checks.push({
    id: "ebay_callback_url",
    label: "OAuth callback and RuName",
    status: callbackUrlValid ? "pass" : "fail",
    detail: callbackUrlValid
      ? `Auth’n’Auth redirect target: ${callbackUrl}. Confirm EBAY_RU_NAME points to this exact URL in the eBay developer portal.`
      : `Configure eBay OAuth credentials and the public callback URL: ${callbackUrl}.`,
  });
  if (!callbackUrlValid) {
    blockers.push("eBay OAuth callback configuration is not valid.");
    setupInstructions.push(
      `In the eBay developer portal, set the Auth’n’Auth redirect URL / RuName to ${callbackUrl}.`
    );
  }

  checks.push({
    id: "ebay_account_deletion_token",
    label: "Account-deletion verification token",
    status: accountDeletionTokenValid ? "pass" : "fail",
    detail: accountDeletionTokenValid
      ? "Verification token length is valid (32–80 characters)."
      : "Set EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN to 32–80 characters.",
  });
  if (!accountDeletionTokenValid) {
    blockers.push("eBay account-deletion verification token is missing or invalid.");
    setupInstructions.push(
      "Create a 32–80 character EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN and register the same token in the eBay developer portal."
    );
  }

  checks.push({
    id: "ebay_account_deletion_endpoint",
    label: "Account-deletion endpoint",
    status: accountDeletionEndpointValid ? "pass" : "fail",
    detail: accountDeletionEndpointValid
      ? `Challenge endpoint: ${accountDeletionEndpoint}. Confirm it is reachable without Vercel login protection.`
      : `Set EBAY_ACCOUNT_DELETION_ENDPOINT to ${derivedEndpoint} and expose it publicly.`,
  });
  if (!accountDeletionEndpointValid) {
    blockers.push("eBay account-deletion endpoint is not valid.");
    setupInstructions.push(
      `Set EBAY_ACCOUNT_DELETION_ENDPOINT to ${derivedEndpoint} and allow public access to that endpoint.`
    );
  }
  if (ebay.environment === "production") {
    setupInstructions.push(
      "In the eBay developer portal, register the account-deletion endpoint, complete the challenge check, and use production keyset credentials."
    );
  }

  return {
    environment: ebay.environment,
    oauthConfigured: ebay.isConfigured,
    callbackUrl,
    accountDeletionEndpoint,
    publicAppUrl,
    callbackUrlValid,
    accountDeletionTokenValid,
    accountDeletionEndpointValid,
    checks,
    blockers,
    setupInstructions,
  };
}

export function evaluateEbayReadiness(params: {
  deployment: EbayDeploymentReadiness;
  connection?: MarketplaceConnectionRecord | null;
  cachedPolicies?: readonly EbayBusinessPolicyRecord[];
  profile?: EbaySellingProfileRecord | null;
  hasValidCredentials?: boolean;
}): EbayConnectionReadiness {
  const checks = [...params.deployment.checks];
  const blockers = [...params.deployment.blockers];
  const setupInstructions = [...params.deployment.setupInstructions];

  const connection = params.connection ?? null;
  if (!connection) {
    checks.push({
      id: "ebay_connection",
      label: "Connected eBay seller account",
      status: "fail",
      detail: "No eBay account is connected in this workspace.",
    });
    blockers.push("No eBay account is connected in this workspace.");
    setupInstructions.unshift(
      "Confirm the active workspace is the intended production workspace, then connect eBay from Marketplaces as an owner or admin."
    );
  } else {
    const connected = connection.status === "connected";
    checks.push({
      id: "ebay_connection",
      label: "Connected eBay seller account",
      status: connected ? "pass" : "fail",
      detail: connected
        ? `Connected as ${connection.account_identifier || connection.region}.`
        : `Connection status is ${connection.status}. Reconnect eBay.`,
    });
    if (!connected) {
      blockers.push("The eBay connection is not connected.");
      setupInstructions.unshift("Reconnect eBay from Marketplaces using OAuth.");
    }

    if (!params.hasValidCredentials) {
      checks.push({
        id: "ebay_credentials",
        label: "eBay OAuth token",
        status: "fail",
        detail: "No valid stored eBay OAuth credentials were found.",
      });
      blockers.push("eBay OAuth credentials are missing. Reconnect eBay.");
    } else {
      checks.push({
        id: "ebay_credentials",
        label: "eBay OAuth token",
        status: "pass",
        detail: "Stored eBay OAuth credentials are present and refreshable when needed.",
      });
    }

    const policyCheck = validateEbayConnectionPolicies({
      connection,
      profile: params.profile ?? null,
      cachedPolicies: params.cachedPolicies ?? [],
    });

    checks.push({
      id: "ebay_policies",
      label: `eBay business policies (${policyCheck.marketplaceId})`,
      status: policyCheck.valid ? "pass" : "fail",
      detail: policyCheck.valid
        ? "Shipping, return, and payment policies match the target marketplace."
        : policyCheck.errorMessage ||
          "Shipping, return, and payment policies are incomplete.",
    });
    if (!policyCheck.valid) {
      blockers.push(
        policyCheck.errorMessage ||
          "eBay business policies or merchant location are incomplete."
      );
      setupInstructions.push(
        `Open the Selling Policies and Inventory Locations tabs, sync from eBay, then select policies and a merchant location for ${policyCheck.marketplaceId}.`
      );
    }

    if (policyCheck.missingMerchantLocation) {
      checks.push({
        id: "ebay_merchant_location",
        label: "eBay merchant inventory location",
        status: "fail",
        detail: "No merchant location key is configured for this connection.",
      });
      setupInstructions.push(
        "Create or sync an active eBay inventory location and save its merchant location key in Inventory Locations."
      );
    } else {
      checks.push({
        id: "ebay_merchant_location",
        label: "eBay merchant inventory location",
        status: "pass",
        detail: "A merchant inventory location key is configured.",
      });
    }
  }

  return {
    readyForPublishing: blockers.length === 0,
    environment: params.deployment.environment,
    callbackUrl: params.deployment.callbackUrl,
    accountDeletionEndpoint: params.deployment.accountDeletionEndpoint,
    checks,
    blockers,
    setupInstructions: Array.from(new Set(setupInstructions)),
    oauthReady: params.deployment.oauthConfigured,
    policiesValid:
      checks.find((check) => check.id === "ebay_policies")?.status === "pass",
    merchantLocationReady:
      checks.find((check) => check.id === "ebay_merchant_location")?.status ===
      "pass",
  };
}
