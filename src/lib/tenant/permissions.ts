import type { BusinessRole } from "@/types/database";

const ROLE_WEIGHT: Record<BusinessRole, number> = {
  viewer: 1,
  staff: 2,
  admin: 3,
  owner: 4,
};

export function hasMinimumRole(
  currentRole: BusinessRole | null | undefined,
  requiredRole: BusinessRole
): boolean {
  if (!currentRole) return false;
  return ROLE_WEIGHT[currentRole] >= ROLE_WEIGHT[requiredRole];
}

export function canManageBusinessSettings(
  role: BusinessRole | null | undefined
): boolean {
  return hasMinimumRole(role, "admin");
}

export function canMutateOperationalData(
  role: BusinessRole | null | undefined
): boolean {
  return hasMinimumRole(role, "staff");
}

export function slugifyBusinessName(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "business";
}
