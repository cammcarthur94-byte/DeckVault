"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Download, Loader2, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatCurrencyValue } from "@/lib/pricing/currency";

function formatMoney(value: number, currency: string): string {
  return formatCurrencyValue(value, currency || "USD");
}

export interface ShopifyPrivacyOrderItem {
  card_name?: string | null;
  sku?: string | null;
  quantity?: number | null;
  unit_price?: number | null;
}

export interface ShopifyPrivacyOrderData {
  external_order_id?: string | null;
  order_date?: string | null;
  currency?: string | null;
  total_value?: number | null;
  order_status?: string | null;
  fulfillment_status?: string | null;
  items?: ShopifyPrivacyOrderItem[];
}

export interface ShopifyPrivacyRequestView {
  id: string;
  shop_domain: string;
  shopify_data_request_id: string | null;
  customer_email: string | null;
  order_references: string[];
  order_data: ShopifyPrivacyOrderData[];
  status: "pending" | "handled";
  requested_at: string;
  handled_at: string | null;
  notification_status?: string | null;
  notified_at?: string | null;
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function downloadRequestCsv(request: ShopifyPrivacyRequestView) {
  const header = [
    "shop_domain",
    "request_id",
    "customer_email",
    "order_reference",
    "order_date",
    "order_status",
    "fulfillment_status",
    "currency",
    "order_total",
    "card_name",
    "sku",
    "quantity",
    "unit_price",
  ];
  const escape = (value: unknown) => {
    const text = value == null ? "" : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows: string[] = [];
  for (const order of request.order_data ?? []) {
    const items = order.items && order.items.length > 0 ? order.items : [{}];
    for (const item of items) {
      rows.push(
        [
          request.shop_domain,
          request.shopify_data_request_id ?? request.id,
          request.customer_email ?? "",
          order.external_order_id ?? "",
          order.order_date ?? "",
          order.order_status ?? "",
          order.fulfillment_status ?? "",
          order.currency ?? "",
          order.total_value ?? "",
          item.card_name ?? "",
          item.sku ?? "",
          item.quantity ?? "",
          item.unit_price ?? "",
        ]
          .map(escape)
          .join(",")
      );
    }
  }
  const csv = [header.join(","), ...rows].join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `shopify-data-request-${request.shopify_data_request_id ?? request.id}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export function PrivacyRequestsSection({
  requests,
}: {
  requests: ShopifyPrivacyRequestView[];
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  async function markHandled(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/privacy/requests/${id}`, {
        method: "PATCH",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not update the request.");
        return;
      }
      router.refresh();
    } catch {
      setError("Network error while updating the request.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card className="shadow-xs">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold">
          Shopify customer data requests
        </CardTitle>
        <CardDescription className="text-xs">
          Orders that match a customer data request from Shopify. Download the
          data for the customer, then mark the request handled to remove the
          stored email and payload.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2.5">
        {error && (
          <p className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-xs text-destructive">
            {error}
          </p>
        )}
        {requests.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/80 bg-muted/10 px-4 py-10 text-center">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <p className="text-sm font-semibold">No customer data requests</p>
            <p className="max-w-sm text-xs text-muted-foreground">
              New Shopify privacy requests will appear here with the matching
              order data.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
          {requests.map((request) => {
            const expanded = expandedId === request.id;
            return (
              <div
                key={request.id}
                className="rounded-xl border p-3 text-xs transition-colors duration-150 hover:bg-muted/30"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-medium">
                        {request.customer_email ||
                          (request.status === "handled"
                            ? "Customer details cleared"
                            : "Customer")}
                      </span>
                      <Badge
                        variant="outline"
                        className={`text-[10px] capitalize ${
                          request.status === "handled"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                        }`}
                      >
                        {request.status}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground">
                      {request.shop_domain} · Requested {formatDate(request.requested_at)}
                      {request.shopify_data_request_id
                        ? ` · ID ${request.shopify_data_request_id}`
                        : ""}
                    </p>
                    <p className="text-muted-foreground">
                      {request.notification_status === "sent"
                        ? `Merchant emailed ${formatDate(request.notified_at ?? null)}`
                        : request.notification_status === "failed"
                          ? "Merchant email failed; see in-app request"
                          : request.notification_status === "not_configured"
                            ? "Email not configured; delivered in-app"
                            : "Merchant email not sent"}
                    </p>
                    <p className="text-muted-foreground">
                      {request.order_data.length} order(s) with data
                      {request.order_references.length > 0
                        ? ` · ${request.order_references.join(", ")}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {request.order_data.length > 0 && (
                      <>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => downloadRequestCsv(request)}
                        >
                          <Download className="mr-1 h-3.5 w-3.5" />
                          Download CSV
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => setExpandedId(expanded ? null : request.id)}
                        >
                          {expanded ? "Hide" : "View"} orders
                        </Button>
                      </>
                    )}
                    {request.status === "pending" && (
                      <Button
                        size="xs"
                        disabled={busyId === request.id}
                        onClick={() => void markHandled(request.id)}
                      >
                        {busyId === request.id ? (
                          <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                        )}
                        Mark handled
                      </Button>
                    )}
                  </div>
                </div>
                {expanded && request.order_data.length > 0 && (
                  <div className="mt-2 space-y-2 border-t pt-2">
                    {request.order_data.map((order, index) => (
                      <div key={`${order.external_order_id ?? index}`} className="space-y-1">
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                          <span className="font-medium">
                            Order {order.external_order_id ?? "—"}
                          </span>
                          <span className="text-muted-foreground">
                            {formatDate(order.order_date ?? null)}
                          </span>
                          <span className="text-muted-foreground capitalize">
                            {order.order_status ?? "—"} / {order.fulfillment_status ?? "—"}
                          </span>
                          <span>
                            {order.total_value != null
                              ? formatMoney(Number(order.total_value), order.currency || "USD")
                              : "Not set"}
                          </span>
                        </div>
                        {(order.items ?? []).length > 0 && (
                          <ul className="ml-3 list-disc space-y-0.5 text-muted-foreground">
                            {(order.items ?? []).map((item, itemIndex) => (
                              <li key={itemIndex}>
                                {item.card_name || "Item"}
                                {item.sku ? ` · ${item.sku}` : ""}
                                {item.quantity != null ? ` · qty ${item.quantity}` : ""}
                                {item.unit_price != null
                                  ? ` · ${formatMoney(Number(item.unit_price), order.currency || "USD")}`
                                  : ""}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {request.status === "handled" && request.handled_at && (
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    Handled {formatDate(request.handled_at)}. Stored customer
                    email and order payload were cleared.
                  </p>
                )}
              </div>
            );
          })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
