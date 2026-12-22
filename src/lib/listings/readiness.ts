/**
 * Listing Studio Readiness & Validation Engine (Phase 2).
 *
 * Classifies every inventory card as:
 * - "ready"        : Verified card details, stock > 0, valid price, meets marketplace rules
 * - "needs_review" : Listable with caution (e.g., uncertain finish, missing rarity/image,
 *                    no market price reference, or existing active listing on target channel)
 * - "cannot_list"  : Hard blockers (missing name/SKU, 0 available qty, price <= 0,
 *                    unverified card identity, or missing required marketplace policies)
 */

export type ListingReadinessStatus = "ready" | "needs_review" | "cannot_list";

export interface ReadinessIssue {
  field:
    | "identity"
    | "set"
    | "cardNumber"
    | "rarity"
    | "finish"
    | "language"
    | "condition"
    | "quantity"
    | "price"
    | "sku"
    | "image"
    | "marketplace"
    | "duplicate";
  severity: "blocker" | "warning";
  message: string;
}

export interface StudioInventoryItem {
  id: string;
  sku: string;
  card_catalog_id: string | null;
  card_name: string;
  game_slug: string;
  set_name: string | null;
  card_number: string | null;
  printing: string | null;
  language: string;
  rarity: string | null;
  finish: string | null;
  condition: string;
  quantity: number;
  reserved_quantity: number;
  acquisition_cost: number | null;
  estimated_market_value: number | null;
  listing_price: number | null;
  currency: string;
  listing_status: string;
  image_url: string | null;
  scanned_image_url?: string | null;
  catalog_image_url?: string | null;
  location_id?: string | null;
  location_name?: string | null;
  location_path?: string | null;
  created_at?: string | null;
}

export interface StudioMarketplaceConnection {
  id: string;
  provider: string;
  region: string;
  status: string;
  account_identifier?: string | null;
  shop_domain?: string | null;
  policies?: Record<string, unknown> | null;
  settings?: Record<string, unknown> | null;
}

export interface ExistingListingRef {
  id: string;
  connection_id: string;
  inventory_item_id: string;
  status: string;
  external_listing_id: string | null;
  listing_price: number;
  quantity: number;
}

export interface ReadinessEvaluation {
  status: ListingReadinessStatus;
  blockers: ReadinessIssue[];
  warnings: ReadinessIssue[];
  allIssues: ReadinessIssue[];
  availableQuantity: number;
  effectivePrice: number;
  hasVerifiedCatalog: boolean;
  hasUncertainFinish: boolean;
}

const VALID_CONDITIONS = new Set([
  "near_mint",
  "lightly_played",
  "moderately_played",
  "heavily_played",
  "damaged",
]);

