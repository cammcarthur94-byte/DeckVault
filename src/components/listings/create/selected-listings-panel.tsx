"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  Info,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ListingCardImage } from "@/components/listings/listing-card-image";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import {
  asProvider,
  getProviderDisplayName,
} from "@/components/listings/listing-types";
import {
  getAvailableQuantity,
  getConnectionDisplayTitle,
  resolveCreateItemImageUrls,
  summarizePublishOutcomes,
  type BuildPublishPayloadsResult,
  type CreateCurrencyTotals,
} from "@/lib/listings/create-workflow";
import {
  calculateMarketplaceProfit,
  STUDIO_PRICING_STRATEGY_LABELS,
  type StudioPricingRule,
  type StudioPricingStrategy,
} from "@/lib/listings/pricing";
import type { SavedSmartPricingDefaults } from "@/lib/listings/pricing-defaults";
import type {
  StudioInventoryItem,
  StudioMarketplaceConnection,
} from "@/lib/listings/readiness";
import type { SavedListingTemplate } from "@/lib/listings/templates";
import type { StudioPublishItemOutcome } from "@/app/api/listings/studio/publish/route";
import { formatCurrencyAmount } from "@/lib/marketplaces/fee-schedules";
import { cn } from "@/lib/utils";

interface SelectedListingsPanelProps {
  selectedItems: StudioInventoryItem[];
  selectedConnections: StudioMarketplaceConnection[];
  allConnections: StudioMarketplaceConnection[];
  buildResult: BuildPublishPayloadsResult;
  displayTotals: CreateCurrencyTotals[];
  baseCurrency: string;
  prices: Record<string, string>;
  marketplacePrices: Record<string, string>;
  quantities: Record<string, number>;
  onPriceChange: (itemId: string, value: string) => void;
  onMarketplacePriceChange: (
    itemId: string,
    connectionId: string,
    value: string
  ) => void;
  onResetMarketplacePrice: (itemId: string, connectionId: string) => void;
  onResetPriceToSuggested: (item: StudioInventoryItem) => void;
  onQuantityChange: (itemId: string, nextQty: number) => void;
  onRemoveItem: (itemId: string) => void;
  getSuggestedPrice: (item: StudioInventoryItem, provider?: string) => number;
  getEffectivePrice: (
    item: StudioInventoryItem,
    conn?: StudioMarketplaceConnection
  ) => number;
  templates: SavedListingTemplate[];
  templateId: string;
  onTemplateChange: (id: string) => void;
  smartDefaults: SavedSmartPricingDefaults;
  onApplyBulkPricingRule: (rule: StudioPricingRule) => void;
  onApplySavedSmartDefaults: () => void;
  submitting: "publish" | "draft" | null;
  formError: string | null;
  reviewAttempted: boolean;
  onPublish: (mode: "publish" | "draft") => void;
  outcomes: StudioPublishItemOutcome[];
  onRetryFailed: () => void;
  collapsible?: boolean;
  defaultExpanded?: boolean;
}

function mpPriceKey(itemId: string, connectionId: string): string {
  return `${itemId}:${connectionId}`;
}

