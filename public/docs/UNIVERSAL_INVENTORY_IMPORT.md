# DeckLedger Universal Inventory CSV Importer

This document describes the universal inventory CSV importer added to the Inventory workspace. It is an additive extension of the existing CSV helpers and catalog integrations. Existing inventory rows, locations, movements, and the legacy validation helpers in `src/lib/inventory/csv.ts` are unchanged.

## Supported import formats

| Platform | Selection / auto-detect | Schema status | Notes |
| --- | --- | --- | --- |
| TCGplayer | Auto-detected from documented headers | **Verified** against TCGplayer's documented inventory CSV glossary headers | `TCGplayer ID` is mapped as `TCGplayer Product ID` (product-level, not SKU-level). `Condition` text such as `Near Mint Foil` is split into condition + finish. |
| ManaBox | Auto-detected from documented / sample headers | **Verified** against ManaBox's documented supported columns and public CSV header samples | `Scryfall ID` is used as the exact provider printing ID. `Foil`, `Purchase price`, `Purchase price currency`, `Condition`, `Language`, and `Binder Name` are mapped. |
| BinderPOS | Auto-detected from documented headers | **Verified** against documented TCGplayer/BinderPOS product CSV headers | `Binder ID` is stored as product ID and `Variant ID` as marketplace listing ID. `Variant Title` is parsed for condition and finish words. |
| Generic CSV | Auto-detected from common aliases | **Verified helpers** (generic aliases) | Supports common renamed headers (for example `Card`, `Qty`, `Expansion`, `Card Condition`, `Lang`, `Cost`). Review mappings before import. |
| SortSwift | Manual selection | **Unverified** | No complete public SortSwift export header list was verified. Only generic helper aliases are suggested; manual column mapping and review are required. |
| TCG Automate | Manual selection | **Unverified** | No complete public TCG Automate inventory export header list was verified. Only generic helper aliases are suggested; manual column mapping and review are required. |

When auto-detection is uncertain (low confidence, unverified platform, or multiple matching signatures), the wizard prompts the user to choose a platform or confirm the column mapping. The commit API rejects `platform: "auto"` for uncertain detections unless a column mapping is supplied.

## Mapping, normalization, and source values

All 24 requested fields are supported:

`Card Name`, `Game`, `Set`, `Set Code`, `Collector Number`, `Rarity`, `Language`, `Finish`, `Printing`, `Edition`, `Condition`, `Quantity`, `SKU`, `Product ID`, `TCGplayer Product ID`, `TCGplayer SKU ID`, `Scryfall ID`, `Market Price`, `Listing Price`, `Acquisition Cost`, `Currency`, `Inventory Location`, `Image URL`, `Marketplace Listing ID`.

- Column headers are normalized case/punctuation-insensitively and mapped with documented platform aliases or generic aliases.
- Reusable mappings are returned by preview and stored on each import record (`column_mapping`).
- Normalization covers game names (including accented names), set codes/names, condition abbreviations (`NM`, `LP`, `SP`, `MP`, `HP`, `DMG`, etc.), finish terms (`foil`, `non-foil`, `normal`, `holo`, `reverse holo`, `etched`), language names/codes, currencies, collector numbers (`#`, spaces), prices, and integer quantities.
- Original CSV values are stored for every row in `inventory_import_rows.raw_row` / `rawValues`; normalized values and overrides are kept in `normalized_row`. History detail shows source values and can download unresolved rows for correction. Unmapped columns are not discarded from `raw_row`.

## Card matching

Matching reuses the existing free catalog system (`searchCatalogByGame`, `scoreCandidate`, `evaluateRecognitionDecision`) and adds an exact Scryfall ID lookup:

1. **Exact provider ID** — `Scryfall ID` for Magic rows looks up `/cards/{id}` on Scryfall. A contradictory game, set, number, rarity, printing, finish, or edition is rejected and sent to review.
2. **Game + Set + Collector Number**
3. **Game + Set + Name + Language**
4. **Game + Name + Printing**
5. **Fuzzy name fallback**

Important constraints:

