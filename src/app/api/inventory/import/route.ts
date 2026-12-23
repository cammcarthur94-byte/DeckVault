import { NextResponse, after } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { canMutateOperationalData } from "@/lib/tenant/permissions";
import { parseCsvText } from "@/lib/inventory/csv";
import {
  buildImportPreview,
  hashCsvText,
  MAX_IMPORT_ROWS,
  normalizeImportRows,
  resolveImportMapping,
  validateMappingForCommit,
} from "@/lib/inventory/import/preview";
import { processInventoryImportJob } from "@/lib/inventory/import/processor";
import { enforceRateLimit } from "@/lib/api/rate-limit-guard";
import { recordBackgroundJobFailure } from "@/lib/monitoring/logger";
import type {
  ExistingInventoryItem,
  ExistingLocationOption,
  ImportHistoryRecord,
  PlatformId,
  ResolvedPlatformId,
} from "@/lib/inventory/import/types";

const locationMappingSchema = z.record(
  z.string(),
  z.object({
    action: z.enum(["existing", "create", "default", "unassigned"]),
    locationId: z.string().uuid().nullable().optional(),
    parentId: z.string().uuid().nullable().optional(),
  })
);

const importRequestSchema = z.object({
  csvText: z.string().min(1, "CSV content is required"),
  filename: z.string().max(255).optional(),
  platform: z
    .enum(["auto", "sortswift", "tcgautomate", "tcgplayer", "manabox", "binderpos", "generic"])
    .default("auto"),
  dryRun: z.boolean().default(true),
  columnMapping: z
    .record(z.string(), z.number().int().min(0).nullable())
    .optional(),
  rowOverrides: z
    .record(z.string(), z.record(z.string(), z.unknown()))
    .optional(),
  duplicateStrategy: z
    .enum(["add_new", "merge", "skip", "increment"])
    .default("skip"),
  locationMapping: locationMappingSchema.optional(),
  defaultLocationId: z.string().uuid().nullable().optional(),
});

const EXISTING_ITEM_COLUMNS =
  "id, sku, card_catalog_id, card_name, game_slug, set_name, set_code, card_number, printing, edition, finish, language, condition, quantity, reserved_quantity, location_id, currency, external_source, external_product_id, tcgplayer_product_id, tcgplayer_sku_id, scryfall_id, marketplace_listing_id, import_fingerprint";

export async function GET() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const { data, error } = await supabase
    .from("inventory_imports")
    .select(
      "id, source_platform, filename, total_rows, valid_rows, matched_rows, review_rows, unmatched_rows, invalid_rows, duplicate_rows, imported_rows, updated_rows, skipped_rows, failed_rows, status, duplicate_strategy, created_by, created_by_label, created_at, completed_at, rolled_back_at, error_message"
    )
    .eq("business_id", tenant.activeBusiness.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({
    imports: (data ?? []) as unknown as ImportHistoryRecord[],
  });
}

