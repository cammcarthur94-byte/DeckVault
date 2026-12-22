import type { SupabaseClient } from "@supabase/supabase-js";

export interface ReconcilableListingRow {
  id: string;
  connection_id: string;
  inventory_item_id: string;
  external_listing_id: string | null;
  external_product_id?: string | null;
  external_variant_id?: string | null;
  external_offer_id?: string | null;
  status: string | null;
  last_synced_at?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface DuplicateDbReconciliationGroup {
  connectionId: string;
  externalListingId: string;
  keepListingId: string;
  archiveListingIds: string[];
  inventoryItemIds: string[];
}

export interface DuplicateReconciliationPlan {
  /**
   * Case A: Multiple DB records referencing the exact same external listing ID
   * on the same connection. Safe to reconcile in DB without deleting live listings.
   */
  dbPointerDuplicates: DuplicateDbReconciliationGroup[];
  /**
   * Case A2: Multiple unlinked draft/error placeholders for the same inventory
   * item + account (no external listing/product/offer ID exists). Safe to
   * archive extras because no live marketplace listing is attached.
   */
  unlinkedPlaceholderDuplicates: Array<{
    connectionId: string;
    inventoryItemId: string;
    keepListingId: string;
    archiveListingIds: string[];
  }>;
  /**
   * Case B: Multiple active listings on the same connection for the same inventory
   * item with DIFFERENT external listing IDs. Requires manual review; never auto-deleted.
   */
  distinctExternalDuplicates: Array<{
    connectionId: string;
    inventoryItemId: string;
    listingIds: string[];
    externalListingIds: string[];
  }>;
}

function listingCompletenessScore(row: ReconcilableListingRow): number {
  let score = 0;
  const status = (row.status || "").toLowerCase();
  if (status === "active") score += 100;
  else if (status === "draft") score += 40;
  else if (status === "error") score += 20;

  if (row.external_product_id) score += 25;
  if (row.external_variant_id) score += 25;
  const meta = row.metadata ?? {};
  if (typeof meta.shopifyInventoryItemId === "string" && meta.shopifyInventoryItemId) {
    score += 40;
  }
  if (typeof meta.shopifyLocationId === "string" && meta.shopifyLocationId) {
    score += 10;
  }
  if (row.last_synced_at) score += 5;
  return score;
}

function primaryExternalPointer(row: ReconcilableListingRow): string {
  return (
    (row.external_listing_id || "").trim() ||
    (row.external_product_id || "").trim() ||
    (row.external_offer_id || "").trim() ||
    ""
  );
}

function externalPointers(row: ReconcilableListingRow): string[] {
  return Array.from(
    new Set(
      [
        row.external_listing_id,
        row.external_product_id,
        row.external_offer_id,
      ]
        .map((value) => (typeof value === "string" ? value.trim() : ""))
        .filter(Boolean)
    )
  );
}

function sortCanonicalFirst(
  rows: readonly ReconcilableListingRow[]
): ReconcilableListingRow[] {
  return [...rows].sort((a, b) => {
    const scoreDiff =
      listingCompletenessScore(b) - listingCompletenessScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    const ta = a.last_synced_at ? Date.parse(a.last_synced_at) : 0;
    const tb = b.last_synced_at ? Date.parse(b.last_synced_at) : 0;
    if (tb !== ta) return tb - ta;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Pure planner that separates duplicate DB pointers to one external listing
 * (safe DB-only reconciliation) from distinct active external listings on the
 * same marketplace account (manual review required). Cross-account listings
 * on different connection IDs are never flagged.
 *
 * Rows are grouped when they share ANY external pointer (listing, product,
 * or offer ID) on the same connection. This catches a stub row that only has
 * external_listing_id next to a canonical row that also has external_product_id.
 */
export function planDuplicateListingReconciliation(
  listings: readonly ReconcilableListingRow[]
): DuplicateReconciliationPlan {
  const open = listings.filter(
    (l) => (l.status || "").toLowerCase() !== "ended"
  );

  // Union-find over rows sharing any external pointer on the same connection.
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) && parent.get(root) !== root) {
      root = parent.get(root)!;
    }
    let cur = id;
    while (parent.get(cur) && parent.get(cur) !== root) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  for (const row of open) parent.set(row.id, row.id);

  const pointerOwners = new Map<string, string>();
  for (const row of open) {
    for (const pointer of externalPointers(row)) {
      const key = `${row.connection_id}::${pointer}`;
      const owner = pointerOwners.get(key);
      if (owner) union(owner, row.id);
      else pointerOwners.set(key, row.id);
    }
  }

  const components = new Map<string, ReconcilableListingRow[]>();
  for (const row of open) {
    const root = find(row.id);
    const list = components.get(root) ?? [];
    list.push(row);
    components.set(root, list);
  }

  const dbPointerDuplicates: DuplicateDbReconciliationGroup[] = [];
  const archivedIds = new Set<string>();

  for (const [, group] of components) {
    if (group.length < 2) continue;
    // Never merge across accounts.
    const connectionIds = new Set(group.map((g) => g.connection_id));
    if (connectionIds.size !== 1) continue;

    const sorted = sortCanonicalFirst(group);
    const canonical = sorted[0];
    const extras = sorted.slice(1);
    for (const extra of extras) archivedIds.add(extra.id);
    dbPointerDuplicates.push({
      connectionId: canonical.connection_id,
      externalListingId: primaryExternalPointer(canonical),
      keepListingId: canonical.id,
      archiveListingIds: extras.map((e) => e.id),
      inventoryItemIds: Array.from(
        new Set(group.map((g) => g.inventory_item_id))
      ),
    });
  }

  // Case B: Remaining active rows with same (connection_id, inventory_item_id)
  // pointing to distinct external listings
  const byItemConn = new Map<string, ReconcilableListingRow[]>();
  for (const row of open) {
    if (archivedIds.has(row.id)) continue;
    if ((row.status || "").toLowerCase() !== "active") continue;
    const key = `${row.connection_id}::${row.inventory_item_id}`;
    const list = byItemConn.get(key) ?? [];
    list.push(row);
    byItemConn.set(key, list);
  }

  const distinctExternalDuplicates: DuplicateReconciliationPlan["distinctExternalDuplicates"] =
    [];
  for (const [, group] of byItemConn) {
    if (group.length < 2) continue;
    distinctExternalDuplicates.push({
      connectionId: group[0].connection_id,
      inventoryItemId: group[0].inventory_item_id,
      listingIds: group.map((g) => g.id),
      externalListingIds: group
        .map((g) => primaryExternalPointer(g))
        .filter(Boolean),
    });
  }

  // Case A2: Unlinked open placeholders for the same item + account.
  const unlinkedByItemConn = new Map<string, ReconcilableListingRow[]>();
  for (const row of open) {
    if (archivedIds.has(row.id)) continue;
    if (externalPointers(row).length > 0) continue;
    const key = `${row.connection_id}::${row.inventory_item_id}`;
    const list = unlinkedByItemConn.get(key) ?? [];
    list.push(row);
    unlinkedByItemConn.set(key, list);
  }
  const unlinkedPlaceholderDuplicates: DuplicateReconciliationPlan["unlinkedPlaceholderDuplicates"] =
    [];
  for (const [, group] of unlinkedByItemConn) {
    if (group.length < 2) continue;
    const sorted = sortCanonicalFirst(group);
    const keep = sorted[0];
    const extras = sorted.slice(1);
    for (const extra of extras) archivedIds.add(extra.id);
    unlinkedPlaceholderDuplicates.push({
      connectionId: keep.connection_id,
      inventoryItemId: keep.inventory_item_id,
      keepListingId: keep.id,
      archiveListingIds: extras.map((e) => e.id),
    });
  }

  return {
    dbPointerDuplicates,
    unlinkedPlaceholderDuplicates,
    distinctExternalDuplicates,
  };
}

/**
 * Safely reconciles duplicate DB records pointing to the same external listing
 * on one connection WITHOUT deleting or modifying any live marketplace listing.
 * Redundant rows are archived (status=ended) so orders, audit history and scan
 * history stay intact. Rows with distinct external listing IDs are never merged.
 */
export async function reconcileDuplicateDatabaseListings(
  supabase: SupabaseClient,
  businessId: string,
  connectionId?: string
): Promise<{
  ok: boolean;
  reconciledGroups: number;
  archivedRows: number;
  manualReviewCount: number;
  groups?: Array<{
    connectionId: string;
    keepListingId: string;
    archiveListingIds: string[];
    externalListingId: string;
  }>;
  error?: string;
}> {
  let query = supabase
    .from("marketplace_listings")
    .select(
      "id, connection_id, inventory_item_id, external_listing_id, external_product_id, external_variant_id, external_offer_id, status, last_synced_at, metadata"
    )
    .eq("business_id", businessId)
    .neq("status", "ended");

  if (connectionId) {
    query = query.eq("connection_id", connectionId);
  }

  const { data: rows, error } = await query;
  if (error) {
    return {
      ok: false,
      reconciledGroups: 0,
      archivedRows: 0,
      manualReviewCount: 0,
      error: error.message,
    };
  }

  const plan = planDuplicateListingReconciliation(
    (rows ?? []) as ReconcilableListingRow[]
  );
  const nowIso = new Date().toISOString();
  let archivedRows = 0;

  const archiveExtras = async (
    keepListingId: string,
    extraIds: string[],
    reconciliationNote: string
  ) => {
    for (const extraId of extraIds) {
      const existingRow = (rows ?? []).find((r) => r.id === extraId);
      const prevMeta =
        existingRow &&
        existingRow.metadata &&
        typeof existingRow.metadata === "object"
          ? (existingRow.metadata as Record<string, unknown>)
          : {};
      const { error: updErr } = await supabase
        .from("marketplace_listings")
        .update({
          status: "ended",
          last_error: null,
          metadata: {
            ...prevMeta,
            reconciledDuplicateOf: keepListingId,
            reconciledAt: nowIso,
            reconciliationNote,
          },
        })
        .eq("id", extraId)
        .eq("business_id", businessId);
      if (!updErr) {
        archivedRows += 1;

        // Close stale conflicts attached to the archived duplicate row; the
        // canonical row carries the verified mapping going forward.
        try {
          await supabase
            .from("inventory_conflicts")
            .update({
              status: "resolved",
              resolved_at: nowIso,
              details: {
                resolution: `Duplicate local record archived into canonical listing ${keepListingId}.`,
                reconciledIntoListingId: keepListingId,
              },
            })
            .eq("business_id", businessId)
            .eq("listing_id", extraId)
            .eq("status", "open");
        } catch {
          // Non-fatal.
        }
      }
    }

    try {
      await supabase
        .from("inventory_conflicts")
        .update({
          status: "resolved",
          resolved_at: nowIso,
          details: {
            resolution: `Reconciled ${extraIds.length} duplicate DB record(s) into canonical listing ${keepListingId}.`,
          },
        })
        .eq("business_id", businessId)
        .in("listing_id", [keepListingId, ...extraIds])
        .eq("status", "open")
        .eq("conflict_type", "duplicate_listing");
    } catch {
      // Non-fatal.
    }
  };

  for (const group of plan.dbPointerDuplicates) {
    await archiveExtras(
      group.keepListingId,
      group.archiveListingIds,
      "Unlinked redundant local DB row pointing to the same external listing; live marketplace listing preserved."
    );
  }

  for (const group of plan.unlinkedPlaceholderDuplicates) {
    await archiveExtras(
      group.keepListingId,
      group.archiveListingIds,
      "Unlinked redundant local placeholder with no external marketplace listing; canonical local placeholder preserved."
    );
  }

  return {
    ok: true,
    reconciledGroups:
      plan.dbPointerDuplicates.length +
      plan.unlinkedPlaceholderDuplicates.length,
    archivedRows,
    manualReviewCount: plan.distinctExternalDuplicates.length,
    groups: plan.dbPointerDuplicates.map((g) => ({
      connectionId: g.connectionId,
      keepListingId: g.keepListingId,
      archiveListingIds: g.archiveListingIds,
      externalListingId: g.externalListingId,
    })),
  };
}
