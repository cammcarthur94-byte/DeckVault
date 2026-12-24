export type MarketplaceProvider =
  | "ebay"
  | "tcgplayer"
  | "shopify"
  | "whatnot"
  | "mana_pool"
  | "misprint"
  | "cardmarket"
  | "square"
  | "wix"
  | "woocommerce";

export interface MarketplaceCapabilities {
  authentication: "oauth" | "api_key" | "csv_only";
  catalogMatching: boolean;
  productListing: boolean;
  inventorySynchronization: boolean;
  orderRetrieval: boolean;
  priceUpdates: boolean;
  listingUpdates: boolean;
  listingDeletion: boolean;
  csvExportFallback: boolean;
}

export interface MarketplaceDefinition {
  provider: MarketplaceProvider;
  name: string;
  phase: number;
  apiNotes: string;
  dashboardUrl?: string;
  exportNotes?: string;
  /** Optional short subtitle shown on the Channel Directory card. */
  directorySubtitle?: string;
  defaultRegion: string;
  supportedRegions: Array<{
    code: string;
    marketplaceId: string;
    currency: string;
    label: string;
  }>;
  capabilities: MarketplaceCapabilities;
}

export interface MarketplaceConnectionRecord {
  id: string;
  business_id: string;
  provider: MarketplaceProvider;
  region: string;
  account_key?: string;
  shop_domain?: string | null;
  environment?: "sandbox" | "production";
  currency?: string;
  enabled_marketplaces?: string[];
  status: "disconnected" | "connected" | "error" | "csv_only";
  account_identifier: string | null;
  capabilities: MarketplaceCapabilities;
  policies: {
    shippingPolicyId?: string;
    returnPolicyId?: string;
    paymentPolicyId?: string;
    merchantLocationKey?: string;
    environment?: "sandbox" | "production";
  };
  settings?: Record<string, unknown>;
  token_expires_at?: string | null;
  auth_error?: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  webhook_verified_at?: string | null;
  webhook_status?: Record<string, unknown> | null;
  last_webhook_delivery_at?: string | null;
  last_webhook_topic?: string | null;
  last_sync_attempt_at?: string | null;
  last_successful_sync_at?: string | null;
  created_at: string;
  updated_at: string;
}

export type EbayPolicyType = "fulfillment" | "return" | "payment";

export interface EbayFulfillmentPolicyDetails {
  handlingTimeDays?: number | null;
  handlingTimeUnit?: string | null;
  domesticServices: Array<{
    carrier?: string | null;
    serviceCode: string;
    cost?: string | null;
    additionalCost?: string | null;
    currency?: string | null;
    freeShipping?: boolean;
  }>;
  internationalServices: Array<{
    carrier?: string | null;
    serviceCode: string;
    cost?: string | null;
    currency?: string | null;
    shipToRegions?: string[];
  }>;
  shipToIncluded?: string[];
  shipToExcluded?: string[];
  globalShipping?: boolean;
  pickupDropOff?: boolean;
}

export interface EbayReturnPolicyDetails {
  returnsAccepted: boolean;
  returnPeriodValue?: number | null;
  returnPeriodUnit?: string | null;
  returnShippingCostPayer?: string | null;
  refundMethod?: string | null;
  returnInstructions?: string | null;
  internationalOverride?: {
    returnsAccepted?: boolean;
    returnPeriodValue?: number | null;
    returnPeriodUnit?: string | null;
    returnShippingCostPayer?: string | null;
  } | null;
}

export interface EbayPaymentPolicyDetails {
  immediatePay?: boolean;
  paymentMethods: Array<{
    paymentMethodType: string;
    brands?: string[];
  }>;
  paymentInstructions?: string | null;
}

export interface EbayBusinessPolicyRecord {
  id: string;
  business_id: string;
  connection_id: string;
  marketplace_id: string;
  policy_type: EbayPolicyType;
  policy_id: string;
  name: string;
  description: string | null;
  category_types: Array<{ name: string; default?: boolean }>;
  policy_details:
    | EbayFulfillmentPolicyDetails
    | EbayReturnPolicyDetails
    | EbayPaymentPolicyDetails
    | Record<string, unknown>;
  synced_at: string;
  created_at: string;
  updated_at: string;
}

export type SellingProfilePricingStrategy =
  | "use_listing_price"
  | "match_market"
  | "percent_above"
  | "percent_below"
  | "fixed_above"
  | "fixed_below";

export interface EbaySellingProfileRecord {
  id: string;
  business_id: string;
  connection_id: string;
  name: string;
  marketplace_id: string;
  fulfillment_policy_id: string;
  return_policy_id: string;
  payment_policy_id: string;
  inventory_location_id: string | null;
  merchant_location_key: string | null;
  listing_category_id: string;
  pricing_strategy: SellingProfilePricingStrategy;
  pricing_adjustment: number;
  floor_price: number | null;
  default_game_slug: string | null;
  default_inventory_category: string | null;
  default_listing_type: "fixed_price" | "auction";
  is_default: boolean;
  is_archived: boolean;
  listing_preferences: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface MarketplaceSyncLogRecord {
  id: string;
  business_id: string;
  connection_id: string;
  provider: string;
  sync_type:
    | "oauth_verify"
    | "policies"
    | "locations"
    | "listings"
    | "inventory"
    | "orders"
    | "health_check"
    | "reconcile";
  status: "running" | "completed" | "partial" | "failed";
  items_processed: number;
  items_failed: number;
  error_message: string | null;
  details: Record<string, unknown>;
  started_at: string;
  completed_at: string | null;
}

export interface ListingDraftInput {
  sku: string;
  cardName: string;
  gameSlug: string;
  setName?: string | null;
  cardNumber?: string | null;
  rarity?: string | null;
  finish?: string | null;
  condition: string;
  language?: string | null;
  quantity: number;
  listingPrice: number;
  currency: string;
}

export interface EbayListingValidationItem {
  inventoryItemId: string;
  sku: string;
  cardName: string;
  valid: boolean;
  missingRequirements: string[];
  warnings: string[];
  preview: {
    title: string;
    description: string;
    marketplaceId: string;
    categoryId: string;
    condition: string;
    quantity: number;
    price: number;
    currency: string;
    merchantLocationKey: string | null;
    fulfillmentPolicyId: string | null;
    returnPolicyId: string | null;
    paymentPolicyId: string | null;
    itemSpecifics: Record<string, string[]>;
  };
}
