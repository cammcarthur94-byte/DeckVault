export type ActivityCategory =
  | "inventory"
  | "scanning"
  | "marketplace"
  | "orders"
  | "issues";

export interface ActivityLogEvent {
  id: string;
  category: ActivityCategory;
  title: string;
  detail: string;
  timestamp: string;
  href: string | null;
  quantityDelta: number | null;
  reference: string | null;
}

export interface RawActivityMovement {
  id: string;
  movement_type: string | null;
  quantity_delta: number | null;
  notes: string | null;
  created_at: string;
  reference_type?: string | null;
  reference_id?: string | null;
  inventory_item?:
    | { card_name?: string | null; sku?: string | null }
    | Array<{ card_name?: string | null; sku?: string | null }>
    | null;
  from_location?: { code?: string | null } | Array<{ code?: string | null }> | null;
  to_location?: { code?: string | null } | Array<{ code?: string | null }> | null;
}

export interface RawActivityInventoryItem {
  id: string;
  sku: string;
  card_name: string;
  quantity: number | null;
  created_at: string;
}

export interface RawActivityScanSession {
  id: string;
  name: string | null;
  total_items: number | null;
  status: string | null;
  created_at: string;
}

export interface RawActivityListing {
  id: string;
  title: string | null;
  status: string | null;
  quantity: number | null;
  last_error: string | null;
  created_at: string;
  updated_at: string | null;
  connection?:
    | {
        provider?: string | null;
        account_identifier?: string | null;
        shop_domain?: string | null;
      }
    | Array<{
        provider?: string | null;
        account_identifier?: string | null;
        shop_domain?: string | null;
      }>
    | null;
}

export interface RawActivityOrder {
  id: string;
  marketplace: string | null;
  external_order_id: string | null;
  order_date: string | null;
  customer_reference?: string | null;
  total_value: number | string | null;
  currency: string | null;
  order_status: string | null;
  fulfillment_status?: string | null;
  created_at?: string | null;
}

