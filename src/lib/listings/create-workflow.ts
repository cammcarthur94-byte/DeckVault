/**
 * Pure helpers for the single-screen Create Listings workflow.
 */

import { computeSmartListingPrice } from "@/lib/listings/pricing";
import {
  evaluateListingReadiness,
  type ExistingListingRef,
  type StudioInventoryItem,
  type StudioMarketplaceConnection,
} from "@/lib/listings/readiness";
import {
  generateListingFromTemplate,
  selectBestTemplateForCard,
  type SavedListingTemplate,
} from "@/lib/listings/templates";
import { toStudioPricingRule, type SavedSmartPricingDefaults } from "@/lib/listings/pricing-defaults";
import type { StudioPublishItemOutcome } from "@/app/api/listings/studio/publish/route";

export interface CreateListingPayload {
  inventoryItemId: string;
  connectionId: string;
  title: string;
  listingPrice: number;
  quantity: number;
  templateName?: string;
}

export interface CreateIssue {
  itemId?: string;
  itemName?: string;
  message: string;
}

export interface BuildPublishPayloadsInput {
  items: StudioInventoryItem[];
  connections: StudioMarketplaceConnection[];
  existingListings: ExistingListingRef[];
  getPrice: (item: StudioInventoryItem) => number;
  templates: SavedListingTemplate[];
  templateId: string;
}

export interface BuildPublishPayloadsResult {
  payloads: CreateListingPayload[];
  blockers: CreateIssue[];
  notices: CreateIssue[];
  duplicateComboCount: number;
}

const PROVIDER_LABELS: Record<string, string> = {
  ebay: "eBay",
  shopify: "Shopify",
  tcgplayer: "TCGplayer",
  whatnot: "Whatnot",
  mana_pool: "Mana Pool",
  square: "Square",
  wix: "Wix",
  woocommerce: "WooCommerce",
  misprint: "Misprint",
};

export function createProviderLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider.replace(/_/g, " ");
}

export function getAvailableQuantity(item: StudioInventoryItem): number {
  return Math.max(
    0,
    Number(item.quantity ?? 0) - Number(item.reserved_quantity ?? 0)
  );
}

/**
 * Image priority: original scanned image, stored inventory image, verified
 * catalog image. Empty values are removed.
 */
export function resolveCreateItemImageUrls(
  item: Pick<
    StudioInventoryItem,
    "scanned_image_url" | "image_url" | "catalog_image_url"
  > & { card_catalog?: { image_url: string | null } | Array<{ image_url: string | null }> | null }
): string[] {
  const catalogRef = Array.isArray(item.card_catalog)
    ? item.card_catalog[0] ?? null
    : item.card_catalog ?? null;
  const candidates = [
    item.scanned_image_url,
    item.image_url,
    item.catalog_image_url,
    catalogRef?.image_url ?? null,
  ];
  return Array.from(
    new Set(
      candidates.filter(
        (url): url is string => typeof url === "string" && url.trim().length > 0
      )
    )
  );
}

function hasUncertainFinish(item: StudioInventoryItem): boolean {
  const finish = (item.finish || "").trim().toLowerCase();
  return !finish || finish === "unknown" || finish === "needs_review";
}

/**
 * Suggested price uses an existing listing price first, then saved smart
 * pricing defaults, then the verified market value.
 */
export function suggestCreateListingPrice(params: {
  item: StudioInventoryItem;
  provider: string;
  defaults: SavedSmartPricingDefaults;
}): number {
  const { item, provider, defaults } = params;
  if (
    item.listing_price !== null &&
    item.listing_price !== undefined &&
    Number(item.listing_price) > 0
  ) {
    return Number(Number(item.listing_price).toFixed(2));
  }

  const result = computeSmartListingPrice({
    marketValue:
      item.estimated_market_value !== null &&
      item.estimated_market_value !== undefined
        ? Number(item.estimated_market_value)
        : null,
    acquisitionCost:
      item.acquisition_cost !== null && item.acquisition_cost !== undefined
        ? Number(item.acquisition_cost)
        : null,
    provider,
    rule: toStudioPricingRule(defaults),
    hasUncertainFinish: hasUncertainFinish(item),
  });

  if (result.price !== null && result.price > 0) {
    return Number(result.price.toFixed(2));
  }

  if (
    item.estimated_market_value !== null &&
    item.estimated_market_value !== undefined &&
    Number(item.estimated_market_value) > 0
  ) {
    return Number(Number(item.estimated_market_value).toFixed(2));
  }

  return 0;
}

function duplicateKey(connectionId: string, inventoryItemId: string): string {
  return `${connectionId}:${inventoryItemId}`;
}

export function getActiveListingConnectionIds(
  inventoryItemId: string,
  existingListings: ExistingListingRef[]
): Set<string> {
  const ids = new Set<string>();
  for (const listing of existingListings) {
    if (
      listing.inventory_item_id === inventoryItemId &&
      (listing.status === "active" || listing.status === "publishing")
    ) {
      ids.add(listing.connection_id);
    }
  }
  return ids;
}

