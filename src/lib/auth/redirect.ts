/**
 * Returns a safe same-origin path for post-login redirects.
 * Rejects protocol-relative URLs, absolute URLs, and backslash variants.
 */
export function getSafeNextPath(
  next: string | null | undefined,
  fallback = "/dashboard"
): string {
  if (!next) return fallback;
  const trimmed = next.trim();
  if (!trimmed.startsWith("/")) return fallback;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return fallback;
  if (/[\r\n\t]/.test(trimmed)) return fallback;
  return trimmed;
}
