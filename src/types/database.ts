import type { UserPreferences } from "@/lib/settings/preferences";

export type BusinessRole = "owner" | "admin" | "staff" | "viewer";

export interface UserProfile {
  id: string;
  email: string | null;
  full_name: string | null;
  avatar_url: string | null;
  active_business_id: string | null;
}

export interface Business {
  id: string;
  name: string;
  slug: string;
  base_currency: string;
  timezone: string;
  sku_prefix: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BusinessMembership {
  business_id: string;
  user_id: string;
  role: BusinessRole;
  business: Business;
}

export interface TenantContext {
  status: "unconfigured" | "unauthenticated" | "no_business" | "ready";
  user: {
    id: string;
    email: string | null;
    fullName: string | null;
    avatarUrl: string | null;
    preferences: UserPreferences;
  } | null;
  activeBusiness: Business | null;
  activeRole: BusinessRole | null;
  memberships: BusinessMembership[];
  errorMessage?: string;
}

export interface DashboardMetrics {
  totalInventoryQuantity: number;
  estimatedInventoryValue: number | null;
  activeListings: number;
  openOrders: number;
  ordersAwaitingFulfillment: number;
  salesRevenue: number | null;
  estimatedGrossProfit: number | null;
  cardsRequiringReview: number;
  potentialDuplicateGroups: number;
  failedListings: number;
  connectedMarketplaces: number;
  totalScanSessions: number;
  totalCardsScanned: number;
  currency: string;
}
