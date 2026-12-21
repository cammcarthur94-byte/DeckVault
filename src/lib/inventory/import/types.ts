import type {
  CatalogCardResult,
  ConfidenceBreakdown,
} from "@/lib/scanning/types";

export const IMPORT_FIELDS = [
  "cardName",
  "game",
  "setName",
  "setCode",
  "collectorNumber",
  "rarity",
  "language",
  "finish",
  "printing",
  "edition",
  "condition",
  "quantity",
  "sku",
  "productId",
  "tcgplayerProductId",
  "tcgplayerSkuId",
  "scryfallId",
  "marketPrice",
  "listingPrice",
  "acquisitionCost",
  "currency",
  "location",
  "imageUrl",
  "marketplaceListingId",
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number];
export type ColumnMapping = Record<ImportField, number | null>;

export const IMPORT_CONDITIONS = [
  "near_mint",
  "lightly_played",
  "moderately_played",
  "heavily_played",
  "damaged",
] as const;

export type ImportCondition = (typeof IMPORT_CONDITIONS)[number];

export type PlatformId =
  | "auto"
  | "sortswift"
  | "tcgautomate"
  | "tcgplayer"
  | "manabox"
  | "binderpos"
  | "generic";

export type ResolvedPlatformId = Exclude<PlatformId, "auto">;

export type DetectionConfidence = "high" | "medium" | "low" | "none";

export interface PlatformDetection {
  platform: ResolvedPlatformId;
  confidence: DetectionConfidence;
  candidates: ResolvedPlatformId[];
  verified: boolean;
  message: string;
  mapping: ColumnMapping;
  needsConfirmation: boolean;
}

export interface PlatformInfo {
  id: Exclude<PlatformId, "auto">;
  name: string;
  verified: boolean;
  schemaNote: string;
  mapping: Partial<Record<ImportField, string[]>>;
  signatureHeaders: string[];
}

export interface NormalizedImportRow {
  rowIndex: number;
  rawRow: string[];
  rawValues: Record<string, string>;
  cardName: string | null;
  gameSlug: string | null;
  setName: string | null;
  setCode: string | null;
  collectorNumber: string | null;
  rarity: string | null;
  language: string;
  finish: string | null;
  printing: string | null;
  edition: string | null;
  condition: ImportCondition | null;
  quantity: number;
  sku: string | null;
  productId: string | null;
  tcgplayerProductId: string | null;
  tcgplayerSkuId: string | null;
  scryfallId: string | null;
  marketPrice: number | null;
  listingPrice: number | null;
  acquisitionCost: number | null;
  currency: string;
  location: string | null;
  imageUrl: string | null;
  marketplaceListingId: string | null;
  errors: string[];
  warnings: string[];
  importFingerprint: string;
  manualCandidate?: CatalogCardResult | null;
  manualConfirmed?: boolean;
  selectedCandidate?: {
    externalProvider: string;
    externalId: string;
  } | null;
}

export type MatchStatus = "matched" | "needs_review" | "unmatched" | "invalid";
export type DuplicateStrategy = "add_new" | "merge" | "skip";
export type LocationMappingAction =
  | "existing"
  | "create"
  | "default"
  | "unassigned";

export interface LocationMappingEntry {
  action: LocationMappingAction;
  locationId?: string | null;
  parentId?: string | null;
}

export interface ImportCandidate {
  card: CatalogCardResult;
  confidenceScore: number;
  confidenceBreakdown?: ConfidenceBreakdown;
  matchedSignals: string[];
  conflicts: string[];
  uncertainties?: string[];
  distinguishingNotes?: string;
}

export interface ImportRowMatch {
  status: Exclude<MatchStatus, "invalid">;
  confidenceScore: number | null;
  confidenceBreakdown?: ConfidenceBreakdown;
  matchMethod:
    | "scryfall_id"
    | "game_set_number"
    | "game_set_name_language"
    | "game_name_printing"
    | "fuzzy_name"
    | "manual"
    | "none";
  reason: string | null;
  bestMatch: CatalogCardResult | null;
  candidates: ImportCandidate[];
}

export interface ExistingInventoryItem {
  id: string;
  sku: string;
  card_catalog_id?: string | null;
  card_name: string;
  game_slug: string;
  set_name?: string | null;
  set_code?: string | null;
  card_number?: string | null;
  printing?: string | null;
  edition?: string | null;
  finish?: string | null;
  language?: string | null;
  condition?: string | null;
  quantity?: number | null;
  reserved_quantity?: number | null;
  location_id?: string | null;
  currency?: string | null;
  external_source?: string | null;
  external_product_id?: string | null;
  tcgplayer_product_id?: string | null;
  tcgplayer_sku_id?: string | null;
  scryfall_id?: string | null;
  marketplace_listing_id?: string | null;
  import_fingerprint?: string | null;
}

