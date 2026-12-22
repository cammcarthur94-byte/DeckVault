import {
  buildPotentialDuplicateGroups,
  getRecordLocationLines,
  summarizePotentialDuplicates,
  type MergeInventoryRecord,
  type MergeMarketplaceListing,
} from "@/lib/inventory/merge";
import {
  findMarketplaceDuplicateListings,
  type MarketplaceDuplicateFinding,
} from "@/lib/inventory/marketplace-duplicates";
import { normalizePlainText } from "@/lib/inventory/attributes";
import type {
  ConsolidatedMarketplaceIssue,
  DiagnosticFixAction,
} from "@/lib/marketplaces/diagnostics";

/**
 * Pure Inventory Cleanup / Inventory Health report builder.
 *
 * Organizes active inventory issues into actionable categories. It only reads
 * data and never changes stock, listings, or merges.
 */

export type CleanupCategoryId =
  | "duplicates"
  | "marketplace_duplicates"
  | "missing_details"
  | "unassigned_locations"
  | "marketplace_conflicts"
  | "missing_costs";

export type InventoryHealthId =
  | "potential_duplicates"
  | "missing_card_details"
  | "unassigned_locations"
  | "marketplace_sync_errors"
  | "oversell_risks"
  | "duplicate_marketplace_listings"
  | "missing_acquisition_costs";

export interface InventoryHealthMetric {
  id: InventoryHealthId;
  label: string;
  count: number;
  description: string;
  href: string;
  tone: "default" | "warning" | "danger";
}

export interface CleanupCategorySummary {
  id: CleanupCategoryId;
  label: string;
  description: string;
  count: number;
  unit: "group" | "item";
}

export interface CleanupAffectedItem {
  itemId: string;
  sku: string;
  cardName: string;
  setName: string | null;
  cardNumber: string | null;
  rarity: string | null;
  finish: string | null;
  language: string | null;
  quantity: number;
  locationId: string | null;
  location: string;
  acquisitionCost: number | null;
  currency: string | null;
  reasons: string[];
}

export interface OpenInventoryConflict {
  id: string;
  inventory_item_id: string | null;
  listing_id: string | null;
  conflict_type: string;
  severity: string;
  status: string;
  details?: Record<string, unknown> | null;
}

export interface InventoryCleanupReport {
  categories: CleanupCategorySummary[];
  health: InventoryHealthMetric[];
  affected: Record<CleanupCategoryId, CleanupAffectedItem[]>;
  duplicateSummary: {
    total: number;
    exactMatch: number;
    needsReview: number;
    notCompatible: number;
  };
  duplicateFindings: MarketplaceDuplicateFinding[];
  consolidatedMarketplaceIssues: ConsolidatedMarketplaceIssue[];
}

export interface BuildInventoryCleanupInput {
  records: readonly MergeInventoryRecord[];
  listings: ReadonlyArray<MergeMarketplaceListing>;
  conflicts?: ReadonlyArray<OpenInventoryConflict>;
}

const MISSING_MARKERS = new Set(["", "unknown", "not set", "n/a"]);

function isMissing(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return MISSING_MARKERS.has(normalizePlainText(value));
}

function isMissingMoney(value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  const num = Number(value);
  return !Number.isFinite(num);
}

function short(text: string, max = 150): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

function detailText(
  details: Record<string, unknown> | null | undefined,
  keys: string[],
  fallback: string
): string {
  for (const key of keys) {
    const value = details?.[key];
    if (typeof value === "string" && value.trim() !== "") {
      return short(value);
    }
  }
  return fallback;
}

export function getMissingDetailReasons(record: MergeInventoryRecord): string[] {
  const reasons: string[] = [];
  if (isMissing(record.card_name)) reasons.push("Missing card name");
  const hasCatalogId = !isMissing(record.card_catalog_id);
  if (!hasCatalogId) {
    if (isMissing(record.set_name)) reasons.push("Missing set name");
    if (isMissing(record.card_number)) reasons.push("Missing collector number");
    if (isMissing(record.set_name) || isMissing(record.card_number)) {
      reasons.push("No verified card identifier");
    }
  }
  if (isMissing(record.rarity)) reasons.push("Missing rarity");
  if (isMissing(record.finish)) reasons.push("Missing finish");
  if (isMissing(record.condition)) reasons.push("Missing condition");
  if (isMissing(record.language)) reasons.push("Missing language");
  return Array.from(new Set(reasons));
}

