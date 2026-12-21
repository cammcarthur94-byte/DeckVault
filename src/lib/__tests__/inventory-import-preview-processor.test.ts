import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseCsvText } from "@/lib/inventory/csv";
import { createFakeSupabase } from "@/lib/__tests__/helpers/fake-supabase";

const { matchImportRowMock, upsertCatalogCardMock } = vi.hoisted(() => ({
  matchImportRowMock: vi.fn(),
  upsertCatalogCardMock: vi.fn(),
}));

vi.mock("@/lib/inventory/import/matching", () => ({
  matchImportRow: matchImportRowMock,
}));
vi.mock("@/lib/scanning/persist", () => ({
  upsertCatalogCard: upsertCatalogCardMock,
}));

import {
  buildImportPreview,
  hashCsvText,
  normalizeImportRows,
  resolveImportMapping,
} from "@/lib/inventory/import/preview";
import { processInventoryImportJob } from "@/lib/inventory/import/processor";
import { rollbackInventoryImport } from "@/lib/inventory/import/rollback";
import { correctInventoryImportRow } from "@/lib/inventory/import/correction";
import type {
  ExistingInventoryItem,
  ImportRowMatch,
} from "@/lib/inventory/import/types";
import type { CatalogCardResult } from "@/lib/scanning/types";

type Row = Record<string, unknown>;

function cardForRow(row: {
  cardName: string | null;
  gameSlug: string | null;
  setName: string | null;
  setCode: string | null;
  collectorNumber: string | null;
  rarity: string | null;
  language: string;
  finish: string | null;
  printing: string | null;
  edition?: string | null;
  imageUrl?: string | null;
}): CatalogCardResult {
  return {
    gameSlug: row.gameSlug ?? "pokemon",
    externalProvider: "test-catalog",
    externalId: `${row.gameSlug ?? "pokemon"}-${row.setCode ?? "set"}-${row.collectorNumber ?? row.cardName ?? "x"}`,
    cardName: row.cardName ?? "Unknown",
    setName: row.setName ?? "Unknown Set",
    setCode: row.setCode,
    setSymbolUrl: null,
    cardNumber: row.collectorNumber,
    rarity: row.rarity,
    raritySymbol: null,
    language: row.language || "en",
    printing: row.printing ?? "standard",
    finish: row.finish ?? "non-foil",
    edition: row.edition ?? null,
    imageUrl: row.imageUrl ?? null,
    marketValue: null,
    currency: null,
    priceSource: null,
    priceRetrievedAt: null,
    metadata: {},
  };
}

function matched(row: Parameters<typeof cardForRow>[0]): ImportRowMatch {
  const card = cardForRow(row);
  return {
    status: "matched",
    confidenceScore: 0.96,
    matchMethod: "game_set_number",
    reason: null,
    bestMatch: card,
    candidates: [
      {
        card,
        confidenceScore: 0.96,
        matchedSignals: ["Set code", "Collector #", "Exact card name"],
        conflicts: [],
      },
    ],
  };
}

beforeEach(() => {
  matchImportRowMock.mockReset();
  upsertCatalogCardMock.mockReset();
  matchImportRowMock.mockImplementation(
    async (
      row: Parameters<typeof cardForRow>[0] & {
        manualConfirmed?: boolean;
        manualCandidate?: CatalogCardResult | null;
      }
    ) => {
    if (row.manualConfirmed && row.manualCandidate) {
      return {
        status: "matched",
        confidenceScore: 0.99,
        matchMethod: "manual",
        reason: null,
        bestMatch: row.manualCandidate,
        candidates: [
          {
            card: row.manualCandidate,
            confidenceScore: 0.99,
            matchedSignals: ["Manual confirmation"],
            conflicts: [],
          },
        ],
      } satisfies ImportRowMatch;
    }
    if (row.cardName === "Unmatched Card") {
      return {
        status: "unmatched",
        confidenceScore: null,
        matchMethod: "none",
        reason: "No matching card found in trusted free catalogs",
        bestMatch: null,
        candidates: [],
      } satisfies ImportRowMatch;
    }
    return matched(row);
  }
  );
  upsertCatalogCardMock.mockImplementation(
    async (_supabase: unknown, card: CatalogCardResult) => `cat-${card.externalId}`
  );
});

