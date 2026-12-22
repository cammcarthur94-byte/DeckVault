export interface RawScanSessionRow {
  id: string;
  name: string;
  status: string | null;
  total_items: number | null;
  processed_items: number | null;
  needs_review_items: number | null;
  created_at: string;
  updated_at?: string | null;
}

export interface RawScanItemRow {
  id: string;
  session_id: string;
  status: string | null;
  confidence_score: number | string | null;
  market_price_snapshot: number | string | null;
  created_at: string;
  matched_card?:
    | { card_name?: string | null; set_name?: string | null; rarity?: string | null }
    | Array<{ card_name?: string | null; set_name?: string | null; rarity?: string | null }>
    | null;
}

export interface ScanHistoryItem {
  id: string;
  status: string;
  cardName: string | null;
  setName: string | null;
  rarity: string | null;
  confidencePercent: number | null;
  marketValue: number | null;
  createdAt: string;
}

export interface ScanHistorySession {
  id: string;
  name: string;
  status: string;
  totalItems: number;
  processedItems: number;
  createdAt: string;
  updatedAt: string | null;
  recognizedCount: number;
  addedToInventoryCount: number;
  needsReviewCount: number;
  failedCount: number;
  inProgressCount: number;
  recognitionRate: number | null;
  totalMarketValue: number | null;
  missingPriceCount: number;
  items: ScanHistoryItem[];
}

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function unwrapCard(row: RawScanItemRow) {
  const raw = row.matched_card;
  if (Array.isArray(raw)) return raw[0] ?? null;
  return raw ?? null;
}

export function buildScanHistorySessions(
  sessions: RawScanSessionRow[],
  items: RawScanItemRow[],
  maxItemsPerSession = 60
): ScanHistorySession[] {
  const bySession = new Map<string, RawScanItemRow[]>();
  for (const item of items) {
    const list = bySession.get(item.session_id) ?? [];
    list.push(item);
    bySession.set(item.session_id, list);
  }

  return sessions.map((session) => {
    const rows = bySession.get(session.id) ?? [];
    let matched = 0;
    let added = 0;
    let needsReview = 0;
    let failed = 0;
    let inProgress = 0;
    let totalValue = 0;
    let pricedCount = 0;
    let missingPrice = 0;

    const mappedItems: ScanHistoryItem[] = rows.map((row) => {
      const status = String(row.status ?? "queued");
      if (status === "matched") matched += 1;
      else if (status === "added_to_inventory") added += 1;
      else if (status === "needs_review") needsReview += 1;
      else if (status === "failed") failed += 1;
      else if (status === "queued" || status === "processing") inProgress += 1;

      const price = toNumberOrNull(row.market_price_snapshot);
      if (price !== null) {
        totalValue += price;
        pricedCount += 1;
      } else {
        missingPrice += 1;
      }
      const conf = toNumberOrNull(row.confidence_score);
      const card = unwrapCard(row);
      return {
        id: row.id,
        status,
        cardName: card?.card_name ?? null,
        setName: card?.set_name ?? null,
        rarity: card?.rarity ?? null,
        confidencePercent: conf !== null ? Math.round(conf * 100) : null,
        marketValue: price,
        createdAt: row.created_at,
      };
    });

    const recognized = matched + added;
    const itemCount = rows.length;
    const totalItems = Math.max(Number(session.total_items ?? 0), itemCount);
    const recognitionRate =
      itemCount > 0 ? Math.round((recognized / itemCount) * 100) : null;

    return {
      id: session.id,
      name: session.name || "Untitled scan session",
      status: String(session.status ?? "active"),
      totalItems,
      processedItems: Math.max(
        Number(session.processed_items ?? 0),
        itemCount - inProgress
      ),
      createdAt: session.created_at,
      updatedAt: session.updated_at ?? null,
      recognizedCount: recognized,
      addedToInventoryCount: added,
      needsReviewCount: needsReview,
      failedCount: failed,
      inProgressCount: inProgress,
      recognitionRate,
      totalMarketValue: pricedCount > 0 ? totalValue : null,
      missingPriceCount: missingPrice,
      items: mappedItems
        .sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        )
        .slice(0, maxItemsPerSession),
    };
  });
}

export function summarizeScanHistory(sessions: ScanHistorySession[]): {
  sessionCount: number;
  totalScans: number;
  recognized: number;
  needsReview: number;
  failed: number;
} {
  let totalScans = 0;
  let recognized = 0;
  let needsReview = 0;
  let failed = 0;
  for (const s of sessions) {
    totalScans += s.totalItems;
    recognized += s.recognizedCount;
    needsReview += s.needsReviewCount;
    failed += s.failedCount;
  }
  return {
    sessionCount: sessions.length,
    totalScans,
    recognized,
    needsReview,
    failed,
  };
}
