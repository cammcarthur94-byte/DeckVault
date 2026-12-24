import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeShopifyDomain } from "@/lib/marketplaces/shopify";
import {
  notifyMerchantOfCustomerDataRequest,
  recordPrivacyNotification,
  type NotifyOrder,
} from "@/lib/marketplaces/privacy-notify";
import { logEvent } from "@/lib/monitoring/logger";

/**
 * Handlers for Shopify's mandatory privacy webhooks:
 *  - customers/data_request
 *  - customers/redact
 *  - shop/redact
 *
 * Shopify signs every request with X-Shopify-Hmac-Sha256. The webhook route
 * verifies the signature before calling these handlers.
 *
 * DeckLedger no longer stores Shopify customer email, phone, or names. Orders
 * now keep only a whitelisted order summary in raw_payload and a null
 * customer_reference. These handlers still scrub legacy rows that may hold the
 * old full webhook payload or an email reference.
 */

export interface ShopifyPrivacyPayload {
  shopDomain: string;
  shopId: string | null;
  customerId: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  ordersRequested: string[];
  dataRequestId: string | null;
}

export interface ShopifyPrivacyResult {
  ok: boolean;
  matchedConnections: number;
  matchedOrders: number;
  updatedOrders: number;
  deletedOrders: number;
  deletedListings: number;
  requestsRecorded: number;
  notificationStatus?: string;
  error?: string;
}

interface ShopifyConnectionRow {
  id: string;
  business_id: string;
}

interface OrderCandidateRow {
  id: string;
  business_id: string;
  connection_id?: string | null;
  external_order_id?: string | null;
  customer_reference?: string | null;
  raw_payload?: unknown;
  order_date?: string | null;
  total_value?: number | string | null;
  currency?: string | null;
  order_status?: string | null;
  fulfillment_status?: string | null;
  order_items?: unknown;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function idList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .map((entry) => str(entry).trim())
        .filter(Boolean)
    )
  );
}

export function parseShopifyPrivacyPayload(raw: unknown): ShopifyPrivacyPayload {
  const record = asRecord(raw);
  const customer = asRecord(record.customer);
  const shopDomain =
    normalizeShopifyDomain(
      str(record.shop_domain) || str(record.shopDomain) || ""
    ) ?? "";
  const customerEmail =
    str(customer.email) || str(record.email)
      ? (str(customer.email) || str(record.email)).trim().toLowerCase()
      : null;
  const customerPhone = str(customer.phone) || str(record.phone) || null;
  const ordersRequested = Array.from(
    new Set([
      ...idList(record.orders_requested),
      ...idList(record.orders_to_redact),
    ])
  );

  return {
    shopDomain,
    shopId: str(record.shop_id) || null,
    customerId: str(customer.id) || str(record.customer_id) || null,
    customerEmail,
    customerPhone,
    ordersRequested,
    dataRequestId:
      str(asRecord(record.data_request).id) || str(record.data_request_id) || null,
  };
}

async function loadShopifyConnections(
  supabase: SupabaseClient,
  shopDomain: string
): Promise<{ rows: ShopifyConnectionRow[]; error: string | null }> {
  if (!shopDomain) return { rows: [], error: "Missing or invalid shop domain." };
  const { data, error } = await supabase
    .from("marketplace_connections")
    .select("id, business_id")
    .eq("provider", "shopify")
    .eq("shop_domain", shopDomain);
  if (error) return { rows: [], error: error.message };
  return { rows: (data ?? []) as ShopifyConnectionRow[], error: null };
}

function emptyResult(): ShopifyPrivacyResult {
  return {
    ok: true,
    matchedConnections: 0,
    matchedOrders: 0,
    updatedOrders: 0,
    deletedOrders: 0,
    deletedListings: 0,
    requestsRecorded: 0,
  };
}