function makeTables(options: {
  csv: string;
  platform?: Parameters<typeof resolveImportMapping>[0]["platform"];
  duplicateStrategy?: string;
  locationMapping?: Record<string, unknown>;
  defaultLocationId?: string | null;
  existingItems?: Row[];
  locations?: Row[];
  fileHash?: string;
  importId?: string;
}) {
  const parsed = parseCsvText(options.csv);
  const { detection, mapping } = resolveImportMapping({
    headers: parsed.headers,
    platform: options.platform ?? "generic",
  });
  const fileHash = options.fileHash ?? hashCsvText(options.csv);
  const normalized = normalizeImportRows({
    headers: parsed.headers,
    rows: parsed.rows,
    mapping,
    fileHash,
    platform: detection.platform,
  });
  const importId = options.importId ?? "imp-1";
  const businessId = "biz-1";
  const now = new Date().toISOString();
  const tables: Record<string, Row[]> = {
    inventory_imports: [
      {
        id: importId,
        business_id: businessId,
        created_by: "user-1",
        created_by_label: "tester@example.com",
        source_platform: detection.platform,
        filename: "test.csv",
        file_hash: fileHash,
        status: "queued",
        duplicate_strategy: options.duplicateStrategy ?? "skip",
        location_mapping: options.locationMapping ?? {},
        default_location_id: options.defaultLocationId ?? null,
        column_mapping: mapping,
        options: {},
        total_rows: normalized.length,
        valid_rows: normalized.filter((row) => row.errors.length === 0).length,
        invalid_rows: normalized.filter((row) => row.errors.length > 0).length,
        imported_rows: 0,
        updated_rows: 0,
        skipped_rows: 0,
        failed_rows: 0,
        created_at: now,
        updated_at: now,
      },
    ],
    inventory_import_rows: normalized.map((row) => ({
      id: `row-${row.rowIndex}`,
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
      applied_item_id: null,
      applied_action: null,
      before_snapshot: null,
      after_snapshot: null,
      review_reason: row.errors.length > 0 ? row.errors.join("; ") : null,
      created_at: now,
      updated_at: now,
    })),
    inventory_items: options.existingItems ? [...options.existingItems] : [],
    inventory_locations: options.locations ? [...options.locations] : [],
    inventory_movements: [],
    background_jobs: [
      {
        id: "job-1",
        business_id: businessId,
        job_type: "inventory_csv_import",
        status: "queued",
        payload: { importId, businessId, userId: "user-1" },
        attempts: 0,
        max_attempts: 3,
        last_error: null,
        created_at: now,
        updated_at: now,
      },
    ],
    businesses: [{ id: businessId, sku_prefix: "DL" }],
  };
  return { tables, importId, businessId, normalized };
}

function makeApplyRpc(options?: { failCardName?: string }) {
  let counter = 0;
  return (
    fn: string,
    args: Record<string, unknown>,
    tables: Record<string, Row[]>
  ): { data: unknown; error: { message: string } | null } => {
    if (fn !== "apply_inventory_import_row") {
      return { data: null, error: { message: `Unexpected RPC ${fn}` } };
    }
    const now = new Date().toISOString();
    const action = args.p_action as string;
    const item = args.p_item as Row;
    const quantity = Number(args.p_quantity ?? 0);
    const row = (tables.inventory_import_rows ?? []).find(
      (candidate) => candidate.id === args.p_row_id
    );
    if (!row) return { data: null, error: { message: "Import row not found" } };
    if (options?.failCardName && item.card_name === options.failCardName) {
      return { data: null, error: { message: "Simulated apply failure" } };
    }
    const locationId = (item.location_id as string | null) ?? null;
    if (
      locationId &&
      !(tables.inventory_locations ?? []).some(
        (location) =>
          location.id === locationId && location.business_id === args.p_business_id
      )
    ) {
      return { data: null, error: { message: "Location not found for this business" } };
    }

    if (action === "insert") {
      const sku = item.sku as string;
      if ((tables.inventory_items ?? []).some((existing) => existing.sku === sku)) {
        return { data: null, error: { message: "duplicate key value violates unique constraint" } };
      }
      counter += 1;
      const newItem: Row = {
        id: `item-new-${counter}`,
        business_id: args.p_business_id,
        sku,
        card_catalog_id: item.card_catalog_id ?? null,
        card_name: item.card_name,
        game_slug: item.game_slug,
        set_name: item.set_name ?? null,
        set_code: item.set_code ?? null,
        card_number: item.card_number ?? null,
        printing: item.printing ?? null,
        edition: item.edition ?? null,
        language: item.language,
        rarity: item.rarity ?? null,
        finish: item.finish ?? null,
        condition: item.condition,
        quantity,
        reserved_quantity: 0,
        acquisition_cost: item.acquisition_cost ?? null,
        estimated_market_value: item.estimated_market_value ?? null,
        listing_price: item.listing_price ?? null,
        currency: item.currency,
        location_id: locationId,
        listing_status: item.listing_status,
        external_source: item.external_source ?? null,
        external_product_id: item.external_product_id ?? null,
        tcgplayer_product_id: item.tcgplayer_product_id ?? null,
        tcgplayer_sku_id: item.tcgplayer_sku_id ?? null,
        scryfall_id: item.scryfall_id ?? null,
        marketplace_listing_id: item.marketplace_listing_id ?? null,
        image_url: item.image_url ?? null,
        import_fingerprint: args.p_import_fingerprint ?? null,
        created_at: now,
        updated_at: now,
      };
      tables.inventory_items.push(newItem);
      if (quantity > 0) {
        tables.inventory_movements.push({
          id: `mv-${tables.inventory_movements.length + 1}`,
          business_id: args.p_business_id,
          inventory_item_id: newItem.id,
          from_location_id: null,
          to_location_id: locationId,
          quantity_delta: quantity,
          movement_type: "csv_import",
          reference_type: "inventory_import",
          reference_id: args.p_import_id,
          notes: args.p_notes,
          performed_by: args.p_user_id,
          created_at: now,
        });
      }
      Object.assign(row, {
        status: "imported",
        applied_item_id: newItem.id,
        applied_action: "insert",
        after_snapshot: { ...newItem },
        review_reason: null,
      });
      return {
        data: { item_id: newItem.id, action: "insert", after: { ...newItem } },
        error: null,
      };
    }

    if (action === "merge") {
      const existing = (tables.inventory_items ?? []).find(
        (candidate) => candidate.id === args.p_existing_item_id
      );
      if (!existing) return { data: null, error: { message: "Existing inventory item not found" } };
      const before = { ...existing };
      existing.quantity = Number(existing.quantity ?? 0) + quantity;
      if (item.location_id) existing.location_id = locationId;
      if (item.estimated_market_value !== null && item.estimated_market_value !== undefined) {
        existing.estimated_market_value = item.estimated_market_value;
      }
      if (item.listing_price !== null && item.listing_price !== undefined) {
        existing.listing_price = item.listing_price;
      }
      if (item.acquisition_cost !== null && item.acquisition_cost !== undefined) {
        existing.acquisition_cost = item.acquisition_cost;
      }
      existing.updated_at = now;
      if (quantity > 0) {
        tables.inventory_movements.push({
          id: `mv-${tables.inventory_movements.length + 1}`,
          business_id: args.p_business_id,
          inventory_item_id: existing.id,
          from_location_id: null,
          to_location_id: locationId,
          quantity_delta: quantity,
          movement_type: "csv_import",
          reference_type: "inventory_import",
          reference_id: args.p_import_id,
          notes: args.p_notes,
          performed_by: args.p_user_id,
          created_at: now,
        });
      }
      Object.assign(row, {
        status: "updated",
        applied_item_id: existing.id,
        applied_action: "merge",
        before_snapshot: before,
        after_snapshot: { ...existing },
        review_reason: null,
      });
      return {
        data: { item_id: existing.id, action: "merge", after: { ...existing } },
        error: null,
      };
    }

    return { data: null, error: { message: "Unsupported action" } };
  };
}

