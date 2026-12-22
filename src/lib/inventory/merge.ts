/**
 * Pure validation, preview, and duplicate-finder helpers for combining
 * duplicate inventory records. Stock is always based on inventory quantities;
 * marketplace listing quantities are never added to combined stock.
 */

export interface MergeInventoryRecord {
  id: string;
  sku: string;
  card_name: string;
  game_slug: string;
  card_catalog_id?: string | null;
  set_code?: string | null;
  set_name?: string | null;
  card_number?: string | null;
  rarity?: string | null;
  finish?: string | null;
  printing?: string | null;
  edition?: string | null;
  language?: string | null;
  condition?: string | null;
  grading_status?: string | null;
  grading_company?: string | null;
  grade_value?: string | null;
  currency?: string | null;
  quantity: number;
  reserved_quantity: number;
  sold_quantity?: number | null;
  acquisition_cost?: number | string | null;
  estimated_market_value?: number | string | null;
  listing_price?: number | string | null;
  location_id?: string | null;
  location?: MergeLocationRef | null;
  image_url?: string | null;
  archived_at?: string | null;
  merged_into_item_id?: string | null;
  allocations?: MergeLocationAllocation[];
  marketplace_listings?: MergeMarketplaceListing[];
}

export interface MergeLocationRef {
  id: string;
  name?: string | null;
  code: string;
  path: string;
}

export interface MergeLocationAllocation {
  location_id: string | null;
  quantity: number;
  location?: MergeLocationRef | null;
}

export interface MergeMarketplaceListing {
  id: string;
  inventory_item_id: string;
  connection_id: string;
  provider?: string | null;
  account_identifier?: string | null;
  shop_domain?: string | null;
  title: string;
  status: string | null;
  quantity: number | null;
  external_listing_id?: string | null;
}

export interface MergeFieldConflict {
  field: string;
  label: string;
  values: Array<{
    inventoryItemId: string;
    sku: string;
    value: string | null;
  }>;
}

export interface MergeLocationLine {
  location_id: string | null;
  code: string;
  path: string;
  quantity: number;
}

export type MergeLocationStrategy = "keep" | "single";

export interface MergePreviewInput {
  records: MergeInventoryRecord[];
  marketplaceListings?: MergeMarketplaceListing[];
  strategy: MergeLocationStrategy;
  destinationLocationId?: string | null;
  destinationLocation?: MergeLocationRef | null;
  destinationLocationArchived?: boolean;
  canonicalItemId?: string | null;
}

export interface MergePreview {
  records: MergeInventoryRecord[];
  canonicalItemId: string | null;
  conflicts: MergeFieldConflict[];
  blockers: string[];
  canCombine: boolean;
  combineButtonLabel: string;
  combinedQuantity: number;
  combinedReserved: number;
  combinedSold: number;
  combinedAvailable: number;
  locationsBefore: MergeLocationLine[];
  locationsAfter: MergeLocationLine[];
  marketplaceListings: MergeMarketplaceListing[];
  marketplaceListingCount: number;
  strategy: MergeLocationStrategy;
  destinationLocationId: string | null;
  destinationLocation: MergeLocationRef | null;
}

export const MERGE_IDENTITY_FIELDS: ReadonlyArray<{
  field: keyof MergeInventoryRecord;
  label: string;
}> = [
  { field: "game_slug", label: "Game" },
  { field: "card_name", label: "Card name" },
  { field: "set_name", label: "Set" },
  { field: "card_number", label: "Collector number" },
  { field: "rarity", label: "Rarity" },
  { field: "finish", label: "Finish" },
  { field: "printing", label: "Printing" },
  { field: "edition", label: "Edition" },
  { field: "language", label: "Language" },
  { field: "condition", label: "Condition" },
  { field: "grading_status", label: "Grading status" },
  { field: "grading_company", label: "Grading company" },
  { field: "grade_value", label: "Grade" },
  { field: "currency", label: "Currency" },
];

export function normalizeMergeValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim().toLowerCase().replace(/\s+/g, " ");
}

export function formatMergeFieldValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

