import type { ScanItemRecord } from "@/components/scanning/types";

/** Keeps desktop upload placeholders and finished rows in upload order. */
export function sortScanItemsByBatchOrder(
  items: ScanItemRecord[]
): ScanItemRecord[] {
  return [...items].sort((a, b) => {
    const aBatch = typeof a.batch_index === "number" ? a.batch_index : null;
    const bBatch = typeof b.batch_index === "number" ? b.batch_index : null;
    if (aBatch !== null && bBatch !== null && aBatch !== bBatch) {
      return aBatch - bBatch;
    }
    if (aBatch !== null && bBatch === null) return -1;
    if (aBatch === null && bBatch !== null) return 1;
    return (a.created_at ?? "").localeCompare(b.created_at ?? "");
  });
}

/**
 * Merges server rows into local rows without dropping pending/failed local
 * uploads. A local row is removed only when the server has a row for the same
 * batch_index (desktop) or the exact same id.
 */
export function mergeScanItemsWithLocal(
  serverItems: ScanItemRecord[],
  previousItems: ScanItemRecord[],
  sessionId: string
): ScanItemRecord[] {
  const merged = new Map<string, ScanItemRecord>();
  for (const item of serverItems) merged.set(item.id, item);
  const serverBatchKeys = new Set(
    serverItems
      .filter((item) => typeof item.batch_index === "number")
      .map((item) => `${item.source_type}:${item.batch_index}`)
  );
  for (const prev of previousItems) {
    if (prev.session_id !== sessionId) continue;
    const isLocal =
      prev.id.startsWith("pending-") || prev.id.startsWith("local-");
    if (!isLocal || merged.has(prev.id)) continue;
    if (
      typeof prev.batch_index === "number" &&
      serverBatchKeys.has(`${prev.source_type}:${prev.batch_index}`)
    ) {
      continue;
    }
    merged.set(prev.id, prev);
  }
  return sortScanItemsByBatchOrder(Array.from(merged.values()));
}