const existingBolt: Row = {
  id: "existing-1",
  business_id: "biz-1",
  sku: "OLD-1",
  card_catalog_id: "cat-old",
  card_name: "Lightning Bolt",
  game_slug: "mtg",
  set_name: "Magic 2010",
  set_code: "M10",
  card_number: "146",
  printing: "standard",
  edition: null,
  finish: "non-foil",
  language: "en",
  rarity: "common",
  condition: "near_mint",
  quantity: 2,
  reserved_quantity: 0,
  location_id: "loc-shelf",
  currency: "USD",
  import_fingerprint: null,
};

const hierarchyLocations: Row[] = [
  {
    id: "loc-wh",
    business_id: "biz-1",
    code: "WH1",
    name: "Warehouse 1",
    path: "Warehouse 1",
    parent_id: null,
    location_type: "warehouse",
    is_archived: false,
  },
  {
    id: "loc-shelf",
    business_id: "biz-1",
    code: "WH1-SHELF-A",
    name: "Shelf A",
    path: "Warehouse 1 / Shelf A",
    parent_id: "loc-wh",
    location_type: "box",
    is_archived: false,
  },
  {
    id: "loc-unrelated",
    business_id: "biz-1",
    code: "BOX9-OTHER",
    name: "Box 9",
    path: "Box 9",
    parent_id: null,
    location_type: "box",
    is_archived: false,
  },
];

