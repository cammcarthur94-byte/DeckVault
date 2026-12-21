export const SCAN_SESSION_IDLE_TTL_MS = 12 * 60 * 60 * 1000;
export const STALE_PROCESSING_MS = 2 * 60 * 1000;
export const MAX_SCAN_UPLOAD_BYTES = 15 * 1024 * 1024;
export const ALLOWED_SCAN_UPLOAD_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

export function scanUploadFileExtension(mime: string): string {
  switch (mime) {
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/heic":
      return "heic";
    case "image/heif":
      return "heif";
    default:
      return "jpg";
  }
}

export interface SessionLifecycleFields {
  status: string;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface SessionBlock {
  status: number;
  message: string;
}

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function getSessionExpiry(
  session: SessionLifecycleFields,
  now = Date.now()
): { expired: boolean; expiresAt: string | null } {
  const created = parseTime(session.created_at);
  const lastActivity = parseTime(session.updated_at) ?? created;
  if (lastActivity === null) {
    return { expired: false, expiresAt: null };
  }

  const expiresAtMs = lastActivity + SCAN_SESSION_IDLE_TTL_MS;
  return {
    expired: now >= expiresAtMs,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

export function getSessionReadBlock(
  session: SessionLifecycleFields,
  now = Date.now()
): SessionBlock | null {
  if (session.status === "completed" || session.status === "canceled") {
    return {
      status: 410,
      message: `Scanning session is ${session.status}. Create a new session to scan more cards.`,
    };
  }
  if (getSessionExpiry(session, now).expired) {
    return {
      status: 410,
      message:
        "Scanning session has expired after inactivity. Create a new session on desktop.",
    };
  }
  return null;
}

export function getSessionUploadBlock(
  session: SessionLifecycleFields,
  now = Date.now()
): SessionBlock | null {
  const readBlock = getSessionReadBlock(session, now);
  if (readBlock) return readBlock;
  if (session.status === "paused") {
    return {
      status: 409,
      message: "Scanning session is paused. Resume it on desktop before uploading.",
    };
  }
  return null;
}

export function isStaleProcessing(
  item: { status: string; created_at?: string | null },
  now = Date.now()
): boolean {
  if (item.status !== "processing" && item.status !== "queued") return false;
  const created = parseTime(item.created_at);
  if (created === null) return false;
  return now - created >= STALE_PROCESSING_MS;
}

export function shouldReprocessUpload(
  item: { status: string; created_at?: string | null } | null | undefined,
  now = Date.now()
): boolean {
  return Boolean(item && (item.status === "failed" || isStaleProcessing(item, now)));
}
