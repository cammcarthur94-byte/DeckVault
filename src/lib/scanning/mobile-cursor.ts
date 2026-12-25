export interface MobileCursor {
  updatedAt: string;
  id: string;
}

export function encodeMobileCursor(cursor: MobileCursor): string {
  return `${cursor.updatedAt}|${cursor.id}`;
}

export function parseMobileCursor(value: string | null | undefined): MobileCursor | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  const separator = raw.indexOf("|");
  if (separator <= 0 || separator === raw.length - 1) return null;
  const updatedAt = raw.slice(0, separator);
  const id = raw.slice(separator + 1);
  if (!Number.isFinite(Date.parse(updatedAt))) return null;
  if (!/^[0-9a-f-]{8,64}$/i.test(id)) return null;
  return { updatedAt, id };
}

export function compareMobileCursor(
  a: { updatedAt: string; id: string },
  b: { updatedAt: string; id: string }
): number {
  if (a.updatedAt !== b.updatedAt) {
    return a.updatedAt < b.updatedAt ? -1 : 1;
  }
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

export interface MobileSyncItem {
  id: string;
  status: string;
  cardName: string | null;
  setName: string | null;
  cardNumber: string | null;
  rarity: string | null;
  finish: string | null;
  confidenceScore: number | null;
  verificationTier: string | null;
  reviewReason: string | null;
  createdAt: string;
  updatedAt: string;
  frontImageUrl?: string | null;
  inventoryItemId?: string | null;
  variantKey?: string | null;
}

export interface MobileSyncPage {
  items: MobileSyncItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface RunCursorSyncResult {
  cursor: string | null;
  processed: number;
  stopped: boolean;
}

/**
 * Pulls all matched, unsaved scan items page by page and runs the supplied
 * save callback in order. The cursor only advances after an item is handled,
 * so a failed or paused item is retried instead of being skipped.
 */
export async function runCursorSync(params: {
  token: string;
  cursor: string | null;
  processItem: (
    item: MobileSyncItem
  ) => Promise<"done" | "stop"> | "done" | "stop";
  fetchImpl?: typeof fetch;
  maxPages?: number;
}): Promise<RunCursorSyncResult> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const maxPages = params.maxPages ?? 20;
  let cursor = params.cursor;
  let processed = 0;

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const query = cursor ? `?after=${encodeURIComponent(cursor)}` : "";
    const res = await fetchImpl(
      `/api/scanning/mobile/${params.token}/sync${query}`,
      { method: "GET" }
    );
    if (!res.ok) {
      throw new Error(`Cursor sync failed with HTTP ${res.status}`);
    }
    const json = (await res.json()) as Partial<MobileSyncPage>;
    const items = Array.isArray(json.items) ? json.items : [];
    let pageCursor = cursor;

    for (const item of items) {
      const outcome = await params.processItem(item);
      if (outcome === "stop") {
        return { cursor: pageCursor, processed, stopped: true };
      }
      pageCursor = encodeMobileCursor({
        updatedAt: item.updatedAt,
        id: item.id,
      });
      processed += 1;
    }

    if (items.length === 0) {
      return { cursor: pageCursor, processed, stopped: false };
    }

    const nextCursor =
      typeof json.nextCursor === "string" && json.nextCursor.length > 0
        ? json.nextCursor
        : pageCursor;
    if (json.hasMore === true) {
      if (!nextCursor || nextCursor === cursor) {
        return { cursor: pageCursor, processed, stopped: false };
      }
      cursor = nextCursor;
      continue;
    }
    return { cursor: nextCursor, processed, stopped: false };
  }

  return { cursor, processed, stopped: false };
}
