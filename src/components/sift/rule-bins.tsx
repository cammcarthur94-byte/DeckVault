"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Loader2,
  PackagePlus,
  ShieldAlert,
  Store,
  Trash2,
} from "lucide-react";
import type { SiftCatalogOptions } from "@/lib/sift/types";
import {
  SIFT_BIN_ACTION_LABELS,
  buildBinListConfirmation,
  buildSiftBins,
  isBinActionEligible,
  type SiftBinAction,
  type SiftBinRow,
  type SiftBinRule,
} from "@/lib/sift/bins";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/shared/confirmation-dialog";

interface RuleBinsProps {
  rules: SiftBinRule[];
  rows: SiftBinRow[];
  options: SiftCatalogOptions;
  onRefresh: () => Promise<void> | void;
}

interface AddResult {
  succeeded: Array<{ id: string; inventoryItemId?: string | null }>;
  added: number;
  skipped: number;
  failed: number;
  error?: string;
}

interface ListingResult {
  published: number;
  drafts: number;
  skipped: number;
  failed: number;
  notListedNoPrice: number;
  firstError: string | null;
}

export function RuleBins({ rules, rows, options, onRefresh }: RuleBinsProps) {
  const bins = useMemo(() => buildSiftBins(rules, rows), [rules, rows]);
  const [selectedBinId, setSelectedBinId] = useState<string | null>(null);
  const activeBin = bins.find((bin) => bin.id === selectedBinId) ?? bins[0];
  const [marketplaceIds, setMarketplaceIds] = useState<string[]>([]);
  const [busyAction, setBusyAction] = useState<SiftBinAction | null>(null);
  const [message, setMessage] = useState<{
    binId: string;
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    action: SiftBinAction;
    title: string;
    description: string;
    confirmLabel: string;
    destructive?: boolean;
  } | null>(null);

  const marketplaces = options.marketplaces ?? [];

  function toggleMarketplace(connectionId: string) {
    setMarketplaceIds((prev) =>
      prev.includes(connectionId)
        ? prev.filter((id) => id !== connectionId)
        : [...prev, connectionId]
    );
  }

  function showMessage(binId: string, kind: "ok" | "error", text: string) {
    setMessage({ binId, kind, text });
  }

  async function bulkAdd(itemIds: string[]): Promise<AddResult> {
    const res = await fetch("/api/scanning/items/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemIds }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) {
      return {
        succeeded: [],
        added: json?.addedCount ?? 0,
        skipped: json?.skippedCount ?? 0,
        failed: json?.failedCount ?? 0,
        error: json?.error || "Failed to add cards to inventory.",
      };
    }
    return {
      succeeded: (json.succeeded as AddResult["succeeded"] | undefined) ?? [],
      added: json.addedCount ?? 0,
      skipped: json.skippedCount ?? 0,
      failed: json.failedCount ?? 0,
    };
  }

  async function publishListings(
    succeeded: AddResult["succeeded"],
    eligibleRows: SiftBinRow[]
  ): Promise<ListingResult> {
    const cardByScanId = new Map(
      eligibleRows.map((row) => [row.card.scanItemId, row.card])
    );
    const connectionIds = marketplaceIds.filter((id) =>
      marketplaces.some((marketplace) => marketplace.value === id)
    );
    const items: Array<{
      inventoryItemId: string;
      connectionId: string;
      title: string;
      listingPrice: number;
      quantity: number;
    }> = [];
    let notListedNoPrice = 0;

    for (const added of succeeded) {
      if (!added.inventoryItemId) continue;
      const card = cardByScanId.get(added.id);
      if (!card) continue;
      const price = card.marketValue === null ? NaN : Number(card.marketValue);
      if (!Number.isFinite(price) || price <= 0) {
        notListedNoPrice += 1;
        continue;
      }
      const title =
        [card.cardName || "Trading Card", card.setName, card.rarity]
          .filter(Boolean)
          .join(" · ")
          .slice(0, 255) || "Trading Card";
      for (const connectionId of connectionIds) {
        items.push({
          inventoryItemId: added.inventoryItemId,
          connectionId,
          title,
          listingPrice: price,
          quantity: 1,
        });
      }
    }

    const result: ListingResult = {
      published: 0,
      drafts: 0,
      skipped: 0,
      failed: 0,
      notListedNoPrice,
      firstError: null,
    };

    for (let i = 0; i < items.length; i += 25) {
      const batch = items.slice(i, i + 25);
      const res = await fetch("/api/listings/studio/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: batch, mode: "publish" }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        result.failed += batch.length;
        if (!result.firstError) {
          result.firstError =
            json?.error || "The marketplace listing request failed.";
        }
        continue;
      }
      for (const outcome of (json.results ?? []) as Array<{
        status?: string;
        error?: string | null;
      }>) {
        if (outcome.status === "published") result.published += 1;
        else if (outcome.status === "draft_created") result.drafts += 1;
        else if (outcome.status === "skipped_duplicate") result.skipped += 1;
        else {
          result.failed += 1;
          if (!result.firstError && outcome.error) {
            result.firstError = outcome.error;
          }
        }
      }
    }

    return result;
  }

  async function runAction(action: SiftBinAction, confirmed = false) {
    if (!activeBin || busyAction) return;
    const binId = activeBin.id;
    const eligible = activeBin.rows.filter(isBinActionEligible);

    if (eligible.length === 0) {
      showMessage(
        binId,
        "error",
        "No eligible cards in this bin. Uncertain cards, cards sent to Needs Price Review, and cards already in inventory are review-only."
      );
      return;
    }

    if (action === "add_to_inventory_and_list" && marketplaceIds.length === 0) {
      showMessage(binId, "error", "Select at least one marketplace first.");
      return;
    }

    if (!confirmed) {
      if (action === "add_to_inventory_and_list") {
        const selectedMarketplaces = marketplaces.filter((marketplace) =>
          marketplaceIds.includes(marketplace.value)
        );
        setPendingConfirm({
          action,
          title: `Add ${eligible.length} card${eligible.length === 1 ? "" : "s"} to inventory and list?`,
          description: buildBinListConfirmation(
            eligible.length,
            selectedMarketplaces
          ),
          confirmLabel: "Add and list",
        });
        return;
      }
      if (action === "remove") {
        setPendingConfirm({
          action,
          title: `Remove ${eligible.length} card${eligible.length === 1 ? "" : "s"} from this scan session?`,
          description: `The cards in "${activeBin.name}" will be removed from this scan session. This cannot be undone.`,
          confirmLabel: "Remove cards",
          destructive: true,
        });
        return;
      }
    }

    setBusyAction(action);
    setMessage(null);

    try {
      if (action === "remove") {
        let removed = 0;
        let failed = 0;
        let firstError: string | null = null;
        for (const row of eligible) {
          const res = await fetch(
            `/api/scanning/items/${row.card.scanItemId}`,
            { method: "DELETE" }
          );
          if (res.ok) {
            removed += 1;
          } else {
            failed += 1;
            const json = await res.json().catch(() => null);
            if (!firstError) {
              firstError = json?.error || "Could not remove a card.";
            }
          }
        }
        showMessage(
          binId,
          failed > 0 ? "error" : "ok",
          `Removed ${removed} card${removed === 1 ? "" : "s"} from the scan session.${
            failed > 0
              ? ` Failed: ${failed}.${firstError ? ` ${firstError}` : ""}`
              : ""
          }`
        );
        await onRefresh();
        return;
      }

      const add = await bulkAdd(eligible.map((row) => row.card.scanItemId));
      if (add.error && add.succeeded.length === 0) {
        showMessage(binId, "error", add.error);
        return;
      }

      let text = `Added ${add.added} card${add.added === 1 ? "" : "s"} to inventory.`;
      let hadActionError = add.failed > 0;
      if (add.skipped > 0) text += ` Skipped ${add.skipped} (already in inventory).`;
      if (add.failed > 0) text += ` Failed ${add.failed}.`;

      if (action === "add_to_bulk") {
        const inventoryIds = add.succeeded
          .map((item) => item.inventoryItemId)
          .filter((id): id is string => Boolean(id));
        if (inventoryIds.length > 0) {
          let tagFailed: string | null = null;
          for (let i = 0; i < inventoryIds.length; i += 200) {
            const tagRes = await fetch("/api/inventory/bulk", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                itemIds: inventoryIds.slice(i, i + 200),
                tags: ["Bulk"],
                tagMode: "add",
                notes: "Added to Bulk from Sift bin",
              }),
            });
            const tagJson = await tagRes.json().catch(() => null);
            if (!tagRes.ok) {
              if (!tagFailed) {
                tagFailed = tagJson?.error || "request failed";
              }
            }
          }
          if (tagFailed) {
            hadActionError = true;
            text += ` Could not tag cards as Bulk: ${tagFailed}.`;
          } else {
            text += " Tagged added cards as Bulk.";
          }
        }
      }

      if (action === "add_to_inventory_and_list") {
        const listing = await publishListings(add.succeeded, eligible);
        text += ` Listing: ${listing.published} published, ${listing.drafts} draft${
          listing.drafts === 1 ? "" : "s"
        }, ${listing.skipped} skipped, ${listing.failed} failed.`;
        if (listing.notListedNoPrice > 0) {
          text += ` ${listing.notListedNoPrice} card${
            listing.notListedNoPrice === 1 ? "" : "s"
          } with no market price ${listing.notListedNoPrice === 1 ? "was" : "were"} added to inventory only.`;
        }
        if (listing.failed > 0) hadActionError = true;
        if (listing.firstError) {
          text += ` First listing error: ${listing.firstError}`;
        }
      }

      showMessage(binId, hadActionError ? "error" : "ok", text);
      await onRefresh();
    } catch {
      showMessage(binId, "error", "Network error while applying this action.");
    } finally {
      setBusyAction(null);
    }
  }

  if (bins.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2">
      <div
        role="tablist"
        aria-label="Rule bins"
        className="flex items-center gap-1.5 overflow-x-auto pb-1"
      >
        {bins.map((bin) => {
          const active = activeBin?.id === bin.id;
          const eligibleCount = bin.rows.filter(isBinActionEligible).length;
          return (
            <button
              key={bin.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelectedBinId(bin.id)}
              className={`flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs transition-colors ${
                active
                  ? "border-primary bg-primary/10 font-medium text-foreground"
                  : "bg-background text-muted-foreground hover:bg-muted/40"
              }`}
            >
              <Boxes className="h-3.5 w-3.5 shrink-0" />
              <span className="max-w-[220px] truncate">{bin.name}</span>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums">
                {bin.rows.length}
              </span>
              {eligibleCount > 0 && (
                <span className="text-[10px] text-muted-foreground">
                  · {eligibleCount} ready
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeBin && (
        <div className="space-y-2 rounded-xl border bg-background p-2.5">
          <div>
            <p className="text-xs font-semibold">{activeBin.name}</p>
            {activeBin.description && (
              <p className="text-[11px] text-muted-foreground">
                {activeBin.description}
              </p>
            )}
          </div>

          <div className="space-y-1.5 rounded-xl border bg-muted/20 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold">Bin Actions</span>
              <span className="text-[10px] text-muted-foreground">
                {activeBin.rows.length} card
                {activeBin.rows.length === 1 ? "" : "s"} ·{" "}
                {activeBin.rows.filter(isBinActionEligible).length} eligible ·{" "}
                {activeBin.rows.length -
                  activeBin.rows.filter(isBinActionEligible).length}{" "}
                review-only / in inventory
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-medium text-muted-foreground">
                List on:
              </span>
              {marketplaces.length === 0 ? (
                <span className="text-[10px] text-muted-foreground">
                  No connected marketplaces.{" "}
                  <Link href="/marketplaces" className="font-medium underline">
                    Connect a marketplace
                  </Link>{" "}
                  to list cards.
                </span>
              ) : (
                marketplaces.map((marketplace) => {
                  const selected = marketplaceIds.includes(marketplace.value);
                  return (
                    <button
                      key={marketplace.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleMarketplace(marketplace.value)}
                      className={`rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                        selected
                          ? "border-primary bg-primary/10 font-medium text-foreground"
                          : "bg-background text-muted-foreground hover:bg-muted/40"
                      }`}
                    >
                      {marketplace.label}
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={
                  busyAction !== null ||
                  activeBin.rows.filter(isBinActionEligible).length === 0 ||
                  marketplaceIds.length === 0
                }
                title={
                  marketplaceIds.length === 0
                    ? "Select at least one marketplace to list on"
                    : undefined
                }
                onClick={() => void runAction("add_to_inventory_and_list")}
              >
                {busyAction === "add_to_inventory_and_list" ? (
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                ) : (
                  <Store className="mr-1 h-3 w-3" />
                )}
                {SIFT_BIN_ACTION_LABELS.add_to_inventory_and_list}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={
                  busyAction !== null ||
                  activeBin.rows.filter(isBinActionEligible).length === 0
                }
                onClick={() => void runAction("add_to_inventory")}
              >
                {busyAction === "add_to_inventory" ? (
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                ) : (
                  <PackagePlus className="mr-1 h-3 w-3" />
                )}
                {SIFT_BIN_ACTION_LABELS.add_to_inventory}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={
                  busyAction !== null ||
                  activeBin.rows.filter(isBinActionEligible).length === 0
                }
                onClick={() => void runAction("add_to_bulk")}
              >
                {busyAction === "add_to_bulk" ? (
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                ) : (
                  <Boxes className="mr-1 h-3 w-3" />
                )}
                {SIFT_BIN_ACTION_LABELS.add_to_bulk}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="destructive"
                disabled={
                  busyAction !== null ||
                  activeBin.rows.filter(isBinActionEligible).length === 0
                }
                onClick={() => void runAction("remove")}
              >
                {busyAction === "remove" ? (
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                ) : (
                  <Trash2 className="mr-1 h-3 w-3" />
                )}
                {SIFT_BIN_ACTION_LABELS.remove}
              </Button>
            </div>

            <p className="flex items-start gap-1.5 text-[10px] text-muted-foreground">
              <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
              Uncertain cards, cards sent to Needs Price Review, and cards
              already in inventory stay review-only. Add to Bulk adds cards to
              inventory with a Bulk tag. Listing uses each card&apos;s market
              value; cards with no price are added to inventory only.
            </p>
          </div>

          {message && message.binId === activeBin.id && (
            <p
              className={`flex items-start gap-1.5 rounded-xl border px-2 py-1.5 text-[11px] ${
                message.kind === "error"
                  ? "border-destructive/40 bg-destructive/10 text-destructive"
                  : "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
              }`}
            >
              {message.kind === "error" ? (
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
              )}
              {message.text}
            </p>
          )}

          {activeBin.rows.length === 0 ? (
            <p className="rounded-xl border border-dashed bg-muted/20 px-3 py-3 text-center text-xs text-muted-foreground">
              No cards in this bin.
            </p>
          ) : (
            <div className="max-h-80 overflow-y-auto rounded-xl border">
              <ul className="divide-y">
                {activeBin.rows.map(({ card, evaluation }) => {
                  const inInventory = card.status === "added_to_inventory";
                  const eligible = isBinActionEligible({ card, evaluation });
                  return (
                    <li
                      key={card.scanItemId}
                      className="flex items-start justify-between gap-2 px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {card.cardName || "Unidentified Card"}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {card.setName || card.gameSlug || "—"}
                          {card.rarity ? ` · ${card.rarity}` : ""}
                        </p>
                        {evaluation.safeguardReason && (
                          <p className="text-[10px] text-amber-700 dark:text-amber-300">
                            {evaluation.safeguardReason}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-0.5">
                        <span className="tabular-nums text-[11px] text-muted-foreground">
                          {card.marketValue !== null
                            ? `$${card.marketValue.toFixed(2)}`
                            : "No price"}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            inInventory
                              ? "bg-secondary text-secondary-foreground"
                              : eligible
                                ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                                : "bg-amber-500/15 text-amber-800 dark:text-amber-200"
                          }`}
                        >
                          {inInventory
                            ? "In Inventory"
                            : eligible
                              ? "Ready"
                              : "Review only"}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      <ConfirmationDialog
        open={pendingConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setPendingConfirm(null);
        }}
        title={pendingConfirm?.title ?? ""}
        description={pendingConfirm?.description ?? ""}
        confirmLabel={pendingConfirm?.confirmLabel}
        destructive={pendingConfirm?.destructive}
        busy={busyAction !== null}
        onConfirm={() => {
          if (!pendingConfirm) return;
          const nextAction = pendingConfirm.action;
          setPendingConfirm(null);
          void runAction(nextAction, true);
        }}
      />
    </div>
  );
}