- `TCGplayer Product ID` is stored at product level and is **not** assumed to prove condition, printing, or SKU. `TCGplayer SKU ID`, `Product ID`, and `Marketplace Listing ID` are stored for audit and duplicate comparison.
- Missing identifiers are not fabricated. Rows without enough identifiers to pass the existing confidence rules remain `NEEDS REVIEW` with up to five candidates.
- Conflicting variants are never auto-approved. Finish conflicts, missing required identifiers, multiple equally plausible printings, and provider failures become `NEEDS REVIEW`.
- Review supports candidate reference images (when the provider returns them), identifying fields, up to five candidates, manual catalog search via `/api/catalog/search` (also capped at five displayed results), field correction, and explicit manual confirmation.

### Classification

- `MATCHED` — exact catalog identity verified with no conflicts.
- `NEEDS REVIEW` — multiple plausible candidates, missing variant detail, conflicting fields, provider unavailable, or SKU/location conflict.
- `UNMATCHED` — no reliable catalog match found.
- `INVALID` — missing required data, bad game/condition/currency/quantity/price/Scryfall UUID.

### Matching accuracy

No live catalog accuracy benchmark was run in this environment. The matching tests verify the priority order, candidate limits, conflict rejection, provider-failure handling, manual confirmation, and wrong-game rejection with representative fixtures and a mocked catalog provider. The underlying ranker is the existing tested DeckLedger recognition ranker. A small live preview check against the free catalog resolved two exact MTG rows and rejected one contradictory fixture; it is a sanity check, not an accuracy benchmark. Treat production accuracy as dependent on catalog coverage and on the user resolving `NEEDS REVIEW` rows.

## Unmatched and unresolved records

- Unmatched, needs-review, and invalid rows are **never written to inventory** automatically.
- They are stored in import history with raw and normalized values, match candidates, reasons, and errors.
- During the wizard review step, users can correct fields, search the catalog, select a candidate, or bulk-edit condition/location before confirming.
- After an import, open **History → Details** and click **Correct** on an invalid, unmatched, needs-review, or failed row. The correction panel edits that row only, shows stored candidates, supports manual catalog search, and calls `PATCH /api/inventory/import/{importId}/rows/{rowId}`.
- Saving a correction re-validates and re-matches that single row. If it now matches, it is applied through the same transactional RPCs and duplicate rules as a full import. If it still needs attention, the row stays unresolved with the new reason. Other rows and the original file are not re-imported.
- `raw_row` is never changed by a correction. Each correction appends an audit entry to `inventory_import_rows.correction_history` (time, user, changed overrides, previous status and values). Applied and rolled-back rows cannot be corrected again, and the apply RPC refuses a row that was already applied.
- History also provides **Download unresolved rows** CSV (original source columns) as a fallback.

## Import preview

Before confirmation the wizard shows:

- Total CSV rows, valid rows, matched cards, unmatched cards, records requiring review, potential duplicates, and invalid records.
- An editable preview table with: Import Status, Card Name, Game, Set, Card Number, Language, Rarity, Finish, Condition, Quantity, Location, Match Confidence.
- Status filters (`All`, `Matched`, `Needs Review`, `Unmatched`, `Invalid`), row selection, bulk condition/location edits, and per-row field/candidate/manual-search correction.
- Location suggestions and duplicate plans based on the selected duplicate strategy and location mapping.
- No inventory writes happen before the user confirms.

## Duplicate prevention

Duplicate comparison uses:

- Deterministic import fingerprint (`csvimp:<sha256>`) over platform, file hash, row index, game, Scryfall ID, card name, set, collector number, language, finish, printing, condition, SKU, and location. A repeated file/row cannot increment stock again, even with `Add as new` selected.
- External product/listing IDs, TCGplayer product/SKU IDs, Scryfall ID, catalog ID, SKU, and exact game+name+set+number identity.
- Variant checks: game, card name, set, collector number, language, finish, printing, condition, SKU, and inventory location. Name alone never creates a duplicate or merge.

Strategies:

1. **Skip existing** — skip exact compatible duplicates and matched potential duplicates.
2. **Merge with compatible existing inventory** — only exact compatible records merge; quantity increments and a movement is recorded. Potential duplicates with any variant/condition/SKU/location mismatch go to review.
3. **Add as new** — adds new inventory, but skips repeated deterministic fingerprints and sends SKU conflicts to review instead of violating uniqueness.

## Inventory location mapping

