"use client";

import { useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Download,
  MapPin,
  Printer,
} from "lucide-react";
import {
  exportPickListToCsv,
  sortPickListByLocation,
} from "@/lib/orders/helpers";
import { PageHeader } from "@/components/shared/page-header";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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

export function PickListsWorkspace({
  initialPickLists,
  businessName,
}: PickListsWorkspaceProps) {
  const [pickLists, setPickLists] =
    useState<PickListRecord[]>(initialPickLists);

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

  return (
    <div className="space-y-4">
      <div className="print:hidden">
        <PageHeader
          title="Pick Lists"
          description={`${businessName} · Individual and batch pick lists grouped by hierarchical inventory location.`}
          breadcrumbs={[
            { label: "Dashboard", href: "/dashboard" },
            { label: "Orders", href: "/orders" },
            { label: "Pick Lists" },
          ]}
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
        <Card className="shadow-xs">
          <CardContent className="py-12 text-center space-y-2">
            <p className="text-sm font-medium">No pick lists generated yet.</p>
            <p className="text-xs text-muted-foreground">
              Select one or more open orders in{" "}
              <Link href="/orders" className="underline font-medium">
                Orders
              </Link>{" "}
              and click <strong>Generate Pick List</strong>.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {pickLists.map((pl) => {
            const sortedItems = sortPickListByLocation(
              (pl.items ?? []).map((it) => ({
                ...it,
                locationPath: it.location_path,
                cardName: it.order_item?.card_name ?? "",
              }))
            );
            const pickedCount = sortedItems.filter((i) => i.is_picked).length;

            return (
              <Card key={pl.id} className="shadow-xs break-inside-avoid">
                <CardHeader className="pb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <CardTitle className="text-base">{pl.name}</CardTitle>
                      <Badge variant="secondary" className="capitalize text-[10px]">
                        {pl.list_type}
                      </Badge>
                      <Badge
                        variant={
                          pl.status === "completed" ? "default" : "outline"
                        }
                        className="capitalize text-[10px]"
                      >
                        {pl.status.replace("_", " ")}
                      </Badge>
                    </div>
                    <CardDescription className="text-xs">
                      {pickedCount}/{sortedItems.length} line(s) picked · Sorted
                      by storage location
                    </CardDescription>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    className="print:hidden self-start"
                    onClick={() => handleExportCsv(pl)}
                  >
                    <Download className="mr-1 h-3.5 w-3.5" />
                    Export CSV
                  </Button>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-y bg-muted/40 text-muted-foreground">
                        <tr>
                          <th className="w-10 px-3 py-2 text-left">Picked</th>
                          <th className="px-3 py-2 text-left font-medium">
                            Inventory Location
                          </th>
                          <th className="px-3 py-2 text-left font-medium">
                            Order #
                          </th>
                          <th className="px-3 py-2 text-left font-medium">
                            SKU
                          </th>
                          <th className="px-3 py-2 text-left font-medium">
                            Card
                          </th>
                          <th className="px-3 py-2 text-right font-medium">
                            Qty
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {sortedItems.length === 0 ? (
                          <TableEmptyRow
                            colSpan={6}
                            title="No items in this pick list"
                            description="This pick list has no order lines to pick."
                          />
                        ) : (
                        sortedItems.map((it) => (
                          <tr
                            key={it.id}
                            className={
                              it.is_picked
                                ? "bg-muted/30 text-muted-foreground line-through"
                                : ""
                            }
                          >
                            <td className="px-3 py-2">
                              <input
                                type="checkbox"
                                checked={it.is_picked}
                                onChange={(e) =>
                                  togglePicked(pl.id, it.id, e.target.checked)
                                }
                                aria-label={`Mark ${it.order_item?.card_name} picked`}
                              />
                            </td>
                            <td className="px-3 py-2 font-medium">
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="h-3 w-3 text-muted-foreground" />
                                {it.location_path || "Unassigned"}
                              </span>
                            </td>
                            <td className="px-3 py-2 font-mono">
                              {it.order?.external_order_id || "—"}
                            </td>
                            <td className="px-3 py-2 font-mono">
                              {it.order_item?.sku || "—"}
                            </td>
                            <td className="px-3 py-2">
                              {it.order_item?.card_name || "—"}
                              {it.order_item?.card_number
                                ? ` #${it.order_item.card_number}`
                                : ""}
                            </td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums">
                              {it.quantity_required}
                              {it.is_picked && (
                                <CheckCircle2 className="ml-1 inline h-3.5 w-3.5 text-emerald-600" />
                              )}
                            </td>
                          </tr>
                        )))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