export function SelectedListingsPanel({
  selectedItems,
  selectedConnections,
  allConnections,
  buildResult,
  displayTotals,
  baseCurrency,
  prices,
  marketplacePrices,
  quantities,
  onPriceChange,
  onMarketplacePriceChange,
  onResetMarketplacePrice,
  onResetPriceToSuggested,
  onQuantityChange,
  onRemoveItem,
  getSuggestedPrice,
  getEffectivePrice,
  templates,
  templateId,
  onTemplateChange,
  smartDefaults,
  onApplyBulkPricingRule,
  onApplySavedSmartDefaults,
  submitting,
  formError,
  reviewAttempted,
  onPublish,
  outcomes,
  onRetryFailed,
  collapsible = false,
  defaultExpanded = true,
}: SelectedListingsPanelProps) {
  const [panelOpen, setPanelOpen] = useState(defaultExpanded);
  const [showAllSelected, setShowAllSelected] = useState(false);
  const [showBulkPricing, setShowBulkPricing] = useState(false);
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);

  // Bulk pricing rule form state
  const [bulkStrategy, setBulkStrategy] = useState<StudioPricingStrategy>(
    smartDefaults.strategy
  );
  const [bulkAdjustment, setBulkAdjustment] = useState<string>(
    String(smartDefaults.adjustmentValue || 10)
  );
  const [bulkRound, setBulkRound] = useState<"none" | "99" | "95">(
    smartDefaults.roundToCents
  );

  const visibleSelectedItems = showAllSelected
    ? selectedItems
    : selectedItems.slice(0, 5);
  const selectedListExpandable = selectedItems.length > 5;
  const pricingSummary = STUDIO_PRICING_STRATEGY_LABELS[smartDefaults.strategy];

  function handleApplyCustomBulkRule() {
    const parsedAdj = Number(bulkAdjustment);
    onApplyBulkPricingRule({
      strategy: bulkStrategy,
      adjustmentValue: Number.isFinite(parsedAdj) ? parsedAdj : 0,
      minPrice: smartDefaults.minPrice,
      roundToCents: bulkRound,
    });
  }

  return (
    <section
      id="review-publish-panel"
      aria-labelledby="step-review-heading"
      className="overflow-hidden rounded-xl bg-card shadow-xs"
    >
      {/* Header */}
      <div className="border-b px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
              3
            </span>
            <h3
              id="step-review-heading"
              className="text-sm font-semibold tracking-tight"
            >
              Review &amp; Publish
            </h3>
          </div>
          <div className="flex items-center gap-1.5">
            <Badge variant="secondary" className="h-5 px-1.5 text-[11px] tabular-nums">
              {selectedItems.length} card{selectedItems.length === 1 ? "" : "s"}
            </Badge>
            {collapsible && (
              <button
                type="button"
                onClick={() => setPanelOpen((v) => !v)}
                aria-expanded={panelOpen}
                aria-label={
                  panelOpen
                    ? "Collapse review panel"
                    : "Expand review panel"
                }
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <ChevronDown
                  className={cn(
                    "h-4 w-4 transition-transform",
                    panelOpen && "rotate-180"
                  )}
                />
              </button>
            )}
          </div>
        </div>

        {/* Summary KPIs */}
        <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-center">
          <div className="rounded-lg bg-muted/50 px-2 py-1.5">
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
              Cards
            </p>
            <p className="text-sm font-semibold tabular-nums">
              {selectedItems.length}
            </p>
          </div>
          <div className="rounded-lg bg-muted/50 px-2 py-1.5">
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
              Accounts
            </p>
            <p className="text-sm font-semibold tabular-nums">
              {selectedConnections.length}
            </p>
          </div>
          <div className="rounded-lg bg-muted/50 px-2 py-1.5">
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
              Projected
            </p>
            <p className="text-sm font-semibold tabular-nums">
              {buildResult.payloads.length}
            </p>
          </div>
        </div>
      </div>

      {(!collapsible || panelOpen) && (
        <>
          {/* Financial Breakdown: Clearly distinguish Revenue vs Fees vs Net Proceeds vs Profit */}
          <div className="space-y-2 border-b px-4 py-3">
            {displayTotals.map((entry) => (
              <div key={entry.currency} className="space-y-1.5">
                {displayTotals.length > 1 && (
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {entry.currency}
                  </p>
                )}
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <CircleDollarSign className="h-3.5 w-3.5" />
                    Est. listing value (revenue)
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatCurrencyAmount(entry.revenue, entry.currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">
                    Est. marketplace fees
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    −{formatCurrencyAmount(entry.fees, entry.currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">
                    Est. net proceeds
                  </span>
                  <span className="font-medium tabular-nums">
                    {formatCurrencyAmount(entry.netProceeds, entry.currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-dashed pt-1.5 text-xs">
                  <span className="text-muted-foreground">
                    Est. profit
                    {entry.totalCount > 0 &&
                      entry.costedCount > 0 &&
                      entry.costedCount < entry.totalCount && (
                        <span className="ml-1 text-[10px]">
                          ({entry.costedCount}/{entry.totalCount} costed)
                        </span>
                      )}
                  </span>
                  <span
                    className={cn(
                      "font-semibold tabular-nums",
                      entry.costedCount > 0 && entry.profit >= 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : entry.costedCount > 0
                          ? "text-destructive"
                          : "text-muted-foreground"
                    )}
                  >
                    {entry.costedCount > 0
                      ? formatCurrencyAmount(entry.profit, entry.currency)
                      : "No cost data"}
                  </span>
                </div>
              </div>
            ))}
            {displayTotals.some(
              (entry) => entry.missingCostCount > 0 && entry.totalCount > 0
            ) && (
              <p className="text-[10px] leading-snug text-muted-foreground">
                Profit is calculated only for cards with acquisition cost. Cards
                without cost data are excluded from profit.
              </p>
            )}
          </div>

          {/* Validation Blockers & Notices */}
          {(buildResult.blockers.length > 0 ||
            buildResult.notices.length > 0 ||
            formError) && (
            <div className="space-y-2 border-b px-4 py-3">
              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}
              {buildResult.blockers.length > 0 && (
                <div
                  className={cn(
                    "rounded-lg border p-2.5",
                    reviewAttempted
                      ? "border-destructive/40 bg-destructive/5"
                      : "border-amber-500/40 bg-amber-500/5"
                  )}
                >
                  <p className="flex items-center gap-1.5 text-xs font-semibold">
                    <AlertCircle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    Needs attention ({buildResult.blockers.length})
                  </p>
                  <ul className="mt-1.5 space-y-1.5">
                    {buildResult.blockers.map((issue, idx) => (
                      <li
                        key={`${issue.itemId ?? issue.connectionId ?? "global"}-${idx}`}
                        className="text-[11px] leading-snug text-muted-foreground"
                      >
                        {issue.itemName && (
                          <span className="font-medium text-foreground">
                            {issue.itemName}:{" "}
                          </span>
                        )}
                        {issue.message}
                        {issue.actionHref && (
                          <>
                            {" "}
                            <Link
                              href={issue.actionHref}
                              className="font-medium text-primary underline"
                            >
                              {issue.actionLabel || "Fix"}
                            </Link>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {buildResult.notices.length > 0 && (
                <div className="rounded-lg border border-border bg-muted/30 p-2.5">
                  <p className="flex items-center gap-1.5 text-xs font-semibold">
                    <Info className="h-3.5 w-3.5 text-muted-foreground" />
                    Duplicate protection ({buildResult.notices.length})
                  </p>
                  <ul className="mt-1.5 space-y-1">
                    {buildResult.notices.map((issue, idx) => (
                      <li
                        key={`${issue.itemId ?? "note"}-${idx}`}
                        className="text-[11px] leading-snug text-muted-foreground"
                      >
                        {issue.itemName && (
                          <span className="font-medium text-foreground">
                            {issue.itemName}:{" "}
                          </span>
                        )}
                        {issue.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Primary Publish Actions */}
          <div className="space-y-2 border-b px-4 py-3">
            <Button
              type="button"
              className="h-10 w-full text-sm font-semibold"
              onClick={() => onPublish("publish")}
              disabled={submitting !== null}
            >
              {submitting === "publish" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
              Review &amp; Publish
              {buildResult.payloads.length > 0 && submitting === null && (
                <span className="ml-1 rounded bg-primary-foreground/20 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums">
                  {buildResult.payloads.length}
                </span>
              )}
            </Button>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onPublish("draft")}
                disabled={submitting !== null}
                className="text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline disabled:opacity-50"
              >
                {submitting === "draft" ? "Saving drafts..." : "Save as drafts"}
              </button>
              <span className="text-[10px] text-muted-foreground">
                Fees &amp; profit are estimates.
              </span>
            </div>
          </div>

          {/* Selected Cards List with Quantity, Price, and Marketplace Price Review */}
          <div className="border-b px-4 py-3">
            {selectedItems.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-5 text-center text-xs text-muted-foreground">
                No cards selected yet. Pick cards in Step 2 to review quantities
                and prices here.
              </p>
            ) : (
              <div className="space-y-2">
                {visibleSelectedItems.map((item) => {
                  const available = getAvailableQuantity(item);
                  const currentQty = quantities[item.id] ?? available;
                  const qtyInvalid = currentQty < 1 || currentQty > available;
                  const basePrice = getEffectivePrice(item);
                  const suggested = getSuggestedPrice(item);
                  const currency = item.currency || baseCurrency;
                  const hasCustomPrice =
                    prices[item.id] !== undefined &&
                    Math.abs(basePrice - suggested) > 0.001;
                  const priceInvalid = basePrice <= 0;
                  const isExpanded = expandedItemId === item.id;

                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border bg-background p-2"
                    >
                      <div className="flex items-start gap-2">
                        <ListingCardImage
                          urls={resolveCreateItemImageUrls(item)}
                          alt={item.card_name}
                          className="h-12 w-9 shrink-0 rounded"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-1">
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold leading-tight">
                                {item.card_name}
                              </p>
                              <p className="truncate text-[10px] text-muted-foreground">
                                {item.set_name || "Unknown set"}
                                {item.card_number
                                  ? ` · #${item.card_number}`
                                  : ""}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => onRemoveItem(item.id)}
                              aria-label={`Remove ${item.card_name}`}
                              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          {/* Quantity + Price controls */}
                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
                            {/* Quantity stepper */}
                            <div className="inline-flex items-center gap-1">
                              <span className="text-[10px] text-muted-foreground">
                                Qty
                              </span>
                              <div className="inline-flex items-center rounded-md border">
                                <button
                                  type="button"
                                  aria-label={`Decrease quantity for ${item.card_name}`}
                                  onClick={() =>
                                    onQuantityChange(
                                      item.id,
                                      Math.max(1, currentQty - 1)
                                    )
                                  }
                                  disabled={currentQty <= 1}
                                  className="inline-flex h-6 w-5 items-center justify-center text-muted-foreground hover:bg-muted disabled:opacity-40"
                                >
                                  <Minus className="h-2.5 w-2.5" />
                                </button>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={1}
                                  max={available}
                                  value={currentQty}
                                  aria-label={`Listing quantity for ${item.card_name}`}
                                  aria-invalid={qtyInvalid}
                                  onChange={(e) => {
                                    const parsed = parseInt(e.target.value, 10);
                                    onQuantityChange(
                                      item.id,
                                      Number.isFinite(parsed) ? parsed : 1
                                    );
                                  }}
                                  className="h-6 w-9 bg-transparent text-center text-[11px] font-medium tabular-nums outline-none"
                                />
                                <button
                                  type="button"
                                  aria-label={`Increase quantity for ${item.card_name}`}
                                  onClick={() =>
                                    onQuantityChange(
                                      item.id,
                                      Math.min(available, currentQty + 1)
                                    )
                                  }
                                  disabled={currentQty >= available}
                                  className="inline-flex h-6 w-5 items-center justify-center text-muted-foreground hover:bg-muted disabled:opacity-40"
                                >
                                  <Plus className="h-2.5 w-2.5" />
                                </button>
                              </div>
                              <span className="text-[10px] text-muted-foreground tabular-nums">
                                /{available}
                              </span>
                            </div>

                            {/* Price input */}
                            <div className="inline-flex items-center gap-1">
                              <span className="text-[10px] text-muted-foreground">
                                {currency}
                              </span>
                              <Input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                step={0.01}
                                value={
                                  prices[item.id] !== undefined
                                    ? prices[item.id]
                                    : suggested > 0
                                      ? suggested.toFixed(2)
                                      : ""
                                }
                                onChange={(e) =>
                                  onPriceChange(item.id, e.target.value)
                                }
                                aria-label={`Listing price for ${item.card_name}`}
                                aria-invalid={priceInvalid}
                                placeholder="0.00"
                                className="h-6.5 w-20 px-1.5 text-right text-xs tabular-nums"
                              />
                            </div>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center justify-between gap-1">
                            <div className="flex items-center gap-2">
                              {hasCustomPrice && suggested > 0 && (
                                <button
                                  type="button"
                                  onClick={() => onResetPriceToSuggested(item)}
                                  className="text-[10px] text-primary hover:underline"
                                >
                                  Reset ({formatCurrencyAmount(suggested, currency)})
                                </button>
                              )}
                              {priceInvalid && (
                                <span className="text-[10px] font-medium text-destructive">
                                  Enter price &gt; 0
                                </span>
                              )}
                              {qtyInvalid && (
                                <span className="text-[10px] font-medium text-destructive">
                                  Max {available}
                                </span>
                              )}
                            </div>

                            {selectedConnections.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedItemId(isExpanded ? null : item.id)
                                }
                                aria-expanded={isExpanded}
                                className="inline-flex items-center gap-0.5 text-[10px] font-medium text-muted-foreground hover:text-foreground"
                              >
                                Channel prices
                                <ChevronDown
                                  className={cn(
                                    "h-3 w-3 transition-transform",
                                    isExpanded && "rotate-180"
                                  )}
                                />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Expandable per-marketplace prices & fee preview */}
                      {isExpanded && selectedConnections.length > 0 && (
                        <div className="mt-2 space-y-1.5 border-t pt-2">
                          {selectedConnections.map((conn) => {
                            const key = mpPriceKey(item.id, conn.id);
                            const overrideRaw = marketplacePrices[key];
                            const effective = getEffectivePrice(item, conn);
                            const breakdown = calculateMarketplaceProfit(
                              effective,
                              conn.provider,
                              item.acquisition_cost
                            );
                            return (
                              <div
                                key={conn.id}
                                className="flex items-center justify-between gap-2 rounded bg-muted/35 px-2 py-1"
                              >
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <MarketplaceIcon
                                    provider={asProvider(conn.provider)}
                                    size="sm"
                                    className="h-5 w-5 rounded"
                                  />
                                  <div className="min-w-0">
                                    <p className="truncate text-[10px] font-medium">
                                      {getConnectionDisplayTitle(
                                        conn,
                                        allConnections
                                      )}
                                    </p>
                                    <p className="text-[9px] text-muted-foreground tabular-nums">
                                      Fee ~
                                      {formatCurrencyAmount(
                                        breakdown.estimatedFees,
                                        currency
                                      )}
                                      {breakdown.netProfit !== null
                                        ? ` · Profit ${formatCurrencyAmount(breakdown.netProfit, currency)}`
                                        : ""}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-1">
                                  <Input
                                    type="number"
                                    inputMode="decimal"
                                    min={0}
                                    step={0.01}
                                    value={
                                      overrideRaw !== undefined
                                        ? overrideRaw
                                        : effective > 0
                                          ? effective.toFixed(2)
                                          : ""
                                    }
                                    onChange={(e) =>
                                      onMarketplacePriceChange(
                                        item.id,
                                        conn.id,
                                        e.target.value
                                      )
                                    }
                                    aria-label={`${getConnectionDisplayTitle(conn, allConnections)} price for ${item.card_name}`}
                                    className="h-6 w-18 px-1.5 text-right text-[11px] tabular-nums"
                                  />
                                  {overrideRaw !== undefined && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onResetMarketplacePrice(
                                          item.id,
                                          conn.id
                                        )
                                      }
                                      aria-label="Reset channel price"
                                      title="Use card price"
                                      className="text-muted-foreground hover:text-foreground"
                                    >
                                      <X className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
                {selectedListExpandable && (
                  <button
                    type="button"
                    onClick={() => setShowAllSelected((v) => !v)}
                    className="w-full rounded-xl border border-dashed px-2.5 py-2 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
                  >
                    {showAllSelected
                      ? "Show fewer selected cards"
                      : `Show all ${selectedItems.length} selected cards`}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Bulk Pricing Rules & Listing Template */}
          <div className="px-4 py-3">
            <button
              type="button"
              onClick={() => setShowBulkPricing((v) => !v)}
              aria-expanded={showBulkPricing}
              className="flex w-full items-center justify-between gap-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <span className="inline-flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Bulk pricing rules &amp; templates
              </span>
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 transition-transform",
                  showBulkPricing && "rotate-180"
                )}
              />
            </button>

            {showBulkPricing && (
              <div className="mt-2.5 space-y-3 rounded-xl border bg-muted/30 p-3">
                {/* Listing template */}
                <div className="space-y-1">
                  <label
                    htmlFor="listing-template-select"
                    className="text-[11px] font-medium text-muted-foreground"
                  >
                    Listing template
                  </label>
                  <select
                    id="listing-template-select"
                    value={templateId}
                    onChange={(e) => onTemplateChange(e.target.value)}
                    className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
                  >
                    <option value="auto">Auto — best match per card</option>
                    {templates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Custom bulk pricing rule */}
                <div className="space-y-2 border-t pt-2.5">
                  <p className="text-[11px] font-medium text-muted-foreground">
                    Apply bulk pricing rule to selected cards
                  </p>
                  <select
                    aria-label="Bulk pricing strategy"
                    value={bulkStrategy}
                    onChange={(e) =>
                      setBulkStrategy(e.target.value as StudioPricingStrategy)
                    }
                    className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
                  >
                    {(
                      Object.entries(STUDIO_PRICING_STRATEGY_LABELS) as Array<
                        [StudioPricingStrategy, string]
                      >
                    ).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>

                  <div className="grid grid-cols-2 gap-1.5">
                    {bulkStrategy !== "match_market" && (
                      <Input
                        type="number"
                        inputMode="decimal"
                        step={0.5}
                        value={bulkAdjustment}
                        onChange={(e) => setBulkAdjustment(e.target.value)}
                        aria-label="Adjustment value"
                        placeholder={
                          bulkStrategy.includes("percent") ||
                          bulkStrategy === "profit_margin"
                            ? "% value"
                            : "$ amount"
                        }
                        className="h-8 text-xs tabular-nums"
                      />
                    )}
                    <select
                      aria-label="Price rounding"
                      value={bulkRound}
                      onChange={(e) =>
                        setBulkRound(e.target.value as "none" | "99" | "95")
                      }
                      className={cn(
                        "h-8 rounded-lg border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring",
                        bulkStrategy === "match_market" && "col-span-2"
                      )}
                    >
                      <option value="none">Exact cents</option>
                      <option value="99">Round to .99</option>
                      <option value="95">Round to .95</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-7 flex-1 text-xs"
                      onClick={handleApplyCustomBulkRule}
                      disabled={selectedItems.length === 0}
                    >
                      Apply rule
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 text-xs"
                      onClick={onApplySavedSmartDefaults}
                      disabled={selectedItems.length === 0}
                      title={`Saved default: ${pricingSummary}`}
                    >
                      <Sparkles className="h-3 w-3" />
                      Saved default
                    </Button>
                  </div>

                  <div className="flex items-center justify-between pt-0.5 text-[11px]">
                    <Link
                      href="/listings/settings/smart-pricing"
                      className="text-primary hover:underline"
                    >
                      Pricing settings
                    </Link>
                    <Link
                      href="/listings/settings/templates"
                      className="text-primary hover:underline"
                    >
                      Manage templates
                    </Link>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Publish Outcomes */}
          {outcomes.length > 0 && (
            <div className="space-y-2 border-t px-4 py-3">
              {(() => {
                const summary = summarizePublishOutcomes(outcomes);
                return (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold">Publish results</p>
                      <div className="flex flex-wrap items-center gap-1">
                        {summary.published > 0 && (
                          <Badge className="h-5 bg-emerald-600 px-1.5 text-[10px] text-white">
                            {summary.published} published
                          </Badge>
                        )}
                        {summary.drafts > 0 && (
                          <Badge
                            variant="secondary"
                            className="h-5 px-1.5 text-[10px]"
                          >
                            {summary.drafts} draft
                            {summary.drafts === 1 ? "" : "s"}
                          </Badge>
                        )}
                        {summary.failed > 0 && (
                          <Badge
                            variant="destructive"
                            className="h-5 px-1.5 text-[10px]"
                          >
                            {summary.failed} failed
                          </Badge>
                        )}
                        {summary.skippedDuplicates > 0 && (
                          <Badge
                            variant="outline"
                            className="h-5 px-1.5 text-[10px]"
                          >
                            {summary.skippedDuplicates} skipped
                          </Badge>
                        )}
                      </div>
                    </div>
                    <ul className="max-h-56 space-y-1.5 overflow-y-auto">
                      {outcomes.map((outcome, idx) => (
                        <li
                          key={`${outcome.connectionId}-${outcome.inventoryItemId}-${idx}`}
                          className="flex items-start gap-2 rounded-xl border bg-background p-2 text-[11px]"
                        >
                          {outcome.status === "failed" ? (
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
                          ) : outcome.status === "skipped_duplicate" ? (
                            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          ) : (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">
                              {outcome.cardName}{" "}
                              <span className="font-normal text-muted-foreground">
                                · {getProviderDisplayName(outcome.provider)}
                              </span>
                            </p>
                            {outcome.error && (
                              <p className="mt-0.5 break-words text-muted-foreground">
                                {outcome.error}
                              </p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                    {summary.failed > 0 && submitting === null && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 w-full text-xs"
                        onClick={onRetryFailed}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Retry failed listings
                      </Button>
                    )}
                  </>
                );
              })()}
            </div>
          )}
        </>
      )}
    </section>
  );
}
