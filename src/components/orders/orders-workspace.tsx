"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Plus,
} from "lucide-react";
import {
  ORDER_STATUS_LABELS,
  type OrderStatus,
} from "@/lib/orders/helpers";
import { PageHeader } from "@/components/shared/page-header";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";

interface OrderItemRow {
  id: string;
  sku: string | null;
  card_name: string;
  card_number: string | null;
  quantity: number;
  unit_price: number;
  location_snapshot: string | null;
}

interface OrderRow {
  id: string;
  marketplace: string;
  external_order_id: string;
  order_date: string;
  customer_reference: string | null;
  total_value: number;
  currency: string;
  order_status: OrderStatus;
  fulfillment_status: string;
  items: OrderItemRow[];
}

interface InventoryOption {
  id: string;
  sku: string;
  card_name: string;
  quantity: number;
  reserved_quantity: number;
  listing_price: number | null;
  estimated_market_value: number | null;
}

interface OrdersWorkspaceProps {
  initialOrders: OrderRow[];
  inventoryItems: InventoryOption[];
  businessName: string;
  baseCurrency: string;
}

export function OrdersWorkspace({
  initialOrders,
  inventoryItems,
  businessName,
  baseCurrency,
}: OrdersWorkspaceProps) {
  const router = useRouter();
  const [orders, setOrders] = useState<OrderRow[]>(initialOrders);
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(
    new Set()
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Record/Import Order form
  const [marketplace, setMarketplace] = useState("ebay");
  const [externalOrderId, setExternalOrderId] = useState("");
  const [customerRef, setCustomerRef] = useState("");
  const [selectedInvId, setSelectedInvId] = useState(
    inventoryItems[0]?.id ?? ""
  );
  const [orderQty, setOrderQty] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");

  async function refreshOrders() {
    const res = await fetch("/api/orders");
    if (res.ok) {
      const json = await res.json();
      setOrders(json.orders ?? []);
    }
  }

  async function handleCreateOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedInvId) return;
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const inv = inventoryItems.find((i) => i.id === selectedInvId);
      const price = unitPrice
        ? Number(unitPrice)
        : Number(inv?.listing_price ?? inv?.estimated_market_value ?? 0);

      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          marketplace,
          external_order_id: externalOrderId.trim(),
          customer_reference: customerRef.trim() || null,
          currency: baseCurrency,
          items: [
            {
              inventory_item_id: selectedInvId,
              quantity: Math.max(1, Number(orderQty) || 1),
              unit_price: price,
            },
          ],
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not record order.");
        return;
      }
      setCreateOpen(false);
      setExternalOrderId("");
      setCustomerRef("");
      setUnitPrice("");
      setInfo(
        json.duplicate
          ? json.message
          : `Recorded ${marketplace.toUpperCase()} order ${json.order.external_order_id} and reserved stock.`
      );
      await refreshOrders();
    } finally {
      setBusy(false);
    }
  }

  async function handleStatusChange(orderId: string, nextStatus: OrderStatus) {
    setError(null);
    setInfo(null);
    const res = await fetch(`/api/orders/${orderId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order_status: nextStatus }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "Could not update order status.");
      return;
    }
    setInfo(`Order updated to ${ORDER_STATUS_LABELS[nextStatus]}.`);
    await refreshOrders();
  }

  async function handleGeneratePickList() {
    if (selectedOrderIds.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/pick-lists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listType: selectedOrderIds.size === 1 ? "individual" : "batch",
          orderIds: Array.from(selectedOrderIds),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Failed to generate pick list.");
        return;
      }
      setSelectedOrderIds(new Set());
      router.push("/pick-lists");
    } finally {
      setBusy(false);
    }
  }

  const visibleOrders = orders.filter((o) =>
    statusFilter === "all" ? true : o.order_status === statusFilter
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Orders"
        description={`${businessName} · Centralized marketplace orders with idempotent stock reservation, fulfillment ledger, and batch pick lists.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Orders" },
        ]}
        actions={
          <div className="flex flex-wrap gap-2">
            {selectedOrderIds.size > 0 && (
              <Button
                size="sm"
                variant="secondary"
                className="h-9"
                disabled={busy}
                onClick={handleGeneratePickList}
              >
                {busy ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ClipboardList className="mr-1.5 h-3.5 w-3.5" />
                )}
                Generate Pick List ({selectedOrderIds.size})
              </Button>
            )}
            <Button size="sm" className="h-9" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Record / Import Order
            </Button>
          </div>
        }
      />

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {info && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{info}</AlertDescription>
        </Alert>
      )}

      <Card className="shadow-xs">
        <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">
            Orders ({visibleOrders.length})
          </CardTitle>
          <Select
            items={{ all: "All Statuses", ...ORDER_STATUS_LABELS }}
            value={statusFilter}
            onValueChange={(v) => {
              if (v) setStatusFilter(v);
            }}
          >
            <SelectTrigger className="h-8 w-48 text-xs" aria-label="Filter orders by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              {Object.entries(ORDER_STATUS_LABELS).map(([k, label]) => (
                <SelectItem key={k} value={k}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 border-y bg-muted/95 backdrop-blur text-xs text-muted-foreground">
                <tr>
                  <th className="w-10 px-3 py-2 text-left" />
                  <th className="px-3 py-2 text-left font-medium">
                    Marketplace / ID
                  </th>
                  <th className="px-3 py-2 text-left font-medium">Customer</th>
                  <th className="px-3 py-2 text-left font-medium">Items</th>
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                  <th className="px-3 py-2 text-left font-medium">Location</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {visibleOrders.length === 0 ? (
                  <TableEmptyRow
                    colSpan={7}
                    title="No orders found"
                    description="Record a marketplace order above or connect eBay OAuth to sync orders."
                  />
                ) : (
                  visibleOrders.map((order) => (
                    <tr key={order.id} className="hover:bg-muted/30">
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={selectedOrderIds.has(order.id)}
                          disabled={
                            order.order_status === "canceled" ||
                            order.order_status === "completed"
                          }
                          onChange={() => {
                            setSelectedOrderIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(order.id)) next.delete(order.id);
                              else next.add(order.id);
                              return next;
                            });
                          }}
                          aria-label={`Select order ${order.external_order_id}`}
                        />
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        <p className="font-mono font-medium">
                          {order.external_order_id}
                        </p>
                        <p className="text-[11px] uppercase text-muted-foreground">
                          {order.marketplace} ·{" "}
                          {new Date(order.order_date).toLocaleDateString()}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        {order.customer_reference || "—"}
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        {(order.items ?? []).map((it) => (
                          <div key={it.id} className="truncate max-w-[220px]">
                            <span className="font-medium">
                              {it.quantity}× {it.card_name}
                            </span>
                            {it.sku && (
                              <span className="ml-1 font-mono text-[10px] text-muted-foreground">
                                ({it.sku})
                              </span>
                            )}
                          </div>
                        ))}
                      </td>
                      <td className="px-3 py-2.5 text-right text-xs font-medium tabular-nums">
                        {order.currency} ${Number(order.total_value).toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-muted-foreground">
                        {order.items?.[0]?.location_snapshot || "Unassigned"}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <Select
                            value={order.order_status}
                            onValueChange={(v) => {
                              if (v)
                                handleStatusChange(order.id, v as OrderStatus);
                            }}
                          >
                            <SelectTrigger className="h-7 w-40 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Object.entries(ORDER_STATUS_LABELS).map(
                                ([k, label]) => (
                                  <SelectItem key={k} value={k}>
                                    {label}
                                  </SelectItem>
                                )
                              )}
                            </SelectContent>
                          </Select>
                          <Badge
                            variant="outline"
                            className="capitalize text-[10px] hidden xl:inline-flex"
                          >
                            {order.fulfillment_status}
                          </Badge>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Record / Import Order Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Record / Import Marketplace Order</DialogTitle>
            <DialogDescription>
              Reserves available inventory atomically and deduplicates by
              Marketplace + External Order ID.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateOrder} className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Marketplace</Label>
                <Select
                  value={marketplace}
                  onValueChange={(v) => {
                    if (v) setMarketplace(v);
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ebay">eBay</SelectItem>
                    <SelectItem value="tcgplayer">TCGplayer</SelectItem>
                    <SelectItem value="shopify">Shopify</SelectItem>
                    <SelectItem value="whatnot">Whatnot</SelectItem>
                    <SelectItem value="mana_pool">Mana Pool</SelectItem>
                    <SelectItem value="in_store">In-Store / Direct</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">External Order ID</Label>
                <Input
                  required
                  className="h-8 text-xs font-mono"
                  placeholder="e.g. EBAY-10492"
                  value={externalOrderId}
                  onChange={(e) => setExternalOrderId(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Customer Reference (optional)</Label>
              <Input
                className="h-8 text-xs"
                placeholder="Buyer handle or reference"
                value={customerRef}
                onChange={(e) => setCustomerRef(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Inventory Card</Label>
              <Select
                value={selectedInvId}
                onValueChange={(v) => {
                  if (v) setSelectedInvId(v);
                }}
              >
                <SelectTrigger className="h-8 text-xs w-full">
                  <SelectValue placeholder="Select in-stock card" />
                </SelectTrigger>
                <SelectContent>
                  {inventoryItems.map((inv) => {
                    const avail = Math.max(
                      0,
                      inv.quantity - inv.reserved_quantity
                    );
                    return (
                      <SelectItem key={inv.id} value={inv.id}>
                        {inv.card_name} ({inv.sku}) — Avail: {avail}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Quantity</Label>
                <Input
                  type="number"
                  min={1}
                  required
                  className="h-8 text-xs"
                  value={orderQty}
                  onChange={(e) => setOrderQty(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">
                  Selling Price ({baseCurrency})
                </Label>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  className="h-8 text-xs"
                  placeholder="Uses list price if blank"
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(e.target.value)}
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy || !externalOrderId.trim() || !selectedInvId}
              >
                {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Save Order &amp; Reserve Stock
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
