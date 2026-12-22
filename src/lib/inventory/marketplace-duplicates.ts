import type {
  MergeInventoryRecord,
  MergeMarketplaceListing,
} from "@/lib/inventory/merge";
import { getCardVariantKey } from "@/lib/inventory/merge";

/**
 * Detects suspicious duplicate marketplace listings.
 *
 * Cross-listing the same card on different marketplace connections (for
 * example one eBay and one Shopify listing) is valid and is never flagged.
 * Only same-connection duplication and shared external listing IDs are
 * reported for review.
 */

export type MarketplaceDuplicateKind =
  | "shared_external_listing"
  | "same_connection_same_item"
  | "same_connection_same_card";

export interface MarketplaceDuplicateFinding {
  key: string;
  kind: MarketplaceDuplicateKind;
  severity: "warning" | "critical";
  title: string;
  detail: string;
  connectionId: string;
  provider: string | null;
  accountLabel: string | null;
  listingIds: string[];
  inventoryItemIds: string[];
  externalListingId: string | null;
  cardLabel: string | null;
}

export interface MarketplaceDuplicateInput {
  listings: ReadonlyArray<MergeMarketplaceListing>;
  records: readonly MergeInventoryRecord[];
}

function statusOf(listing: MergeMarketplaceListing): string {
  return (listing.status || "").toLowerCase();
}

function isActiveStatus(status: string): boolean {
  return status === "active";
}

function isEndedStatus(status: string): boolean {
  return status === "ended";
}

function connectionLabel(listing: MergeMarketplaceListing): string | null {
  return (
    listing.shop_domain ||
    listing.account_identifier ||
    (listing.provider ? `${listing.provider} connection` : null)
  );
}

function cardLabelFor(record: MergeInventoryRecord | undefined): string | null {
  if (!record) return null;
  return [
    record.card_name,
    record.set_name,
    record.card_number ? `#${record.card_number}` : null,
    record.finish,
    record.condition,
  ]
    .filter((part) => part !== null && part !== undefined && String(part).trim() !== "")
    .join(" · ");
}

/**
 * Lists active duplicate listings for the same card on one marketplace
 * connection, plus listings that share one external listing ID.
 */
export function findMarketplaceDuplicateListings(
  input: MarketplaceDuplicateInput
): MarketplaceDuplicateFinding[] {
  const recordsById = new Map(
    input.records.map((record) => [record.id, record] as const)
  );
  const openListings = input.listings.filter(
    (listing) => !isEndedStatus(statusOf(listing))
  );
  const findings: MarketplaceDuplicateFinding[] = [];
  const seenKeys = new Set<string>();

  function addFinding(finding: MarketplaceDuplicateFinding): void {
    if (seenKeys.has(finding.key)) return;
    seenKeys.add(finding.key);
    findings.push(finding);
  }

  // 1. Several local listing rows point to the same external marketplace
  //    listing ID on the same connection.
  const byExternal = new Map<string, MergeMarketplaceListing[]>();
  for (const listing of openListings) {
    const externalId = (listing.external_listing_id || "").trim();
    if (!externalId) continue;
    const key = `${listing.connection_id}::${externalId}`;
    const list = byExternal.get(key) ?? [];
    list.push(listing);
    byExternal.set(key, list);
  }
  for (const [key, group] of byExternal) {
    if (group.length < 2) continue;
    const first = group[0];
    const provider = first.provider ?? null;
    const account = connectionLabel(first);
    const externalId = (first.external_listing_id || "").trim();
    addFinding({
      key: `external:${key}`,
      kind: "shared_external_listing",
      severity: "critical",
      title: "Multiple listings map to one marketplace listing",
      detail: `${group.length} local listings on ${
        account || provider || "the same connection"
      } point to external listing ${externalId}. End or unlink the extra mappings.`,
      connectionId: first.connection_id,
      provider,
      accountLabel: account,
      listingIds: group.map((listing) => listing.id),
      inventoryItemIds: Array.from(
        new Set(group.map((listing) => listing.inventory_item_id))
      ),
      externalListingId: externalId,
      cardLabel: cardLabelFor(recordsById.get(first.inventory_item_id)),
    });
  }

  // 2. More than one active listing on the same connection for one inventory
  //    record. Groups that share a single external ID are already reported
  //    by rule 1, so only distinct or missing external IDs are reported here.
  const byItemConnection = new Map<string, MergeMarketplaceListing[]>();
  for (const listing of openListings) {
    if (!isActiveStatus(statusOf(listing))) continue;
    const key = `${listing.connection_id}::${listing.inventory_item_id}`;
    const list = byItemConnection.get(key) ?? [];
    list.push(listing);
    byItemConnection.set(key, list);
  }
  for (const [key, group] of byItemConnection) {
    if (group.length < 2) continue;
    const externalIds = new Set(
      group.map((listing) => (listing.external_listing_id || "").trim())
    );
    if (externalIds.size === 1 && !externalIds.has("")) continue;
    const first = group[0];
    const provider = first.provider ?? null;
    const account = connectionLabel(first);
    addFinding({
      key: `item:${key}`,
      kind: "same_connection_same_item",
      severity: "critical",
      title: "Duplicate active listings on one marketplace",
      detail: `${group.length} active listings on ${
        account || provider || "the same connection"
      } are linked to the same inventory record. Review and end the extra listing.`,
      connectionId: first.connection_id,
      provider,
      accountLabel: account,
      listingIds: group.map((listing) => listing.id),
      inventoryItemIds: [first.inventory_item_id],
      externalListingId: null,
      cardLabel: cardLabelFor(recordsById.get(first.inventory_item_id)),
    });
  }

  // 3. The same verified card is listed on one connection from two or more
  //    separate inventory records. This may be accidental duplicate products.
  const byCardConnection = new Map<string, MergeMarketplaceListing[]>();
  for (const listing of openListings) {
    if (!isActiveStatus(statusOf(listing))) continue;
    const record = recordsById.get(listing.inventory_item_id);
    if (!record) continue;
    const variantKey = getCardVariantKey(record);
    if (!variantKey) continue;
    const key = `${listing.connection_id}::${variantKey}`;
    const list = byCardConnection.get(key) ?? [];
    list.push(listing);
    byCardConnection.set(key, list);
  }
  for (const [key, group] of byCardConnection) {
    const itemIds = Array.from(
      new Set(group.map((listing) => listing.inventory_item_id))
    );
    if (itemIds.length < 2) continue;
    const first = group[0];
    const provider = first.provider ?? null;
    const account = connectionLabel(first);
    addFinding({
      key: `card:${key}`,
      kind: "same_connection_same_card",
      severity: "warning",
      title: "Same card listed more than once on one marketplace",
      detail: `${group.length} active listings on ${
        account || provider || "the same connection"
      } for the same card across ${itemIds.length} inventory records. Check for duplicate marketplace listings before combining records.`,
      connectionId: first.connection_id,
      provider,
      accountLabel: account,
      listingIds: group.map((listing) => listing.id),
      inventoryItemIds: itemIds,
      externalListingId: null,
      cardLabel: cardLabelFor(recordsById.get(first.inventory_item_id)),
    });
  }

  return findings.sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "critical" ? -1 : 1) ||
      a.title.localeCompare(b.title) ||
      a.key.localeCompare(b.key)
  );
}
