import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { upsertCatalogCard } from "@/lib/scanning/persist";
import { matchImportRow } from "@/lib/inventory/import/matching";
import {
  decideDuplicateAction,
  findDuplicateInInventory,
  computeImportFingerprint,
} from "@/lib/inventory/import/duplicates";
import { normalizeImportRow } from "@/lib/inventory/import/formats";
import { finishImport, LocationResolver } from "@/lib/inventory/import/processor";
import { generateUniqueSku } from "@/lib/inventory/helpers";
import {
  IMPORT_FIELDS,
  type ColumnMapping,
  type DuplicateStrategy,
  type ExistingInventoryItem,
  type ExistingLocationOption,
  type ImportCorrectionHistoryEntry,
  type ImportRowMatch,
  type ImportRowOverride,
  type LocationMappingEntry,
  type NormalizedImportRow,
} from "@/lib/inventory/import/types";

export const CORRECTION_ROW_STATUSES = [
  "invalid",
  "needs_review",
  "unmatched",
  "failed",
] as const;

const CORRECTION_FIELDS: Array<keyof ImportRowOverride> = [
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
];

const IDENTITY_FIELDS: Array<keyof ImportRowOverride> = [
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
  "scryfallId",
];

export interface CorrectImportRowResult {
  rowId: string;
  rowIndex: number;
  status: string;
  appliedAction: "insert" | "merge" | null;
  reviewReason: string | null;
  message: string;
}

interface CorrectionImportRecord {
  id: string;
  business_id: string;
  status: string;
  source_platform: string;
  file_hash: string;
  duplicate_strategy: string;
  default_location_id: string | null;
  location_mapping: Record<string, LocationMappingEntry> | null;
  column_mapping: Record<string, number | null> | null;
  options: Record<string, unknown> | null;
  rolled_back_at: string | null;
}

interface CorrectionRowRecord {
  id: string;
  import_id: string;
  business_id: string;
  row_index: number;
  status: string;
  raw_row: Record<string, string> | null;
  normalized_row: NormalizedImportRow | null;
  review_reason: string | null;
  correction_history: ImportCorrectionHistoryEntry[] | null;
}

function emptyMapping(): ColumnMapping {
  const mapping = {} as ColumnMapping;
  for (const field of IMPORT_FIELDS) mapping[field] = null;
  return mapping;
}

function sanitizeOverrides(input: unknown): ImportRowOverride {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const source = input as Record<string, unknown>;
  const clean: ImportRowOverride = {};
  for (const field of CORRECTION_FIELDS) {
    if (!(field in source)) continue;
    const value = source[field];
    if (value === null || value === undefined) {
      (clean as Record<string, unknown>)[field] = null;
    } else if (typeof value === "string" || typeof value === "number") {
      (clean as Record<string, unknown>)[field] = value;
    }
  }
  const manualCandidate = source.manualCandidate;
  if (
    manualCandidate &&
    typeof manualCandidate === "object" &&
    !Array.isArray(manualCandidate) &&
    typeof (manualCandidate as { externalProvider?: unknown }).externalProvider === "string" &&
    typeof (manualCandidate as { externalId?: unknown }).externalId === "string"
  ) {
    clean.manualCandidate = manualCandidate as ImportRowOverride["manualCandidate"];
    clean.manualConfirmed = source.manualConfirmed !== false;
    clean.selectedCandidate = {
      externalProvider: (manualCandidate as { externalProvider: string }).externalProvider,
      externalId: (manualCandidate as { externalId: string }).externalId,
    };
  } else if (source.manualConfirmed === false) {
    clean.manualConfirmed = false;
    clean.manualCandidate = null;
    clean.selectedCandidate = null;
  }
  return clean;
}

/**
 * Corrects one unresolved import row from history and re-runs matching. If the
 * row now matches, it is applied through the same transactional RPCs as a full
 * import, so stock movements, rollback and duplicate protection stay intact.
 */