describe("Universal importer: preview before write", () => {
  it("builds summary counts, duplicate plan, and preserves invalid rows without writing", async () => {
    const csv = [
      "TCGplayer ID,Product Line,Set Name,Product Name,Number,Rarity,Condition,TCG Market Price,Total Quantity,Photo URL",
      '111,Pokemon,Base Set,Charizard,4/102,Holo Rare,"Near Mint Foil",350.00,1,',
      '222,Magic: The Gathering,Magic 2010,New Card,999,Common,"Near Mint",1.25,3,',
      '333,Pokemon,Base Set,Pikachu,58/102,Common,Near Mint,0.50,-2,',
    ].join("\n");
    const existing: ExistingInventoryItem[] = [
      {
        id: "inv-1",
        sku: "DL-POK-OLD",
        card_name: "Charizard",
        game_slug: "pokemon",
        set_name: "Base Set",
        set_code: null,
        card_number: "4/102",
        printing: "standard",
        finish: "foil",
        language: "en",
        condition: "near_mint",
        quantity: 1,
        reserved_quantity: 0,
        location_id: null,
      },
    ];
    const preview = await buildImportPreview({
      csvText: csv,
      platform: "tcgplayer",
      duplicateStrategy: "skip",
      existingItems: existing,
      locations: [],
    });
    expect(preview.platform).toBe("tcgplayer");
    expect(preview.platformVerified).toBe(true);
    expect(preview.summary).toEqual({
      totalRows: 3,
      validCount: 2,
      invalidCount: 1,
      matchedCount: 2,
      needsReviewCount: 0,
      unmatchedCount: 0,
      duplicateCount: 1,
      exactDuplicateCount: 1,
      potentialDuplicateCount: 0,
    });
    expect(preview.preview[0].plannedAction).toBe("skip");
    expect(preview.preview[1].plannedAction).toBe("add");
    expect(preview.preview[2].errors.join("; ")).toContain("Quantity");
    expect(preview.preview[2].plannedAction).toBe("invalid");
    expect(preview.preview[0].rawValues["Product Name"]).toBe("Charizard");
  });

  it("applies overrides and manual matches, and handles large files with a bounded preview", async () => {
    const csv = [
      "Card Name,Game,Set Code,Card Number,Condition,Finish,Quantity,Location",
      "Charizard,pokemon,BS,4/102,NM,foil,-3,Box 1",
    ].join("\n");
    const preview = await buildImportPreview({
      csvText: csv,
      platform: "generic",
      duplicateStrategy: "skip",
      existingItems: [],
      locations: [
        { id: "loc-1", code: "BOX1", path: "Box 1", name: "Box 1" },
      ],
      rowOverrides: {
        "2": {
          quantity: "2",
          cardName: "Charizard",
          manualCandidate: cardForRow({
            cardName: "Charizard",
            gameSlug: "pokemon",
            setName: "Base Set",
            setCode: "BS",
            collectorNumber: "4/102",
            rarity: "Rare",
            language: "en",
            finish: "foil",
            printing: "standard",
          }),
          manualConfirmed: true,
        },
      },
    });
    expect(preview.summary.invalidCount).toBe(0);
    expect(preview.summary.unmatchedCount).toBe(0);
    expect(preview.summary.matchedCount).toBe(1);
    expect(preview.preview[0].match.matchMethod).toBe("manual");
    expect(preview.preview[0].quantity).toBe(2);
    expect(preview.importedLocations).toEqual([
      { value: "Box 1", count: 1, suggestedLocationId: "loc-1" },
    ]);

    const largeLines = [
      "Card Name,Game,Set Code,Card Number,Condition,Finish,Quantity",
    ];
    for (let i = 0; i < 1200; i += 1) {
      largeLines.push(`Card ${i},pokemon,BS,${i + 1},NM,non-foil,1`);
    }
    const large = await buildImportPreview({
      csvText: largeLines.join("\n"),
      platform: "generic",
      duplicateStrategy: "skip",
      existingItems: [],
      locations: [],
    });
    expect(large.summary.totalRows).toBe(1200);
    expect(large.preview).toHaveLength(500);
    expect(large.truncated).toBe(true);
  }, 15000);
});

