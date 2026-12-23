import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchShopifyShopInfo } from "@/lib/marketplaces/shopify-api";
import { getValidShopifyConnection } from "@/lib/marketplaces/shopify-workflows";
import { logEvent, redactSensitiveText } from "@/lib/monitoring/logger";

/**
 * Delivers a Shopify customers/data_request to the merchant by email so the
 * request is not visible only inside Settings.
 *
 * Email uses Resend's HTTPS API. Configure:
 *   RESEND_API_KEY       - API key from resend.com
 *   PRIVACY_EMAIL_FROM   - verified sender, e.g. "DeckLedger <privacy@yourdomain.com>"
 *
 * Recipient order:
 *   1. The Shopify store contact email from the Admin API (shop.email)
 *   2. Owner/admin profile email for the workspace
 */

export type PrivacyNotificationStatus =
  | "not_attempted"
  | "sent"
  | "not_configured"
  | "no_recipient"
  | "failed";

export interface PrivacyNotificationResult {
  status: PrivacyNotificationStatus;
  channel: string | null;
  error?: string;
}

export interface NotifyOrder {
  external_order_id?: string | null;
  order_date?: string | null;
  currency?: string | null;
  total_value?: number | null;
  order_status?: string | null;
  fulfillment_status?: string | null;
  items?: Array<{
    card_name?: string | null;
    sku?: string | null;
    quantity?: number | null;
    unit_price?: number | null;
  }>;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function resolveMerchantEmail(
  supabase: SupabaseClient,
  businessId: string,
  connectionId: string
): Promise<string | null> {
  try {
    const ctx = await getValidShopifyConnection(supabase, businessId, connectionId);
    if (ctx.ok && ctx.shopDomain && ctx.accessToken) {
      const info = await fetchShopifyShopInfo(ctx.shopDomain, ctx.accessToken);
      const email = info.ok && info.data ? info.data.email?.trim() : "";
      if (email && email.includes("@")) return email;
    }
  } catch {
    // Fall back to workspace owner/admin email below.
  }

  try {
    const { data: members } = await supabase
      .from("business_members")
      .select("user_id")
      .eq("business_id", businessId)
      .in("role", ["owner", "admin"]);
    const ids = ((members ?? []) as Array<{ user_id: string }>).map((m) => m.user_id);
    if (ids.length > 0) {
      const { data: profiles } = await supabase
        .from("profiles")
        .select("email")
        .in("id", ids);
      const email = ((profiles ?? []) as Array<{ email?: string | null }>)
        .map((p) => p.email?.trim() || "")
        .find((value) => value.includes("@"));
      if (email) return email;
    }
  } catch {
    // No fallback email available.
  }
  return null;
}

export async function notifyMerchantOfCustomerDataRequest(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    connectionId: string;
    shopDomain: string;
    requestRowId: string;
    dataRequestId: string | null;
    customerEmail: string | null;
    orderData: NotifyOrder[];
  }
): Promise<PrivacyNotificationResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.PRIVACY_EMAIL_FROM?.trim();
  if (!apiKey || !from) {
    return {
      status: "not_configured",
      channel: null,
      error: "Email delivery is not configured. Set RESEND_API_KEY and PRIVACY_EMAIL_FROM.",
    };
  }

  const to = await resolveMerchantEmail(
    supabase,
    params.businessId,
    params.connectionId
  );
  if (!to) {
    return {
      status: "no_recipient",
      channel: "email",
      error: "No merchant email found on the Shopify shop or workspace owners/admins.",
    };
  }

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL?.trim() || "").replace(/\/+$/, "");
  const settingsUrl = appUrl ? `${appUrl}/settings?section=privacy` : "/settings?section=privacy";
  const orderCount = params.orderData.length;
  const subject = `Shopify customer data request: ${orderCount} order(s) from ${params.shopDomain}`;

  const textLines: string[] = [
    "DeckLedger received a Shopify customers/data_request webhook.",
    "",
    `Shop: ${params.shopDomain}`,
    `Data request ID: ${params.dataRequestId ?? "not provided"}`,
    `Customer email: ${params.customerEmail ?? "not provided"}`,
    `Matched orders: ${orderCount}`,
    "",
  ];
  for (const order of params.orderData) {
    textLines.push(
      `Order ${order.external_order_id ?? "—"} · ${order.order_date ?? "—"} · ${order.order_status ?? "—"} / ${order.fulfillment_status ?? "—"} · ${order.currency ?? ""} ${order.total_value ?? ""}`
    );
    for (const item of order.items ?? []) {
      textLines.push(
        `  - ${item.card_name ?? "Item"}${item.sku ? ` (${item.sku})` : ""} x ${item.quantity ?? 0} @ ${item.unit_price ?? "—"}`
      );
    }
  }
  textLines.push(
    "",
    `Open Settings > Privacy Requests: ${settingsUrl}`,
    "Send this data to the customer, then mark the request handled to clear the stored email and payload."
  );

  const orderHtml = params.orderData
    .map((order) => {
      const items = (order.items ?? [])
        .map(
          (item) =>
            `<li>${escapeHtml(item.card_name || "Item")}${item.sku ? ` (${escapeHtml(item.sku)})` : ""} × ${escapeHtml(item.quantity ?? 0)} @ ${escapeHtml(item.unit_price ?? "—")}</li>`
        )
        .join("");
      return `<div style="margin:8px 0"><strong>Order ${escapeHtml(order.external_order_id ?? "—")}</strong> · ${escapeHtml(order.order_date ?? "—")} · ${escapeHtml(order.order_status ?? "—")} / ${escapeHtml(order.fulfillment_status ?? "—")} · ${escapeHtml(order.currency ?? "")} ${escapeHtml(order.total_value ?? "")}${
        items ? `<ul>${items}</ul>` : ""
      }</div>`;
    })
    .join("");

  const html = `<p>DeckLedger received a Shopify <strong>customers/data_request</strong> webhook.</p>
<p><strong>Shop:</strong> ${escapeHtml(params.shopDomain)}<br/>
<strong>Data request ID:</strong> ${escapeHtml(params.dataRequestId ?? "not provided")}<br/>
<strong>Customer email:</strong> ${escapeHtml(params.customerEmail ?? "not provided")}<br/>
<strong>Matched orders:</strong> ${orderCount}</p>
${orderHtml || "<p>No matching DeckLedger orders were found.</p>"}
<p><a href="${escapeHtml(settingsUrl)}">Open Settings &gt; Privacy Requests</a>. Send this data to the customer, then mark the request handled to clear the stored email and payload.</p>`;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        text: textLines.join("\n"),
        html,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const error = redactSensitiveText(
        `Email provider returned HTTP ${res.status}. ${body.slice(0, 200)}`
      );
      return { status: "failed", channel: "email", error };
    }
    return { status: "sent", channel: "email" };
  } catch (err) {
    return {
      status: "failed",
      channel: "email",
      error: redactSensitiveText(
        err instanceof Error ? err.message : "Email delivery failed."
      ),
    };
  }
}

export async function recordPrivacyNotification(
  supabase: SupabaseClient,
  params: {
    businessId: string;
    requestRowId: string;
    result: PrivacyNotificationResult;
  }
): Promise<void> {
  const { error } = await supabase
    .from("shopify_privacy_requests")
    .update({
      notification_status: params.result.status,
      notification_channel: params.result.channel,
      notified_at: params.result.status === "sent" ? new Date().toISOString() : null,
      notification_error: params.result.error
        ? params.result.error.slice(0, 500)
        : null,
    })
    .eq("id", params.requestRowId)
    .eq("business_id", params.businessId);
  if (error) {
    logEvent("warn", "shopify_privacy_notification_record_failed", {
      category: "webhook",
      provider: "shopify",
      message: error.message,
    });
  }
}