export function isItemAlreadyListed(
  inventoryItemId: string,
  existingListings: ExistingListingRef[]
): boolean {
  return getActiveListingConnectionIds(inventoryItemId, existingListings).size > 0;
}

export function buildPublishPayloads(
  input: BuildPublishPayloadsInput
): BuildPublishPayloadsResult {
  const {
    items,
    connections,
    existingListings,
    getPrice,
    templates,
    templateId,
  } = input;

  const payloads: CreateListingPayload[] = [];
  const blockers: CreateIssue[] = [];
  const notices: CreateIssue[] = [];
  let duplicateComboCount = 0;

  if (connections.length === 0) {
    blockers.push({ message: "Choose at least one marketplace." });
  }

  const activeKeys = new Set<string>();
  for (const listing of existingListings) {
    if (
      listing.status === "active" ||
      listing.status === "publishing"
    ) {
      activeKeys.add(
        duplicateKey(listing.connection_id, listing.inventory_item_id)
      );
    }
  }

  for (const item of items) {
    const price = Number(getPrice(item)) || 0;
    const qty = getAvailableQuantity(item);
    const readiness = evaluateListingReadiness(item, {
      targetConnections: connections,
      existingListings,
      overridePrice: price,
      overrideQuantity: qty,
    });

    if (readiness.status === "cannot_list") {
      for (const blocker of readiness.blockers) {
        blockers.push({
          itemId: item.id,
          itemName: item.card_name,
          message: blocker.message,
        });
      }
      continue;
    }

    const duplicatedProviders: string[] = [];
    let nonDuplicateCount = 0;

    for (const conn of connections) {
      if (activeKeys.has(duplicateKey(conn.id, item.id))) {
        duplicateComboCount += 1;
        duplicatedProviders.push(createProviderLabel(conn.provider));
        continue;
      }
      nonDuplicateCount += 1;

      const template =
        templateId !== "auto"
          ? templates.find((t) => t.id === templateId) ?? null
          : selectBestTemplateForCard(templates, item, conn.provider) ??
            templates[0] ??
            null;

      const generated = generateListingFromTemplate(
        {
          sku: item.sku,
          card_name: item.card_name,
          game_slug: item.game_slug,
          set_name: item.set_name,
          card_number: item.card_number,
          rarity: item.rarity,
          finish: item.finish,
          printing: item.printing,
          language: item.language,
          condition: item.condition,
          scannedImageUrl: item.scanned_image_url ?? item.image_url,
          catalogImageUrl: item.catalog_image_url,
          imageUrl: item.image_url,
        },
        conn.provider,
        template
      );

      if (generated.title.trim().length < 2) {
        blockers.push({
          itemId: item.id,
          itemName: item.card_name,
          message: "Could not build a listing title.",
        });
        continue;
      }

      payloads.push({
        inventoryItemId: item.id,
        connectionId: conn.id,
        title: generated.title,
        listingPrice: Number(price.toFixed(2)),
        quantity: qty,
        ...(template?.name ? { templateName: template.name } : {}),
      });
    }

    if (duplicatedProviders.length > 0) {
      if (nonDuplicateCount === 0 && connections.length > 0) {
        blockers.push({
          itemId: item.id,
          itemName: item.card_name,
          message: `Already listed on ${duplicatedProviders.join(", ")}.`,
        });
      } else {
        notices.push({
          itemId: item.id,
          itemName: item.card_name,
          message: `Skipped ${duplicatedProviders.join(", ")} — already listed.`,
        });
      }
    }
  }

  return { payloads, blockers, notices, duplicateComboCount };
}

export interface PublishOutcomeSummary {
  published: number;
  drafts: number;
  failed: number;
  skippedDuplicates: number;
  failedOutcomes: StudioPublishItemOutcome[];
}

export function summarizePublishOutcomes(
  outcomes: StudioPublishItemOutcome[]
): PublishOutcomeSummary {
  return {
    published: outcomes.filter((o) => o.status === "published").length,
    drafts: outcomes.filter((o) => o.status === "draft_created").length,
    failed: outcomes.filter((o) => o.status === "failed").length,
    skippedDuplicates: outcomes.filter((o) => o.status === "skipped_duplicate")
      .length,
    failedOutcomes: outcomes.filter((o) => o.status === "failed"),
  };
}

export function buildRetryPayloads(
  payloads: CreateListingPayload[],
  outcomes: StudioPublishItemOutcome[]
): CreateListingPayload[] {
  const failedKeys = new Set(
    outcomes
      .filter((o) => o.status === "failed")
      .map((o) => duplicateKey(o.connectionId, o.inventoryItemId))
  );
  return payloads.filter((p) =>
    failedKeys.has(duplicateKey(p.connectionId, p.inventoryItemId))
  );
}
