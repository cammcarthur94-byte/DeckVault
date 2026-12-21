import { createHash } from "node:crypto";
import { parseCsvText } from "@/lib/inventory/csv";
import {
  buildRawValues,
  mergeColumnMapping,
  normalizeImportRow,
  normalizeHeader,
  resolvePlatform,
} from "@/lib/inventory/import/formats";
import {
  computeImportFingerprint,
  decideDuplicateAction,
  findDuplicateInInventory,
} from "@/lib/inventory/import/duplicates";
import { matchImportRow } from "@/lib/inventory/import/matching";
import type {
  ColumnMapping,
  DuplicateStrategy,
  ExistingInventoryItem,
  ExistingLocationOption,
  ImportPreviewResponse,
  ImportPreviewRow,
  ImportPreviewSummary,
  ImportRowMatch,
  ImportRowOverride,
  LocationMappingEntry,
  NormalizedImportRow,
  PlatformId,
  ResolvedPlatformId,
} from "@/lib/inventory/import/types";
import { IMPORT_FIELDS } from "@/lib/inventory/import/types";

export const MAX_IMPORT_ROWS = 5000;
export const PREVIEW_ROW_LIMIT = 500;

export function hashCsvText(csvText: string): string {
  return createHash("sha256").update(csvText).digest("hex");
}

export function resolveImportMapping(params: {
  headers: string[];
  platform?: PlatformId;
  columnMapping?: Record<string, number | null> | null;
}) {
  const detection = resolvePlatform(params.platform, params.headers);
  const mapping = mergeColumnMapping(detection.mapping, params.columnMapping);
  return { detection, mapping };
}

export function normalizeImportRows(params: {
  headers: string[];
  rows: string[][];
  mapping: ColumnMapping;
  overridesByRow?: Record<string, ImportRowOverride> | null;
  defaultCurrency?: string;
  fileHash: string;
  platform: ResolvedPlatformId;
}): NormalizedImportRow[] {
  return params.rows.map((rawRow, idx) => {
    const rowIndex = idx + 2;
    const overrides = params.overridesByRow?.[String(rowIndex)] ?? null;
    const normalized = normalizeImportRow({
      rawRow,
      rawValues: buildRawValues(params.headers, rawRow),
      mapping: params.mapping,
      overrides,
      defaultCurrency: params.defaultCurrency,
      rowIndex,
    });
    normalized.importFingerprint = computeImportFingerprint({
      fileHash: params.fileHash,
      platform: params.platform,
      row: normalized,
    });
    return normalized;
  });
}

export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  async function runWorker() {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(Math.max(1, limit), items.length) }, () => runWorker())
  );
  return results;
}

function locationKeys(location: ExistingLocationOption): string[] {
  return [
    normalizeHeader(location.code),
    normalizeHeader(location.path),
    normalizeHeader(location.name ?? ""),
  ].filter(Boolean);
}

export function suggestLocationId(
  value: string | null,
  locations: ExistingLocationOption[]
): string | null {
  if (!value?.trim()) return null;
  const needle = normalizeHeader(value);
  if (!needle) return null;
  const exact = locations.find((location) => locationKeys(location).includes(needle));
  return exact?.id ?? null;
}

function toPreviewRow(
  row: NormalizedImportRow,
  match: ImportRowMatch,
  duplicate: ImportPreviewRow["duplicate"],
  strategy: DuplicateStrategy
): ImportPreviewRow {
  const valid = row.errors.length === 0;
  let plannedAction: ImportPreviewRow["plannedAction"];
  if (!valid) {
    plannedAction = "invalid";
  } else {
    const dupAction = decideDuplicateAction(duplicate, strategy);
    if (dupAction === "skip") plannedAction = "skip";
    else if (dupAction === "merge") plannedAction = "merge";
    else if (dupAction === "review") plannedAction = "review";
    else plannedAction = match.status === "matched" ? "add" : "review";
  }
  return {
    ...row,
    match,
    duplicate,
    plannedAction,
    selectedCandidate: row.selectedCandidate ?? null,
  };
}

function resolvePreviewLocationId(
  rawValue: string | null,
  locations: ExistingLocationOption[],
  mapping?: Record<string, LocationMappingEntry> | null,
  defaultLocationId?: string | null
): string | null {
  if (!rawValue?.trim()) {
    return defaultLocationId && locations.some((loc) => loc.id === defaultLocationId)
      ? defaultLocationId
      : null;
  }
  if (!mapping) return suggestLocationId(rawValue, locations);
  const key = rawValue.trim();
  const entry = mapping[key] ?? mapping[key.toLowerCase()];
  if (!entry) return null;
  if (entry.action === "unassigned") return null;
  if (entry.action === "default") {
    return defaultLocationId && locations.some((loc) => loc.id === defaultLocationId)
      ? defaultLocationId
      : null;
  }
  if (entry.action === "existing") {
    return entry.locationId && locations.some((loc) => loc.id === entry.locationId)
      ? entry.locationId
      : `__unresolved__:${key}`;
  }
  // A newly created location cannot match any existing inventory location yet.
  return `__create__:${key}`;
}