function toNumber(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

export function getMergeRecordAvailable(record: MergeInventoryRecord): number {
  return Math.max(
    0,
    Math.floor(toNumber(record.quantity)) -
      Math.floor(toNumber(record.reserved_quantity))
  );
}

export function findMergeConflicts(
  records: readonly MergeInventoryRecord[]
): MergeFieldConflict[] {
  if (records.length < 2) return [];
  const conflicts: MergeFieldConflict[] = [];

  for (const { field, label } of MERGE_IDENTITY_FIELDS) {
    const normalized = new Set(
      records.map((record) => normalizeMergeValue(record[field]))
    );
    if (normalized.size <= 1) continue;
    conflicts.push({
      field: String(field),
      label,
      values: records.map((record) => ({
        inventoryItemId: record.id,
        sku: record.sku,
        value: formatMergeFieldValue(record[field]),
      })),
    });
  }

  return conflicts;
}

export function calculateCombinedQuantities(
  records: readonly MergeInventoryRecord[]
): {
  combinedQuantity: number;
  combinedReserved: number;
  combinedSold: number;
  combinedAvailable: number;
} {
  let combinedQuantity = 0;
  let combinedReserved = 0;
  let combinedSold = 0;
  for (const record of records) {
    const qty = Math.max(0, Math.floor(toNumber(record.quantity)));
    const reserved = Math.max(
      0,
      Math.min(qty, Math.floor(toNumber(record.reserved_quantity)))
    );
    combinedQuantity += qty;
    combinedReserved += reserved;
    combinedSold += Math.max(0, Math.floor(toNumber(record.sold_quantity)));
  }
  return {
    combinedQuantity,
    combinedReserved,
    combinedSold,
    combinedAvailable: Math.max(0, combinedQuantity - combinedReserved),
  };
}

export function getRecordLocationLines(
  record: MergeInventoryRecord
): MergeLocationLine[] {
  const allocations = (record.allocations ?? []).filter(
    (allocation) => toNumber(allocation.quantity) > 0
  );
  if (allocations.length > 0) {
    return allocations.map((allocation) => {
      const ref = allocation.location ?? null;
      return {
        location_id: allocation.location_id ?? null,
        code: ref?.code || (allocation.location_id ? "Location" : "Unassigned"),
        path: ref?.path || ref?.code || (allocation.location_id ? "" : "Unassigned"),
        quantity: Math.max(0, Math.floor(toNumber(allocation.quantity))),
      };
    });
  }
  const qty = Math.max(0, Math.floor(toNumber(record.quantity)));
  if (qty <= 0) return [];
  const loc = record.location ?? null;
  return [
    {
      location_id: record.location_id ?? loc?.id ?? null,
      code: loc?.code || (record.location_id ? "Location" : "Unassigned"),
      path: loc?.path || loc?.code || (record.location_id ? "" : "Unassigned"),
      quantity: qty,
    },
  ];
}

function aggregateLocationLines(
  lines: readonly MergeLocationLine[]
): MergeLocationLine[] {
  const byLocation = new Map<string, MergeLocationLine>();
  for (const line of lines) {
    if (line.quantity <= 0) continue;
    const key = line.location_id ?? "__unassigned__";
    const existing = byLocation.get(key);
    if (existing) {
      existing.quantity += line.quantity;
    } else {
      byLocation.set(key, { ...line });
    }
  }
  return Array.from(byLocation.values()).sort((a, b) => {
    if (a.location_id === null && b.location_id !== null) return 1;
    if (a.location_id !== null && b.location_id === null) return -1;
    return a.code.localeCompare(b.code);
  });
}

export function buildMergePreview(input: MergePreviewInput): MergePreview {
  const {
    records,
    marketplaceListings = [],
    strategy,
    destinationLocationId = null,
    destinationLocation = null,
    destinationLocationArchived = false,
    canonicalItemId = null,
  } = input;

  const blockers: string[] = [];
  const uniqueIds = new Set(records.map((record) => record.id));
  if (records.length < 2 || uniqueIds.size < 2) {
    blockers.push("Select at least two different inventory records to combine.");
  }

  const conflicts = findMergeConflicts(records);
  const canonicalId =
    canonicalItemId && uniqueIds.has(canonicalItemId)
      ? canonicalItemId
      : records[0]?.id ?? null;

  if (strategy === "single") {
    if (!destinationLocationId) {
      blockers.push("Choose a destination location for all combined stock.");
    } else if (!destinationLocation) {
      blockers.push("The selected destination location was not found.");
    } else if (destinationLocationArchived) {
      blockers.push("The selected destination location is archived.");
    }
  }

  const { combinedQuantity, combinedReserved, combinedSold, combinedAvailable } =
    calculateCombinedQuantities(records);

  const locationsBefore = records.flatMap((record) =>
    getRecordLocationLines(record)
  );
  const locationsAfter =
    strategy === "single" && destinationLocation
      ? combinedQuantity > 0
        ? [
            {
              location_id: destinationLocation.id,
              code: destinationLocation.code,
              path: destinationLocation.path,
              quantity: combinedQuantity,
            },
          ]
        : []
      : aggregateLocationLines(locationsBefore);

  const selectedIds = new Set(records.map((record) => record.id));
  const linkedListings = marketplaceListings.filter((listing) =>
    selectedIds.has(listing.inventory_item_id)
  );

  return {
    records,
    canonicalItemId: canonicalId,
    conflicts,
    blockers,
    canCombine: blockers.length === 0 && conflicts.length === 0,
    combineButtonLabel: `Combine ${records.length} Cards`,
    combinedQuantity,
    combinedReserved,
    combinedSold,
    combinedAvailable,
    locationsBefore,
    locationsAfter,
    marketplaceListings: linkedListings,
    marketplaceListingCount: linkedListings.length,
    strategy,
    destinationLocationId,
    destinationLocation,
  };
}

export type DuplicateMatchStatus =
  | "exact_match"
  | "needs_review"
  | "not_compatible";

export const DUPLICATE_MATCH_LABELS: Record<DuplicateMatchStatus, string> = {
  exact_match: "Exact Match",
  needs_review: "Needs Review",
  not_compatible: "Not Compatible",
};

export const DUPLICATE_REQUIRED_FIELDS: ReadonlyArray<{
  field: keyof MergeInventoryRecord;
  label: string;
}> = [
  { field: "set_name", label: "Set" },
  { field: "card_number", label: "Collector number" },
  { field: "rarity", label: "Rarity" },
  { field: "finish", label: "Finish" },
  { field: "language", label: "Language" },
  { field: "condition", label: "Condition" },
];

export interface PotentialDuplicateGroup {
  key: string;
  label: string;
  records: MergeInventoryRecord[];
  compatible: boolean;
  conflicts: MergeFieldConflict[];
  suggestedIds: string[];
  partitionCount: number;
  matchStatus: DuplicateMatchStatus;
  matchLabel: string;
  combinedQuantity: number;
  locationCount: number;
  imageUrl: string | null;
  missingFields: string[];
  verifiedIdentifier: boolean;
}

export interface DuplicateSummary {
  duplicateGroups: number;
  recordsInvolved: number;
  combinedQuantity: number;
  needsReview: number;
  exactMatchGroups: number;
  notCompatibleGroups: number;
}

function fullIdentityKey(record: MergeInventoryRecord): string {
  return MERGE_IDENTITY_FIELDS.map(({ field }) =>
    normalizeMergeValue(record[field])
  ).join("|");
}

function isMissingDuplicateValue(value: unknown): boolean {
  const normalized = normalizeMergeValue(value);
  return (
    normalized === "" ||
    normalized === "unknown" ||
    normalized === "not set" ||
    normalized === "n/a"
  );
}

function countDistinctLocations(records: readonly MergeInventoryRecord[]): number {
  const locations = new Set<string>();
  for (const record of records) {
    for (const line of getRecordLocationLines(record)) {
      if (line.quantity <= 0) continue;
      locations.add(line.location_id ?? "__unassigned__");
    }
  }
  return locations.size;
}

/**
 * Loose duplicate grouping for manual review: same game plus a strong card
 * anchor (set + collector number + name, or catalog id when set/number are
 * absent). Never matches by card name alone. Compatible variants are
 * suggested, never merged automatically.
 */
export function buildPotentialDuplicateGroups(
  items: readonly MergeInventoryRecord[]
): PotentialDuplicateGroup[] {
  const groups = new Map<string, MergeInventoryRecord[]>();
  for (const item of items) {
    if (item.archived_at || item.merged_into_item_id) continue;
    const catalogId = normalizeMergeValue(item.card_catalog_id);
    const setPart = normalizeMergeValue(item.set_name);
    const numberPart = normalizeMergeValue(item.card_number);
    const namePart = normalizeMergeValue(item.card_name);
    const anchor =
      setPart || numberPart
        ? `${namePart}|${setPart}|${numberPart}`
        : catalogId
          ? `catalog:${catalogId}`
          : `name:${namePart}`;
    const key = `${normalizeMergeValue(item.game_slug)}|${anchor}`;
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }

  const output: PotentialDuplicateGroup[] = [];
  for (const [key, records] of groups) {
    if (records.length < 2) continue;
    const partitions = new Map<string, MergeInventoryRecord[]>();
    for (const record of records) {
      const identityKey = fullIdentityKey(record);
      const list = partitions.get(identityKey) ?? [];
      list.push(record);
      partitions.set(identityKey, list);
    }
    const conflicts = findMergeConflicts(records);
    const sortedPartitions = Array.from(partitions.values()).sort(
      (a, b) => b.length - a.length
    );
    const largest = sortedPartitions[0] ?? [];
    const mergeable = largest.length >= 2 ? largest : records;
    const missingFields = DUPLICATE_REQUIRED_FIELDS.filter(({ field }) =>
      mergeable.some((record) => isMissingDuplicateValue(record[field]))
    ).map(({ label }) => label);
    const verifiedIdentifier =
      mergeable.some(
        (record) => normalizeMergeValue(record.card_catalog_id) !== ""
      ) ||
      mergeable.every(
        (record) =>
          normalizeMergeValue(record.set_name) !== "" &&
          normalizeMergeValue(record.card_number) !== ""
      );

    let matchStatus: DuplicateMatchStatus;
    if (conflicts.length === 0) {
      matchStatus =
        missingFields.length > 0 ? "needs_review" : "exact_match";
    } else if (largest.length >= 2) {
      matchStatus = "needs_review";
    } else {
      matchStatus = "not_compatible";
    }

    const first = records[0];
    const detailParts = [
      first.card_name,
      first.card_number ? `${first.card_number}` : null,
    ].filter(Boolean);
    output.push({
      key,
      label: detailParts.join(" · "),
      records,
      compatible: conflicts.length === 0,
      conflicts,
      suggestedIds:
        largest.length >= 2
          ? largest.map((record) => record.id)
          : [],
      partitionCount: partitions.size,
      matchStatus,
      matchLabel: DUPLICATE_MATCH_LABELS[matchStatus],
      combinedQuantity: calculateCombinedQuantities(mergeable).combinedQuantity,
      locationCount: countDistinctLocations(mergeable),
      imageUrl: mergeable[0]?.image_url ?? first.image_url ?? null,
      missingFields,
      verifiedIdentifier,
    });
  }

  return output.sort(
    (a, b) =>
      b.records.length - a.records.length ||
      a.label.localeCompare(b.label)
  );
}

export function summarizePotentialDuplicates(
  groups: readonly PotentialDuplicateGroup[]
): DuplicateSummary {
  let recordsInvolved = 0;
  let combinedQuantity = 0;
  let needsReview = 0;
  let exactMatchGroups = 0;
  let notCompatibleGroups = 0;
  for (const group of groups) {
    recordsInvolved += group.records.length;
    combinedQuantity += group.combinedQuantity;
    if (group.matchStatus === "needs_review") needsReview += 1;
    if (group.matchStatus === "exact_match") exactMatchGroups += 1;
    if (group.matchStatus === "not_compatible") notCompatibleGroups += 1;
  }
  return {
    duplicateGroups: groups.length,
    recordsInvolved,
    combinedQuantity,
    needsReview,
    exactMatchGroups,
    notCompatibleGroups,
  };
}

/** Only Exact Match groups can enter bulk combine. */
export function getBulkEligibleDuplicateGroups(
  groups: readonly PotentialDuplicateGroup[]
): PotentialDuplicateGroup[] {
  return groups.filter(
    (group) =>
      group.matchStatus === "exact_match" &&
      group.suggestedIds.length >= 2 &&
      group.suggestedIds.length === group.records.length
  );
}

export function weightedAverage(
  records: readonly MergeInventoryRecord[],
  field: "acquisition_cost" | "estimated_market_value" | "listing_price"
): number | null {
  let totalValue = 0;
  let totalWeight = 0;
  for (const record of records) {
    const raw = record[field];
    if (raw === null || raw === undefined || raw === "") continue;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) continue;
    const weight = Math.max(0, Math.floor(toNumber(record.quantity)));
    if (weight <= 0) continue;
    totalValue += value * weight;
    totalWeight += weight;
  }
  if (totalWeight <= 0) return null;
  return Number((totalValue / totalWeight).toFixed(2));
}
