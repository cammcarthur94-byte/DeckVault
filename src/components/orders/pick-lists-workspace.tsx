"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Download,
  MapPin,
  Printer,
  ClipboardList,
  Search,
  X,
} from "lucide-react";
import {
  exportPickListToCsv,
  sortPickListByLocation,
} from "@/lib/orders/helpers";
import { PageHeader } from "@/components/shared/page-header";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import {
  ClearFiltersButton,
  SortableHeader,
  TableColumnsMenu,
  TablePagination,
  useSortableRows,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface PickListItemRow {
  id: string;
  location_path: string | null;
  quantity_required: number;
  quantity_picked: number;
  is_picked: boolean;
  picked_at: string | null;
  order: { external_order_id: string; marketplace: string } | null;
  order_item: {
    sku: string | null;
    card_name: string;
    card_number: string | null;
  } | null;
}

interface PickListRecord {
  id: string;
  name: string;
  list_type: "individual" | "batch";
  status: "open" | "in_progress" | "completed";
  completed_at: string | null;
  created_at: string;
  items: PickListItemRow[];
}

interface PickListsWorkspaceProps {
  initialPickLists: PickListRecord[];
  businessName: string;
}

const COLUMNS: TableColumnDef[] = [
  { id: "location", label: "Inventory Location", locked: true },
  { id: "order", label: "Order #" },
  { id: "sku", label: "SKU" },
  { id: "card", label: "Card" },
  { id: "qty", label: "Qty" },
];

type SortedPickItem = PickListItemRow & {
  locationPath: string | null;
  cardName: string;
};

function PickListCard({
  pl,
  onTogglePicked,
  onExportCsv,
}: {
  pl: PickListRecord;
  onTogglePicked: (
    pickListId: string,
    pickListItemId: string,
    nextVal: boolean
  ) => Promise<void>;
  onExportCsv: (pl: PickListRecord) => void;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const prefs = useTablePrefs("pick-lists", COLUMNS, {
    defaultPageSize: 25,
  });

  const baseItems: SortedPickItem[] = useMemo(
    () =>
      sortPickListByLocation(
        (pl.items ?? []).map((it) => ({
          ...it,
          locationPath: it.location_path,
          cardName: it.order_item?.card_name ?? "",
        }))
      ),
    [pl.items]
  );

  const pickedCount = baseItems.filter((i) => i.is_picked).length;

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return baseItems;
    return baseItems.filter((it) => {
      const haystack = [
        it.locationPath ?? "",
        it.order?.external_order_id ?? "",
        it.order_item?.sku ?? "",
        it.cardName,
        it.order_item?.card_number ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [baseItems, search]);

  const accessors = useMemo(
    () => ({
      location: (row: SortedPickItem) => row.locationPath ?? "",
      order: (row: SortedPickItem) => row.order?.external_order_id ?? "",
      sku: (row: SortedPickItem) => row.order_item?.sku ?? "",
      card: (row: SortedPickItem) => row.cardName,
      qty: (row: SortedPickItem) => row.quantity_required,
      picked: (row: SortedPickItem) => (row.is_picked ? 1 : 0),
    }),
    []
  );

  const { sortedRows, sortKey, sortDirection, toggleSort } =
    useSortableRows<SortedPickItem>(filteredItems, accessors);

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / prefs.pageSize));
  const safePage = Math.min(page, pageCount);
  const pagedItems = sortedRows.slice(
    (safePage - 1) * prefs.pageSize,
    safePage * prefs.pageSize
  );
  const rowPad = prefs.density === "compact" ? "py-1.5" : "py-2.5";
  const visibleCount =
    (prefs.isVisible("location") ? 1 : 0) +
    (prefs.isVisible("order") ? 1 : 0) +
    (prefs.isVisible("sku") ? 1 : 0) +
    (prefs.isVisible("card") ? 1 : 0) +
    (prefs.isVisible("qty") ? 1 : 0) +
    1;

  return (
    <Card className="break-inside-avoid shadow-xs">
      <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-sm font-semibold">{pl.name}</CardTitle>
            <Badge variant="secondary" className="capitalize text-[10px]">
              {pl.list_type}
            </Badge>
            <Badge
              variant={pl.status === "completed" ? "default" : "outline"}
              className="capitalize text-[10px]"
            >
              {pl.status.replace("_", " ")}
            </Badge>
          </div>
          <CardDescription className="mt-0.5 text-xs">
            {pickedCount}/{baseItems.length} line(s) picked · Sorted by storage
            location
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search card, SKU, order…"
              aria-label={`Search items in ${pl.name}`}
              className="h-8 pl-8 pr-7 text-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setPage(1);
                }}
                aria-label="Clear pick list search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <ClearFiltersButton
            show={Boolean(search)}
            onClick={() => {
              setSearch("");
              setPage(1);
            }}
          />
          <TableColumnsMenu columns={COLUMNS} prefs={prefs} />
          <Button
            size="xs"
            variant="outline"
            className="h-8 print:hidden self-start"
            onClick={() => onExportCsv(pl)}
          >
            <Download className="mr-1 h-3.5 w-3.5" />
            Export CSV
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <div className="table-scroll max-h-[520px] overflow-y-auto">
          <table className="w-full min-w-[720px] text-xs">
            <thead className="sticky top-0 z-10 border-y bg-muted/95 text-[11px] text-muted-foreground backdrop-blur">
              <tr>
                <th className="w-10 px-3 py-2 text-left font-medium">Picked</th>
                {prefs.isVisible("location") && (
                  <SortableHeader
                    label="Inventory Location"
                    columnKey="location"
                    sortKey={sortKey}
                    sortDirection={sortDirection}
                    onSort={toggleSort}
                    className="border-0 text-left"
                  />
                )}
                {prefs.isVisible("order") && (
                  <SortableHeader
                    label="Order #"
                    columnKey="order"
                    sortKey={sortKey}
                    sortDirection={sortDirection}
                    onSort={toggleSort}
                  />
                )}
                {prefs.isVisible("sku") && (
                  <SortableHeader
                    label="SKU"
                    columnKey="sku"
                    sortKey={sortKey}
                    sortDirection={sortDirection}
                    onSort={toggleSort}
                  />
                )}
                {prefs.isVisible("card") && (
                  <SortableHeader
                    label="Card"
                    columnKey="card"
                    sortKey={sortKey}
                    sortDirection={sortDirection}
                    onSort={toggleSort}
                  />
                )}
                {prefs.isVisible("qty") && (
                  <SortableHeader
                    label="Qty"
                    columnKey="qty"
                    sortKey={sortKey}
                    sortDirection={sortDirection}
                    onSort={toggleSort}
                    align="right"
                  />
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {pagedItems.length === 0 ? (
                <TableEmptyRow
                  colSpan={visibleCount}
                  title={
                    search
                      ? "No items match this search"
                      : "No items in this pick list"
                  }
                  description={
                    search
                      ? "Clear the search to see all items in this pick list."
                      : "This pick list has no order lines to pick."
                  }
                />
              ) : (
                pagedItems.map((it) => (
                  <tr
                    key={it.id}
                    className={
                      it.is_picked
                        ? "bg-muted/30 text-muted-foreground line-through"
                        : "table-row-hover hover:bg-muted/30"
                    }
                  >
                    <td className={`px-3 ${rowPad}`}>
                      <input
                        type="checkbox"
                        checked={it.is_picked}
                        onChange={(e) =>
                          void onTogglePicked(pl.id, it.id, e.target.checked)
                        }
                        aria-label={`Mark ${it.order_item?.card_name} picked`}
                        className="accent-primary"
                      />
                    </td>
                    {prefs.isVisible("location") && (
                      <td className={`px-3 ${rowPad} font-medium`}>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3 shrink-0 text-muted-foreground" />
                          {it.location_path || "Unassigned"}
                        </span>
                      </td>
                    )}
                    {prefs.isVisible("order") && (
                      <td className={`px-3 ${rowPad} font-mono`}>
                        {it.order?.external_order_id || "—"}
                      </td>
                    )}
                    {prefs.isVisible("sku") && (
                      <td className={`px-3 ${rowPad} font-mono`}>
                        {it.order_item?.sku || "—"}
                      </td>
                    )}
                    {prefs.isVisible("card") && (
                      <td className={`px-3 ${rowPad}`}>
                        {it.order_item?.card_name || "—"}
                        {it.order_item?.card_number
                          ? ` #${it.order_item.card_number}`
                          : ""}
                      </td>
                    )}
                    {prefs.isVisible("qty") && (
                      <td
                        className={`px-3 ${rowPad} text-right font-semibold tabular-nums`}
                      >
                        {it.quantity_required}
                        {it.is_picked && (
                          <CheckCircle2 className="ml-1 inline h-3.5 w-3.5 text-emerald-600" />
                        )}
                      </td>
                    )}
                  </tr>
                ))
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
            onPageChange={setPage}
            onPageSizeChange={prefs.setPageSize}
          />
        )}
      </CardContent>
    </Card>
  );
}

export function PickListsWorkspace({
  initialPickLists,
  businessName,
}: PickListsWorkspaceProps) {
  const [pickLists, setPickLists] =
    useState<PickListRecord[]>(initialPickLists);
  const [listSearch, setListSearch] = useState("");
  const [listStatus, setListStatus] = useState<"all" | PickListRecord["status"]>(
    "all"
  );

  const visibleLists = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return pickLists.filter((pl) => {
      if (listStatus !== "all" && pl.status !== listStatus) return false;
      if (!q) return true;
      const names = (pl.items ?? [])
        .map((it) => `${it.order_item?.card_name ?? ""} ${it.order_item?.sku ?? ""} ${it.order?.external_order_id ?? ""}`)
        .join(" ");
      return `${pl.name} ${names}`.toLowerCase().includes(q);
    });
  }, [pickLists, listSearch, listStatus]);

  async function togglePicked(
    pickListId: string,
    pickListItemId: string,
    nextVal: boolean
  ) {
    const res = await fetch(`/api/pick-lists/${pickListId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pickListItemId, isPicked: nextVal }),
    });
    if (res.ok) {
      const listRes = await fetch("/api/pick-lists");
      if (listRes.ok) {
        const json = await listRes.json();
        setPickLists(json.pickLists ?? []);
      }
    }
  }

  function handleExportCsv(pl: PickListRecord) {
    const csv = exportPickListToCsv(
      (pl.items ?? []).map((it) => ({
        id: it.id,
        orderNumber: it.order?.external_order_id ?? "",
        sku: it.order_item?.sku ?? "",
        cardName: it.order_item?.card_name ?? "",
        cardNumber: it.order_item?.card_number ?? "",
        quantityRequired: it.quantity_required,
        quantityPicked: it.quantity_picked,
        locationPath: it.location_path,
        isPicked: it.is_picked,
      }))
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${pl.name.replace(/[^a-z0-9-_]+/gi, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const statusOptions: Array<{
    value: "all" | PickListRecord["status"];
    label: string;
  }> = [
    { value: "all", label: "All statuses" },
    { value: "open", label: "Open" },
    { value: "in_progress", label: "In progress" },
    { value: "completed", label: "Completed" },
  ];

  return (
    <div className="space-y-4">
      <div className="print:hidden">
        <PageHeader
          title="Pick Lists"
          description={`${businessName} · Pick items in storage-order for individual and batch pick lists.`}
          actions={
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-9"
                onClick={() => window.print()}
                disabled={pickLists.length === 0}
              >
                <Printer className="mr-1.5 h-3.5 w-3.5" />
                Print / Save PDF
              </Button>
              <Button
                size="sm"
                className="h-9"
                nativeButton={false}
                render={<Link href="/orders" />}
              >
                Select Orders to Pick
              </Button>
            </div>
          }
        />
      </div>

      {pickLists.length === 0 ? (
        <Card className="border-dashed shadow-none">
          <CardContent className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
              <ClipboardList className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold">No pick lists generated yet</p>
              <p className="max-w-md text-xs text-muted-foreground">
                Select one or more open orders in Orders and create a pick list.
              </p>
            </div>
            <Button
              size="sm"
              className="h-8 text-xs"
              nativeButton={false}
              render={<Link href="/orders" />}
            >
              Select Orders to Pick
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between print:hidden">
            <div className="relative w-full sm:max-w-sm">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                placeholder="Search pick lists, cards, SKUs, orders…"
                aria-label="Search pick lists"
                className="h-8 pl-8 pr-7 text-xs"
              />
              {listSearch && (
                <button
                  type="button"
                  onClick={() => setListSearch("")}
                  aria-label="Clear pick list search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {statusOptions.map((opt) => {
                const active = listStatus === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setListStatus(opt.value)}
                    className={`h-7 rounded-full border px-2.5 text-[11px] font-medium transition-colors duration-150 ${
                      active
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
              <ClearFiltersButton
                show={Boolean(listSearch) || listStatus !== "all"}
                onClick={() => {
                  setListSearch("");
                  setListStatus("all");
                }}
              />
            </div>
          </div>

          {visibleLists.length === 0 ? (
            <Card className="border-dashed shadow-none">
              <CardContent className="px-4 py-10 text-center">
                <p className="text-sm font-semibold">No pick lists match</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Adjust your search or status filter, or clear the filters.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3 h-8 text-xs"
                  onClick={() => {
                    setListSearch("");
                    setListStatus("all");
                  }}
                >
                  Clear filters
                </Button>
              </CardContent>
            </Card>
          ) : (
            visibleLists.map((pl) => (
              <PickListCard
                key={pl.id}
                pl={pl}
                onTogglePicked={togglePicked}
                onExportCsv={handleExportCsv}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}
