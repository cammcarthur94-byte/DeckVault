/**
 * One timestamp format for scanning screens and auto-generated session names:
 * "Dec 23, 2026, 6:34 PM".
 */
export function formatScanTimestamp(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

/** Builds a default session name that uses the same timestamp format. */
export function defaultScanSessionName(label: string, date: Date = new Date()): string {
  return `${label} ${formatScanTimestamp(date)}`;
}