describe("Universal importer: background execution, location mapping, safe retries", () => {
  it("matches, merges compatible stock, inserts new stock, creates hierarchical locations, and keeps unmatched rows", async () => {
    const csv = [
      "Card Name,Game,Set Name,Set Code,Collector Number,Language,Finish,Printing,Condition,Quantity,Inventory Location",
      'Lightning Bolt,mtg,Magic 2010,M10,146,en,non-foil,standard,Near Mint,2,"Warehouse 1 / Shelf A"',
      'Sol Ring,mtg,Commander 2021,C21,263,en,non-foil,standard,Near Mint,1,"Warehouse 1 / Shelf A / Box 9"',
      'Unmatched Card,pokemon,Base Set,BS,4,en,non-foil,standard,Near Mint,1,"Warehouse 1 / Shelf A"',
    ].join("\n");
    const setup = makeTables({
      csv,
      platform: "generic",
      duplicateStrategy: "merge",
      existingItems: [existingBolt],
      locations: hierarchyLocations,
      locationMapping: {
        "Warehouse 1 / Shelf A": { action: "existing", locationId: "loc-shelf" },
        "Warehouse 1 / Shelf A / Box 9": { action: "create" },
      },
    });
    const fake = createFakeSupabase({
      tables: setup.tables,
      rpc: makeApplyRpc(),
    });

    const result = await processInventoryImportJob(fake.client, {
      businessId: "biz-1",
      importId: "imp-1",
      jobId: "job-1",
      userId: "user-1",
    });

    expect(result.status).toBe("completed");
    const items = fake.tables.inventory_items;
    expect(items).toHaveLength(2);
    const bolt = items.find((item) => item.card_name === "Lightning Bolt")!;
    expect(bolt.id).toBe("existing-1");
    expect(bolt.quantity).toBe(4);
    expect(bolt.location_id).toBe("loc-shelf");

    const solRing = items.find((item) => item.card_name === "Sol Ring")!;
    expect(solRing.quantity).toBe(1);
    expect(solRing.set_code).toBe("C21");
    expect(solRing.finish).toBe("non-foil");
    expect(solRing.external_source).toBe("generic");
    expect(solRing.card_catalog_id).toBeTruthy();
    expect(solRing.sku).toMatch(/^DL-MTG-[A-F0-9]{6}$/);

    const newLocation = fake.tables.inventory_locations.find(
      (location) => location.path === "Warehouse 1 / Shelf A / Box 9"
    );
    expect(newLocation).toBeTruthy();
    expect(newLocation!.parent_id).toBe("loc-shelf");
    expect(solRing.location_id).toBe(newLocation!.id);
    expect(newLocation!.id).not.toBe("loc-unrelated");

    expect(fake.tables.inventory_movements).toHaveLength(2);
    expect(fake.tables.inventory_movements.every((mv) => mv.reference_id === "imp-1")).toBe(true);

    const statuses = Object.fromEntries(
      fake.tables.inventory_import_rows.map((row) => [row.row_index, row.status])
    );
    expect(statuses[2]).toBe("updated");
    expect(statuses[3]).toBe("imported");
    expect(statuses[4]).toBe("unmatched");

    const importRow = fake.tables.inventory_imports[0];
    expect(importRow.status).toBe("completed");
    expect(importRow.imported_rows).toBe(1);
    expect(importRow.updated_rows).toBe(1);
    expect(importRow.unmatched_rows).toBe(1);
    expect(importRow.failed_rows).toBe(0);
    expect(fake.tables.background_jobs[0].status).toBe("completed");
  });

  it("skips repeated deterministic import identifiers even with add-as-new strategy", async () => {
    const csv = [
      "Card Name,Game,Set Name,Set Code,Collector Number,Language,Finish,Printing,Condition,Quantity,Inventory Location",
      "Lightning Bolt,mtg,Magic 2010,M10,146,en,non-foil,standard,Near Mint,1,",
    ].join("\n");
    const fileHash = hashCsvText(csv);
    const first = makeTables({
      csv,
      platform: "generic",
      duplicateStrategy: "merge",
      existingItems: [{ ...existingBolt, location_id: null }],
      locations: hierarchyLocations,
      fileHash,
    });
    const firstFake = createFakeSupabase({ tables: first.tables, rpc: makeApplyRpc() });
    await processInventoryImportJob(firstFake.client, {
      businessId: "biz-1",
      importId: "imp-1",
      jobId: "job-1",
      userId: "user-1",
    });
    const stored = firstFake.tables.inventory_items.find((item) => item.id === "existing-1")!;
    expect(stored.quantity).toBe(3);
    expect(stored.import_fingerprint).toBeNull();

    // Simulate a completed earlier import whose inserted item carries the fingerprint.
    const second = makeTables({
      csv,
      platform: "generic",
      importId: "imp-2",
      duplicateStrategy: "add_new",
      existingItems: [
        {
          ...existingBolt,
          id: "previous-import-item",
          sku: "OLD-1",
          location_id: null,
          quantity: 3,
          import_fingerprint: first.normalized[0].importFingerprint,
        },
      ],
      locations: hierarchyLocations,
      fileHash,
    });
    const secondFake = createFakeSupabase({ tables: second.tables, rpc: makeApplyRpc() });
    const result = await processInventoryImportJob(secondFake.client, {
      businessId: "biz-1",
      importId: "imp-2",
      jobId: "job-1",
      userId: "user-1",
    });
    expect(result.status).toBe("completed");
    expect(secondFake.tables.inventory_items).toHaveLength(1);
    const previous = secondFake.tables.inventory_items.find(
      (item) => item.id === "previous-import-item"
    )!;
    expect(previous.quantity).toBe(3);
    expect(secondFake.tables.inventory_movements).toHaveLength(0);
    expect(secondFake.tables.inventory_import_rows[0].status).toBe("skipped");
    expect(secondFake.tables.inventory_imports[0].skipped_rows).toBe(1);
  });

  it("does not auto-approve unmatched, SKU-conflicting, or invalid rows and reports partial results", async () => {
    const csv = [
      "Card Name,Game,Set Code,Collector Number,Condition,Finish,Quantity,SKU,Inventory Location",
      "Unmatched Card,pokemon,BS,4,NM,non-foil,1,SKU-U,No Such Place",
      "Lightning Bolt,mtg,M10,146,NM,non-foil,1,OLD-1,",
      "Sol Ring,mtg,C21,263,NM,non-foil,1,SKU-NEW,",
      "Fail Card,mtg,M10,147,NM,non-foil,1,SKU-FAIL,",
      "Bad Row,pokemon,BS,abc,NM,non-foil,-5,SKU-BAD,",
    ].join("\n");
    const setup = makeTables({
      csv,
      platform: "generic",
      duplicateStrategy: "add_new",
      existingItems: [existingBolt],
      locations: hierarchyLocations,
    });
    const fake = createFakeSupabase({
      tables: setup.tables,
      rpc: makeApplyRpc({ failCardName: "Fail Card" }),
    });
    const result = await processInventoryImportJob(fake.client, {
      businessId: "biz-1",
      importId: "imp-1",
      jobId: "job-1",
      userId: "user-1",
    });
    expect(result.status).toBe("partial");
    const rows = fake.tables.inventory_import_rows;
    const byCard = Object.fromEntries(
      rows.map((row) => [
        (row.normalized_row as { cardName?: string | null }).cardName ?? "bad",
        row,
      ])
    );
    expect(byCard["Unmatched Card"].status).toBe("unmatched");
    expect(byCard["Lightning Bolt"].status).toBe("needs_review");
    expect(String(byCard["Lightning Bolt"].review_reason)).toMatch(/SKU OLD-1 already exists/);
    expect(byCard["Sol Ring"].status).toBe("imported");
    expect(byCard["Fail Card"].status).toBe("failed");
    expect(byCard["Bad Row"].status).toBe("invalid");
    expect(fake.tables.inventory_items.filter((item) => item.card_name === "Sol Ring")).toHaveLength(1);
    expect(fake.tables.inventory_items.some((item) => item.card_name === "Lightning Bolt" && item.id !== "existing-1")).toBe(false);
    expect(fake.tables.inventory_items.some((item) => item.card_name === "Fail Card")).toBe(false);
    const importRow = fake.tables.inventory_imports[0];
    expect(importRow.imported_rows).toBe(1);
    expect(importRow.failed_rows).toBe(1);
    expect(importRow.unmatched_rows).toBe(1);
    expect(importRow.review_rows).toBe(1);
    expect(importRow.invalid_rows).toBe(1);
  });

  it("falls back to unassigned when no location mapping is provided and never guesses a location", async () => {
    const csv = [
      "Card Name,Game,Set Code,Collector Number,Condition,Finish,Quantity,Inventory Location",
      "Sol Ring,mtg,C21,263,NM,non-foil,1,Box 9",
    ].join("\n");
    const setup = makeTables({
      csv,
      platform: "generic",
      duplicateStrategy: "add_new",
      existingItems: [],
      locations: hierarchyLocations,
    });
    const fake = createFakeSupabase({ tables: setup.tables, rpc: makeApplyRpc() });
    await processInventoryImportJob(fake.client, {
      businessId: "biz-1",
      importId: "imp-1",
      jobId: "job-1",
      userId: "user-1",
    });
    const item = fake.tables.inventory_items[0];
    expect(item.card_name).toBe("Sol Ring");
    expect(item.location_id).toBeNull();
    expect(item.location_id).not.toBe("loc-unrelated");
  });

  it("uses an explicitly selected default location for blank location values", async () => {
    const csv = [
      "Card Name,Game,Set Code,Collector Number,Condition,Finish,Quantity,Inventory Location",
      "Sol Ring,mtg,C21,263,NM,non-foil,1,",
    ].join("\n");
    const setup = makeTables({
      csv,
      platform: "generic",
      duplicateStrategy: "add_new",
      existingItems: [],
      locations: hierarchyLocations,
      defaultLocationId: "loc-shelf",
    });
    const fake = createFakeSupabase({ tables: setup.tables, rpc: makeApplyRpc() });
    await processInventoryImportJob(fake.client, {
      businessId: "biz-1",
      importId: "imp-1",
      jobId: "job-1",
      userId: "user-1",
    });
    expect(fake.tables.inventory_items[0].location_id).toBe("loc-shelf");
  });
});