function orderMatchesPayload(
  order: OrderCandidateRow,
  payload: ShopifyPrivacyPayload
): boolean {
  const externalId = str(order.external_order_id).trim();
  const rawOrder = asRecord(order.raw_payload);
  const rawId = str(rawOrder.id).trim();
  const candidates = new Set(
    [externalId, externalId.replace(/^#/, ""), rawId].filter(Boolean)
  );
  for (const requested of payload.ordersRequested) {
    if (candidates.has(requested) || externalId === `#${requested}`) return true;
  }
  const reference = str(order.customer_reference).trim().toLowerCase();
  if (payload.customerEmail && reference && reference === payload.customerEmail) {
    return true;
  }
  return false;
}

async function findMatchingOrders(
  supabase: SupabaseClient,
  businessId: string,
  payload: ShopifyPrivacyPayload
): Promise<{ rows: OrderCandidateRow[]; error: string | null }> {
  // Only read what is needed to match. The legacy customer_reference and
  // raw_payload values are compared in memory and never logged.
  const { data, error } = await supabase
    .from("orders")
    .select(
      "id, business_id, connection_id, external_order_id, customer_reference, raw_payload, order_date, total_value, currency, order_status, fulfillment_status, order_items(card_name, sku, quantity, unit_price)"
    )
    .eq("business_id", businessId)
    .eq("marketplace", "shopify");
  if (error) return { rows: [], error: error.message };
  const rows = ((data ?? []) as OrderCandidateRow[]).filter((order) =>
    orderMatchesPayload(order, payload)
  );
  return { rows, error: null };
}

function buildOrderData(rows: OrderCandidateRow[]): Array<Record<string, unknown>> {
  return rows.map((order) => {
    const rawItems = Array.isArray(order.order_items) ? order.order_items : [];
    const items = rawItems.map((entry) => {
      const item = asRecord(entry);
      return {
        card_name: str(item.card_name) || null,
        sku: str(item.sku) || null,
        quantity: item.quantity != null ? Number(item.quantity) : null,
        unit_price: item.unit_price != null ? Number(item.unit_price) : null,
      };
    });
    const total = order.total_value != null ? Number(order.total_value) : null;
    return {
      external_order_id: order.external_order_id ?? null,
      order_date: order.order_date ?? null,
      currency: order.currency ?? null,
      total_value: Number.isFinite(total) ? total : null,
      order_status: order.order_status ?? null,
      fulfillment_status: order.fulfillment_status ?? null,
      items,
    };
  });
}

/**
 * customers/data_request: store the matched order data for the merchant in
 * shopify_privacy_requests so the merchant can view and download it from
 * Settings > Privacy Requests. No customer email, phone, or name is logged.
 */
export async function handleShopifyCustomerDataRequest(
  supabase: SupabaseClient,
  payload: ShopifyPrivacyPayload
): Promise<ShopifyPrivacyResult> {
  const result = emptyResult();
  const connections = await loadShopifyConnections(supabase, payload.shopDomain);
  if (connections.error) return { ...result, ok: false, error: connections.error };

  const matchedOrderIds: string[] = [];
  for (const conn of connections.rows) {
    const orders = await findMatchingOrders(supabase, conn.business_id, payload);
    if (orders.error) return { ...result, ok: false, error: orders.error };
    result.matchedOrders += orders.rows.length;
    const references = orders.rows.map(
      (order) => order.external_order_id ?? order.id
    );
    matchedOrderIds.push(...references);

    const record = {
      business_id: conn.business_id,
      connection_id: conn.id,
      shop_domain: payload.shopDomain,
      request_type: "customers/data_request",
      shopify_data_request_id: payload.dataRequestId,
      shopify_customer_id: payload.customerId,
      customer_email: payload.customerEmail,
      order_references: references,
      order_data: buildOrderData(orders.rows),
      status: "pending" as const,
    };

    let existingId: string | null = null;
    if (payload.dataRequestId) {
      const existing = await supabase
        .from("shopify_privacy_requests")
        .select("id")
        .eq("business_id", conn.business_id)
        .eq("shopify_data_request_id", payload.dataRequestId)
        .maybeSingle();
      if (existing.error) {
        return { ...result, ok: false, error: existing.error.message };
      }
      existingId = (existing.data as { id: string } | null)?.id ?? null;
    }

    if (existingId) {
      const updated = await supabase
        .from("shopify_privacy_requests")
        .update({
          connection_id: conn.id,
          customer_email: payload.customerEmail,
          shopify_customer_id: payload.customerId,
          order_references: references,
          order_data: record.order_data,
          status: "pending",
        })
        .eq("id", existingId)
        .eq("business_id", conn.business_id);
      if (updated.error) {
        return { ...result, ok: false, error: updated.error.message };
      }
    } else {
      const inserted = await supabase
        .from("shopify_privacy_requests")
        .insert(record)
        .select("id")
        .single();
      if (inserted.error) {
        return { ...result, ok: false, error: inserted.error.message };
      }
      existingId = (inserted.data as { id: string } | null)?.id ?? null;
    }
    result.requestsRecorded += 1;

    if (existingId) {
      // Push the request to the merchant by email (when configured). The
      // stored row and the in-app banner remain the fallback channel.
      const notification = await notifyMerchantOfCustomerDataRequest(supabase, {
        businessId: conn.business_id,
        connectionId: conn.id,
        shopDomain: payload.shopDomain,
        requestRowId: existingId,
        dataRequestId: payload.dataRequestId,
        customerEmail: payload.customerEmail,
        orderData: record.order_data as unknown as NotifyOrder[],
      });
      await recordPrivacyNotification(supabase, {
        businessId: conn.business_id,
        requestRowId: existingId,
        result: notification,
      });
      result.notificationStatus = notification.status;
    }
  }
  result.matchedConnections = connections.rows.length;

  logEvent("info", "shopify_customer_data_request", {
    category: "webhook",
    provider: "shopify",
    shopDomain: payload.shopDomain,
    dataRequestId: payload.dataRequestId,
    matchedConnections: result.matchedConnections,
    matchedOrders: result.matchedOrders,
    requestsRecorded: result.requestsRecorded,
    // No customer email, phone, name, or address is logged.
    merchantActionRequired: true,
  });
  return result;
}

/**
 * customers/redact: remove the customer reference and raw payload from all
 * matching shop orders. Order rows stay for financial and stock history.
 */
export async function handleShopifyCustomerRedact(
  supabase: SupabaseClient,
  payload: ShopifyPrivacyPayload
): Promise<ShopifyPrivacyResult> {
  const result = emptyResult();
  const connections = await loadShopifyConnections(supabase, payload.shopDomain);
  if (connections.error) return { ...result, ok: false, error: connections.error };
  result.matchedConnections = connections.rows.length;

  for (const conn of connections.rows) {
    const orders = await findMatchingOrders(supabase, conn.business_id, payload);
    if (orders.error) return { ...result, ok: false, error: orders.error };
    result.matchedOrders += orders.rows.length;
    for (const order of orders.rows) {
      const { error } = await supabase
        .from("orders")
        .update({ customer_reference: null, raw_payload: null })
        .eq("id", order.id)
        .eq("business_id", conn.business_id);
      if (error) return { ...result, ok: false, error: error.message };
      result.updatedOrders += 1;
    }
    if (payload.customerEmail) {
      // Remove stored request data for this customer as well.
      const scrubRequests = await supabase
        .from("shopify_privacy_requests")
        .update({
          customer_email: null,
          shopify_customer_id: null,
          order_data: [],
          order_references: [],
          status: "handled",
          handled_at: new Date().toISOString(),
        })
        .eq("business_id", conn.business_id)
        .eq("customer_email", payload.customerEmail);
      if (scrubRequests.error) {
        return { ...result, ok: false, error: scrubRequests.error.message };
      }
    }
  }

  logEvent("info", "shopify_customer_redact", {
    category: "webhook",
    provider: "shopify",
    shopDomain: payload.shopDomain,
    matchedConnections: result.matchedConnections,
    matchedOrders: result.matchedOrders,
    updatedOrders: result.updatedOrders,
  });
  return result;
}

export interface ShopifyShopPurgeTarget {
  id: string;
  business_id: string;
}

export interface ShopifyShopPurgeResult {
  ok: boolean;
  deletedOrders: number;
  deletedListings: number;
  error?: string;
}

/**
 * Erases stored Shopify shop data for one connection: orders, published
 * listing links, privacy requests for the shop, and encrypted credentials.
 * The connection row stays, disconnected and anonymized.
 */
export async function purgeShopifyShopData(
  supabase: SupabaseClient,
  conn: ShopifyShopPurgeTarget,
  shopDomain: string
): Promise<ShopifyShopPurgeResult> {
  const deleted = { deletedOrders: 0, deletedListings: 0 };

  const orders = await supabase
    .from("orders")
    .delete()
    .eq("business_id", conn.business_id)
    .eq("marketplace", "shopify")
    .eq("connection_id", conn.id);
  if (orders.error) {
    return { ok: false, ...deleted, error: orders.error.message };
  }
  deleted.deletedOrders += orders.count ?? 0;

  // Orders created before connection_id was set may still hold shop data.
  const legacyOrders = await supabase
    .from("orders")
    .select("id")
    .eq("business_id", conn.business_id)
    .eq("marketplace", "shopify")
    .is("connection_id", null);
  if (legacyOrders.error) {
    return { ok: false, ...deleted, error: legacyOrders.error.message };
  }
  for (const order of (legacyOrders.data ?? []) as Array<{ id: string }>) {
    const del = await supabase
      .from("orders")
      .delete()
      .eq("id", order.id)
      .eq("business_id", conn.business_id);
    if (del.error) return { ok: false, ...deleted, error: del.error.message };
    deleted.deletedOrders += 1;
  }

  const listings = await supabase
    .from("marketplace_listings")
    .delete()
    .eq("business_id", conn.business_id)
    .eq("connection_id", conn.id);
  if (listings.error) {
    return { ok: false, ...deleted, error: listings.error.message };
  }
  deleted.deletedListings += listings.count ?? 0;

  if (shopDomain) {
    const requests = await supabase
      .from("shopify_privacy_requests")
      .delete()
      .eq("business_id", conn.business_id)
      .eq("shop_domain", shopDomain);
    if (requests.error) {
      return { ok: false, ...deleted, error: requests.error.message };
    }
  }

  const creds = await supabase
    .from("marketplace_credentials")
    .delete()
    .eq("connection_id", conn.id);
  if (creds.error) return { ok: false, ...deleted, error: creds.error.message };

  const patched = await supabase
    .from("marketplace_connections")
    .update({
      status: "disconnected",
      account_identifier: "[redacted-shop]",
      settings: {},
      auth_error: "Shopify shop data erased after app uninstall.",
    })
    .eq("id", conn.id)
    .eq("business_id", conn.business_id);
  if (patched.error) {
    return { ok: false, ...deleted, error: patched.error.message };
  }

  return { ok: true, ...deleted };
}

/**
 * shop/redact: erase the shop's Shopify data after uninstall. Removes stored
 * credentials, order records (including customer data), and published listing
 * links for the shop, then disconnects and anonymizes the connection.
 */
export async function handleShopifyShopRedact(
  supabase: SupabaseClient,
  payload: ShopifyPrivacyPayload
): Promise<ShopifyPrivacyResult> {
  const result = emptyResult();
  const connections = await loadShopifyConnections(supabase, payload.shopDomain);
  if (connections.error) return { ...result, ok: false, error: connections.error };
  result.matchedConnections = connections.rows.length;

  for (const conn of connections.rows) {
    const purged = await purgeShopifyShopData(
      supabase,
      conn,
      payload.shopDomain
    );
    if (!purged.ok) {
      return { ...result, ok: false, error: purged.error };
    }
    result.deletedOrders += purged.deletedOrders;
    result.deletedListings += purged.deletedListings;
  }

  logEvent("info", "shopify_shop_redact", {
    category: "webhook",
    provider: "shopify",
    shopDomain: payload.shopDomain,
    shopId: payload.shopId,
    matchedConnections: result.matchedConnections,
    deletedOrders: result.deletedOrders,
    deletedListings: result.deletedListings,
  });
  return result;
}
