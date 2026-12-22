"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Info, Receipt } from "lucide-react";
import {
  calculateMarketplaceEstimatedFees,
  formatCurrencyAmount,
  getAvailableTiersForProvider,
  type SellerFeeOverride,
} from "@/lib/marketplaces/fee-schedules";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface FeeBreakdownListingTarget {
  id: string;
  title: string;
  sku: string;
  provider: string | null;
  providerLabel: string;
  region: string;
  currency: string;
  listingPrice: number;
  acquisitionCost: number | null;
  connectionOverride: SellerFeeOverride | null;
}

interface FeeBreakdownDialogProps {
  listing: FeeBreakdownListingTarget | null;
  onClose: () => void;
}

export function FeeBreakdownDialog({
  listing,
  onClose,
}: FeeBreakdownDialogProps) {
  const tiers = useMemo(
    () => getAvailableTiersForProvider(listing?.provider),
    [listing?.provider]
  );

  const [selectedTier, setSelectedTier] = useState<string>("");
  const [buyerPaidShipping, setBuyerPaidShipping] = useState<string>("0");
  const [sellerPaidShipping, setSellerPaidShipping] = useState<string>("0");
  const [promotionalPct, setPromotionalPct] = useState<string>("0");
  const [estimatedTaxPct, setEstimatedTaxPct] = useState<string>("0");
  const [itemsInOrder, setItemsInOrder] = useState<string>("1");

  const activeTier =
    selectedTier && tiers.some((t) => t.id === selectedTier)
      ? selectedTier
      : listing?.connectionOverride?.tier || tiers[0]?.id || undefined;

  const estimate = useMemo(() => {
    if (!listing) return null;
    return calculateMarketplaceEstimatedFees({
      provider: listing.provider,
      region: listing.region,
      currency: listing.currency,
      listingPrice: listing.listingPrice,
      sellerTier: activeTier,
      buyerPaidShipping: Number(buyerPaidShipping) || 0,
      sellerPaidShipping: Number(sellerPaidShipping) || 0,
      promotionalFeePct: Number(promotionalPct) || 0,
      estimatedTaxPct: Number(estimatedTaxPct) || 0,
      itemsInOrder: Math.max(1, Number.parseInt(itemsInOrder, 10) || 1),
      acquisitionCost: listing.acquisitionCost,
      connectionOverride: listing.connectionOverride,
    });
  }, [
    listing,
    activeTier,
    buyerPaidShipping,
    sellerPaidShipping,
    promotionalPct,
    estimatedTaxPct,
    itemsInOrder,
  ]);

  if (!listing || !estimate) return null;

  const fmt = (n: number) => formatCurrencyAmount(n, estimate.currency);

  return (
    <Dialog open={Boolean(listing)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Receipt className="h-4 w-4 text-primary" />
            Estimated Selling Fees — {listing.providerLabel}
            {listing.region ? ` (${listing.region})` : ""}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {listing.title} · SKU <span className="font-mono">{listing.sku}</span>
          </DialogDescription>
        </DialogHeader>

        {estimate.status === "unavailable" ? (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-xs space-y-1.5">
            <p className="font-semibold flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4" />
              Estimate Unavailable
            </p>
            <p className="text-muted-foreground">{estimate.unavailableReason}</p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Schedule metadata */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-[11px]">
              <div>
                <span className="font-medium text-foreground">
                  {estimate.tierLabel}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  · Schedule v{estimate.scheduleVersion} (eff.{" "}
                  {estimate.effectiveDate})
                </span>
              </div>
              <Badge variant="outline" className="text-[10px]">
                {estimate.status === "partial" ? "Partial Estimate" : "Verified Schedule"}
              </Badge>
            </div>

            {/* Interactive assumptions / scenario controls */}
            <div className="grid gap-2.5 sm:grid-cols-3 rounded-lg border p-3 bg-card">
              {tiers.length > 1 && (
                <div className="sm:col-span-3 space-y-1">
                  <Label className="text-[11px]">Seller Account Tier</Label>
                  <select
                    value={activeTier || ""}
                    onChange={(e) => setSelectedTier(e.target.value)}
                    className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    {tiers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1">
                <Label className="text-[11px]">Buyer-Paid Shipping</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={buyerPaidShipping}
                  onChange={(e) => setBuyerPaidShipping(e.target.value)}
                  className="h-7 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-[11px]">Seller-Paid Shipping</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={sellerPaidShipping}
                  onChange={(e) => setSellerPaidShipping(e.target.value)}
                  className="h-7 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-[11px]">Promoted Ad Rate (%)</Label>
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  max="50"
                  value={promotionalPct}
                  onChange={(e) => setPromotionalPct(e.target.value)}
                  className="h-7 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-[11px]">Est. Sales Tax (%)</Label>
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  max="25"
                  value={estimatedTaxPct}
                  onChange={(e) => setEstimatedTaxPct(e.target.value)}
                  className="h-7 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-[11px]">Cards in Order</Label>
                <Input
                  type="number"
                  step="1"
                  min="1"
                  max="100"
                  value={itemsInOrder}
                  onChange={(e) => setItemsInOrder(e.target.value)}
                  className="h-7 text-xs"
                />
              </div>
            </div>

            {/* Fee Breakdown Lines */}
            <div className="rounded-lg border overflow-hidden">
              <div className="bg-muted/50 px-3 py-2 text-xs font-semibold">
                Fee Breakdown
              </div>
              <div className="divide-y text-xs">
                {estimate.lines.map((line) => (
                  <div
                    key={line.key}
                    className="flex items-center justify-between gap-3 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-foreground">
                          {line.label}
                        </span>
                        {line.isAssumption && (
                          <Badge
                            variant="outline"
                            className="text-[9px] px-1 py-0 h-4 text-muted-foreground"
                          >
                            Assumption
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {line.rateNote}
                      </p>
                    </div>
                    <span className="font-mono font-medium tabular-nums shrink-0">
                      {fmt(line.amount)}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between bg-muted/30 px-3 py-2.5 font-semibold">
                  <span>
                    Total Estimated Fees{" "}
                    {estimate.effectiveFeeRatePct !== null && (
                      <span className="text-[11px] font-normal text-muted-foreground">
                        ({estimate.effectiveFeeRatePct}% of revenue)
                      </span>
                    )}
                  </span>
                  <span className="font-mono text-sm tabular-nums text-foreground">
                    {estimate.totalEstimatedFees !== null
                      ? fmt(estimate.totalEstimatedFees)
                      : "—"}
                  </span>
                </div>
              </div>
            </div>

            {/* Integrated Estimated Profit */}
            <div className="rounded-lg border overflow-hidden">
              <div className="bg-muted/50 px-3 py-2 text-xs font-semibold">
                Estimated Profit Breakdown
              </div>
              <div className="divide-y text-xs">
                <div className="flex items-center justify-between px-3 py-1.5">
                  <span className="text-muted-foreground">
                    Expected Sale Revenue (Price + Buyer Shipping)
                  </span>
                  <span className="font-mono tabular-nums">
                    {fmt(estimate.profit.expectedSaleRevenue)}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3 py-1.5">
                  <span className="text-muted-foreground">
                    − Estimated Selling Fees
                  </span>
                  <span className="font-mono tabular-nums text-destructive">
                    −
                    {estimate.profit.estimatedFees !== null
                      ? fmt(estimate.profit.estimatedFees)
                      : "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3 py-1.5">
                  <span className="text-muted-foreground">
                    − Acquisition Cost
                  </span>
                  <span className="font-mono tabular-nums">
                    {estimate.profit.acquisitionCost !== null
                      ? `−${fmt(estimate.profit.acquisitionCost)}`
                      : "Not recorded"}
                  </span>
                </div>
                {estimate.profit.sellerPaidShipping > 0 && (
                  <div className="flex items-center justify-between px-3 py-1.5">
                    <span className="text-muted-foreground">
                      − Seller-Paid Shipping
                    </span>
                    <span className="font-mono tabular-nums">
                      −{fmt(estimate.profit.sellerPaidShipping)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between bg-muted/30 px-3 py-2.5 font-semibold">
                  <span>
                    {estimate.profit.estimatedProfit !== null
                      ? "Estimated Profit"
                      : "Estimated Net Proceeds (before cost)"}
                  </span>
                  <span
                    className={`font-mono text-sm tabular-nums ${
                      estimate.profit.estimatedProfit !== null
                        ? estimate.profit.estimatedProfit >= 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-destructive"
                        : "text-foreground"
                    }`}
                  >
                    {estimate.profit.estimatedProfit !== null
                      ? `${fmt(estimate.profit.estimatedProfit)}${
                          estimate.profit.estimatedMarginPct !== null
                            ? ` (${estimate.profit.estimatedMarginPct}%)`
                            : ""
                        }`
                      : estimate.profit.estimatedNetProceeds !== null
                        ? fmt(estimate.profit.estimatedNetProceeds)
                        : "—"}
                  </span>
                </div>
              </div>
            </div>

            {/* Assumptions & Order-Dependent Notes */}
            <div className="rounded-md border bg-muted/20 p-3 space-y-1 text-[11px] text-muted-foreground">
              <p className="font-medium text-foreground flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5 text-primary" />
                Assumptions &amp; Order-Dependent Factors
              </p>
              <p>{estimate.sourceNote}</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {estimate.assumptions.map((a, idx) => (
                  <li key={idx}>{a}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