export interface RowDuplicateInfo {
  kind: "exact" | "potential" | "none";
  existingItemId: string | null;
  reasons: string[];
}

export interface ImportRowOverride {
  cardName?: string | null;
  game?: string | null;
  setName?: string | null;
  setCode?: string | null;
  collectorNumber?: string | null;
  rarity?: string | null;
  language?: string | null;
  finish?: string | null;
  printing?: string | null;
  edition?: string | null;
  condition?: string | null;
  quantity?: number | string | null;
  sku?: string | null;
  productId?: string | null;
  tcgplayerProductId?: string | null;
  tcgplayerSkuId?: string | null;
  scryfallId?: string | null;
  marketPrice?: number | string | null;
  listingPrice?: number | string | null;
  acquisitionCost?: number | string | null;
  currency?: string | null;
  location?: string | null;
  imageUrl?: string | null;
  marketplaceListingId?: string | null;
  manualCandidate?: CatalogCardResult | null;
  manualConfirmed?: boolean;
  selectedCandidate?: {
    externalProvider: string;
    externalId: string;
  } | null;
}

export interface ImportCorrectionHistoryEntry {
  at: string;
  by: string | null;
  overrides: ImportRowOverride;
  previous_status: string;
  previous: Record<string, unknown>;
}

export interface ImportPreviewRow extends NormalizedImportRow {
  match: ImportRowMatch;
  duplicate: RowDuplicateInfo;
  plannedAction: "add" | "merge" | "skip" | "review" | "invalid";
  selectedCandidate?: {
    externalProvider: string;
    externalId: string;
  } | null;
}

export interface ImportPreviewSummary {
  totalRows: number;
  validCount: number;
  invalidCount: number;
  matchedCount: number;
  needsReviewCount: number;
  unmatchedCount: number;
  duplicateCount: number;
  exactDuplicateCount: number;
  potentialDuplicateCount: number;
}

export interface ExistingLocationOption {
  id: string;
  code: string;
  name?: string | null;
  path: string;
  parent_id?: string | null;
}

export interface ImportPreviewResponse {
  dryRun: true;
  platform: ResolvedPlatformId;
  platformVerified: boolean;
  detection: {
    confidence: DetectionConfidence;
    candidates: ResolvedPlatformId[];
    message: string;
    needsConfirmation: boolean;
  };
  headers: string[];
  mapping: ColumnMapping;
  summary: ImportPreviewSummary;
  preview: ImportPreviewRow[];
  truncated: boolean;
  importedLocations: Array<{ value: string; count: number; suggestedLocationId: string | null }>;
  locations: ExistingLocationOption[];
}

export interface ImportCommitRequest {
  csvText: string;
  filename?: string;
  platform?: PlatformId;
  dryRun: false;
  columnMapping?: Record<string, number | null>;
  rowOverrides?: Record<string, ImportRowOverride>;
  duplicateStrategy?: DuplicateStrategy | "increment";
  locationMapping?: Record<string, LocationMappingEntry>;
  defaultLocationId?: string | null;
}

export interface ImportDetailRow {
  id: string;
  row_index: number;
  status: string;
  raw_row?: Record<string, string> | null;
  normalized_row?: NormalizedImportRow | null;
  match_result?: ImportRowMatch | null;
  match_status?: string | null;
  match_confidence?: number | null;
  match_method?: string | null;
  duplicate_info?: RowDuplicateInfo | null;
  planned_action?: string | null;
  errors?: string[] | null;
  warnings?: string[] | null;
  applied_item_id?: string | null;
  applied_action?: string | null;
  review_reason?: string | null;
  correction_history?: ImportCorrectionHistoryEntry[] | null;
}

export interface ImportDetailResponse {
  import: ImportHistoryRecord & {
    error_message?: string | null;
    rollback_summary?: unknown;
    column_mapping?: Record<string, number | null> | null;
    location_mapping?: Record<string, LocationMappingEntry> | null;
    default_location_id?: string | null;
  };
  rows: ImportDetailRow[];
}

export interface ImportHistoryRecord {
  id: string;
  source_platform: string;
  filename: string | null;
  total_rows: number;
  valid_rows: number;
  matched_rows: number;
  review_rows: number;
  unmatched_rows: number;
  invalid_rows: number;
  duplicate_rows: number;
  imported_rows: number;
  updated_rows: number;
  skipped_rows: number;
  failed_rows: number;
  status: string;
  duplicate_strategy: string | null;
  created_by?: string | null;
  created_by_label?: string | null;
  created_at: string;
  completed_at: string | null;
  rolled_back_at: string | null;
  error_message: string | null;
}