function hasAssignedLocation(record: MergeInventoryRecord): boolean {
  return getRecordLocationLines(record).some(
    (line) => line.location_id !== null && line.quantity > 0
  );
}

function locationLabel(record: MergeInventoryRecord): string {
  const lines = getRecordLocationLines(record);
  if (lines.length === 0) return "Unassigned";
  return lines
    .map((line) => `${line.code} (${line.quantity})`)
    .join(" · ");
}

export function buildInventoryCleanupReport(
  input: BuildInventoryCleanupInput
): InventoryCleanupReport {
  const { records, listings, conflicts = [] } = input;
  const activeRecords = records.filter(
    (record) => !record.archived_at && !record.merged_into_item_id
  );
  const recordsById = new Map(
    activeRecords.map((record) => [record.id, record] as const)
  );
  const duplicateGroups = buildPotentialDuplicateGroups(activeRecords);
  const duplicateStats = summarizePotentialDuplicates(duplicateGroups);
  const duplicateFindings = findMarketplaceDuplicateListings({
    listings,
    records: activeRecords,
  });

  const reasons: Record<CleanupCategoryId, Map<string, string[]>> = {
    duplicates: new Map(),
    marketplace_duplicates: new Map(),
    missing_details: new Map(),
    unassigned_locations: new Map(),
    marketplace_conflicts: new Map(),
    missing_costs: new Map(),
  };
  const addReason = (category: CleanupCategoryId, itemId: string, reason: string) => {
    const map = reasons[category];
    const list = map.get(itemId) ?? [];
    if (!list.includes(reason)) list.push(reason);
    map.set(itemId, list);
  };

  // Duplicates
  for (const group of duplicateGroups) {
    for (const record of group.records) {
      addReason(
        "duplicates",
        record.id,
        `${group.matchLabel} duplicate group: ${group.label}`
      );
    }
  }

  // Missing card details, unassigned locations, missing acquisition costs
  for (const record of activeRecords) {
    for (const reason of getMissingDetailReasons(record)) {
      addReason("missing_details", record.id, reason);
    }
    if (Number(record.quantity ?? 0) > 0) {
      if (!hasAssignedLocation(record)) {
        addReason("unassigned_locations", record.id, "Stock has no storage location");
      }
      if (isMissingMoney(record.acquisition_cost)) {
        addReason("missing_costs", record.id, "Missing acquisition cost");
      }
    }
  }

  // Marketplace listing issues per inventory record
  const syncItemIds = new Set<string>();
  const oversellItemIds = new Set<string>();
  for (const listing of listings) {
    const status = normalizePlainText(listing.status);
    if (status === "ended") continue;
    const itemId = listing.inventory_item_id;
    const record = recordsById.get(itemId);
    if (!record) continue;
    const provider = (listing.provider || "Marketplace").toUpperCase();
    const lastError = (listing.last_error || "").trim();
    const hasListingError = status === "error" || status === "failed";

    if (hasListingError || lastError) {
      syncItemIds.add(itemId);
      addReason(
        "marketplace_conflicts",
        itemId,
        hasListingError
          ? `${provider} listing error: ${short(lastError || "Marketplace reported an error.")}`
          : `${provider} sync error: ${short(lastError)}`
      );
    }

    if (status === "active") {
      const available = Math.max(
        0,
        Math.floor(Number(record.quantity ?? 0)) -
          Math.floor(Number(record.reserved_quantity ?? 0))
      );
      const listed = Math.max(0, Math.floor(Number(listing.quantity ?? 0)));
      if (listed > available) {
        oversellItemIds.add(itemId);
        addReason(
          "marketplace_conflicts",
          itemId,
          `Oversell risk: ${provider} lists ${listed}, but only ${available} available`
        );
      } else if (listed !== available) {
        addReason(
          "marketplace_conflicts",
          itemId,
          `Quantity mismatch: ${provider} lists ${listed}, inventory available is ${available}`
        );
      }
    }
  }

  // Open reconciliation conflicts
  for (const conflict of conflicts) {
    if (conflict.status !== "open") continue;
    const type = normalizePlainText(conflict.conflict_type);
    const itemId = conflict.inventory_item_id;
    if (!itemId || !recordsById.has(itemId)) continue;
    if (type === "sync_failure") {
      syncItemIds.add(itemId);
      addReason(
        "marketplace_conflicts",
        itemId,
        `Sync failure: ${detailText(conflict.details, ["error", "message"], "Marketplace synchronization needs retry.")}`
      );
    } else if (type === "oversell") {
      oversellItemIds.add(itemId);
      addReason(
        "marketplace_conflicts",
        itemId,
        `Oversell: ${detailText(conflict.details, ["message"], "Open oversell conflict needs review.")}`
      );
    } else if (type === "quantity_mismatch" || type === "duplicate_listing") {
      addReason(
        "marketplace_conflicts",
        itemId,
        `Marketplace conflict: ${detailText(conflict.details, ["message"], type.replace(/_/g, " "))}`
      );
    }
  }

  // Duplicate marketplace listings (dedicated category)
  for (const finding of duplicateFindings) {
    const provider = (finding.provider || "marketplace").toUpperCase();
    for (const itemId of finding.inventoryItemIds) {
      if (!recordsById.has(itemId)) continue;
      addReason(
        "marketplace_duplicates",
        itemId,
        `Duplicate listing (${provider}): ${finding.title}`
      );
    }
  }

  // Group repeated marketplace errors by root cause + connection so users see
  // actionable consolidated issues instead of repetitive per-row messages.
  const issueMap = new Map<string, ConsolidatedMarketplaceIssue>();
  const addConsolidatedIssue = (params: {
    groupKey: string;
    code: ConsolidatedMarketplaceIssue["code"];
    severity: "critical" | "warning";
    title: string;
    marketplace: string;
    accountLabel: string;
    connectionId: string | null;
    card?: { itemId: string; sku: string; cardName: string };
    problemDescription: string;
    recommendedResolution: string;
    lastAttemptedSync?: string | null;
    fixAction?: DiagnosticFixAction;
    fixLabel: string;
    href: string;
  }) => {
    const existing = issueMap.get(params.groupKey);
    if (!existing) {
      issueMap.set(params.groupKey, {
        id: params.groupKey,
        code: params.code,
        severity: params.severity,
        title: params.title,
        marketplace: params.marketplace,
        accountLabel: params.accountLabel,
        connectionId: params.connectionId,
        affectedCount: params.card ? 1 : 0,
        affectedCards: params.card ? [params.card] : [],
        problemDescription: params.problemDescription,
        recommendedResolution: params.recommendedResolution,
        lastAttemptedSync: params.lastAttemptedSync ?? null,
        fixAction: params.fixAction,
        fixLabel: params.fixLabel,
        href: params.href,
      });
      return;
    }
    if (
      params.card &&
      !existing.affectedCards.some((c) => c.itemId === params.card!.itemId)
    ) {
      existing.affectedCards.push(params.card);
      existing.affectedCount = existing.affectedCards.length;
    }
  };

  for (const listing of listings) {
    const status = normalizePlainText(listing.status);
    if (status === "ended") continue;
    const record = recordsById.get(listing.inventory_item_id);
    if (!record) continue;
    const providerRaw = (listing.provider || "marketplace").toLowerCase();
    const marketplace =
      providerRaw === "ebay"
        ? "eBay"
        : providerRaw === "shopify"
          ? "Shopify"
          : providerRaw.toUpperCase();
    const accountLabel =
      listing.shop_domain ||
      listing.account_identifier ||
      `${marketplace} account`;
    const connId = listing.connection_id || null;
    const cardRef = {
      itemId: record.id,
      sku: record.sku,
      cardName: record.card_name,
    };
    const lastError = (listing.last_error || "").trim();
    const lowerErr = lastError.toLowerCase();

    if (lastError) {
      if (lowerErr.includes("inventory item mapping")) {
        addConsolidatedIssue({
          groupKey: `${connId ?? providerRaw}:shopify_mapping_missing`,
          code: "shopify_mapping_missing",
          severity: "critical",
          title: "Shopify Inventory Mapping Missing",
          marketplace,
          accountLabel,
          connectionId: connId,
          card: cardRef,
          problemDescription:
            "One or more Shopify listings are missing their verified product variant or inventory item IDs, preventing stock sync.",
          recommendedResolution:
            "Repair Connection to retrieve verified Shopify product, variant, and inventory item IDs via Admin GraphQL.",
          fixAction: "repair_shopify_mappings",
          fixLabel: "Repair Connection",
          href: "/marketplaces",
        });
      } else if (
        lowerErr.includes("policy") &&
        (lowerErr.includes("ebay") || providerRaw === "ebay")
      ) {
        addConsolidatedIssue({
          groupKey: `${connId ?? providerRaw}:ebay_policies_missing`,
          code: "ebay_policies_missing",
          severity: "critical",
          title: "eBay Policies Not Configured",
          marketplace: "eBay",
          accountLabel,
          connectionId: connId,
          card: cardRef,
          problemDescription: short(lastError, 180),
          recommendedResolution:
            "Sync eBay business policies for your marketplace (e.g. EBAY_CA) and select default Shipping, Return, and Payment policies.",
          fixAction: "sync_ebay_policies",
          fixLabel: "Configure Policies",
          href: "/marketplaces",
        });
      } else if (lowerErr.includes("location is not configured")) {
        addConsolidatedIssue({
          groupKey: `${connId ?? providerRaw}:shopify_location_missing`,
          code: "shopify_location_missing",
          severity: "critical",
          title: "Shopify Location Not Configured",
          marketplace,
          accountLabel,
          connectionId: connId,
          card: cardRef,
          problemDescription: short(lastError, 180),
          recommendedResolution:
            "Sync Shopify locations and select a default fulfillment location in Marketplaces.",
          fixAction: "refresh_locations",
          fixLabel: "Sync Locations",
          href: "/marketplaces",
        });
      } else {
        addConsolidatedIssue({
          groupKey: `${connId ?? providerRaw}:sync_failure:${short(lowerErr, 60)}`,
          code: "sync_failure",
          severity: "critical",
          title: `${marketplace} Synchronization Error`,
          marketplace,
          accountLabel,
          connectionId: connId,
          card: cardRef,
          problemDescription: short(lastError, 180),
          recommendedResolution:
            "Verify connection health and retry synchronization.",
          fixAction:
            providerRaw === "shopify" ? "sync_inventory" : "retry_failed_sync",
          fixLabel: "Retry Sync",
          href: "/marketplaces",
        });
      }
    }

    if (status === "active") {
      const available = Math.max(
        0,
        Math.floor(Number(record.quantity ?? 0)) -
          Math.floor(Number(record.reserved_quantity ?? 0))
      );
      const listed = Math.max(0, Math.floor(Number(listing.quantity ?? 0)));
      if (listed > available) {
        addConsolidatedIssue({
          groupKey: `${connId ?? providerRaw}:oversell_risk`,
          code: "oversell_risk",
          severity: "critical",
          title: "Oversell Risk — Listed Qty Exceeds Stock",
          marketplace,
          accountLabel,
          connectionId: connId,
          card: cardRef,
          problemDescription:
            "Active marketplace quantity is higher than DeckLedger available stock.",
          recommendedResolution:
            "Synchronize inventory to lower marketplace quantities to available stock.",
          fixAction:
            providerRaw === "shopify" ? "sync_inventory" : "retry_failed_sync",
          fixLabel: "Sync Inventory",
          href: "/inventory",
        });
      } else if (listed !== available) {
        addConsolidatedIssue({
          groupKey: `${connId ?? providerRaw}:quantity_mismatch`,
          code: "quantity_mismatch",
          severity: "warning",
          title: "Inventory Quantity Mismatch",
          marketplace,
          accountLabel,
          connectionId: connId,
          card: cardRef,
          problemDescription:
            "Listed quantity on the marketplace does not match DeckLedger available stock.",
          recommendedResolution:
            "Verify mappings and synchronize inventory quantities from DeckLedger.",
          fixAction:
            providerRaw === "shopify" ? "sync_inventory" : "retry_failed_sync",
          fixLabel: "Review Inventory",
          href: "/inventory",
        });
      }
    }
  }

  for (const finding of duplicateFindings) {
    const providerRaw = (finding.provider || "marketplace").toLowerCase();
    const marketplace =
      providerRaw === "ebay"
        ? "eBay"
        : providerRaw === "shopify"
          ? "Shopify"
          : providerRaw.toUpperCase();
    const accountLabel = finding.accountLabel || `${marketplace} account`;
    const isDbPointer = finding.kind === "shared_external_listing";
    for (const itemId of finding.inventoryItemIds) {
      const rec = recordsById.get(itemId);
      if (!rec) continue;
      addConsolidatedIssue({
        groupKey: `${finding.connectionId}:${isDbPointer ? "duplicate_db_records" : "duplicate_active_listings"}`,
        code: isDbPointer ? "duplicate_db_records" : "duplicate_active_listings",
        severity: finding.severity,
        title: isDbPointer
          ? "Duplicate Database Records for One Listing"
          : "Duplicate Active Listings Detected",
        marketplace,
        accountLabel,
        connectionId: finding.connectionId,
        card: { itemId: rec.id, sku: rec.sku, cardName: rec.card_name },
        problemDescription: finding.detail,
        recommendedResolution: isDbPointer
          ? "Safely reconcile duplicate local database rows while preserving the live marketplace listing."
          : "Compare the duplicate listings side by side, choose one to keep, and archive the unwanted listing.",
        fixAction: isDbPointer ? "reconcile_db_duplicates" : undefined,
        fixLabel: isDbPointer ? "Reconcile Duplicates" : "Resolve Duplicates",
        href: "/inventory/cleanup?category=marketplace_duplicates",
      });
    }
  }

  const consolidatedMarketplaceIssues = Array.from(issueMap.values()).sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "critical" ? -1 : 1) ||
      b.affectedCount - a.affectedCount ||
      a.title.localeCompare(b.title)
  );

  const affected = {} as Record<CleanupCategoryId, CleanupAffectedItem[]>;
  (Object.keys(reasons) as CleanupCategoryId[]).forEach((category) => {
    const rows: CleanupAffectedItem[] = [];
    for (const [itemId, itemReasons] of reasons[category]) {
      const record = recordsById.get(itemId);
      if (!record || itemReasons.length === 0) continue;
      const cost =
        record.acquisition_cost === null ||
        record.acquisition_cost === undefined ||
        record.acquisition_cost === ""
          ? null
          : Number(record.acquisition_cost);
      rows.push({
        itemId,
        sku: record.sku,
        cardName: record.card_name,
        setName: record.set_name ?? null,
        cardNumber: record.card_number ?? null,
        rarity: record.rarity ?? null,
        finish: record.finish ?? null,
        language: record.language ?? null,
        quantity: Math.max(0, Math.floor(Number(record.quantity ?? 0))),
        locationId: record.location_id ?? null,
        location: locationLabel(record),
        acquisitionCost: cost !== null && Number.isFinite(cost) ? cost : null,
        currency: record.currency ?? null,
        reasons: itemReasons,
      });
    }
    rows.sort(
      (a, b) =>
        b.reasons.length - a.reasons.length ||
        a.cardName.localeCompare(b.cardName) ||
        a.sku.localeCompare(b.sku)
    );
    affected[category] = rows;
  });

  const categories: CleanupCategorySummary[] = [
    {
      id: "duplicates",
      label: "Duplicates",
      description:
        "Records that may be the same card. Review each group before combining.",
      count: duplicateStats.duplicateGroups,
      unit: "group",
    },
    {
      id: "marketplace_duplicates",
      label: "Duplicate Listings",
      description:
        "Multiple active listings exist for the same inventory item on one marketplace account. Compare them and keep one.",
      count: duplicateFindings.length,
      unit: "group",
    },
    {
      id: "missing_details",
      label: "Missing Details",
      description:
        "Records without a verified card identifier or complete card attributes.",
      count: affected.missing_details.length,
      unit: "item",
    },
    {
      id: "unassigned_locations",
      label: "Unassigned Locations",
      description: "Stock that has no storage location assigned.",
      count: affected.unassigned_locations.length,
      unit: "item",
    },
    {
      id: "marketplace_conflicts",
      label: "Marketplace Conflicts",
      description:
        "Listing errors, oversell risks, and quantity mismatches.",
      count: affected.marketplace_conflicts.length,
      unit: "item",
    },
    {
      id: "missing_costs",
      label: "Missing Costs",
      description:
        "Records without an acquisition cost, so profit estimates are incomplete.",
      count: affected.missing_costs.length,
      unit: "item",
    },
  ];

  const health: InventoryHealthMetric[] = [
    {
      id: "potential_duplicates",
      label: "Potential Duplicates",
      count: duplicateStats.duplicateGroups,
      description: "Duplicate groups to review",
      href: "/inventory/duplicates",
      tone: duplicateStats.duplicateGroups > 0 ? "warning" : "default",
    },
    {
      id: "missing_card_details",
      label: "Missing Card Details",
      count: affected.missing_details.length,
      description: "Cards requiring identification",
      href: "/inventory/cleanup?category=missing_details",
      tone: affected.missing_details.length > 0 ? "warning" : "default",
    },
    {
      id: "unassigned_locations",
      label: "Unassigned Locations",
      count: affected.unassigned_locations.length,
      description: "Stock without a storage location",
      href: "/inventory/cleanup?category=unassigned_locations",
      tone: affected.unassigned_locations.length > 0 ? "warning" : "default",
    },
    {
      id: "marketplace_sync_errors",
      label: "Marketplace Sync Errors",
      count: syncItemIds.size,
      description: "Listings with errors or failed sync",
      href: "/inventory/cleanup?category=marketplace_conflicts",
      tone: syncItemIds.size > 0 ? "danger" : "default",
    },
    {
      id: "oversell_risks",
      label: "Oversell Risks",
      count: oversellItemIds.size,
      description: "Listed quantity exceeds available stock",
      href: "/inventory/cleanup?category=marketplace_conflicts",
      tone: oversellItemIds.size > 0 ? "danger" : "default",
    },
    {
      id: "duplicate_marketplace_listings",
      label: "Duplicate Marketplace Listings",
      count: duplicateFindings.length,
      description: "Duplicate listings on one marketplace",
      href: "/inventory/cleanup?category=marketplace_duplicates",
      tone: duplicateFindings.length > 0 ? "danger" : "default",
    },
    {
      id: "missing_acquisition_costs",
      label: "Missing Acquisition Costs",
      count: affected.missing_costs.length,
      description: "Incomplete profit data",
      href: "/inventory/cleanup?category=missing_costs",
      tone: affected.missing_costs.length > 0 ? "warning" : "default",
    },
  ];

  return {
    categories,
    health,
    affected,
    duplicateSummary: {
      total: duplicateStats.duplicateGroups,
      exactMatch: duplicateStats.exactMatchGroups,
      needsReview: duplicateStats.needsReview,
      notCompatible: duplicateStats.notCompatibleGroups,
    },
    duplicateFindings,
    consolidatedMarketplaceIssues,
  };
}