export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness || !tenant.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canMutateOperationalData(tenant.activeRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = importRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid CSV import request.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  if (parsed.data.csvText.length > 6_000_000) {
    return NextResponse.json(
      { error: "CSV file is too large. Split it into files under 5,000 rows." },
      { status: 413 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }

  const rate = await enforceRateLimit(request, supabase, {
    scope: "import",
    businessId: tenant.activeBusiness.id,
    userId: tenant.user.id,
  });
  if (rate.blocked) return rate.blocked;

  let csv: ReturnType<typeof parseCsvText>;
  try {
    csv = parseCsvText(parsed.data.csvText);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not parse CSV." },
      { status: 400 }
    );
  }
  if (csv.headers.length === 0 || csv.rows.length === 0) {
    return NextResponse.json(
      { error: "CSV file has no data rows." },
      { status: 400 }
    );
  }
  if (csv.rows.length > MAX_IMPORT_ROWS) {
    return NextResponse.json(
      { error: `Maximum ${MAX_IMPORT_ROWS.toLocaleString()} rows per import batch.` },
      { status: 400 }
    );
  }

  const businessId = tenant.activeBusiness.id;
  const userId = tenant.user.id;
  const [{ data: existingRows, error: existingError }, { data: locationRows, error: locationError }] =
    await Promise.all([
      supabase
        .from("inventory_items")
        .select(EXISTING_ITEM_COLUMNS)
        .eq("business_id", businessId),
      supabase
        .from("inventory_locations")
        .select("id, code, name, path, parent_id")
        .eq("business_id", businessId)
        .eq("is_archived", false),
    ]);
  if (existingError || locationError) {
    return NextResponse.json(
      { error: existingError?.message || locationError?.message || "Could not load inventory." },
      { status: 500 }
    );
  }
  const existingItems = (existingRows ?? []) as unknown as ExistingInventoryItem[];
  const locations = (locationRows ?? []) as ExistingLocationOption[];
  const defaultCurrency = tenant.activeBusiness.base_currency || "USD";

  if (parsed.data.dryRun) {
    let preview;
    try {
      preview = await buildImportPreview({
        csvText: parsed.data.csvText,
        filename: parsed.data.filename,
        platform: parsed.data.platform as PlatformId,
        columnMapping: parsed.data.columnMapping,
        rowOverrides: parsed.data.rowOverrides as never,
        duplicateStrategy:
          parsed.data.duplicateStrategy === "increment"
            ? "merge"
            : parsed.data.duplicateStrategy,
        existingItems,
        locations,
        defaultCurrency,
        locationMapping: parsed.data.locationMapping,
        defaultLocationId: parsed.data.defaultLocationId ?? null,
      });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Could not preview import." },
        { status: 400 }
      );
    }
    return NextResponse.json({
      ...preview,
      summary: {
        ...preview.summary,
        errorCount: preview.summary.invalidCount,
      },
    });
  }

  const detection = resolveImportMapping({
    headers: csv.headers,
    platform: parsed.data.platform as PlatformId,
    columnMapping: parsed.data.columnMapping,
  });
  if (
    parsed.data.platform === "auto" &&
    detection.detection.needsConfirmation &&
    !parsed.data.columnMapping
  ) {
    return NextResponse.json(
      {
        error:
          detection.detection.message ||
          "Choose a platform or review the column mapping before importing.",
        code: "PLATFORM_CONFIRMATION_REQUIRED",
        detection: {
          confidence: detection.detection.confidence,
          candidates: detection.detection.candidates,
          platform: detection.detection.platform,
        },
      },
      { status: 400 }
    );
  }
  const mappingError = validateMappingForCommit(detection.mapping);
  if (mappingError) {
    return NextResponse.json({ error: mappingError }, { status: 400 });
  }

  const fileHash = hashCsvText(parsed.data.csvText);
  const normalizedRows = normalizeImportRows({
    headers: csv.headers,
    rows: csv.rows,
    mapping: detection.mapping,
    overridesByRow: parsed.data.rowOverrides as never,
    defaultCurrency,
    fileHash,
    platform: detection.detection.platform as ResolvedPlatformId,
  });

  const invalidCount = normalizedRows.filter((row) => row.errors.length > 0).length;
  const validCount = normalizedRows.length - invalidCount;
  const duplicateStrategy =
    parsed.data.duplicateStrategy === "increment"
      ? "merge"
      : parsed.data.duplicateStrategy;
  const locMapping = parsed.data.locationMapping ?? {};

  const { data: createdImport, error: createError } = await supabase
    .from("inventory_imports")
    .insert({
      business_id: businessId,
      created_by: userId,
      created_by_label: tenant.user.email ?? userId,
      source_platform: detection.detection.platform,
      filename: parsed.data.filename ?? null,
      file_hash: fileHash,
      status: "queued",
      total_rows: normalizedRows.length,
      valid_rows: validCount,
      invalid_rows: invalidCount,
      duplicate_strategy: duplicateStrategy,
      location_mapping: locMapping,
      default_location_id: parsed.data.defaultLocationId ?? null,
      column_mapping: detection.mapping,
      options: {
        platformVerified: detection.detection.verified,
        detectionConfidence: detection.detection.confidence,
        defaultCurrency,
      },
    })
    .select("id")
    .single();
  if (createError || !createdImport) {
    return NextResponse.json(
      { error: createError?.message || "Could not create import record." },
      { status: 500 }
    );
  }
  const importId = (createdImport as { id: string }).id;

  const rowRecords = normalizedRows.map((row) => ({
    import_id: importId,
    business_id: businessId,
    row_index: row.rowIndex,
    status: row.errors.length > 0 ? "invalid" : "pending",
    raw_row: row.rawValues,
    normalized_row: row,
    match_result: null,
    match_status: row.errors.length > 0 ? "invalid" : null,
    match_confidence: null,
    match_method: null,
    duplicate_info: null,
    planned_action: row.errors.length > 0 ? "invalid" : null,
    errors: row.errors,
    warnings: row.warnings,
    review_reason: row.errors.length > 0 ? row.errors.join("; ") : null,
  }));

  for (let i = 0; i < rowRecords.length; i += 200) {
    const chunk = rowRecords.slice(i, i + 200);
    const { error: rowsError } = await supabase
      .from("inventory_import_rows")
      .insert(chunk);
    if (rowsError) {
      await supabase.from("inventory_imports").delete().eq("id", importId);
      return NextResponse.json(
        { error: rowsError.message || "Could not save import rows." },
        { status: 500 }
      );
    }
  }

  const { data: job, error: jobError } = await supabase
    .from("background_jobs")
    .upsert(
      {
        business_id: businessId,
        job_type: "inventory_csv_import",
        status: "queued",
        payload: {
          importId,
          businessId,
          userId,
        },
        attempts: 0,
        max_attempts: 3,
        run_after: new Date().toISOString(),
        last_error: null,
        idempotency_key: `inventory_import:${importId}`,
      },
      { onConflict: "business_id,idempotency_key" }
    )
    .select("id")
    .single();
  if (jobError || !job) {
    await supabase
      .from("inventory_imports")
      .update({
        status: "failed",
        error_message: jobError?.message || "Could not queue background import job.",
      })
      .eq("id", importId);
    return NextResponse.json(
      { error: jobError?.message || "Could not queue background import job." },
      { status: 500 }
    );
  }
  const jobId = (job as { id: string }).id;

  after(async () => {
    try {
      await processInventoryImportJob(supabase, {
        businessId,
        importId,
        jobId,
        userId,
      });
    } catch (err) {
      await recordBackgroundJobFailure(
        {
          event: "inventory_import_processing_failed",
          businessId,
          jobId,
          message: err instanceof Error ? err.message : String(err),
          service: "inventory_import",
          metadata: { importId, requestId: rate.requestId },
        },
        supabase
      );
    }
  });

  return NextResponse.json(
    {
      dryRun: false,
      queued: true,
      importId,
      jobId,
      status: "queued",
      platform: detection.detection.platform,
      summary: {
        totalRows: normalizedRows.length,
        validCount,
        invalidCount,
      },
      requestId: rate.requestId,
    },
    { status: 202, headers: rate.headers }
  );
}
