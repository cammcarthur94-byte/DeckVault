import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { upsertCatalogCard } from "@/lib/scanning/persist";
import { matchImportRow } from "@/lib/inventory/import/matching";
import {
  decideDuplicateAction,
  findDuplicateInInventory,
} from "@/lib/inventory/import/duplicates";
import { runWithConcurrency } from "@/lib/inventory/import/preview";
import {
  buildLocationPath,
  generateUniqueSku,
  normalizeLocationCode,
  type LocationType,
} from "@/lib/inventory/helpers";
import type {
  DuplicateStrategy,
  ExistingInventoryItem,
  ExistingLocationOption,
  ImportRowMatch,
  LocationMappingEntry,
  NormalizedImportRow,
} from "@/lib/inventory/import/types";

interface ImportRowRecord {
  id: string;
  row_index: number;
  status: string;
  normalized_row: NormalizedImportRow;
  raw_row: Record<string, unknown>;
  import_id: string;
  business_id: string;
}

interface ImportRecord {
  id: string;
  business_id: string;
  created_by: string | null;
  filename: string | null;
  source_platform: string;
  duplicate_strategy: string;
  default_location_id: string | null;
  location_mapping: Record<string, LocationMappingEntry> | null;
  options: Record<string, unknown> | null;
}

export class LocationResolver {
  private readonly locationsById = new Map<string, ExistingLocationOption>();
  private readonly valuePromises = new Map<string, Promise<string | null>>();

  constructor(
    private readonly supabase: SupabaseClient,
    private readonly businessId: string,
    locations: ExistingLocationOption[],
    private readonly mapping: Record<string, LocationMappingEntry>,
    private readonly defaultLocationId: string | null
  ) {
    for (const location of locations) {
      this.locationsById.set(location.id, location);
    }
  }

  private findByPathOrCode(value: string): string | null {
    const needle = value.trim().toLowerCase();
    if (!needle) return null;
    for (const location of this.locationsById.values()) {
      if (
        location.code.toLowerCase() === needle ||
        location.path.toLowerCase() === needle
      ) {
        return location.id;
      }
    }
    return null;
  }

  private findChild(
    name: string,
    parent: ExistingLocationOption | null
  ): ExistingLocationOption | null {
    const parentId = parent?.id ?? null;
    const needle = name.trim().toLowerCase();
    for (const location of this.locationsById.values()) {
      if ((location.parent_id ?? null) !== parentId) continue;
      if (
        location.name?.trim().toLowerCase() === needle ||
        location.path.trim().toLowerCase() === needle
      ) {
        return location;
      }
    }
    return null;
  }

  private codeExists(code: string): boolean {
    const needle = code.trim().toLowerCase();
    for (const location of this.locationsById.values()) {
      if (location.code.toLowerCase() === needle) return true;
    }
    return false;
  }

  private async createLocation(
    name: string,
    parent: ExistingLocationOption | null
  ): Promise<ExistingLocationOption> {
    const cleanName = name.trim();
    const path = buildLocationPath(parent?.path ?? null, cleanName);
    const existingChild = this.findChild(cleanName, parent);
    if (existingChild) return existingChild;
    const existingByPath = this.findByPathOrCode(path);
    if (existingByPath) return this.locationsById.get(existingByPath)!;

    let code = normalizeLocationCode(parent?.code ?? null, cleanName);
    let suffix = 1;
    while (this.codeExists(code)) {
      suffix += 1;
      code = `${normalizeLocationCode(parent?.code ?? null, cleanName)}-${suffix}`;
    }
    const locationType: LocationType = parent ? "box" : "warehouse";
    const { data, error } = await this.supabase
      .from("inventory_locations")
      .insert({
        business_id: this.businessId,
        parent_id: parent?.id ?? null,
        name: cleanName,
        code,
        path,
        location_type: locationType,
        is_auto_generated: false,
      })
      .select("id, code, name, path, parent_id")
      .single();
    if (error || !data) {
      throw new Error(error?.message || `Could not create location "${cleanName}"`);
    }
    const created = data as ExistingLocationOption;
    this.locationsById.set(created.id, created);
    return created;
  }

