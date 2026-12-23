import { getEbayMarketplaceInfo } from "@/lib/marketplaces/ebay";
import { validateEbayConnectionPolicies } from "@/lib/marketplaces/ebay-workflows";
import type { EbayDeploymentReadiness } from "@/lib/marketplaces/ebay-readiness";
import { getMissingShopifyScopes } from "@/lib/marketplaces/shopify";
import {
  planDuplicateListingReconciliation,
  type ReconcilableListingRow,
} from "@/lib/inventory/duplicate-reconciliation";
import type {
  EbayBusinessPolicyRecord,
  EbaySellingProfileRecord,
  MarketplaceConnectionRecord,
} from "@/lib/marketplaces/types";

export type MarketplaceHealthStatus =
  | "connected"
  | "configuration_required"
  | "syncing"
  | "needs_attention"
  | "disconnected";

export type DiagnosticFixAction =
  | "repair_shopify_mappings"
  | "reconcile_db_duplicates"
  | "scan_listing_reconciliation"
  | "sync_inventory"
  | "sync_ebay_policies"
  | "retry_failed_sync"
  | "refresh_locations";

export interface DiagnosticCheckItem {
  id:
    | "auth"
    | "scopes"
    | "configuration"
    | "policies"
    | "mappings"
    | "locations"
    | "webhooks"
    | "sync"
    | "duplicates"
    | "reconciliation";
  label: string;
  status: "pass" | "warning" | "fail";
  summary: string;
  detail?: string;
  fixAction?: DiagnosticFixAction;
  fixLabel?: string;
  href?: string;
  externalUrl?: string;
}

export interface ConsolidatedMarketplaceIssue {
  id: string;
  code:
    | "shopify_mapping_missing"
    | "shopify_location_missing"
    | "ebay_policies_missing"
    | "ebay_policies_incompatible"
    | "quantity_mismatch"
    | "oversell_risk"
    | "duplicate_db_records"
    | "duplicate_active_listings"
    | "sync_failure"
    | "auth_error"
    | "other";
  severity: "critical" | "warning";
  title: string;
  marketplace: string;
  accountLabel: string;
  connectionId: string | null;
  affectedCount: number;
  affectedCards: Array<{
    itemId: string;
    sku: string;
    cardName: string;
  }>;
  problemDescription: string;
  recommendedResolution: string;
  lastAttemptedSync: string | null;
  fixAction?: DiagnosticFixAction;
  fixLabel: string;
  href: string;
  externalUrl?: string;
}

export interface ConnectionDiagnosticsReport {
  connectionId: string;
  provider: string;
  accountLabel: string;
  healthStatus: MarketplaceHealthStatus;
  lastSuccessfulSync: string | null;
  checkedAt: string;
  checks: DiagnosticCheckItem[];
  issues: ConsolidatedMarketplaceIssue[];
  counts: {
    totalListings: number;
    missingMappings: number;
    quantityMismatches: number;
    dbPointerDuplicates: number;
    distinctExternalDuplicates: number;
    pendingSyncJobs: number;
    failedSyncJobs: number;
  };
}

export interface DiagnosticListingInput extends ReconcilableListingRow {
  sku: string;
  title: string;
  quantity: number | null;
  last_error?: string | null;
  inventory?: {
    id: string;
    sku: string;
    card_name: string;
    quantity: number | null;
    reserved_quantity: number | null;
  } | null;
}

export interface EvaluateDiagnosticsInput {
  connection: MarketplaceConnectionRecord;
  hasValidCredentials: boolean;
  tokenExpiresAt?: string | null;
  hasRefreshToken?: boolean;
  refreshTokenExpiresAt?: string | null;
  scopes?: string[];
  listings: readonly DiagnosticListingInput[];
  pendingSyncJobs: number;
  failedSyncJobs: number;
  cachedEbayPolicies?: readonly EbayBusinessPolicyRecord[];
  defaultEbayProfile?: EbaySellingProfileRecord | null;
  ebayDeploymentReadiness?: EbayDeploymentReadiness | null;
  checkedAt?: string;
}