export async function buildImportPreview(params: {
  csvText: string;
  filename?: string | null;
  platform?: PlatformId;
  columnMapping?: Record<string, number | null> | null;
  rowOverrides?: Record<string, ImportRowOverride> | null;
  duplicateStrategy?: DuplicateStrategy;
  existingItems: ExistingInventoryItem[];
  locations: ExistingLocationOption[];
  defaultCurrency?: string;
  locationMapping?: Record<string, LocationMappingEntry> | null;
  defaultLocationId?: string | null;
}): Promise<ImportPreviewResponse> {
  const csv = parseCsvText(params.csvText);
  if (csv.headers.length === 0) throw new Error("CSV file has no headers.");
  if (csv.rows.length > MAX_IMPORT_ROWS) {
    throw new Error(`Maximum ${MAX_IMPORT_ROWS.toLocaleString()} rows per import.`);
  }
  const { detection, mapping } = resolveImportMapping({
    headers: csv.headers,
    platform: params.platform,
    columnMapping: params.columnMapping,
  });
  const fileHash = hashCsvText(params.csvText);
  const strategy = params.duplicateStrategy ?? "skip";
  const rows = normalizeImportRows({
    headers: csv.headers,
    rows: csv.rows,
    mapping,
    overridesByRow: params.rowOverrides,
    defaultCurrency: params.defaultCurrency,
    fileHash,
    platform: detection.platform,
  });

  const previewRows = await runWithConcurrency(rows, 4, async (row) => {
    let match: ImportRowMatch;
    if (row.errors.length > 0) {
      match = {
        status: "needs_review",
        confidenceScore: null,
        matchMethod: "none",
        reason: "Fix row validation errors first",
        bestMatch: null,
        candidates: [],
      };
    } else {
      match = await matchImportRow(row);
    }
    const resolvedLocationId = resolvePreviewLocationId(
      row.location,
      params.locations,
      params.locationMapping,
      params.defaultLocationId
    );
    const duplicate = findDuplicateInInventory(
      {
        row,
        importFingerprint: row.importFingerprint,
        resolvedLocationId,
      },
      params.existingItems
    );
    return toPreviewRow(row, match, duplicate, strategy);
  });

  const summary: ImportPreviewSummary = {
    totalRows: previewRows.length,
    validCount: previewRows.filter((r) => r.errors.length === 0).length,
    invalidCount: previewRows.filter((r) => r.errors.length > 0).length,
    matchedCount: previewRows.filter((r) => r.errors.length === 0 && r.match.status === "matched").length,
    needsReviewCount: previewRows.filter((r) => r.errors.length === 0 && r.match.status === "needs_review").length,
    unmatchedCount: previewRows.filter((r) => r.errors.length === 0 && r.match.status === "unmatched").length,
    duplicateCount: previewRows.filter((r) => r.duplicate.kind !== "none").length,
    exactDuplicateCount: previewRows.filter((r) => r.duplicate.kind === "exact").length,
    potentialDuplicateCount: previewRows.filter((r) => r.duplicate.kind === "potential").length,
  };

  const locationCounts = new Map<string, number>();
  for (const row of rows) {
    const value = row.location?.trim();
    if (!value) continue;
    locationCounts.set(value, (locationCounts.get(value) ?? 0) + 1);
  }
  const importedLocations = Array.from(locationCounts.entries())
    .map(([value, count]) => ({
      value,
      count,
      suggestedLocationId: suggestLocationId(value, params.locations),
    }))
    .sort((a, b) => a.value.localeCompare(b.value));

  return {
    dryRun: true,
    platform: detection.platform,
    platformVerified: detection.verified,
    detection: {
      confidence: detection.confidence,
      candidates: detection.candidates,
      message: detection.message,
      needsConfirmation: detection.needsConfirmation,
    },
    headers: csv.headers,
    mapping,
    summary,
    preview: previewRows.slice(0, PREVIEW_ROW_LIMIT),
    truncated: previewRows.length > PREVIEW_ROW_LIMIT,
    importedLocations,
    locations: params.locations,
  };
}

export function validateMappingForCommit(mapping: ColumnMapping): string | null {
  const mappedCount = IMPORT_FIELDS.filter((field) => mapping[field] !== null).length;
  if (mapping.cardName === null && mapping.scryfallId === null) {
    return "Map Card Name or Scryfall ID before importing.";
  }
  if (mappedCount === 0) return "Map at least one CSV column before importing.";
  return null;
}