describe("Universal importer: correct unresolved rows from history", () => {
  it("corrects and applies an unmatched row without re-importing other rows", async () => {
    const csv = [
      "Card Name,Game,Set Code,Collector Number,Condition,Finish,Quantity,Inventory Location",
      "Unmatched Card,pokemon,BS,4,NM,non-foil,1,\"Warehouse 1 / Shelf A\"",
    ].join("\n");
    const setup = makeTables({
      csv,
      platform: "generic",
      duplicateStrategy: "skip",
      existingItems: [],
      locations: hierarchyLocations,
      locationMapping: {
        "Warehouse 1 / Shelf A": { action: "existing", locationId: "loc-shelf" },
      },
    });
    const importRecord = setup.tables.inventory_imports[0];
    importRecord.status = "completed";
    importRecord.unmatched_rows = 1;
    setup.tables.inventory_import_rows[0].status = "unmatched";
    setup.tables.inventory_import_rows[0].review_reason =
      "No matching card found in trusted free catalogs";
    const fake = createFakeSupabase({
      tables: setup.tables,
      rpc: makeApplyRpc(),
    });

    const result = await correctInventoryImportRow(fake.client, {
      businessId: "biz-1",
      importId: "imp-1",
      rowId: "row-2",
      userId: "user-1",
      overrides: {
        cardName: "Sol Ring",
        game: "mtg",
        setName: "Commander 2021",
        setCode: "C21",
        collectorNumber: "263",
        finish: "non-foil",
      },
    });

    expect(result.status).toBe("imported");
    expect(result.appliedAction).toBe("insert");
    const item = fake.tables.inventory_items[0];
    expect(item.card_name).toBe("Sol Ring");
    expect(item.game_slug).toBe("mtg");
    expect(item.location_id).toBe("loc-shelf");
    expect(item.quantity).toBe(1);

    const row = fake.tables.inventory_import_rows[0];
    expect(row.status).toBe("imported");
    expect((row.raw_row as Record<string, string>)["Card Name"]).toBe("Unmatched Card");
    expect((row.normalized_row as Record<string, unknown>).cardName).toBe("Sol Ring");
    expect((row.correction_history as unknown[]).length).toBe(1);
    expect(row.applied_item_id).toBe(item.id);

    const updatedImport = fake.tables.inventory_imports[0];
    expect(updatedImport.imported_rows).toBe(1);
    expect(updatedImport.unmatched_rows).toBe(0);
    expect(updatedImport.status).toBe("completed");
  });

  it("fixes an invalid row with a manual catalog choice and keeps raw values", async () => {
    const csv = [
      "Card Name,Game,Set Code,Collector Number,Condition,Finish,Quantity",
      "Unmatched Card,pokemon,BS,4,NM,non-foil,-2",
    ].join("\n");
    const setup = makeTables({
      csv,
      platform: "generic",
      duplicateStrategy: "add_new",
      existingItems: [],
      locations: [],
    });
    const importRecord = setup.tables.inventory_imports[0];
    importRecord.status = "completed";
    importRecord.invalid_rows = 1;
    setup.tables.inventory_import_rows[0].status = "invalid";
    const fake = createFakeSupabase({
      tables: setup.tables,
      rpc: makeApplyRpc(),
    });
    const card = cardForRow({
      cardName: "Charizard",
      gameSlug: "pokemon",
      setName: "Base Set",
      setCode: "BS",
      collectorNumber: "4/102",
      rarity: "Rare",
      language: "en",
      finish: "foil",
      printing: "standard",
    });

    const result = await correctInventoryImportRow(fake.client, {
      businessId: "biz-1",
      importId: "imp-1",
      rowId: "row-2",
      userId: "user-1",
      overrides: {
        quantity: "3",
        manualCandidate: card,
        manualConfirmed: true,
      },
    });

    expect(result.status).toBe("imported");
    const item = fake.tables.inventory_items[0];
    expect(item.card_name).toBe("Charizard");
    expect(item.quantity).toBe(3);
    const row = fake.tables.inventory_import_rows[0];
    expect((row.raw_row as Record<string, string>).Quantity).toBe("-2");
    expect((row.raw_row as Record<string, string>)["Card Name"]).toBe("Unmatched Card");
    expect((row.normalized_row as Record<string, unknown>).cardName).toBe("Charizard");
    expect((row.match_result as { matchMethod: string }).matchMethod).toBe("manual");
    expect(fake.tables.inventory_imports[0].invalid_rows).toBe(0);
    expect(fake.tables.inventory_imports[0].imported_rows).toBe(1);
  });

  it("keeps a row unresolved when the correction still fails validation", async () => {
    const csv = [
      "Card Name,Game,Set Code,Collector Number,Condition,Finish,Quantity",
      "Unmatched Card,pokemon,BS,4,NM,non-foil,1",
    ].join("\n");
    const setup = makeTables({
      csv,
      platform: "generic",
      duplicateStrategy: "skip",
      existingItems: [],
      locations: [],
    });
    setup.tables.inventory_imports[0].status = "completed";
    setup.tables.inventory_import_rows[0].status = "unmatched";
    const fake = createFakeSupabase({ tables: setup.tables, rpc: makeApplyRpc() });

    const result = await correctInventoryImportRow(fake.client, {
      businessId: "biz-1",
      importId: "imp-1",
      rowId: "row-2",
      userId: "user-1",
      overrides: { game: "not-a-game" },
    });

    expect(result.status).toBe("invalid");
    expect(result.appliedAction).toBeNull();
    expect(fake.tables.inventory_items).toHaveLength(0);
    const row = fake.tables.inventory_import_rows[0];
    expect(row.status).toBe("invalid");
    expect((row.correction_history as unknown[]).length).toBe(1);
    expect((row.raw_row as Record<string, string>)["Card Name"]).toBe("Unmatched Card");
  });

  it("rejects corrections for rows that were already applied or rolled back", async () => {
    const setup = makeTables({
      csv: "Card Name,Game,Quantity\nSol Ring,mtg,1",
      platform: "generic",
    });
    setup.tables.inventory_imports[0].status = "completed";
    setup.tables.inventory_import_rows[0].status = "imported";
    const fake = createFakeSupabase({ tables: setup.tables });
    await expect(
      correctInventoryImportRow(fake.client, {
        businessId: "biz-1",
        importId: "imp-1",
        rowId: "row-2",
        userId: "user-1",
        overrides: { quantity: 2 },
      })
    ).rejects.toThrow(/cannot be corrected here/i);

    const rolledBack = makeTables({
      csv: "Card Name,Game,Quantity\nSol Ring,mtg,1",
      platform: "generic",
    });
    rolledBack.tables.inventory_imports[0].status = "rolled_back";
    rolledBack.tables.inventory_imports[0].rolled_back_at = new Date().toISOString();
    const fakeRolledBack = createFakeSupabase({ tables: rolledBack.tables });
    await expect(
      correctInventoryImportRow(fakeRolledBack.client, {
        businessId: "biz-1",
        importId: "imp-1",
        rowId: "row-2",
        userId: "user-1",
        overrides: { quantity: 2 },
      })
    ).rejects.toThrow(/rolled back/i);
  });
});

