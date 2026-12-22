import type { InventoryLocationOption } from "@/components/scanning/types";

export interface SmartLocationSuggestion {
  basisName: string;
  suggestedName: string;
  suggestedType: string;
  existingLocation: InventoryLocationOption | null;
}

const STORAGE_KEY = "deckledger:last_scan_location_name";

/**
 * Increments the trailing numeric token in a location label while preserving
 * zero-padding and separators:
 * - "Box A 01" -> "Box A 02"
 * - "Box A-09" -> "Box A-10"
 * - "Shelf 1 Row 2" -> "Shelf 1 Row 3"
 * - "Vault B1" -> "Vault B2"
 * - "Main Binder" -> "Main Binder 02"
 */
export function incrementLocationName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "Box A 01";

  const match = trimmed.match(/^(.*?)(\d+)(\s*)$/);
  if (match) {
    const prefix = match[1];
    const digits = match[2];
    const nextNum = Number.parseInt(digits, 10) + 1;
    const padded = String(nextNum).padStart(digits.length, "0");
    return `${prefix}${padded}`;
  }

  return `${trimmed} 02`;
}

function inferLocationTypeFromName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("binder")) return "binder";
  if (lower.includes("shelf")) return "shelf";
  if (lower.includes("row")) return "row";
  if (lower.includes("warehouse") || lower.includes("vault")) return "warehouse";
  if (lower.includes("box") || lower.includes("bin")) return "box";
  return "box";
}

export function getRememberedLastLocationName(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const val = window.localStorage.getItem(STORAGE_KEY)?.trim();
    return val || null;
  } catch {
    return null;
  }
}

export function rememberLastLocationName(name: string): void {
  if (typeof window === "undefined") return;
  try {
    const trimmed = name.trim();
    if (trimmed) {
      window.localStorage.setItem(STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

/**
 * Suggests the next sequential storage location based on the last location used
 * (or the most recently created location when no prior session history exists).
 */
export function computeSmartLocationSuggestion(
  locations: InventoryLocationOption[],
  lastUsedLocationName?: string | null
): SmartLocationSuggestion | null {
  const basis =
    lastUsedLocationName?.trim() ||
    locations[locations.length - 1]?.name?.trim() ||
    null;

  if (!basis) return null;

  const suggestedName = incrementLocationName(basis);
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const targetNorm = norm(suggestedName);

  const existingLocation =
    locations.find(
      (loc) => norm(loc.name) === targetNorm || norm(loc.path) === targetNorm
    ) ?? null;

  return {
    basisName: basis,
    suggestedName,
    suggestedType: inferLocationTypeFromName(suggestedName),
    existingLocation,
  };
}