- Imported location values are preserved and listed with row counts and exact-match suggestions.
- Users can map each value to an existing location, create a missing location (including hierarchical paths such as `Warehouse 1 / Shelf A / Box 9` split on `/`, `>`, or `\`), assign the default location, or leave it unassigned.
- When a default location is selected explicitly, rows with a blank location use it. Otherwise blank locations stay unassigned.
- Creating a location reuses an existing sibling/path only when it matches the same parent/path; it never silently reuses an unrelated location with the same name elsewhere in the hierarchy.
- Unmapped imported locations remain unassigned. No unrelated location is assigned silently.
- A selected default location must exist for the business; otherwise the row fails safely instead of guessing.

## Background execution and safety

- Commits create an `inventory_imports` record, bulk-insert `inventory_import_rows` in chunks, enqueue a `background_jobs` job (`job_type: inventory_csv_import`), then process via Next.js `after()`.
- Rows are validated and normalized up front; valid rows are processed in the background with bounded concurrency (3).
- Each applied row calls the `apply_inventory_import_row` SQL RPC, which atomically inserts/updates the inventory item, inserts an `inventory_movements` row (`csv_import`, reference `inventory_import`), and updates the import row status/snapshots in one transaction.
- Existing inventory values are not overwritten silently. Merges add quantity and only fill null price/cost fields; existing non-null prices are kept.
- Successful, updated, skipped, failed, unmatched, review, and invalid rows are recorded. Partial imports produce `status: "partial"` and a detailed report.
- The results step polls the import detail endpoint for progress and lists failed/blocked rows. `Retry failed rows` requeues only failed/pending rows; already-applied rows are never re-applied.
- Maximum 5,000 rows per import. Preview returns the first 500 rows and reports truncation while validating all rows.

## Import history and rollback

The History view lists: Import Date, Source Platform, Filename, Total, Imported, Updated, Skipped, Failed, User, Status. Details show cards for Total, Matched, Unmatched, Invalid, Imported, Updated, Skipped, Review, and Failed, plus row errors/reasons, applied action, source values, and rollback summary. The Results step shows the same cards.

Rollback runs through the `rollback_inventory_import_row` SQL RPC only for rows currently marked imported/updated, and only when:

- The applied item still exists and quantity/reservations match the imported row.
- The item has no inventory movements outside this import.
- The item has no marketplace listings, repricing logs, order-item references, or pick-list references.

Safe inserted items are removed with their import movement; safe merged increments are reversed with a negative `manual_adjustment` movement referencing `inventory_import_rollback`. Blocked rows stay applied and are reported as `rollback_partial`. Owners/admins only.

## Files added or modified

### Added

- `src/lib/inventory/import/types.ts` — importer types.
- `src/lib/inventory/import/formats.ts` — platform info, detection, column aliases/mapping, normalization.
- `src/lib/inventory/import/matching.ts` — priority matching using existing free catalogs + Scryfall ID.
- `src/lib/inventory/import/duplicates.ts` — fingerprints, duplicate comparison, strategies.
- `src/lib/inventory/import/preview.ts` — server preview, overrides, summaries, location suggestions.
- `src/lib/inventory/import/processor.ts` — background execution, location resolution/creation, row apply, progress.
- `src/lib/inventory/import/rollback.ts` — safe rollback orchestration and summary.
- `src/lib/inventory/import/correction.ts` — single-row correction from import history with audit trail and re-matching.
- `src/app/api/inventory/import/[importId]/rows/[rowId]/route.ts` — `PATCH` endpoint for single-row correction.
- `src/app/api/inventory/import/[importId]/route.ts` — import detail, retry, rollback.
- `supabase/migrations/00030_inventory_imports.sql` — additive columns, import tables, RLS, apply/rollback RPCs.
- `src/lib/__tests__/inventory-import-formats.test.ts`
- `src/lib/__tests__/inventory-import-matching-duplicates.test.ts`
- `src/lib/__tests__/inventory-import-preview-processor.test.ts`
- `docs/UNIVERSAL_INVENTORY_IMPORT.md`

### Modified

- `src/lib/scanning/catalog-adapters.ts` — added `externalId` lookup to Scryfall search and extracted card mapping.
- `src/lib/scanning/types.ts` — added `"import"` provider literal.
- `src/app/api/inventory/import/route.ts` — new preview/commit flow with backward-compatible `increment` strategy alias, platform confirmation guard, history GET, background job enqueue.
- `src/components/inventory/csv-import-dialog.tsx` — 7-step wizard, editable/filterable/bulk preview, candidates/manual search, duplicate/location handling, progress/results, history, rollback/retry, unresolved-row download.
- `src/components/inventory/inventory-workspace.tsx` — button label changed to **Import Inventory**.
- `src/lib/__tests__/helpers/fake-supabase.ts` — added `in` filters and RPC stubbing for tests.

Legacy `src/lib/inventory/csv.ts` helpers were intentionally not modified.

## Tests performed

- `npm run typecheck` — passed.
- `npm run lint` — passed.
- `npm test` — 21 test files, 122 tests passed (including 32 new importer tests).
- `npm run build` — passed (Next.js production build).

New tests cover:

- Representative TCGplayer, ManaBox, BinderPOS exports (documented/sample headers) and representative SortSwift/TCG Automate-style CSVs treated as unverified/manual.
- Generic renamed columns, missing columns, invalid game/quantity/cost/currency, missing prices/languages, alternate printings, foil/non-foil/reverse, different languages and conditions, raw-value preservation, manual mappings.
- Matching priority, exact Scryfall ID, contradictory fields, multiple candidates (max 5), fuzzy fallback, provider failure, manual confirmation, wrong-game rejection.
- Deterministic fingerprints, exact vs potential duplicates, finish/condition/location/SKU mismatches, all three strategies.
- Preview counts, overrides/manual candidate, invalid rows, 1,200-row bounded preview.
- Background processing with fake Supabase + simulated SQL RPCs: merge + insert + hierarchy location creation (including unrelated same-name location not reused), unmatched/review/partial failure handling, repeated-import skip, unassigned location safety.
- Rollback partial safety/blocking and processing/rolled-back guards.
- Single-row post-import correction: status guards, audit trail, duplicate handling, SKU generation, and apply/RPC conflicts.
- Explicit default location applied to blank-location rows.

### Live verification (2026-12-20)

- Migration `00030_inventory_imports.sql` was applied to the Supabase project used by `.env.local`; the new columns and RPCs were confirmed in the live schema.
- The apply and rollback RPCs were exercised through the authenticated REST API with RLS enabled: insert, blocked double-apply, merge increment, rollback of a merge, rollback of an insert, and final `rolled_back` status.
- The SQL migration was also validated in an in-process Postgres (PGlite) for apply, double-apply refusal, merge, rollback, bad-location rejection, later-movement rollback blocking, and the `correction_history` column.
- The 7-step wizard was run in an authenticated browser against a production build with a 3-row test CSV: auto column mapping, live catalog preview (2 matched, 1 unmatched with conflict details), location creation mapping, background commit, and results.
- In History, the unmatched row was corrected from the UI with a manual catalog selection and applied without re-importing the file (total/matched/imported all reached 3). Rollback from History then reverted all 3 rows and removed the inserted items.
- Real platform export files beyond representative fixtures were not tested.

## Remaining limitations

- **Migration per environment**: migration `00030_inventory_imports.sql` is applied to the Supabase project verified above. Apply it to any other target database before deploying the importer.
- **Unverified platforms**: SortSwift and TCG Automate exports with proprietary headers are not auto-identified and must be mapped manually; compatibility is not claimed.
- **Provider ID resolution**: only Scryfall ID resolves directly to a catalog card for free. TCGplayer product/SKU IDs, BinderPOS IDs, and ManaBox IDs are preserved for audit/duplicate detection and do not bypass catalog verification.
- **Matching accuracy** is not benchmarked against live catalog data; verify `NEEDS REVIEW` rows.
- **Unresolved rows after import** can be corrected one row at a time from history. A correction re-runs matching with the row's original import settings; if it becomes a duplicate, it is skipped or sent to review instead of forcing a write. Bulk post-import correction is not provided (use the download fallback).
- **Background jobs** run in-process via `after()`. A serverless timeout can interrupt a large import mid-run; remaining pending rows can be retried from history, but there is no external durable job runner.
- **Rollback** is intentionally conservative and blocks rows with any later movement, listing, order, pick-list, or repricing reference.
- **Preview/execution location nuance**: preview uses the selected location mapping to plan duplicates, but execution is authoritative and may reclassify a duplicate if locations change between preview and commit.
- **CSV parsing** uses the existing `parseCsvText` helper, which trims cell whitespace; source values are preserved as parsed rather than byte-for-byte including surrounding spaces/quoting.
