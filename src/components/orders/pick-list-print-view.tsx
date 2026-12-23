import {
  formatOrderNumberLabel,
  normalizePickListStatus,
  PICK_LIST_STATUS_LABELS,
  sortPickListByLocation,
} from "@/lib/orders/helpers";
import type { PickListRecord } from "@/lib/orders/picking";
import { PickListPrintControls } from "./pick-list-print-controls";

function formatDate(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatMarketplace(value?: string | null): string {
  if (!value) return "—";
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatCondition(value?: string | null): string {
  if (!value) return "—";
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

export function PickListPrintView({ pickList }: { pickList: PickListRecord }) {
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
  const orderNumbers = Array.from(
    new Set(
      items
        .map((item) => item.order?.order_number || item.order?.external_order_id)
        .filter((value): value is string => Boolean(value))
    )
  );
  const marketplaces = Array.from(
    new Set(
      items
        .map((item) => item.order?.marketplace)
        .filter((value): value is string => Boolean(value))
    )
  );
  const status = normalizePickListStatus(pickList.status);
  const totalRequired = items.reduce((sum, item) => sum + item.quantity_required, 0);
  const totalPicked = items.reduce((sum, item) => sum + item.quantity_picked, 0);
  const batchNumber = pickList.batch_number || "Unnumbered batch";
  const showName = pickList.name && !/[0-9a-f]{8}-[0-9a-f]{4}/i.test(pickList.name);

  return (
    <div className="min-h-screen bg-white px-4 py-5 text-neutral-900 print:px-0 print:py-0">
      <div className="mx-auto max-w-[1100px]">
        <PickListPrintControls />

        <header className="border-b-2 border-neutral-900 pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-neutral-500">
                Pick List
              </p>
              <h1 className="mt-0.5 text-2xl font-bold tracking-tight">
                {batchNumber}
              </h1>
              {showName ? (
                <p className="mt-1 text-sm text-neutral-600">{pickList.name}</p>
              ) : null}
            </div>
            <div className="text-right text-xs text-neutral-600">
              <p>
                <span className="font-semibold text-neutral-900">Created:</span>{" "}
                {formatDate(pickList.created_at)}
              </p>
              <p>
                <span className="font-semibold text-neutral-900">Status:</span>{" "}
                {PICK_LIST_STATUS_LABELS[status] ?? status}
              </p>
              <p>
                <span className="font-semibold text-neutral-900">Lines:</span>{" "}
                {items.length} · {totalPicked}/{totalRequired} picked
              </p>
            </div>
          </div>

          <div className="mt-3 grid gap-1 text-xs sm:grid-cols-2">
            <p>
              <span className="font-semibold">Orders:</span>{" "}
              {orderNumbers.length > 0
                ? orderNumbers.map(formatOrderNumberLabel).join(", ")
                : "—"}
            </p>
            <p className="sm:text-right">
              <span className="font-semibold">Marketplace:</span>{" "}
              {marketplaces.length > 0
                ? marketplaces.map(formatMarketplace).join(", ")
                : "—"}
            </p>
          </div>
        </header>

        <div className="overflow-x-auto">
          <table className="mt-3 w-full border-collapse text-[11px] leading-tight">
            <thead>
              <tr className="border-b border-neutral-400 bg-neutral-100 text-left align-top">
                <th className="w-7 px-1.5 py-1.5 font-semibold">✓</th>
                <th className="px-1.5 py-1.5 font-semibold">Storage Location</th>
                <th className="px-1.5 py-1.5 font-semibold">Order #</th>
                <th className="px-1.5 py-1.5 font-semibold">Marketplace</th>
                <th className="px-1.5 py-1.5 font-semibold">Card Name / Set</th>
                <th className="px-1.5 py-1.5 font-semibold">Card #</th>
                <th className="px-1.5 py-1.5 font-semibold">Condition</th>
                <th className="px-1.5 py-1.5 font-semibold">SKU</th>
                <th className="px-1.5 py-1.5 text-right font-semibold">Req</th>
                <th className="px-1.5 py-1.5 text-right font-semibold">Picked</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-2 py-6 text-center text-neutral-500">
                    No items in this pick list.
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
                  const sku = item.inventory_item?.sku || item.order_item?.sku || "—";
                  const condition = item.inventory_item?.condition || "—";
                  const shortage = item.quantity_picked < item.quantity_required;
                  return (
                    <tr
                      key={item.id}
                      className="break-inside-avoid border-b border-neutral-200 align-top"
                    >
                      <td className="px-1.5 py-1.5">
                        <input
                          type="checkbox"
                          checked={item.is_picked}
                          readOnly
                          aria-label={`Picked ${cardName}`}
                          className="h-4 w-4 accent-neutral-900"
                        />
                      </td>
                      <td className="px-1.5 py-1.5 font-semibold">
                        {item.location_path || "Unassigned"}
                      </td>
                      <td className="px-1.5 py-1.5 font-mono">
                        {formatOrderNumberLabel(
                          item.order?.order_number ||
                            item.order?.external_order_id ||
                            "—"
                        )}
                      </td>
                      <td className="px-1.5 py-1.5">
                        {formatMarketplace(item.order?.marketplace)}
                      </td>
                      <td className="px-1.5 py-1.5">
                        <span className="font-semibold">{cardName}</span>
                        <span className="block text-[10px] text-neutral-600">
                          {setName}
                        </span>
                      </td>
                      <td className="px-1.5 py-1.5">{cardNumber}</td>
                      <td className="px-1.5 py-1.5">{formatCondition(condition)}</td>
                      <td className="px-1.5 py-1.5 font-mono">{sku}</td>
                      <td className="px-1.5 py-1.5 text-right font-semibold tabular-nums">
                        {item.quantity_required}
                      </td>
                      <td
                        className={`px-1.5 py-1.5 text-right tabular-nums ${
                          shortage ? "font-semibold text-neutral-900" : ""
                        }`}
                      >
                        {item.quantity_picked}
                        {shortage && item.quantity_picked > 0 ? " (short)" : ""}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {items.some((item) => item.quantity_picked < item.quantity_required) ? (
          <p className="mt-3 text-[11px] text-neutral-600">
            Note: Some lines are not fully picked. Record shortages in the pick list before packing.
          </p>
        ) : null}

        <footer className="mt-4 flex flex-wrap justify-between gap-2 border-t border-neutral-300 pt-2 text-[10px] text-neutral-500">
          <span>Sorted by storage location · Consolidated picking keeps each order allocation separate.</span>
          <span>Picked by: ____________________  Packed by: ____________________</span>
        </footer>
      </div>
    </div>
  );
}
