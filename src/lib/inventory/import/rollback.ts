import type { SupabaseClient } from "@supabase/supabase-js";

export interface RollbackRowResult {
  rowId: string;
  rowIndex: number;
  cardName: string | null;
  ok: boolean;
  reason: string | null;
}

export interface RollbackResult {
  importId: string;
  status: "rolled_back" | "rollback_partial" | "blocked";
  reverted: number;
  blocked: number;
  details: RollbackRowResult[];
  message: string;
}

export async function rollbackInventoryImport(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    importId: string;
    userId: string | null;
  }
): Promise<RollbackResult> {
  const { businessId, importId, userId } = params;
  const { data: importRow, error: importError } = await supabase
    .from("inventory_imports")
    .select("id, status")
    .eq("id", importId)
    .eq("business_id", businessId)
    .single();
  if (importError || !importRow) {
    throw new Error(importError?.message || "Import record not found");
  }
  const status = (importRow as { status: string }).status;
  if (status === "rolled_back") {
    throw new Error("This import has already been rolled back.");
  }
  if (status === "queued" || status === "processing") {
    throw new Error("This import cannot be rolled back while it is not finished.");
  }

  const { data: appliedRows, error: rowsError } = await supabase
    .from("inventory_import_rows")
    .select("id, row_index, applied_item_id, status, normalized_row")
    .eq("import_id", importId)
    .eq("business_id", businessId)
    .in("status", ["imported", "updated"])
    .order("row_index", { ascending: true });
  if (rowsError) throw new Error(rowsError.message);

  const rows = (appliedRows ?? []) as Array<{
    id: string;
    row_index: number;
    applied_item_id: string | null;
    status: string;
    normalized_row: { cardName?: string | null } | null;
  }>;

  const details: RollbackRowResult[] = [];
  let reverted = 0;
  let blocked = 0;

  for (const row of rows) {
    const { data, error } = await supabase.rpc("rollback_inventory_import_row", {
      p_business_id: businessId,
      p_import_id: importId,
      p_row_id: row.id,
      p_user_id: userId,
    });
    if (error) {
      blocked += 1;
      details.push({
        rowId: row.id,
        rowIndex: row.row_index,
        cardName: row.normalized_row?.cardName ?? null,
        ok: false,
        reason: error.message,
      });
      continue;
    }
    const result = (data ?? {}) as { ok?: boolean; reason?: string };
    if (result.ok) {
      reverted += 1;
      details.push({
        rowId: row.id,
        rowIndex: row.row_index,
        cardName: row.normalized_row?.cardName ?? null,
        ok: true,
        reason: null,
      });
    } else {
      blocked += 1;
      details.push({
        rowId: row.id,
        rowIndex: row.row_index,
        cardName: row.normalized_row?.cardName ?? null,
        ok: false,
        reason: result.reason || "Blocked by rollback safety check",
      });
    }
  }

  const finalStatus: RollbackResult["status"] =
    blocked > 0 ? "rollback_partial" : "rolled_back";
  const message =
    blocked > 0
      ? `Rolled back ${reverted} row(s). ${blocked} row(s) were kept because later inventory activity or references exist.`
      : `Rolled back ${reverted} row(s).`;

  const { data: remainingRows } = await supabase
    .from("inventory_import_rows")
    .select("status")
    .eq("import_id", importId)
    .eq("business_id", businessId);
  const remaining = (remainingRows ?? []) as Array<{ status: string }>;
  const importedRemaining = remaining.filter((row) => row.status === "imported").length;
  const updatedRemaining = remaining.filter((row) => row.status === "updated").length;

  await supabase
    .from("inventory_imports")
    .update({
      status: finalStatus,
      imported_rows: importedRemaining,
      updated_rows: updatedRemaining,
      rolled_back_at: new Date().toISOString(),
      rollback_summary: {
        reverted,
        blocked,
        details,
        performed_by: userId,
        at: new Date().toISOString(),
      },
    })
    .eq("id", importId)
    .eq("business_id", businessId);

  return {
    importId,
    status: finalStatus,
    reverted,
    blocked,
    details,
    message,
  };
}