function providerDisplay(provider: string): string {
  const map: Record<string, string> = {
    ebay: "eBay",
    shopify: "Shopify",
    square: "Square",
    whatnot: "Whatnot",
    wix: "Wix",
    woocommerce: "WooCommerce",
    tcgplayer: "TCGplayer",
    mana_pool: "Mana Pool",
    misprint: "Misprint",
  };
  return map[provider] ?? provider;
}

export function getDiagnosticsAccountLabel(
  conn: Pick<
    MarketplaceConnectionRecord,
    "provider" | "account_identifier" | "shop_domain" | "region"
  >
): string {
  return (
    conn.account_identifier ||
    conn.shop_domain ||
    `${providerDisplay(conn.provider)} (${conn.region || "US"})`
  );
}

/**
 * Computes a connection's operational health status from its checks and sync state.
 * Never reports "connected" when essential configuration is missing.
 */
export function computeMarketplaceHealthStatus(params: {
  connectionStatus: string;
  hasValidCredentials: boolean;
  hasConfigBlocker: boolean;
  hasOperationalFailure: boolean;
  isSyncing: boolean;
}): MarketplaceHealthStatus {
  if (params.connectionStatus === "disconnected") {
    return "disconnected";
  }
  if (!params.hasValidCredentials || params.connectionStatus === "error") {
    return "needs_attention";
  }
  if (params.hasConfigBlocker) {
    return "configuration_required";
  }
  if (params.isSyncing) {
    return "syncing";
  }
  if (params.hasOperationalFailure) {
    return "needs_attention";
  }
  return "connected";
}