  async resolve(rawValue: string | null): Promise<string | null> {
    if (!rawValue?.trim()) {
      if (!this.defaultLocationId) return null;
      if (!this.locationsById.has(this.defaultLocationId)) {
        throw new Error("Selected default location was not found");
      }
      return this.defaultLocationId;
    }
    const key = rawValue.trim();
    const existingPromise = this.valuePromises.get(key);
    if (existingPromise) return existingPromise;

    const promise = (async () => {
      const entry = this.mapping[key] ?? this.mapping[key.toLowerCase()];
      if (!entry) return null;
      if (entry.action === "unassigned") return null;
      if (entry.action === "existing") {
        const id = entry.locationId ?? null;
        if (!id || !this.locationsById.has(id)) {
          throw new Error(`Mapped location for "${key}" was not found`);
        }
        return id;
      }
      if (entry.action === "default") {
        if (!this.defaultLocationId) return null;
        if (!this.locationsById.has(this.defaultLocationId)) {
          throw new Error("Selected default location was not found");
        }
        return this.defaultLocationId;
      }
      if (entry.action === "create") {
        const existing = this.findByPathOrCode(key);
        if (existing) return existing;
        const segments = key
          .split(/\s*(?:\/|>|\\)\s*/)
          .map((segment) => segment.trim())
          .filter(Boolean);
        if (segments.length === 0) return null;
        const parent: ExistingLocationOption | null = entry.parentId
          ? this.locationsById.get(entry.parentId) ?? null
          : null;
        if (entry.parentId && !parent) {
          throw new Error(`Parent location for "${key}" was not found`);
        }
        let last: ExistingLocationOption | null = parent;
        for (const segment of segments) {
          last = await this.createLocation(segment, last);
        }
        return last?.id ?? null;
      }
      return null;
    })();

    this.valuePromises.set(key, promise);
    return promise;
  }
}

async function updateImportProgress(
  supabase: SupabaseClient,
  importId: string,
  businessId: string,
  counters: {
    imported: number;
    updated: number;
    skipped: number;
    failed: number;
  }
) {
  await supabase
    .from("inventory_imports")
    .update({
      imported_rows: counters.imported,
      updated_rows: counters.updated,
      skipped_rows: counters.skipped,
      failed_rows: counters.failed,
    })
    .eq("id", importId)
    .eq("business_id", businessId);
}

export async function finishImport(
  supabase: SupabaseClient,
  importId: string,
  businessId: string
) {
  const { data: rows } = await supabase
    .from("inventory_import_rows")
    .select("status, match_status, duplicate_info")
    .eq("import_id", importId)
    .eq("business_id", businessId);
  const list = (rows ?? []) as Array<{
    status: string;
    match_status: string | null;
    duplicate_info: { kind?: string } | null;
  }>;
  const countStatus = (status: string) => list.filter((r) => r.status === status).length;
  const imported = countStatus("imported");
  const updated = countStatus("updated");
  const skipped = countStatus("skipped");
  const failed = countStatus("failed");
  const invalid = countStatus("invalid");
  const matched = list.filter((r) => r.match_status === "matched").length;
  const review = list.filter(
    (r) => r.status === "needs_review" || r.match_status === "needs_review"
  ).length;
  const unmatched = list.filter(
    (r) => r.status === "unmatched" || r.match_status === "unmatched"
  ).length;
  const duplicates = list.filter(
    (r) => r.duplicate_info && r.duplicate_info.kind && r.duplicate_info.kind !== "none"
  ).length;

  const status =
    failed > 0
      ? imported + updated + skipped > 0
        ? "partial"
        : "failed"
      : "completed";

  await supabase
    .from("inventory_imports")
    .update({
      status,
      total_rows: list.length,
      valid_rows: list.length - invalid,
      matched_rows: matched,
      review_rows: review,
      unmatched_rows: unmatched,
      invalid_rows: invalid,
      duplicate_rows: duplicates,
      imported_rows: imported,
      updated_rows: updated,
      skipped_rows: skipped,
      failed_rows: failed,
      completed_at: new Date().toISOString(),
    })
    .eq("id", importId)
    .eq("business_id", businessId);

  return { status, imported, updated, skipped, failed };
}