export interface RawActivityConflict {
  id: string;
  conflict_type: string | null;
  severity: string | null;
  status: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface RawActivityData {
  movements: RawActivityMovement[];
  inventoryItems: RawActivityInventoryItem[];
  scanSessions: RawActivityScanSession[];
  listings: RawActivityListing[];
  orders: RawActivityOrder[];
  conflicts: RawActivityConflict[];
}

function unwrap<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function movementTitle(type: string): { category: ActivityCategory; title: string } {
  switch (type) {
    case "location_move":
      return { category: "inventory", title: "Location Transfer" };
    case "inventory_merge":
      return { category: "inventory", title: "Duplicate Records Combined" };
    case "inventory_merge_undo":
      return { category: "inventory", title: "Duplicate Combine Undone" };
    case "marketplace_sale":
      return { category: "orders", title: "Marketplace Sale" };
    case "order_fulfill":
      return { category: "orders", title: "Order Fulfilled" };
    case "order_reserve":
      return { category: "orders", title: "Reserved for Order" };
    case "order_cancel":
    case "order_cancellation":
    case "order_restock":
      return { category: "orders", title: "Order Cancelled / Restocked" };
    case "scan_in":
      return { category: "scanning", title: "Scanned into Inventory" };
    case "csv_import":
      return { category: "inventory", title: "Imported via CSV" };
    case "manual_adjustment":
    case "adjustment":
      return { category: "inventory", title: "Quantity Adjustment" };
    default:
      return {
        category: "inventory",
        title: type
          ? type.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
          : "Inventory Movement",
      };
  }
}

export function buildActivityLog(data: RawActivityData): ActivityLogEvent[] {
  const events: ActivityLogEvent[] = [];

  for (const mov of data.movements) {
    const type = String(mov.movement_type || "manual_adjustment");
    const mapped = movementTitle(type);
    const item = unwrap(mov.inventory_item);
    const fromLoc = unwrap(mov.from_location);
    const toLoc = unwrap(mov.to_location);
    const locationDetail =
      fromLoc || toLoc
        ? `${fromLoc?.code || "Unassigned"} → ${toLoc?.code || "Unassigned"}`
        : null;
    const itemLabel = item?.card_name
      ? `${item.card_name}${item.sku ? ` (${item.sku})` : ""}`
      : null;
    const detailParts = [
      itemLabel,
      locationDetail,
      mov.notes?.trim() || null,
    ].filter(Boolean);

    const href =
      mov.reference_type === "order" || mov.reference_type === "orders"
        ? "/orders"
        : item?.sku
          ? `/inventory?q=${encodeURIComponent(item.sku)}`
          : mov.reference_type === "scan_session"
            ? `/scanning?session=${encodeURIComponent(String(mov.reference_id ?? ""))}`
            : "/inventory";

    events.push({
      id: `movement-${mov.id}`,
      category: mapped.category,
      title: mapped.title,
      detail: detailParts.join(" · ") || "Inventory movement recorded",
      timestamp: mov.created_at,
      href,
      quantityDelta:
        typeof mov.quantity_delta === "number" ? mov.quantity_delta : null,
      reference: mov.reference_id ? String(mov.reference_id) : null,
    });
  }

  for (const item of data.inventoryItems) {
    events.push({
      id: `item-${item.id}`,
      category: "inventory",
      title: "Added to Inventory",
      detail: `${item.card_name} · SKU ${item.sku} · Qty ${item.quantity ?? 0}`,
      timestamp: item.created_at,
      href: `/inventory?q=${encodeURIComponent(item.sku)}`,
      quantityDelta:
        typeof item.quantity === "number" && item.quantity > 0
          ? item.quantity
          : null,
      reference: item.sku,
    });
  }

  for (const session of data.scanSessions) {
    const total = Number(session.total_items ?? 0);
    events.push({
      id: `scan-session-${session.id}`,
      category: "scanning",
      title:
        session.status === "completed"
          ? "Scan Session Completed"
          : "Scan Session Started",
      detail: `${session.name || "Untitled scan"} · ${total} scan${total === 1 ? "" : "s"} · ${String(session.status || "active")}`,
      timestamp: session.created_at,
      href: `/scanning?session=${encodeURIComponent(session.id)}`,
      quantityDelta: null,
      reference: session.name,
    });
  }

  for (const listing of data.listings) {
    const conn = unwrap(listing.connection);
    const provider = (conn?.provider || "marketplace").toUpperCase();
    const account = conn?.shop_domain || conn?.account_identifier || "";
    events.push({
      id: `listing-${listing.id}`,
      category: "marketplace",
      title: `Listed on ${provider}`,
      detail: `${listing.title || "Untitled listing"}${account ? ` · ${account}` : ""} · Qty ${listing.quantity ?? 0} · ${String(listing.status || "active")}`,
      timestamp: listing.created_at,
      href: "/listings",
      quantityDelta: null,
      reference: listing.title,
    });
    if (listing.last_error) {
      events.push({
        id: `listing-error-${listing.id}`,
        category: "issues",
        title: `${provider} Sync Failure`,
        detail: String(listing.last_error),
        timestamp: listing.updated_at || listing.created_at,
        href: "/marketplaces",
        quantityDelta: null,
        reference: listing.title,
      });
    }
  }

  for (const order of data.orders) {
    const marketplace = (order.marketplace || "Marketplace").toUpperCase();
    const amount =
      order.total_value !== null && order.total_value !== undefined
        ? ` · ${order.currency || "USD"} ${Number(order.total_value).toFixed(2)}`
        : "";
    const customer = order.customer_reference
      ? ` · ${order.customer_reference}`
      : "";
    events.push({
      id: `order-${order.id}`,
      category: "orders",
      title: "Order Received",
      detail: `${marketplace} · ${order.external_order_id || "Order"}${customer}${amount} · ${String(order.order_status || "new")}${order.fulfillment_status ? ` / ${order.fulfillment_status}` : ""}`,
      timestamp: order.order_date || order.created_at || new Date(0).toISOString(),
      href: "/orders",
      quantityDelta: null,
      reference: order.external_order_id,
    });
  }

  for (const conflict of data.conflicts) {
    const details = conflict.details ?? {};
    const error =
      typeof details.error === "string"
        ? details.error
        : typeof details.message === "string"
          ? details.message
          : null;
    events.push({
      id: `conflict-${conflict.id}`,
      category: "issues",
      title: `Inventory Conflict (${String(conflict.conflict_type || "sync").replace(/_/g, " ")})`,
      detail: [error, `Status: ${conflict.status || "open"}`, `Severity: ${conflict.severity || "warning"}`]
        .filter(Boolean)
        .join(" · "),
      timestamp: conflict.created_at,
      href: "/inventory/cleanup",
      quantityDelta: null,
      reference: conflict.conflict_type,
    });
  }

  return events
    .filter((e) => {
      const time = new Date(e.timestamp).getTime();
      return Number.isFinite(time);
    })
    .sort(
      (a, b) =>
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
}

export const ACTIVITY_CATEGORY_LABELS: Record<ActivityCategory, string> = {
  inventory: "Inventory",
  scanning: "Scanning",
  marketplace: "Marketplace",
  orders: "Orders",
  issues: "Issues",
};
