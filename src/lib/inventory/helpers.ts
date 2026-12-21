export type LocationType =
  | "warehouse"
  | "shelf"
  | "box"
  | "row"
  | "position"
  | "binder"
  | "custom";

export interface InventoryLocationRecord {
  id: string;
  business_id: string;
  parent_id: string | null;
  name: string;
  code: string;
  location_type: LocationType;
  path: string;
  is_auto_generated: boolean;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
  item_count?: number;
  total_quantity?: number;
}

export function buildLocationPath(
  parentPath: string | null | undefined,
  name: string
): string {
  const cleanName = name.trim();
  if (!parentPath || !parentPath.trim()) return cleanName;
  return `${parentPath.trim()} / ${cleanName}`;
}

export function normalizeLocationCode(
  parentCode: string | null | undefined,
  codePart: string
): string {
  const cleanPart = codePart
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, "-");
  if (!parentCode || !parentCode.trim()) return cleanPart || "LOC";
  return `${parentCode.trim().toUpperCase()}-${cleanPart}`;
}

export function generateAutoLocationSpecs(params: {
  prefix: string;
  startNumber: number;
  count: number;
  padWidth: number;
  locationType: LocationType;
  parentCode?: string | null;
  parentPath?: string | null;
}): Array<{ name: string; code: string; path: string; location_type: LocationType }> {
  const safeCount = Math.min(Math.max(1, params.count), 100);
  const safePad = Math.min(Math.max(1, params.padWidth), 5);
  const cleanPrefix = params.prefix.trim() || "Box";
  const codePrefix = cleanPrefix
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 6);

  const specs: Array<{
    name: string;
    code: string;
    path: string;
    location_type: LocationType;
  }> = [];

  for (let i = 0; i < safeCount; i += 1) {
    const num = String(params.startNumber + i).padStart(safePad, "0");
    const name = `${cleanPrefix} ${num}`;
    const code = normalizeLocationCode(params.parentCode, `${codePrefix}${num}`);
    const path = buildLocationPath(params.parentPath, name);
    specs.push({ name, code, path, location_type: params.locationType });
  }

  return specs;
}

export function canArchiveLocation(stats: {
  occupiedQuantity: number;
  activeChildCount: number;
}): { allowed: boolean; reason?: string } {
  if (stats.occupiedQuantity > 0) {
    return {
      allowed: false,
      reason: `Cannot archive location while it holds ${stats.occupiedQuantity} unit(s) of inventory. Move or resolve all stock first.`,
    };
  }
  if (stats.activeChildCount > 0) {
    return {
      allowed: false,
      reason: `Cannot archive location while it has ${stats.activeChildCount} active sub-location(s). Archive or move child locations first.`,
    };
  }
  return { allowed: true };
}

export function generateUniqueSku(
  prefix: string,
  gameSlug: string,
  randomHex: string
): string {
  const cleanPrefix = (prefix || "DL")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
  const gameCode = (gameSlug || "TCG")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 3);
  return `${cleanPrefix}-${gameCode}-${randomHex.toUpperCase()}`;
}