describe("Universal importer: safe rollback", () => {
  it("reverts only rows without later activity and reports blocked rows", async () => {
    const now = new Date().toISOString();
    const tables: Record<string, Row[]> = {
      inventory_imports: [
        {
          id: "imp-roll",
          business_id: "biz-1",
          status: "completed",
          imported_rows: 1,
          updated_rows: 1,
        },
      ],
      inventory_import_rows: [
        {
          id: "row-new",
          import_id: "imp-roll",
          business_id: "biz-1",
          row_index: 2,
          status: "imported",
          applied_item_id: "item-new",
          applied_action: "insert",
          normalized_row: { quantity: 1, cardName: "New Card" },
        },
        {
          id: "row-merged",
          import_id: "imp-roll",
          business_id: "biz-1",
          row_index: 3,
          status: "updated",
          applied_item_id: "item-merged",
          applied_action: "merge",
          normalized_row: { quantity: 2, cardName: "Merged Card" },
        },
      ],
      inventory_items: [
        {
          id: "item-new",
          business_id: "biz-1",
          sku: "NEW-1",
          quantity: 1,
          reserved_quantity: 0,
          card_name: "New Card",
        },
        {
          id: "item-merged",
          business_id: "biz-1",
          sku: "MERGED-1",
          quantity: 5,
          reserved_quantity: 0,
          card_name: "Merged Card",
        },
      ],
      inventory_movements: [
        {
          id: "mv-1",
          business_id: "biz-1",
          inventory_item_id: "item-new",
          quantity_delta: 1,
          movement_type: "csv_import",
          reference_type: "inventory_import",
          reference_id: "imp-roll",
        },
        {
          id: "mv-2",
          business_id: "biz-1",
          inventory_item_id: "item-merged",
          quantity_delta: 2,
          movement_type: "csv_import",
          reference_type: "inventory_import",
          reference_id: "imp-roll",
        },
        {
          id: "mv-3",
          business_id: "biz-1",
          inventory_item_id: "item-merged",
          quantity_delta: 1,
          movement_type: "manual_adjustment",
          reference_type: null,
          reference_id: null,
        },
      ],
    };
    const fake = createFakeSupabase({
      tables,
      rpc: (fn, args, tablesRef) => {
        if (fn !== "rollback_inventory_import_row") {
          return { data: null, error: { message: `Unexpected RPC ${fn}` } };
        }
        const row = tablesRef.inventory_import_rows.find((candidate) => candidate.id === args.p_row_id)!;
        const item = tablesRef.inventory_items.find(
          (candidate) => candidate.id === row.applied_item_id
        );
        if (!item) return { data: { ok: false, reason: "Applied inventory item no longer exists" }, error: null };
        const later = tablesRef.inventory_movements.some(
          (mv) =>
            mv.inventory_item_id === item.id &&
            !(mv.reference_type === "inventory_import" && mv.reference_id === args.p_import_id)
        );
        if (later) {
          return { data: { ok: false, reason: "Item has later inventory movements" }, error: null };
        }
        if (row.applied_action === "insert") {
          tablesRef.inventory_movements = tablesRef.inventory_movements.filter(
            (mv) => !(mv.inventory_item_id === item.id && mv.reference_type === "inventory_import")
          );
          tablesRef.inventory_items = tablesRef.inventory_items.filter((candidate) => candidate.id !== item.id);
          row.status = "reverted";
          return { data: { ok: true, operation: "insert_removed", item_id: item.id }, error: null };
        }
        const qty = Number((row.normalized_row as Row).quantity ?? 0);
        item.quantity = Number(item.quantity) - qty;
        tablesRef.inventory_movements.push({
          id: `mv-${tablesRef.inventory_movements.length + 1}`,
          business_id: args.p_business_id,
          inventory_item_id: item.id,
          quantity_delta: -qty,
          movement_type: "manual_adjustment",
          reference_type: "inventory_import_rollback",
          reference_id: args.p_import_id,
          created_at: now,
        });
        row.status = "reverted";
        return { data: { ok: true, operation: "merge_reversed", item_id: item.id }, error: null };
      },
    });

    const result = await rollbackInventoryImport(fake.client, {
      businessId: "biz-1",
      importId: "imp-roll",
      userId: "user-1",
    });
    expect(result.status).toBe("rollback_partial");
    expect(result.reverted).toBe(1);
    expect(result.blocked).toBe(1);
    expect(result.details.find((row) => row.rowIndex === 2)?.ok).toBe(true);
    expect(result.details.find((row) => row.rowIndex === 3)?.ok).toBe(false);
    expect(result.details.find((row) => row.rowIndex === 3)?.reason).toMatch(/later inventory movements/);

    expect(fake.tables.inventory_items.map((item) => item.id)).toEqual(["item-merged"]);
    expect(fake.tables.inventory_items[0].quantity).toBe(5);
    expect(fake.tables.inventory_import_rows.find((row) => row.id === "row-new")?.status).toBe("reverted");
    expect(fake.tables.inventory_import_rows.find((row) => row.id === "row-merged")?.status).toBe("updated");
    expect(fake.tables.inventory_imports[0].status).toBe("rollback_partial");
    expect(fake.tables.inventory_imports[0].imported_rows).toBe(0);
    expect(fake.tables.inventory_imports[0].updated_rows).toBe(1);
  });

  it("blocks rollback while an import is still queued or processing and after rollback", async () => {
    const fake = createFakeSupabase({
      tables: {
        inventory_imports: [
          { id: "imp-1", business_id: "biz-1", status: "processing" },
          { id: "imp-2", business_id: "biz-1", status: "rolled_back" },
        ],
        inventory_import_rows: [],
      },
    });
    await expect(
      rollbackInventoryImport(fake.client, {
        businessId: "biz-1",
        importId: "imp-1",
        userId: "user-1",
      })
    ).rejects.toThrow(/cannot be rolled back while it is not finished/i);
    await expect(
      rollbackInventoryImport(fake.client, {
        businessId: "biz-1",
        importId: "imp-2",
        userId: "user-1",
      })
    ).rejects.toThrow(/already been rolled back/i);
  });
});
