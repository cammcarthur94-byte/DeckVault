export interface RawScanIssueCard {
  card_name?: string | null;
  set_name?: string | null;
  rarity?: string | null;
  card_number?: string | null;
}

export interface RawScanIssueItem {
  id: string;
  session_id: string;
  status: string | null;
  review_reason?: string | null;
  error_message?: string | null;
  diagnostic_reason?: string | null;
  confidence_score?: number | string | null;
  created_at: string;
  vision_raw?: unknown;
  matched_card?: RawScanIssueCard | RawScanIssueCard[] | null;
}

export interface RawScanIssueSession {
  id: string;
  name: string | null;
}

export interface ScanIssueRow {
  id: string;
  sessionId: string;
  sessionName: string;
  status: "needs_review" | "failed";
  statusLabel: string;
  issueReason: string;
  cardName: string;
  setName: string | null;
  setNumber: string | null;
  rarity: string | null;
  confidencePercent: number | null;
  createdAt: string;
}

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function unwrapCard(row: RawScanIssueItem): RawScanIssueCard | null {
  const raw = row.matched_card;
  if (Array.isArray(raw)) return raw[0] ?? null;
  return raw ?? null;
}

function readVisionRaw(row: RawScanIssueItem): Record<string, unknown> | null {
  return row.vision_raw && typeof row.vision_raw === "object"
    ? (row.vision_raw as Record<string, unknown>)
    : null;
}

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function buildScanIssueRows(
  items: RawScanIssueItem[],
  sessions: RawScanIssueSession[]
): ScanIssueRow[] {
  const sessionNameById = new Map<string, string>();
  for (const session of sessions) {
    sessionNameById.set(session.id, session.name?.trim() || "Untitled scan session");
  }

  const rows: ScanIssueRow[] = [];
  for (const item of items) {
    const status = item.status === "failed" ? "failed" : "needs_review";
    const card = unwrapCard(item);
    const vision = readVisionRaw(item);
    const visionOverrides =
      vision?.manualOverrides && typeof vision.manualOverrides === "object"
        ? (vision.manualOverrides as Record<string, unknown>)
        : null;

    const cardName =
      cleanText(card?.card_name) ||
      cleanText(visionOverrides?.cardName) ||
      cleanText(vision?.cardName) ||
      "Unidentified card";

    const issueReason =
      cleanText(item.review_reason) ||
      cleanText(item.error_message) ||
      cleanText(item.diagnostic_reason) ||
      cleanText(vision?.diagnosticReason) ||
      (status === "failed" ? "Scan failed" : "Identification needs review");

    const confidence = toNumberOrNull(item.confidence_score);
    const confidencePercent =
      confidence === null
        ? null
        : confidence <= 1
          ? Math.round(confidence * 100)
          : Math.round(confidence);

    rows.push({
      id: item.id,
      sessionId: item.session_id,
      sessionName:
        sessionNameById.get(item.session_id) ?? "Unknown scan session",
      status,
      statusLabel: status === "failed" ? "Failed" : "Needs review",
      issueReason,
      cardName,
      setName: cleanText(card?.set_name) || cleanText(visionOverrides?.setName),
      setNumber: cleanText(card?.card_number),
      rarity: cleanText(card?.rarity) || cleanText(visionOverrides?.rarity),
      confidencePercent,
      createdAt: item.created_at,
    });
  }

  return rows.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}