export async function correctInventoryImportRow(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    importId: string;
    rowId: string;
    userId: string | null;
    overrides: unknown;
  }
): Promise<CorrectImportRowResult> {
  const { businessId, importId, rowId, userId } = params;
  const cleanOverrides = sanitizeOverrides(params.overrides);

  const [{ data: importData, error: importError }, { data: rowData, error: rowError }] =
    await Promise.all([
      supabase
        .from("inventory_imports")
        .select("*")
        .eq("id", importId)
        .eq("business_id", businessId)
        .single(),
      supabase
        .from("inventory_import_rows")
        .select("*")
        .eq("id", rowId)
        .eq("import_id", importId)
        .eq("business_id", businessId)
        .single(),
    ]);
  if (importError || !importData) {
    throw new Error(importError?.message || "Import record not found.");
  }
  if (rowError || !rowData) {
    throw new Error(rowError?.message || "Import row not found.");
  }
  const importRecord = importData as unknown as CorrectionImportRecord;
  const row = rowData as unknown as CorrectionRowRecord;

  if (
    importRecord.status === "queued" ||
    importRecord.status === "processing"
  ) {
    throw new Error("Wait for the import to finish before correcting rows.");
  }
  if (importRecord.rolled_back_at || importRecord.status.startsWith("rollback")) {
    throw new Error("This import was rolled back and cannot be corrected.");
  }
  if (
    !(CORRECTION_ROW_STATUSES as readonly string[]).includes(row.status)
  ) {
    throw new Error(
      `Row ${row.row_index} is ${row.status.replace(/_/g, " ")} and cannot be corrected here.`
    );
  }

  const previous = row.normalized_row;
  const now = new Date().toISOString();

  const baseOverrides: ImportRowOverride = {
    cardName: previous?.cardName ?? "",
    game: previous?.gameSlug ?? "",
    setName: previous?.setName ?? "",
    setCode: previous?.setCode ?? "",
    collectorNumber: previous?.collectorNumber ?? "",
    rarity: previous?.rarity ?? "",
    language: previous?.language ?? "en",
    finish: previous?.finish ?? "",
    printing: previous?.printing ?? "",
    edition: previous?.edition ?? "",
    condition: previous?.condition ?? "",
    quantity: previous?.quantity ?? 1,
    sku: previous?.sku ?? "",
    productId: previous?.productId ?? "",
    tcgplayerProductId: previous?.tcgplayerProductId ?? "",
    tcgplayerSkuId: previous?.tcgplayerSkuId ?? "",
    scryfallId: previous?.scryfallId ?? "",
    marketPrice: previous?.marketPrice ?? "",
    listingPrice: previous?.listingPrice ?? "",
    acquisitionCost: previous?.acquisitionCost ?? "",
    currency: previous?.currency ?? "USD",
    location: previous?.location ?? "",
    imageUrl: previous?.imageUrl ?? "",
    marketplaceListingId: previous?.marketplaceListingId ?? "",
    manualCandidate: previous?.manualCandidate ?? null,
    manualConfirmed: Boolean(previous?.manualConfirmed),
    selectedCandidate: previous?.selectedCandidate ?? null,
  };

  const changedIdentity =
    !cleanOverrides.manualCandidate &&
    IDENTITY_FIELDS.some((field) => field in cleanOverrides) &&
    IDENTITY_FIELDS.some(
      (field) =>
        field in cleanOverrides &&
        String(cleanOverrides[field] ?? "").trim() !==
          String(baseOverrides[field] ?? "").trim()
    );
  if (changedIdentity) {
    baseOverrides.manualCandidate = null;
    baseOverrides.manualConfirmed = false;
    baseOverrides.selectedCandidate = null;
  }

  const mergedOverrides: ImportRowOverride = { ...baseOverrides, ...cleanOverrides };
  if (cleanOverrides.manualCandidate && !("cardName" in cleanOverrides)) {
    mergedOverrides.cardName = cleanOverrides.manualCandidate.cardName;
  }
  if (!cleanOverrides.manualCandidate && cleanOverrides.manualConfirmed === false) {
    mergedOverrides.manualCandidate = null;
    mergedOverrides.selectedCandidate = null;
  }

  const mapping: ColumnMapping = { ...emptyMapping() };
  for (const field of IMPORT_FIELDS) {
    const value = importRecord.column_mapping?.[field];
    mapping[field] = typeof value === "number" && value >= 0 ? value : null;
  }
  const defaultCurrency =
    (typeof importRecord.options?.defaultCurrency === "string"
      ? importRecord.options.defaultCurrency
      : null) || "USD";

  const normalized = normalizeImportRow({
    rawRow: previous?.rawRow ?? [],
    rawValues: row.raw_row ?? {},
    mapping,
    overrides: mergedOverrides,
    defaultCurrency,
    rowIndex: row.row_index,
  });
  normalized.importFingerprint =
    previous?.importFingerprint ||
    computeImportFingerprint({
      fileHash: importRecord.file_hash,
      platform: importRecord.source_platform,
      row: normalized,
    });

  const historyEntry: ImportCorrectionHistoryEntry = {
    at: now,
    by: userId,
    overrides: cleanOverrides,
    previous_status: row.status,
    previous: {
      cardName: previous?.cardName ?? null,
      gameSlug: previous?.gameSlug ?? null,
      setName: previous?.setName ?? null,
      setCode: previous?.setCode ?? null,
      collectorNumber: previous?.collectorNumber ?? null,
      rarity: previous?.rarity ?? null,
      language: previous?.language ?? null,
      finish: previous?.finish ?? null,
      printing: previous?.printing ?? null,
      edition: previous?.edition ?? null,
      condition: previous?.condition ?? null,
      quantity: previous?.quantity ?? null,
      sku: previous?.sku ?? null,
      location: previous?.location ?? null,
      scryfallId: previous?.scryfallId ?? null,
      errors: previous?.errors ?? [],
      reviewReason: row.review_reason ?? null,
    },
  };
  const correctionHistory = [
    ...(Array.isArray(row.correction_history) ? row.correction_history : []),
    historyEntry,
  ];

  const { error: saveError } = await supabase
    .from("inventory_import_rows")
    .update({
      normalized_row: normalized,
      correction_history: correctionHistory,
      errors: normalized.errors,
      warnings: normalized.warnings,
    })
    .eq("id", row.id)
    .eq("business_id", businessId);
  if (saveError) {
    throw new Error(saveError.message || "Could not save row correction.");
  }

  const rowUpdate = async (values: Record<string, unknown>) => {
    await supabase
      .from("inventory_import_rows")
      .update(values)
      .eq("id", row.id)
      .eq("business_id", businessId);
  };

  const settle = async (
    status: string,
    match: ImportRowMatch | null,
    reviewReason: string | null,
    duplicateInfo?: unknown
  ): Promise<CorrectImportRowResult> => {
    await rowUpdate({
      status,
      match_result: match as unknown as Record<string, unknown> | null,
      match_status: match?.status ?? "invalid",
      match_confidence: match?.confidenceScore ?? null,
      match_method: match?.matchMethod ?? null,
      duplicate_info: duplicateInfo ?? null,
      review_reason: reviewReason,
    });
    await finishImport(supabase, importId, businessId);
    const readable = status.replace(/_/g, " ");
    return {
      rowId: row.id,
      rowIndex: row.row_index,
      status,
      appliedAction:
        status === "imported" ? "insert" : status === "updated" ? "merge" : null,
      reviewReason,
      message:
        status === "imported" || status === "updated"
          ? `Row ${row.row_index} was corrected and ${status === "imported" ? "added to inventory" : "merged into inventory"}.`
          : status === "skipped"
            ? `Row ${row.row_index} was skipped: ${reviewReason ?? "duplicate"}`
            : `Row ${row.row_index} saved. Status is still ${readable}: ${reviewReason ?? "needs attention"}`,
    };
  };

  if (normalized.errors.length > 0) {
    return settle("invalid", null, normalized.errors.join("; "));
  }

  let match: ImportRowMatch;
  try {
    match = await matchImportRow(normalized);
  } catch (err) {
    match = {
      status: "needs_review",
      confidenceScore: null,
      matchMethod: "none",
      reason: err instanceof Error ? err.message : "Catalog matching failed",
      bestMatch: null,
      candidates: [],
    };
  }

  if (match.status !== "matched" || !match.bestMatch) {
    return settle(
      match.status === "unmatched" ? "unmatched" : "needs_review",
      match,
      match.reason || "Needs manual review"
    );
  }

  const catalogId = await upsertCatalogCard(supabase, match.bestMatch);
  if (!catalogId) {
    return settle("needs_review", match, "Could not save catalog cache entry");
  }

  const [{ data: locationRows }, { data: existingRows }, { data: businessRow }] =
    await Promise.all([
      supabase
        .from("inventory_locations")
        .select("id, code, name, path, parent_id")
        .eq("business_id", businessId)
        .eq("is_archived", false),
      supabase.from("inventory_items").select("*").eq("business_id", businessId),
      supabase.from("businesses").select("sku_prefix").eq("id", businessId).single(),
    ]);
  const locations = (locationRows ?? []) as ExistingLocationOption[];
  const existingItems = ((existingRows ?? []) as ExistingInventoryItem[]).map(
    (item) => ({ ...item })
  );
  const skuPrefix =
    (businessRow as { sku_prefix?: string } | null)?.sku_prefix || "DL";
  const duplicateStrategy: DuplicateStrategy =
    importRecord.duplicate_strategy === "merge" ||
    importRecord.duplicate_strategy === "add_new"
      ? importRecord.duplicate_strategy
      : "skip";
  const locationResolver = new LocationResolver(
    supabase,
    businessId,
    locations,
    importRecord.location_mapping ?? {},
    importRecord.default_location_id ?? null
  );

  let locationId: string | null = null;
  try {
    locationId = await locationResolver.resolve(normalized.location);
  } catch (err) {
    return settle(
      "failed",
      match,
      err instanceof Error ? err.message : "Location mapping failed"
    );
  }

  const duplicate = findDuplicateInInventory(
    {
      row: normalized,
      catalogId,
      importFingerprint: normalized.importFingerprint,
      resolvedLocationId: locationId,
    },
    existingItems
  );
  const action = decideDuplicateAction(duplicate, duplicateStrategy);

  if (action === "skip") {
    return settle(
      "skipped",
      match,
      `Skipped duplicate: ${duplicate.reasons.join(", ")}`,
      duplicate
    );
  }
  if (action === "review") {
    return settle(
      "needs_review",
      match,
      `Potential duplicate or incompatible SKU: ${duplicate.reasons.join(", ")}`,
      duplicate
    );
  }

  if (action === "add") {
    let sku = normalized.sku;
    if (sku && existingItems.some((item) => item.sku.toUpperCase() === sku!.toUpperCase())) {
      return settle(
        "needs_review",
        match,
        `SKU ${sku} already exists for another inventory record. Change the SKU or choose Merge/Skip.`,
        duplicate
      );
    }
    if (!sku) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const candidateSku = generateUniqueSku(
          skuPrefix,
          normalized.gameSlug ?? "TCG",
          randomBytes(3).toString("hex")
        );
        if (!existingItems.some((item) => item.sku.toUpperCase() === candidateSku.toUpperCase())) {
          sku = candidateSku;
          break;
        }
      }
    }
    if (!sku) {
      return settle("failed", match, "Could not generate a unique SKU", duplicate);
    }

    const item = {
      sku,
      card_catalog_id: catalogId,
      card_name: normalized.cardName,
      game_slug: normalized.gameSlug,
      set_name: normalized.setName,
      set_code: normalized.setCode,
      card_number: normalized.collectorNumber,
      printing: normalized.printing,
      edition: normalized.edition,
      language: normalized.language,
      rarity: normalized.rarity,
      finish: normalized.finish,
      condition: normalized.condition,
      acquisition_cost: normalized.acquisitionCost,
      estimated_market_value: normalized.marketPrice,
      listing_price: normalized.listingPrice,
      currency: normalized.currency,
      location_id: locationId,
      listing_status: "unlisted",
      external_source: importRecord.source_platform,
      external_product_id: normalized.productId,
      tcgplayer_product_id: normalized.tcgplayerProductId,
      tcgplayer_sku_id: normalized.tcgplayerSkuId,
      scryfall_id: normalized.scryfallId,
      marketplace_listing_id: normalized.marketplaceListingId,
      image_url: normalized.imageUrl ?? match.bestMatch.imageUrl ?? null,
    };
    const { data: applied, error: applyErr } = await supabase.rpc(
      "apply_inventory_import_row",
      {
        p_business_id: businessId,
        p_import_id: importId,
        p_row_id: row.id,
        p_user_id: userId,
        p_action: "insert",
        p_existing_item_id: null,
        p_item: item,
        p_quantity: normalized.quantity,
        p_notes: `CSV import row ${row.row_index} corrected from import history`,
        p_import_fingerprint: normalized.importFingerprint,
      }
    );
    if (applyErr || !applied) {
      const { data: latest } = await supabase
        .from("inventory_import_rows")
        .select("status")
        .eq("id", row.id)
        .eq("business_id", businessId)
        .maybeSingle();
      if (
        latest &&
        ["imported", "updated", "reverted"].includes(
          (latest as { status: string }).status
        )
      ) {
        throw new Error("This row was already applied by another change.");
      }
      return settle(
        "failed",
        match,
        applyErr?.message || "Could not apply inventory row",
        duplicate
      );
    }
    return settle("imported", match, null, duplicate);
  }

  const existingId = duplicate.existingItemId;
  if (!existingId) {
    return settle("failed", match, "Merge target was not found", duplicate);
  }
  const { data: applied, error: applyErr } = await supabase.rpc(
    "apply_inventory_import_row",
    {
      p_business_id: businessId,
      p_import_id: importId,
      p_row_id: row.id,
      p_user_id: userId,
      p_action: "merge",
      p_existing_item_id: existingId,
      p_item: {
        estimated_market_value: normalized.marketPrice,
        listing_price: normalized.listingPrice,
        acquisition_cost: normalized.acquisitionCost,
        location_id: locationId,
      },
      p_quantity: normalized.quantity,
      p_notes: `CSV import stock increment row ${row.row_index} corrected from import history`,
      p_import_fingerprint: null,
    }
  );
  if (applyErr || !applied) {
    const { data: latest } = await supabase
      .from("inventory_import_rows")
      .select("status")
      .eq("id", row.id)
      .eq("business_id", businessId)
      .maybeSingle();
    if (
      latest &&
      ["imported", "updated", "reverted"].includes(
        (latest as { status: string }).status
      )
    ) {
      throw new Error("This row was already applied by another change.");
    }
    return settle(
      "failed",
      match,
      applyErr?.message || "Could not merge inventory row",
      duplicate
    );
  }
  return settle("updated", match, null, duplicate);
}