export function evaluateListingReadiness(
  item: StudioInventoryItem,
  options?: {
    targetConnections?: StudioMarketplaceConnection[];
    existingListings?: ExistingListingRef[];
    overridePrice?: number | null;
    overrideQuantity?: number | null;
    generatedTitle?: string | null;
  }
): ReadinessEvaluation {
  const blockers: ReadinessIssue[] = [];
  const warnings: ReadinessIssue[] = [];

  const availableQuantity = Math.max(
    0,
    Number(item.quantity ?? 0) - Number(item.reserved_quantity ?? 0)
  );
  const requestedQty =
    options?.overrideQuantity !== undefined && options?.overrideQuantity !== null
      ? options.overrideQuantity
      : availableQuantity;

  const effectivePrice =
    options?.overridePrice !== undefined && options?.overridePrice !== null
      ? Number(options.overridePrice)
      : item.listing_price !== null && item.listing_price !== undefined
        ? Number(item.listing_price)
        : item.estimated_market_value !== null &&
            item.estimated_market_value !== undefined
          ? Number(item.estimated_market_value)
          : 0;

  // 1. Card identity & SKU
  const trimmedName = (item.card_name || "").trim();
  if (
    !trimmedName ||
    trimmedName.toLowerCase() === "unidentified card" ||
    trimmedName.toLowerCase() === "unknown"
  ) {
    blockers.push({
      field: "identity",
      severity: "blocker",
      message: "Card name is missing or unidentified.",
    });
  }

  if (!item.sku || !item.sku.trim()) {
    blockers.push({
      field: "sku",
      severity: "blocker",
      message: "SKU is required before listing.",
    });
  }

  const hasVerifiedCatalog = Boolean(item.card_catalog_id);
  if (!hasVerifiedCatalog) {
    warnings.push({
      field: "identity",
      severity: "warning",
      message: "Card is not linked to a verified catalog printing.",
    });
  }

  // 2. Set & Collector Number
  if (!item.set_name || !item.set_name.trim()) {
    warnings.push({
      field: "set",
      severity: "warning",
      message: "Set name is missing — verify before publishing.",
    });
  }
  if (!item.card_number || !item.card_number.trim()) {
    warnings.push({
      field: "cardNumber",
      severity: "warning",
      message: "Collector number is missing.",
    });
  }

  // 3. Rarity & Finish
  if (!item.rarity || !item.rarity.trim()) {
    warnings.push({
      field: "rarity",
      severity: "warning",
      message: "Rarity is missing.",
    });
  }

  const normFinish = (item.finish || "").trim().toLowerCase();
  const hasUncertainFinish =
    !normFinish || normFinish === "unknown" || normFinish === "needs_review";
  if (hasUncertainFinish) {
    warnings.push({
      field: "finish",
      severity: "warning",
      message: "Finish is unconfirmed — verify foil/non-foil variant.",
    });
  }

  // 4. Language & Condition
  if (!item.language || !item.language.trim()) {
    warnings.push({
      field: "language",
      severity: "warning",
      message: "Card language is missing.",
    });
  }

  if (!item.condition || !VALID_CONDITIONS.has(item.condition)) {
    blockers.push({
      field: "condition",
      severity: "blocker",
      message: "Select a valid card condition (NM, LP, MP, HP, or DMG).",
    });
  }

  // 5. Quantity & Stock
  if (availableQuantity <= 0) {
    blockers.push({
      field: "quantity",
      severity: "blocker",
      message: "No available inventory (quantity is 0 or fully reserved).",
    });
  } else if (requestedQty <= 0) {
    blockers.push({
      field: "quantity",
      severity: "blocker",
      message: "Listing quantity must be at least 1.",
    });
  } else if (requestedQty > availableQuantity) {
    blockers.push({
      field: "quantity",
      severity: "blocker",
      message: `Listing quantity (${requestedQty}) exceeds available stock (${availableQuantity}).`,
    });
  }

  // 6. Pricing
  if (!Number.isFinite(effectivePrice) || effectivePrice <= 0) {
    blockers.push({
      field: "price",
      severity: "blocker",
      message: "Listing price must be greater than $0.00.",
    });
  }
  if (
    item.estimated_market_value === null ||
    item.estimated_market_value === undefined
  ) {
    warnings.push({
      field: "price",
      severity: "warning",
      message: "No verified market price reference — review listing price.",
    });
  }

  // 7. Image availability
  const hasImage = Boolean(
    item.scanned_image_url || item.image_url || item.catalog_image_url
  );
  if (!hasImage) {
    warnings.push({
      field: "image",
      severity: "warning",
      message: "No scanned or catalog image attached.",
    });
  }

  // 8. Marketplace-specific requirements & duplicate checks
  const targetConnections = options?.targetConnections ?? [];
  const existingListings = options?.existingListings ?? [];

  for (const conn of targetConnections) {
    if (conn.provider === "ebay") {
      if (conn.status === "connected") {
        const policies = (conn.policies ?? {}) as Record<string, unknown>;
        if (
          !policies.shippingPolicyId ||
          !policies.returnPolicyId ||
          !policies.paymentPolicyId
        ) {
          warnings.push({
            field: "marketplace",
            severity: "warning",
            message:
              "eBay business policies (shipping/return/payment) are not fully configured.",
          });
        }
      }
      if (options?.generatedTitle && options.generatedTitle.length > 80) {
        warnings.push({
          field: "marketplace",
          severity: "warning",
          message: `Title exceeds eBay's 80-character limit (${options.generatedTitle.length} chars) and will be truncated.`,
        });
      }
    }

    const activeDup = existingListings.find(
      (l) =>
        l.inventory_item_id === item.id &&
        l.connection_id === conn.id &&
        (l.status === "active" || l.status === "publishing")
    );
    if (activeDup) {
      warnings.push({
        field: "duplicate",
        severity: "warning",
        message: `Already active on ${conn.provider.toUpperCase()} — publishing will update/skip duplicates safely.`,
      });
    }
  }

  const status: ListingReadinessStatus =
    blockers.length > 0
      ? "cannot_list"
      : warnings.length > 0
        ? "needs_review"
        : "ready";

  return {
    status,
    blockers,
    warnings,
    allIssues: [...blockers, ...warnings],
    availableQuantity,
    effectivePrice,
    hasVerifiedCatalog,
    hasUncertainFinish,
  };
}