export function evaluateConnectionDiagnostics(
  input: EvaluateDiagnosticsInput
): ConnectionDiagnosticsReport {
  const {
    connection,
    hasValidCredentials,
    tokenExpiresAt,
    hasRefreshToken = false,
    refreshTokenExpiresAt = null,
    scopes = [],
    listings,
    pendingSyncJobs,
    failedSyncJobs,
    cachedEbayPolicies = [],
    defaultEbayProfile = null,
    ebayDeploymentReadiness = null,
    checkedAt = new Date().toISOString(),
  } = input;

  const provider = connection.provider;
  const marketplace = providerDisplay(provider);
  const accountLabel = getDiagnosticsAccountLabel(connection);
  const settings = (connection.settings ?? {}) as Record<string, unknown>;
  const openListings = listings.filter(
    (l) => (l.status || "").toLowerCase() !== "ended"
  );

  const checks: DiagnosticCheckItem[] = [];
  const issues: ConsolidatedMarketplaceIssue[] = [];
  let hasConfigBlocker = false;
  let hasOperationalFailure = false;

  // 1. Authentication & Permissions
  const isDisconnected = connection.status === "disconnected";
  const tokenExpired =
    Boolean(tokenExpiresAt) &&
    Number.isFinite(Date.parse(tokenExpiresAt!)) &&
    Date.parse(tokenExpiresAt!) <= Date.now();
  const refreshExpired =
    Boolean(refreshTokenExpiresAt) &&
    Number.isFinite(Date.parse(refreshTokenExpiresAt!)) &&
    Date.parse(refreshTokenExpiresAt!) <= Date.now();
  const canRefresh = hasRefreshToken && !refreshExpired;
  const tokenNeedsReconnect = tokenExpired && !canRefresh;

  if (isDisconnected) {
    checks.push({
      id: "auth",
      label: "Authentication & Permissions",
      status: "fail",
      summary: "Account is disconnected",
      detail: "Reconnect your account to enable publishing and inventory sync.",
      href: "/marketplaces",
      fixLabel: "Reconnect Account",
    });
  } else if (!hasValidCredentials || connection.status === "error" || tokenNeedsReconnect) {
    hasOperationalFailure = true;
    const msg =
      connection.auth_error ||
      (tokenNeedsReconnect
        ? "OAuth access token has expired and no valid refresh token is available."
        : "OAuth credentials are missing or invalid.");
    checks.push({
      id: "auth",
      label: "Authentication & Permissions",
      status: "fail",
      summary: "Authentication needs attention",
      detail: msg,
      href: "/marketplaces",
      fixLabel: "Reconnect OAuth",
    });
    issues.push({
      id: `${connection.id}:auth`,
      code: "auth_error",
      severity: "critical",
      title: `${marketplace} Authentication Error`,
      marketplace,
      accountLabel,
      connectionId: connection.id,
      affectedCount: openListings.length,
      affectedCards: [],
      problemDescription: msg,
      recommendedResolution:
        "Reconnect OAuth in Marketplaces to restore API access.",
      lastAttemptedSync: connection.last_synced_at ?? null,
      fixLabel: "Reconnect OAuth",
      href: "/marketplaces",
    });
  } else if (
    provider === "shopify" &&
    Boolean(settings.publicationsScopeMissing)
  ) {
    checks.push({
      id: "auth",
      label: "Authentication & Permissions",
      status: "warning",
      summary: "Connected (missing sales channel publishing scope)",
      detail:
        "Reconnect Shopify OAuth to grant read_publications / write_publications for storefront catalogs.",
      href: "/marketplaces",
      fixLabel: "Reconnect OAuth",
    });
  } else {
    checks.push({
      id: "auth",
      label: "Authentication & Permissions",
      status: "pass",
      summary:
        scopes.length > 0
          ? `Authenticated (${scopes.length} scope${scopes.length === 1 ? "" : "s"} granted)`
          : "Authenticated and valid",
      ...(tokenExpired && canRefresh
        ? { detail: "The access token expired. DeckLedger refreshes it automatically on next use." }
        : {}),
    });
  }

  if (provider === "shopify" && !isDisconnected) {
    const scopeVerification =
      settings.scopeVerification &&
      typeof settings.scopeVerification === "object"
        ? (settings.scopeVerification as Record<string, unknown>)
        : null;
    const verifiedScopes = Array.isArray(scopeVerification?.grantedScopes)
      ? (scopeVerification.grantedScopes as unknown[]).filter(
          (scope): scope is string => typeof scope === "string"
        )
      : scopes;
    const missingScopes = Array.isArray(scopeVerification?.missingScopes)
      ? (scopeVerification.missingScopes as unknown[]).filter(
          (scope): scope is string => typeof scope === "string"
        )
      : getMissingShopifyScopes(verifiedScopes);

    if (!scopeVerification) {
      checks.push({
        id: "scopes",
        label: "Shopify OAuth Scopes",
        status: "warning",
        summary: "Granted scopes not verified against Shopify",
        detail:
          "Run Verify webhooks in Shopify settings to check live scopes. Missing scopes block catalog publishing.",
      });
    } else if (missingScopes.length > 0 || scopeVerification.verified === false) {
      hasConfigBlocker = true;
      checks.push({
        id: "scopes",
        label: "Shopify OAuth Scopes",
        status: "fail",
        summary:
          missingScopes.length > 0
            ? `Missing scopes: ${missingScopes.join(", ")}`
            : "Could not verify granted scopes against Shopify",
        detail:
          typeof scopeVerification.error === "string"
            ? scopeVerification.error
            : "Reconnect Shopify OAuth to grant the required scopes.",
        href: "/marketplaces",
        fixLabel: "Reconnect Shopify",
      });
    } else {
      checks.push({
        id: "scopes",
        label: "Shopify OAuth Scopes",
        status: "pass",
        summary: `${verifiedScopes.length} scope${verifiedScopes.length === 1 ? "" : "s"} verified against Shopify`,
        detail: "Write scopes include their matching read access.",
      });
    }
  }

  // 2. Shopify-specific: Product/Variant/Inventory Item Mappings & Locations
  let missingMappings = 0;
  if (provider === "shopify") {
    const unmappedListings = openListings.filter((l) => {
      const meta = (l.metadata ?? {}) as Record<string, unknown>;
      const hasProduct = Boolean(
        l.external_product_id ||
          l.external_listing_id ||
          meta.shopifyProductId
      );
      const hasVariant = Boolean(l.external_variant_id || meta.shopifyVariantId);
      const hasInvItem =
        typeof meta.shopifyInventoryItemId === "string" &&
        meta.shopifyInventoryItemId.length > 0;
      return !hasProduct || !hasVariant || !hasInvItem;
    });
    missingMappings = unmappedListings.length;

    if (missingMappings > 0) {
      hasOperationalFailure = true;
      checks.push({
        id: "mappings",
        label: "Shopify Product & Inventory Mappings",
        status: "fail",
        summary: `${missingMappings} listing${missingMappings === 1 ? "" : "s"} missing Shopify inventory item mapping`,
        detail:
          "Listings without verified Shopify variant and inventory item IDs cannot synchronize stock.",
        fixAction: "repair_shopify_mappings",
        fixLabel: "Repair Mappings",
      });
      issues.push({
        id: `${connection.id}:shopify_mapping_missing`,
        code: "shopify_mapping_missing",
        severity: "critical",
        title: "Shopify Inventory Mapping Missing",
        marketplace,
        accountLabel,
        connectionId: connection.id,
        affectedCount: missingMappings,
        affectedCards: unmappedListings.slice(0, 12).map((l) => ({
          itemId: l.inventory_item_id,
          sku: l.sku,
          cardName: l.inventory?.card_name || l.title,
        })),
        problemDescription: `${missingMappings} Shopify listing${missingMappings === 1 ? "" : "s"} are missing verified product variant or inventory item IDs.`,
        recommendedResolution:
          "Run Repair Mappings to retrieve missing identifiers from Shopify Admin GraphQL without creating new products.",
        lastAttemptedSync: connection.last_synced_at ?? null,
        fixAction: "repair_shopify_mappings",
        fixLabel: "Repair Connection",
        href: "/marketplaces",
      });
    } else {
      checks.push({
        id: "mappings",
        label: "Shopify Product & Inventory Mappings",
        status: "pass",
        summary:
          openListings.length > 0
            ? `All ${openListings.length} listing${openListings.length === 1 ? "" : "s"} have verified mappings`
            : "No active listings yet",
      });
    }

    const defaultLocationId =
      typeof settings.defaultLocationId === "string" &&
      settings.defaultLocationId.trim().length > 0
        ? settings.defaultLocationId
        : null;

    if (!defaultLocationId) {
      hasConfigBlocker = true;
      checks.push({
        id: "locations",
        label: "Shopify Inventory Locations",
        status: "fail",
        summary: "No default Shopify location selected",
        detail:
          "A verified Shopify fulfillment location is required before inventory quantities can be updated.",
        fixAction: "refresh_locations",
        fixLabel: "Sync Locations",
      });
      issues.push({
        id: `${connection.id}:shopify_location_missing`,
        code: "shopify_location_missing",
        severity: "critical",
        title: "Shopify Inventory Location Not Configured",
        marketplace,
        accountLabel,
        connectionId: connection.id,
        affectedCount: openListings.length,
        affectedCards: [],
        problemDescription:
          "No default Shopify inventory location is configured for this store.",
        recommendedResolution:
          "Sync Shopify locations and select a default fulfillment location.",
        lastAttemptedSync: connection.last_synced_at ?? null,
        fixAction: "refresh_locations",
        fixLabel: "Sync Locations",
        href: "/marketplaces",
      });
    } else {
      checks.push({
        id: "locations",
        label: "Shopify Inventory Locations",
        status: "pass",
        summary: "Default fulfillment location configured",
      });
    }

    // Webhook health uses verified Shopify registrations and delivery records,
    // never the presence of a shop domain.
    const webhookSnapshot =
      connection.webhook_status && typeof connection.webhook_status === "object"
        ? (connection.webhook_status as Record<string, unknown>)
        : null;
    const missingTopics = Array.isArray(webhookSnapshot?.missingTopics)
      ? (webhookSnapshot.missingTopics as unknown[]).filter(
          (topic): topic is string => typeof topic === "string"
        )
      : [];
    const mismatchedTopics = Array.isArray(webhookSnapshot?.mismatchedTopics)
      ? webhookSnapshot.mismatchedTopics
      : [];
    const lastDeliveryAt = connection.last_webhook_delivery_at ?? null;
    const lastDeliveryNote = lastDeliveryAt
      ? `Last successful delivery: ${new Date(lastDeliveryAt).toLocaleString()}${connection.last_webhook_topic ? ` (${connection.last_webhook_topic})` : ""}.`
      : "No successful webhook delivery has been recorded yet.";
    const webhooksChecked =
      Boolean(connection.webhook_verified_at) &&
      webhookSnapshot !== null &&
      typeof webhookSnapshot.healthy === "boolean";
    const webhooksHealthy =
      webhooksChecked &&
      webhookSnapshot?.healthy === true &&
      missingTopics.length === 0 &&
      mismatchedTopics.length === 0 &&
      !webhookSnapshot?.error;

    if (!webhooksChecked) {
      checks.push({
        id: "webhooks",
        label: "Shopify Webhooks",
        status: "warning",
        summary: "Webhook registrations not verified against Shopify",
        detail: `The shop domain alone does not prove webhook health. Run Verify webhooks as an admin or owner. ${lastDeliveryNote}`,
      });
    } else if (!webhooksHealthy) {
      hasConfigBlocker = true;
      const parts: string[] = [];
      if (missingTopics.length > 0) {
        parts.push(`${missingTopics.length} missing`);
      }
      if (mismatchedTopics.length > 0) {
        parts.push(`${mismatchedTopics.length} pointing to another URL`);
      }
      checks.push({
        id: "webhooks",
        label: "Shopify Webhooks",
        status: "fail",
        summary:
          parts.length > 0
            ? `Webhook subscriptions need attention: ${parts.join(", ")}`
            : "Webhook verification failed",
        detail:
          (typeof webhookSnapshot?.error === "string"
            ? `${webhookSnapshot.error}. `
            : "") + lastDeliveryNote,
        href: "/marketplaces",
        fixLabel: "Verify Webhooks",
      });
    } else {
      const registeredCount = Array.isArray(webhookSnapshot?.registeredTopics)
        ? webhookSnapshot.registeredTopics.length
        : 0;
      checks.push({
        id: "webhooks",
        label: "Shopify Webhooks",
        status: "pass",
        summary: `All ${registeredCount} required webhook subscriptions verified`,
        detail: `${lastDeliveryNote} Verified against ${String(webhookSnapshot?.callbackUrl ?? "the configured callback URL")}.`,
      });
    }
  }

  // 3. eBay-specific: deployment config, Business Policies + EBAY_CA compatibility
  if (provider === "ebay") {
    if (ebayDeploymentReadiness) {
      const ready = ebayDeploymentReadiness.blockers.length === 0;
      checks.push({
        id: "configuration",
        label: "eBay OAuth & Endpoint Configuration",
        status: ready ? "pass" : "fail",
        summary: ready
          ? `Production configuration is valid for ${ebayDeploymentReadiness.environment}`
          : `${ebayDeploymentReadiness.blockers.length} configuration blocker${ebayDeploymentReadiness.blockers.length === 1 ? "" : "s"} found`,
        detail: ready
          ? `Callback: ${ebayDeploymentReadiness.callbackUrl}. Account deletion: ${ebayDeploymentReadiness.accountDeletionEndpoint}.`
          : ebayDeploymentReadiness.blockers.join(" "),
        href: "/marketplaces",
        fixLabel: "View eBay Readiness",
      });
      if (!ready) {
        hasConfigBlocker = true;
        issues.push({
          id: `${connection.id}:ebay_configuration`,
          code: "other",
          severity: "critical",
          title: "eBay Publishing Configuration Incomplete",
          marketplace,
          accountLabel,
          connectionId: connection.id,
          affectedCount: openListings.length,
          affectedCards: [],
          problemDescription: ebayDeploymentReadiness.blockers.join(" "),
          recommendedResolution:
            ebayDeploymentReadiness.setupInstructions.join(" ") ||
            "Complete eBay OAuth, callback, account-deletion, policy, and location setup.",
          lastAttemptedSync: connection.last_synced_at ?? null,
          fixLabel: "View Setup Steps",
          href: "/marketplaces",
        });
      }
    }
    const mpInfo = getEbayMarketplaceInfo(
      defaultEbayProfile?.marketplace_id || connection.region
    );
    const policyCheck = validateEbayConnectionPolicies({
      connection,
      profile: defaultEbayProfile,
      marketplaceId: mpInfo.marketplaceId,
      cachedPolicies: cachedEbayPolicies,
    });

    if (!policyCheck.valid) {
      hasConfigBlocker = true;
      const isIncompatible = policyCheck.incompatibleTypes.length > 0;
      checks.push({
        id: "policies",
        label: `eBay Business Policies (${policyCheck.marketplaceId})`,
        status: "fail",
        summary: isIncompatible
          ? `Incompatible policy IDs for ${policyCheck.marketplaceId}`
          : `Missing required policies for ${policyCheck.marketplaceId}`,
        detail: policyCheck.errorMessage ?? undefined,
        fixAction: "sync_ebay_policies",
        fixLabel: "Sync Policies",
        href: "/marketplaces",
        externalUrl: policyCheck.sellerHubPoliciesUrl,
      });
      issues.push({
        id: `${connection.id}:ebay_policies`,
        code: isIncompatible
          ? "ebay_policies_incompatible"
          : "ebay_policies_missing",
        severity: "critical",
        title: `eBay Policies Not Configured (${policyCheck.marketplaceId})`,
        marketplace,
        accountLabel,
        connectionId: connection.id,
        affectedCount: openListings.length,
        affectedCards: [],
        problemDescription:
          policyCheck.errorMessage ||
          `Shipping, return, and payment policies are required for ${policyCheck.marketplaceId}.`,
        recommendedResolution: `Sync your ${policyCheck.marketplaceId} policies from eBay and select default Shipping, Return, and Payment policies in Marketplaces → eBay Settings.`,
        lastAttemptedSync: connection.last_synced_at ?? null,
        fixAction: "sync_ebay_policies",
        fixLabel: "Configure Policies",
        href: "/marketplaces",
        externalUrl: policyCheck.sellerHubPoliciesUrl,
      });
    } else {
      checks.push({
        id: "policies",
        label: `eBay Business Policies (${policyCheck.marketplaceId})`,
        status: "pass",
        summary: `Shipping, return, payment policies and location verified for ${policyCheck.marketplaceId}`,
      });
    }
  }

  // 4. Duplicate Listings (Case A vs Case B)
  const dupPlan = planDuplicateListingReconciliation(openListings);
  const unlinkedDupGroups = dupPlan.unlinkedPlaceholderDuplicates ?? [];
  const dbPointerDupCount =
    dupPlan.dbPointerDuplicates.length + unlinkedDupGroups.length;
  const distinctDupCount = dupPlan.distinctExternalDuplicates.length;

  if (dbPointerDupCount > 0 || distinctDupCount > 0) {
    hasOperationalFailure = true;
    const summaryParts: string[] = [];
    if (dbPointerDupCount > 0) {
      summaryParts.push(
        `${dbPointerDupCount} duplicate DB record group${dbPointerDupCount === 1 ? "" : "s"} referencing one external listing`
      );
    }
    if (distinctDupCount > 0) {
      summaryParts.push(
        `${distinctDupCount} item${distinctDupCount === 1 ? "" : "s"} with multiple active external listings`
      );
    }

    checks.push({
      id: "duplicates",
      label: "Duplicate Listings",
      status: "fail",
      summary: summaryParts.join("; "),
      detail:
        dbPointerDupCount > 0
          ? "Duplicate DB pointers can be safely reconciled without deleting live marketplace listings."
          : "Review multiple active listings manually before ending extras.",
      fixAction:
        dbPointerDupCount > 0 ? "reconcile_db_duplicates" : undefined,
      fixLabel:
        dbPointerDupCount > 0 ? "Reconcile DB Duplicates" : "Review Duplicates",
      href: "/inventory/cleanup?category=marketplace_conflicts",
    });

    if (dbPointerDupCount > 0) {
      const affectedIds = new Set(
        [
          ...dupPlan.dbPointerDuplicates.flatMap((g) => g.inventoryItemIds),
          ...unlinkedDupGroups.map((g) => g.inventoryItemId),
        ]
      );
      const affectedCards = openListings
        .filter((l) => affectedIds.has(l.inventory_item_id))
        .slice(0, 12)
        .map((l) => ({
          itemId: l.inventory_item_id,
          sku: l.sku,
          cardName: l.inventory?.card_name || l.title,
        }));
      issues.push({
        id: `${connection.id}:duplicate_db_records`,
        code: "duplicate_db_records",
        severity: "critical",
        title: "Duplicate Listing Records Pointing to Same External Listing",
        marketplace,
        accountLabel,
        connectionId: connection.id,
        affectedCount: dbPointerDupCount,
        affectedCards,
        problemDescription: `${dbPointerDupCount} external ${marketplace} listing${dbPointerDupCount === 1 ? " is" : "s are"} referenced by multiple local database rows.`,
        recommendedResolution:
          "Safely archive redundant local DB rows while keeping the canonical mapping and live marketplace listing intact.",
        lastAttemptedSync: connection.last_synced_at ?? null,
        fixAction: "reconcile_db_duplicates",
        fixLabel: "Reconcile Duplicates",
        href: "/inventory/cleanup?category=marketplace_conflicts",
      });
    }

    if (distinctDupCount > 0) {
      const affectedIds = new Set(
        dupPlan.distinctExternalDuplicates.map((g) => g.inventoryItemId)
      );
      const affectedCards = openListings
        .filter((l) => affectedIds.has(l.inventory_item_id))
        .slice(0, 12)
        .map((l) => ({
          itemId: l.inventory_item_id,
          sku: l.sku,
          cardName: l.inventory?.card_name || l.title,
        }));
      issues.push({
        id: `${connection.id}:duplicate_active_listings`,
        code: "duplicate_active_listings",
        severity: "critical",
        title: "Duplicate Active Listings on One Marketplace",
        marketplace,
        accountLabel,
        connectionId: connection.id,
        affectedCount: distinctDupCount,
        affectedCards,
        problemDescription: `${distinctDupCount} inventory item${distinctDupCount === 1 ? " has" : "s have"} multiple active external listings on ${accountLabel}.`,
        recommendedResolution:
          "Review the listings in Listings or Inventory Cleanup and end any unintended duplicate manually.",
        lastAttemptedSync: connection.last_synced_at ?? null,
        fixLabel: "Review Duplicates",
        href: "/inventory/cleanup?category=marketplace_conflicts",
      });
    }
  } else {
    checks.push({
      id: "duplicates",
      label: "Duplicate Listings",
      status: "pass",
      summary: "No duplicate listings detected on this account",
    });
  }

  // 4b. Listing Reconciliation tool (compares internal rows against live
  // marketplace listings; read-only scan, never mutates external listings).
  checks.push({
    id: "reconciliation",
    label: "Listing Reconciliation",
    status: "pass",
    summary: "Compare DeckLedger listings with live marketplace listings",
    detail:
      "Checks duplicate references, missing external listings, inventory mappings, unlinked products, quantity mismatches and manual-review items.",
    fixAction: "scan_listing_reconciliation",
    fixLabel: "Run Reconciliation",
  });

  // 5. Inventory Synchronization & Quantity Mismatches
  const mismatchedListings = openListings.filter((l) => {
    if ((l.status || "").toLowerCase() !== "active" || !l.inventory) return false;
    const available = Math.max(
      0,
      Math.floor(Number(l.inventory.quantity ?? 0)) -
        Math.floor(Number(l.inventory.reserved_quantity ?? 0))
    );
    const listed = Math.max(0, Math.floor(Number(l.quantity ?? 0)));
    return listed !== available;
  });

  const erroredListings = openListings.filter(
    (l) =>
      (l.status || "").toLowerCase() === "error" ||
      (typeof l.last_error === "string" && l.last_error.trim().length > 0)
  );

  if (
    mismatchedListings.length > 0 ||
    failedSyncJobs > 0 ||
    erroredListings.length > 0
  ) {
    hasOperationalFailure = true;
    const syncDetails: string[] = [];
    if (mismatchedListings.length > 0) {
      syncDetails.push(
        `${mismatchedListings.length} quantity mismatch${mismatchedListings.length === 1 ? "" : "es"}`
      );
    }
    if (failedSyncJobs > 0) {
      syncDetails.push(
        `${failedSyncJobs} failed sync job${failedSyncJobs === 1 ? "" : "s"}`
      );
    }
    if (erroredListings.length > 0 && mismatchedListings.length === 0) {
      syncDetails.push(
        `${erroredListings.length} listing${erroredListings.length === 1 ? "" : "s"} with errors`
      );
    }

    checks.push({
      id: "sync",
      label: "Inventory Synchronization",
      status: "fail",
      summary: syncDetails.join(" · "),
      detail:
        provider === "shopify" && missingMappings > 0
          ? "Repair Shopify mappings first, then synchronize inventory quantities."
          : "Run inventory synchronization to push DeckLedger available quantities.",
      fixAction:
        failedSyncJobs > 0
          ? "retry_failed_sync"
          : provider === "shopify"
            ? "sync_inventory"
            : undefined,
      fixLabel: failedSyncJobs > 0 ? "Retry Sync" : "Sync Inventory",
      href: "/inventory/cleanup?category=marketplace_conflicts",
    });

    if (mismatchedListings.length > 0) {
      issues.push({
        id: `${connection.id}:quantity_mismatch`,
        code: "quantity_mismatch",
        severity: "critical",
        title: "Inventory Quantity Mismatch",
        marketplace,
        accountLabel,
        connectionId: connection.id,
        affectedCount: mismatchedListings.length,
        affectedCards: mismatchedListings.slice(0, 12).map((l) => ({
          itemId: l.inventory_item_id,
          sku: l.sku,
          cardName: l.inventory?.card_name || l.title,
        })),
        problemDescription: `${mismatchedListings.length} active ${marketplace} listing${mismatchedListings.length === 1 ? "" : "s"} do not match DeckLedger's available stock.`,
        recommendedResolution:
          "Synchronize inventory after verifying mappings so marketplace quantities match DeckLedger.",
        lastAttemptedSync: connection.last_synced_at ?? null,
        fixAction: provider === "shopify" ? "sync_inventory" : "retry_failed_sync",
        fixLabel: "Sync Inventory",
        href: "/inventory/cleanup?category=marketplace_conflicts",
      });
    }
  } else if (pendingSyncJobs > 0) {
    checks.push({
      id: "sync",
      label: "Inventory Synchronization",
      status: "warning",
      summary: `${pendingSyncJobs} inventory sync update${pendingSyncJobs === 1 ? "" : "s"} in progress`,
    });
  } else {
          const lastSuccessfulSync =
        connection.last_successful_sync_at ?? connection.last_synced_at ?? null;
      checks.push({
        id: "sync",
        label: "Inventory Synchronization",
        status: "pass",
        summary: lastSuccessfulSync
          ? `In sync · Last successful sync ${new Date(lastSuccessfulSync).toLocaleString()}`
          : "No synchronization errors",
      });
  }

  const healthStatus = computeMarketplaceHealthStatus({
    connectionStatus: connection.status,
    hasValidCredentials,
    hasConfigBlocker,
    hasOperationalFailure,
    isSyncing: pendingSyncJobs > 0,
  });

  return {
    connectionId: connection.id,
    provider,
    accountLabel,
    healthStatus,
    lastSuccessfulSync:
      connection.last_successful_sync_at ?? connection.last_synced_at ?? null,
    checkedAt,
    checks,
    issues,
    counts: {
      totalListings: openListings.length,
      missingMappings,
      quantityMismatches: mismatchedListings.length,
      dbPointerDuplicates: dbPointerDupCount,
      distinctExternalDuplicates: distinctDupCount,
      pendingSyncJobs,
      failedSyncJobs,
    },
  };
}
