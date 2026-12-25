"use client";

import { useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Download,
  Loader2,
  PackageCheck,
  Play,
  Printer,
  Search,
  X,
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
import { Input } from "@/components/ui/input";
import {
  ClearFiltersButton,
  SortableHeader,
  TableColumnsMenu,
  TablePagination,
  useSortableRows,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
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

const BATCH_COLUMNS: TableColumnDef[] = [
  { id: "location", label: "Location", locked: true },
  { id: "order", label: "Order / Marketplace" },
  { id: "card", label: "Card / Set" },
  { id: "cardNumber", label: "Card #" },
  { id: "condition", label: "Condition" },
  { id: "sku", label: "SKU" },
  { id: "required", label: "Req" },
  { id: "picked", label: "Picked" },
];

type BatchItem = PickListDisplayItem & {
  locationPath: string | null;
  cardName: string;
};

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
  const [itemSearch, setItemSearch] = useState("");
  const [itemPage, setItemPage] = useState(1);
  const prefs = useTablePrefs("pick-batch", BATCH_COLUMNS, { defaultPageSize: 25 });

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return items as BatchItem[];
    return (items as BatchItem[]).filter((item) => {
      const haystack = [
        item.locationPath ?? "",
        orderNumberFor(item),
        item.order?.marketplace ?? "",
        item.cardName,
        item.inventory_item?.set_name ?? "",
        item.inventory_item?.card_number ?? item.order_item?.card_number ?? "",
        item.inventory_item?.condition ?? "",
        item.inventory_item?.sku ?? item.order_item?.sku ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [items, itemSearch]);

  const batchAccessors = useMemo(
    () => ({
      location: (row: BatchItem) => row.locationPath ?? "",
      order: (row: BatchItem) => orderNumberFor(row),
      card: (row: BatchItem) => row.cardName,
      cardNumber: (row: BatchItem) =>
        row.inventory_item?.card_number || row.order_item?.card_number || "",
      condition: (row: BatchItem) => row.inventory_item?.condition ?? "",
      sku: (row: BatchItem) =>
        row.inventory_item?.sku || row.order_item?.sku || "",
      required: (row: BatchItem) => row.quantity_required,
      picked: (row: BatchItem) => row.quantity_picked,
    }),
    []
  );
  const { sortedRows, sortKey, sortDirection, toggleSort } =
    useSortableRows<BatchItem>(filteredItems, batchAccessors);
  const pageCount = Math.max(1, Math.ceil(sortedRows.length / prefs.pageSize));
  const safePage = Math.min(itemPage, pageCount);
  const pagedItems = sortedRows.slice(
    (safePage - 1) * prefs.pageSize,
    safePage * prefs.pageSize
  );
  const rowPad = prefs.density === "compact" ? "h-9 py-1.5" : "h-11 py-2.5";
  const visibleColumnCount =
    1 +
    (prefs.isVisible("location") ? 1 : 0) +
    (prefs.isVisible("order") ? 1 : 0) +
    (prefs.isVisible("card") ? 1 : 0) +
    (prefs.isVisible("cardNumber") ? 1 : 0) +
    (prefs.isVisible("condition") ? 1 : 0) +
    (prefs.isVisible("sku") ? 1 : 0) +
    (prefs.isVisible("required") ? 1 : 0) +
    (prefs.isVisible("picked") ? 1 : 0);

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
          <div className="flex flex-col gap-2 border-y bg-muted/15 px-3 py-2 sm:flex-row sm:items-center sm:justify-between print:hidden">
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={itemSearch}
                onChange={(e) => {
                  setItemSearch(e.target.value);
                  setItemPage(1);
                }}
                placeholder="Search location, card, SKU, order…"
                aria-label={`Search items in batch ${batchNumber}`}
                className="h-8 pl-8 pr-7 text-xs"
              />
              {itemSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setItemSearch("");
                    setItemPage(1);
                  }}
                  aria-label="Clear batch search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ClearFiltersButton
                show={Boolean(itemSearch)}
                onClick={() => {
                  setItemSearch("");
                  setItemPage(1);
                }}
              />
              <TableColumnsMenu columns={BATCH_COLUMNS} prefs={prefs} />
            </div>
          </div>
          <div className="table-scroll max-h-[520px] overflow-y-auto">
            <table className="w-full min-w-[980px] text-xs">
              <thead className="sticky top-0 z-10 border-y bg-muted/95 text-left text-[11px] text-muted-foreground backdrop-blur">
                <tr>
                  <th className="w-9 px-3 py-2 font-medium">✓</th>
                  {prefs.isVisible("location") && (
                    <SortableHeader label="Location" columnKey="location" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} />
                  )}
                  {prefs.isVisible("order") && (
                    <SortableHeader label="Order / Marketplace" columnKey="order" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} />
                  )}
                  {prefs.isVisible("card") && (
                    <SortableHeader label="Card / Set" columnKey="card" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} />
                  )}
                  {prefs.isVisible("cardNumber") && (
                    <SortableHeader label="Card #" columnKey="cardNumber" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} />
                  )}
                  {prefs.isVisible("condition") && (
                    <SortableHeader label="Condition" columnKey="condition" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} />
                  )}
                  {prefs.isVisible("sku") && (
                    <SortableHeader label="SKU" columnKey="sku" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} />
                  )}
                  {prefs.isVisible("required") && (
                    <SortableHeader label="Req" columnKey="required" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} align="right" />
                  )}
                  {prefs.isVisible("picked") && (
                    <SortableHeader label="Picked" columnKey="picked" sortKey={sortKey} sortDirection={sortDirection} onSort={toggleSort} align="right" />
                  )}
                </tr>
              </thead>
              <tbody className="divide-y">
                {pagedItems.length === 0 ? (
                  <tr>
                    <td colSpan={visibleColumnCount} className="px-3 py-8 text-center text-muted-foreground">
                      {itemSearch
                        ? "No items match this search. Clear the search to see all items."
                        : "No items in this pick batch."}
                    </td>
                  </tr>
                ) : (
                  pagedItems.map((item) => {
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
                      <tr key={item.id} className={`table-row-hover align-middle hover:bg-muted/30 ${rowPad}`}>
                        <td className={`px-3 ${rowPad}`}>
                          <input
                            type="checkbox"
                            checked={item.is_picked}
                            readOnly
                            aria-label={`Picked ${cardName}`}
                            className="h-4 w-4 accent-primary"
                          />
                        </td>
                        {prefs.isVisible("location") && (
                          <td className={`px-2 ${rowPad} font-medium`}>
                            {item.locationPath || item.location_path || "Unassigned"}
                          </td>
                        )}
                        {prefs.isVisible("order") && (
                          <td className={`px-2 ${rowPad}`}>
                            <span className="block font-mono text-[11px]" title={orderNumber}>
                              {formatOrderNumberLabel(orderNumber)}
                            </span>
                            <span className="block text-[10px] text-muted-foreground">
                              {formatMarketplace(item.order?.marketplace)}
                            </span>
                          </td>
                        )}
                        {prefs.isVisible("card") && (
                          <td className={`max-w-[240px] px-2 ${rowPad}`}>
                            <span className="block break-words font-medium" title={cardName}>{cardName}</span>
                            <span className="block break-words text-[10px] text-muted-foreground" title={setName}>
                              {setName}
                            </span>
                          </td>
                        )}
                        {prefs.isVisible("cardNumber") && (
                          <td className={`whitespace-nowrap px-2 ${rowPad}`}>{cardNumber}</td>
                        )}
                        {prefs.isVisible("condition") && (
                          <td className={`px-2 ${rowPad}`}>{formatCondition(condition)}</td>
                        )}
                        {prefs.isVisible("sku") && (
                          <td className={`px-2 ${rowPad} font-mono text-[11px]`}>{sku}</td>
                        )}
                        {prefs.isVisible("required") && (
                          <td className={`px-2 ${rowPad} text-right font-semibold tabular-nums`}>
                            {item.quantity_required}
                          </td>
                        )}
                        {prefs.isVisible("picked") && (
                          <td className={`px-2 ${rowPad} text-right`}>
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
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {sortedRows.length > prefs.pageSize && (
            <TablePagination
              page={safePage}
              pageCount={pageCount}
              pageSize={prefs.pageSize}
              total={sortedRows.length}
              onPageChange={(next) => setItemPage(next)}
              onPageSizeChange={(size) => {
                prefs.setPageSize(size);
                setItemPage(1);
              }}
            />
          )}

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