export async function processInventoryImportJob(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    importId: string;
    jobId: string;
    userId: string | null;
  }
): Promise<{ processed: number; failed: number; status: string }> {
  const { businessId, importId, jobId, userId } = params;

  const { data: claimed } = await supabase
    .from("background_jobs")
    .update({ status: "running", attempts: 1 })
    .eq("id", jobId)
    .eq("business_id", businessId)
    .eq("status", "queued")
    .select("id");
  if (!claimed || claimed.length === 0) {
    return { processed: 0, failed: 0, status: "not_claimed" };
  }

  await supabase
    .from("inventory_imports")
    .update({ status: "processing", error_message: null })
    .eq("id", importId)
    .eq("business_id", businessId);

  try {
    const [{ data: importRow, error: importError }, { data: pendingRows }, { data: locationRows }, { data: existingRows }, { data: businessRow }] =
      await Promise.all([
        supabase
          .from("inventory_imports")
          .select("*")
          .eq("id", importId)
          .eq("business_id", businessId)
          .single(),
        supabase
          .from("inventory_import_rows")
          .select("id, row_index, status, normalized_row, raw_row, import_id, business_id")
          .eq("import_id", importId)
          .eq("business_id", businessId)
          .eq("status", "pending")
          .order("row_index", { ascending: true }),
        supabase
          .from("inventory_locations")
          .select("id, code, name, path, parent_id")
          .eq("business_id", businessId)
          .eq("is_archived", false),
        supabase.from("inventory_items").select("*").eq("business_id", businessId),
        supabase
          .from("businesses")
          .select("sku_prefix")
          .eq("id", businessId)
          .single(),
      ]);

    if (importError || !importRow) {
      throw new Error(importError?.message || "Import record not found");
    }
    const record = importRow as unknown as ImportRecord;
    const locations = (locationRows ?? []) as ExistingLocationOption[];
    const existingItems = ((existingRows ?? []) as ExistingInventoryItem[]).map((item) => ({
      ...item,
    }));
    const skuPrefix = (businessRow as { sku_prefix?: string } | null)?.sku_prefix || "DL";
    const duplicateStrategy: DuplicateStrategy =
      record.duplicate_strategy === "merge" || record.duplicate_strategy === "add_new"
        ? record.duplicate_strategy
        : "skip";
    const locationResolver = new LocationResolver(
      supabase,
      businessId,
      locations,
      record.location_mapping ?? {},
      record.default_location_id ?? null
    );

    const existingBySku = new Map(
      existingItems.map((item) => [item.sku.toUpperCase(), item])
    );
    const rows = (pendingRows ?? []) as unknown as ImportRowRecord[];
    const counters = { imported: 0, updated: 0, skipped: 0, failed: 0 };
    let processedSinceUpdate = 0;

    const markRowReview = async (
      rowRecord: ImportRowRecord,
      match: ImportRowMatch,
      status: string,
      reviewReason: string | null,
      duplicateInfo?: unknown
    ) => {
      await supabase
        .from("inventory_import_rows")
        .update({
          status,
          match_result: match as unknown as Record<string, unknown>,
          match_status: match.status,
          match_confidence: match.confidenceScore,
          match_method: match.matchMethod,
          duplicate_info: duplicateInfo ?? null,
          review_reason: reviewReason,
          errors: [],
        })
        .eq("id", rowRecord.id)
        .eq("business_id", businessId);
    };

    await runWithConcurrency(rows, 3, async (rowRecord) => {
      const row = rowRecord.normalized_row;
      if (!row || row.errors?.length > 0) {
        await supabase
          .from("inventory_import_rows")
          .update({
            status: "invalid",
            review_reason: (row?.errors ?? ["Invalid row data"]).join("; "),
          })
          .eq("id", rowRecord.id)
          .eq("business_id", businessId);
        return;
      }

      let match: ImportRowMatch;
      try {
        match = await matchImportRow(row);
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
        await markRowReview(
          rowRecord,
          match,
          match.status === "unmatched" ? "unmatched" : "needs_review",
          match.reason || "Needs manual review"
        );
        processedSinceUpdate += 1;
        return;
      }

      let catalogId: string | null = null;
      catalogId = await upsertCatalogCard(supabase, match.bestMatch);
      if (!catalogId) {
        const failedMatch: ImportRowMatch = {
          ...match,
          status: "needs_review",
          reason: "Matched catalog card but could not save catalog cache entry",
        };
        await markRowReview(
          rowRecord,
          failedMatch,
          "needs_review",
          failedMatch.reason
        );
        processedSinceUpdate += 1;
        return;
      }

      let locationId: string | null = null;
      try {
        locationId = await locationResolver.resolve(row.location);
      } catch (err) {
        await markRowReview(
          rowRecord,
          match,
          "failed",
          err instanceof Error ? err.message : "Location mapping failed"
        );
        counters.failed += 1;
        processedSinceUpdate += 1;
        return;
      }

      const duplicate = findDuplicateInInventory(
        {
          row,
          catalogId,
          importFingerprint: row.importFingerprint,
          resolvedLocationId: locationId,
        },
        existingItems
      );
      const action = decideDuplicateAction(duplicate, duplicateStrategy);

      if (action === "skip") {
        await markRowReview(
          rowRecord,
          match,
          "skipped",
          `Skipped duplicate: ${duplicate.reasons.join(", ")}`,
          duplicate
        );
        counters.skipped += 1;
        processedSinceUpdate += 1;
        return;
      }

      if (action === "review") {
        await markRowReview(
          rowRecord,
          match,
          "needs_review",
          `Potential duplicate or incompatible SKU: ${duplicate.reasons.join(", ")}`,
          duplicate
        );
        processedSinceUpdate += 1;
        return;
      }

      if (action === "add") {
        let sku = row.sku;
        if (sku && existingBySku.has(sku.toUpperCase())) {
          await markRowReview(
            rowRecord,
            match,
            "needs_review",
            `SKU ${sku} already exists for another inventory record. Change the SKU or choose Merge/Skip.`,
            duplicate
          );
          processedSinceUpdate += 1;
          return;
        }
        if (!sku) {
          for (let attempt = 0; attempt < 5; attempt += 1) {
            const candidateSku = generateUniqueSku(
              skuPrefix,
              row.gameSlug ?? "TCG",
              randomBytes(3).toString("hex")
            );
            if (!existingBySku.has(candidateSku.toUpperCase())) {
              sku = candidateSku;
              break;
            }
          }
        }
        if (!sku) {
          await markRowReview(
            rowRecord,
            match,
            "failed",
            "Could not generate a unique SKU",
            duplicate
          );
          counters.failed += 1;
          processedSinceUpdate += 1;
          return;
        }

        const item = {
          sku,
          card_catalog_id: catalogId,
          card_name: row.cardName,
          game_slug: row.gameSlug,
          set_name: row.setName,
          set_code: row.setCode,
          card_number: row.collectorNumber,
          printing: row.printing,
          edition: row.edition,
          language: row.language,
          rarity: row.rarity,
          finish: row.finish,
          condition: row.condition,
          acquisition_cost: row.acquisitionCost,
          estimated_market_value: row.marketPrice,
          listing_price: row.listingPrice,
          currency: row.currency,
          location_id: locationId,
          listing_status: "unlisted",
          external_source: record.source_platform,
          external_product_id: row.productId,
          tcgplayer_product_id: row.tcgplayerProductId,
          tcgplayer_sku_id: row.tcgplayerSkuId,
          scryfall_id: row.scryfallId,
          marketplace_listing_id: row.marketplaceListingId,
          image_url: row.imageUrl ?? match.bestMatch.imageUrl ?? null,
        };
        const { data: applied, error: applyErr } = await supabase.rpc(
          "apply_inventory_import_row",
          {
            p_business_id: businessId,
            p_import_id: importId,
            p_row_id: rowRecord.id,
            p_user_id: userId,
            p_action: "insert",
            p_existing_item_id: null,
            p_item: item,
            p_quantity: row.quantity,
            p_notes: `CSV import ${record.filename ?? importId} (row ${row.rowIndex})`,
            p_import_fingerprint: row.importFingerprint,
          }
        );

        if (applyErr || !applied) {
          const msg = applyErr?.message || "Could not apply inventory row";
          await markRowReview(rowRecord, match, "failed", msg, duplicate);
          counters.failed += 1;
        } else {
          const result = applied as {
            item_id: string;
            after?: ExistingInventoryItem;
          };
          if (result.after) {
            existingItems.push(result.after);
            existingBySku.set(result.after.sku.toUpperCase(), result.after);
          }
          await supabase
            .from("inventory_import_rows")
            .update({
              match_result: match as unknown as Record<string, unknown>,
              match_status: match.status,
              match_confidence: match.confidenceScore,
              match_method: match.matchMethod,
              duplicate_info: duplicate,
            })
            .eq("id", rowRecord.id)
            .eq("business_id", businessId);
          counters.imported += 1;
        }
        processedSinceUpdate += 1;
        if (processedSinceUpdate >= 10) {
          processedSinceUpdate = 0;
          await updateImportProgress(supabase, importId, businessId, counters);
        }
        return;
      }

      // Merge compatible existing inventory row.
      const existingId = duplicate.existingItemId;
      if (!existingId) {
        await markRowReview(
          rowRecord,
          match,
          "failed",
          "Merge target was not found",
          duplicate
        );
        counters.failed += 1;
        processedSinceUpdate += 1;
        return;
      }
      const { data: applied, error: applyErr } = await supabase.rpc(
        "apply_inventory_import_row",
        {
          p_business_id: businessId,
          p_import_id: importId,
          p_row_id: rowRecord.id,
          p_user_id: userId,
          p_action: "merge",
          p_existing_item_id: existingId,
          p_item: {
            estimated_market_value: row.marketPrice,
            listing_price: row.listingPrice,
            acquisition_cost: row.acquisitionCost,
            location_id: locationId,
          },
          p_quantity: row.quantity,
          p_notes: `CSV import stock increment ${record.filename ?? importId} (row ${row.rowIndex})`,
          p_import_fingerprint: null,
        }
      );
      if (applyErr || !applied) {
        await markRowReview(
          rowRecord,
          match,
          "failed",
          applyErr?.message || "Could not merge inventory row",
          duplicate
        );
        counters.failed += 1;
      } else {
        const result = applied as {
          item_id: string;
          after?: ExistingInventoryItem;
        };
        if (result.after) {
          const idx = existingItems.findIndex((item) => item.id === existingId);
          if (idx >= 0) existingItems[idx] = result.after;
          existingBySku.set(result.after.sku.toUpperCase(), result.after);
        }
        await supabase
          .from("inventory_import_rows")
          .update({
            match_result: match as unknown as Record<string, unknown>,
            match_status: match.status,
            match_confidence: match.confidenceScore,
            match_method: match.matchMethod,
            duplicate_info: duplicate,
          })
          .eq("id", rowRecord.id)
          .eq("business_id", businessId);
        counters.updated += 1;
      }
      processedSinceUpdate += 1;
      if (processedSinceUpdate >= 10) {
        processedSinceUpdate = 0;
        await updateImportProgress(supabase, importId, businessId, counters);
      }
    });

    await updateImportProgress(supabase, importId, businessId, counters);
    const final = await finishImport(supabase, importId, businessId);

    await supabase
      .from("background_jobs")
      .update({ status: "completed", last_error: null })
      .eq("id", jobId)
      .eq("business_id", businessId);

    return {
      processed: final.imported + final.updated + final.skipped,
      failed: final.failed,
      status: final.status,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Import processing failed";
    await supabase
      .from("inventory_imports")
      .update({ status: "failed", error_message: message })
      .eq("id", importId)
      .eq("business_id", businessId);
    await supabase
      .from("background_jobs")
      .update({ status: "failed", last_error: message })
      .eq("id", jobId)
      .eq("business_id", businessId);
    throw err;
  }
}
