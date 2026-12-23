"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Download,
  Loader2,
  PackageCheck,
  Play,
  Printer,
} from "lucide-react";
import {
  exportPickListToCsv,
  formatOrderNumberLabel,
  normalizePickListStatus,
  PICK_LIST_STATUS_LABELS,
  sortPickListByLocation,
} from "@/lib/orders/helpers";
import type {
  PickListAction,
  PickListDisplayItem,
  PickListRecord,
} from "@/lib/orders/picking";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

function formatMarketplace(value?: string | null): string {
  if (!value) return "—";
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatCondition(value?: string | null): string {
  if (!value) return "—";
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function orderNumberFor(item: PickListDisplayItem): string {
  return item.order?.order_number || item.order?.external_order_id || "—";
}

export function PickBatchCard({
  pickList,
  busyAction,
  expanded,
  onToggle,
  onAction,
  onPrint,
}: {
  pickList: PickListRecord;
  busyAction: string | null;
  expanded: boolean;
  onToggle: () => void;
  onAction: (pickList: PickListRecord, input: PickListAction) => Promise<void>;
  onPrint: (pickList: PickListRecord) => void;
}) {
  const status = normalizePickListStatus(pickList.status);
  const items = sortPickListByLocation(
    (pickList.items ?? []).map((item) => ({
      ...item,
      locationPath: item.location_path,
      cardName:
        item.inventory_item?.card_name ||
        item.order_item?.card_name ||
        "Unknown item",
    }))
  );
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>({});

  const orderNumbers = Array.from(
    new Set(
      items
        .map((item) => orderNumberFor(item))
        .filter((value) => Boolean(value) && value !== "—")
    )
  );
  const marketplaces = Array.from(
    new Set(
      items
        .map((item) => item.order?.marketplace)
        .filter((value): value is string => Boolean(value))
    )
  );
  const totalRequired = items.reduce((sum, item) => sum + item.quantity_required, 0);
  const totalPicked = items.reduce((sum, item) => sum + item.quantity_picked, 0);
  const shortages = items.filter(
    (item) => item.quantity_picked < item.quantity_required
  ).length;
  const batchNumber = pickList.batch_number || "Unnumbered batch";
  const printCount = Number(pickList.print_count ?? 0);
  const isPacked = status === "packed";
  const isBusy = busyAction === pickList.id;
  const canConfirm = status === "ready" || status === "picking";
  const containsInternalId = /[0-9a-f]{8}-[0-9a-f]{4}/i.test(pickList.name);

  function handleExportCsv() {
    const csv = exportPickListToCsv(
      items.map((item) => ({
        id: item.id,
        orderNumber: orderNumberFor(item),
        sku: item.inventory_item?.sku ?? item.order_item?.sku ?? "",
        cardName:
          item.inventory_item?.card_name ||
          item.order_item?.card_name ||
          "",
        cardNumber:
          item.inventory_item?.card_number ||
          item.order_item?.card_number ||
          "",
        quantityRequired: item.quantity_required,
        quantityPicked: item.quantity_picked,
        locationPath: item.location_path,
        isPicked: item.is_picked,
      }))
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${batchNumber.replace(/[^a-z0-9-_]+/gi, "-")}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function handleConfirm() {
    await onAction(pickList, {
      action: "confirm_quantities",
      items: items.map((item) => ({
        itemId: item.id,
        quantityPicked: Math.max(
          0,
          Number(quantityDrafts[item.id] ?? item.quantity_picked ?? 0) || 0
        ),
      })),
    });
  }

  return (
    <Card className="shadow-xs">
      <CardHeader className="py-3">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            className="flex min-w-0 flex-1 items-start gap-2 text-left"
          >
            <ChevronDown
              className={`mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${
                expanded ? "" : "-rotate-90"
              }`}
            />
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-1.5">
                <CardTitle className="text-sm font-semibold">
                  Batch {batchNumber}
                </CardTitle>
                <Badge
                  variant={status === "packed" ? "default" : "secondary"}
                  className="text-[10px]"
                >
                  {PICK_LIST_STATUS_LABELS[status] ?? status}
                </Badge>
                {printCount > 0 ? (
                  <Badge variant="outline" className="text-[10px]">
                    Printed {printCount}×
                  </Badge>
                ) : null}
                {shortages > 0 && !isPacked ? (
                  <Badge
                    variant="outline"
                    className="border-amber-300 text-[10px] text-amber-700 dark:border-amber-700 dark:text-amber-400"
                  >
                    {shortages} shortage line(s)
                  </Badge>
                ) : null}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                <span>
                  Orders:{" "}
                  <span className="font-mono font-medium text-foreground">
                    {orderNumbers.length > 0
                      ? orderNumbers.map(formatOrderNumberLabel).join(", ")
                      : "—"}
                  </span>
                </span>
                <span>·</span>
                <span>{marketplaces.map(formatMarketplace).join(", ") || "—"}</span>
                <span>·</span>
                <span>
                  {items.length} line(s) · {totalPicked}/{totalRequired} units picked
                </span>
                <span>·</span>
                <span>
                  {new Date(pickList.created_at).toLocaleDateString()}
                </span>
                {!containsInternalId && pickList.name ? (
                  <>
                    <span>·</span>
                    <span className="truncate">{pickList.name}</span>
                  </>
                ) : null}
              </span>
            </span>
          </button>

          <div className="flex flex-wrap gap-1.5 lg:justify-end">
            {status === "ready" ? (
              <Button
                size="xs"
                variant="outline"
                disabled={isBusy}
                onClick={() => onAction(pickList, { action: "start_picking" })}
              >
                {isBusy ? (
                  <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="mr-1 h-3.5 w-3.5" />
                )}
                Start Picking
              </Button>
            ) : null}
            {status === "picking" ? (
              <Button
                size="xs"
                variant="outline"
                disabled={isBusy}
                onClick={() => onAction(pickList, { action: "mark_picked" })}
              >
                {isBusy ? (
                  <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ClipboardCheck className="mr-1 h-3.5 w-3.5" />
                )}
                Mark Picked
              </Button>
            ) : null}
            {status === "picked" ? (
              <Button
                size="xs"
                variant="outline"
                disabled={isBusy}
                onClick={() => onAction(pickList, { action: "mark_packed" })}
              >
                {isBusy ? (
                  <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <PackageCheck className="mr-1 h-3.5 w-3.5" />
                )}
                Mark Packed
              </Button>
            ) : null}
            <Button
              size="xs"
              variant={status === "ready" ? "default" : "outline"}
              disabled={isBusy}
              onClick={() => onPrint(pickList)}
            >
              <Printer className="mr-1 h-3.5 w-3.5" />
              {printCount > 0 ? "Reprint Pick List" : "Print Pick List"}
            </Button>
          </div>
        </div>
      </CardHeader>

      {expanded ? (
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-y bg-muted/40 text-left text-[11px] text-muted-foreground">
                <tr>
                  <th className="w-9 px-3 py-2 font-medium">✓</th>
                  <th className="px-2 py-2 font-medium">Location</th>
                  <th className="px-2 py-2 font-medium">Order / Marketplace</th>
                  <th className="px-2 py-2 font-medium">Card / Set</th>
                  <th className="px-2 py-2 font-medium">Card #</th>
                  <th className="px-2 py-2 font-medium">Condition</th>
                  <th className="px-2 py-2 font-medium">SKU</th>
                  <th className="px-2 py-2 text-right font-medium">Req</th>
                  <th className="px-2 py-2 text-right font-medium">Picked</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-3 py-6 text-center text-muted-foreground">
                      No items in this pick batch.
                    </td>
                  </tr>
                ) : (
                  items.map((item) => {
                    const cardName =
                      item.inventory_item?.card_name ||
                      item.order_item?.card_name ||
                      "Unknown item";
                    const setName = item.inventory_item?.set_name || "—";
                    const cardNumber =
                      item.inventory_item?.card_number ||
                      item.order_item?.card_number ||
                      "—";
                    const condition = item.inventory_item?.condition || "—";
                    const sku = item.inventory_item?.sku || item.order_item?.sku || "—";
                    const orderNumber = orderNumberFor(item);
                    return (
                      <tr key={item.id} className="align-middle">
                        <td className="h-11 px-3 py-2">
                          <input
                            type="checkbox"
                            checked={item.is_picked}
                            readOnly
                            aria-label={`Picked ${cardName}`}
                            className="h-4 w-4"
                          />
                        </td>
                        <td className="h-11 px-2 py-2 font-medium">
                          {item.location_path || "Unassigned"}
                        </td>
                        <td className="h-11 px-2 py-2">
                          <span className="block font-mono text-[11px]">
                            {formatOrderNumberLabel(orderNumber)}
                          </span>
                          <span className="block text-[10px] text-muted-foreground">
                            {formatMarketplace(item.order?.marketplace)}
                          </span>
                        </td>
                        <td className="h-11 max-w-[210px] px-2 py-2">
                          <span className="block truncate font-medium">{cardName}</span>
                          <span className="block truncate text-[10px] text-muted-foreground">
                            {setName}
                          </span>
                        </td>
                        <td className="h-11 px-2 py-2">{cardNumber}</td>
                        <td className="h-11 px-2 py-2">{formatCondition(condition)}</td>
                        <td className="h-11 px-2 py-2 font-mono text-[11px]">{sku}</td>
                        <td className="h-11 px-2 py-2 text-right font-semibold tabular-nums">
                          {item.quantity_required}
                        </td>
                        <td className="h-11 px-2 py-2 text-right">
                          {canConfirm ? (
                            <input
                              type="number"
                              min={0}
                              max={item.quantity_required}
                              value={
                                quantityDrafts[item.id] ??
                                String(item.quantity_picked ?? 0)
                              }
                              onChange={(event) =>
                                setQuantityDrafts((prev) => ({
                                  ...prev,
                                  [item.id]: event.target.value,
                                }))
                              }
                              aria-label={`Picked quantity for ${cardName} on order ${orderNumber}`}
                              className="h-7 w-16 rounded-md border border-input bg-background px-1.5 text-right text-xs tabular-nums"
                            />
                          ) : (
                            <span className="font-medium tabular-nums">
                              {item.quantity_picked}
                              {item.quantity_picked < item.quantity_required ? (
                                <span className="ml-1 text-[10px] text-amber-700 dark:text-amber-400">
                                  short
                                </span>
                              ) : null}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2">
            {canConfirm ? (
              <p className="text-[11px] text-muted-foreground">
                Enter actual picked quantities. Partial quantities and shortages are allowed.
              </p>
            ) : (
              <span className="text-[11px] text-muted-foreground">
                Batch completed.
              </span>
            )}
            <div className="flex flex-wrap gap-1.5">
              <Button size="xs" variant="outline" onClick={handleExportCsv}>
                <Download className="mr-1 h-3.5 w-3.5" />
                Export CSV
              </Button>
              {canConfirm ? (
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={isBusy || items.length === 0}
                  onClick={handleConfirm}
                >
                  {isBusy ? (
                    <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                  )}
                  Confirm Picked Quantities
                </Button>
              ) : null}
            </div>
          </div>
        </CardContent>
      ) : null}
    </Card>
  );
}
