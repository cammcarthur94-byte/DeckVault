"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Loader2, Save, Sparkles } from "lucide-react";
import {
  computeSmartListingPrice,
  STUDIO_PRICING_STRATEGY_LABELS,
  type StudioPricingStrategy,
} from "@/lib/listings/pricing";
import {
  DEFAULT_SMART_PRICING_DEFAULTS,
  normalizeSmartPricingDefaults,
  toStudioPricingRule,
  type SavedSmartPricingDefaults,
} from "@/lib/listings/pricing-defaults";
import { calculateMarketplaceProfit } from "@/lib/listings/pricing";
import { formatCurrencyAmount } from "@/lib/marketplaces/fee-schedules";
import { PageHeader } from "@/components/shared/page-header";
import { ListingSettingsNav } from "@/components/listings/listing-settings-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const SAMPLE_PROVIDERS = [
  { value: "ebay", label: "eBay" },
  { value: "shopify", label: "Shopify" },
  { value: "tcgplayer", label: "TCGplayer" },
  { value: "whatnot", label: "Whatnot" },
];

export function SmartPricingSettings() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [strategy, setStrategy] = useState<StudioPricingStrategy>("match_market");
  const [adjustmentValue, setAdjustmentValue] = useState("0");
  const [minPrice, setMinPrice] = useState("0.99");
  const [roundToCents, setRoundToCents] = useState<"none" | "99" | "95">("none");

  const [sampleMarket, setSampleMarket] = useState("20");
  const [sampleCost, setSampleCost] = useState("5");
  const [sampleProvider, setSampleProvider] = useState("ebay");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/listings/pricing-settings", {
          cache: "no-store",
        });
        const json = await res.json();
        if (cancelled) return;
        const defaults: SavedSmartPricingDefaults = res.ok
          ? normalizeSmartPricingDefaults(json.defaults)
          : DEFAULT_SMART_PRICING_DEFAULTS;
        setStrategy(defaults.strategy);
        setAdjustmentValue(String(defaults.adjustmentValue ?? 0));
        setMinPrice(defaults.minPrice !== null ? String(defaults.minPrice) : "");
        setRoundToCents(defaults.roundToCents);
      } catch {
        if (!cancelled) {
          setError("Network error while loading smart pricing defaults.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await fetch("/api/listings/pricing-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          strategy,
          adjustmentValue: Number(adjustmentValue) || 0,
          minPrice: minPrice.trim() ? Number(minPrice) : null,
          roundToCents,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not save pricing defaults.");
        return;
      }
      setSavedNotice("Smart pricing defaults saved.");
    } catch {
      setError("Network error while saving smart pricing defaults.");
    } finally {
      setSaving(false);
    }
  }

  const preview = useMemo(() => {
    const rule = toStudioPricingRule({
      strategy,
      adjustmentValue: Number(adjustmentValue) || 0,
      minPrice: minPrice.trim() ? Number(minPrice) : null,
      roundToCents,
    });
    const market = Number(sampleMarket);
    const cost = Number(sampleCost);
    const result = computeSmartListingPrice({
      marketValue: Number.isFinite(market) && market > 0 ? market : null,
      acquisitionCost:
        sampleCost.trim() && Number.isFinite(cost) ? cost : null,
      provider: sampleProvider,
      rule,
    });
    const profit =
      result.price !== null
        ? calculateMarketplaceProfit(
            result.price,
            sampleProvider,
            sampleCost.trim() && Number.isFinite(cost) ? cost : null
          )
        : null;
    return { result, profit };
  }, [
    strategy,
    adjustmentValue,
    minPrice,
    roundToCents,
    sampleMarket,
    sampleCost,
    sampleProvider,
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Smart Pricing"
        description="Set default pricing rules. Create Listing applies these defaults automatically, and you can still override each price."
        breadcrumbs={[
          { label: "Listings", href: "/listings" },
          { label: "Listing Settings" },
          { label: "Smart Pricing" },
        ]}
      />
      <ListingSettingsNav />

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {savedNotice && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{savedNotice}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="shadow-xs lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-primary" />
              Default Pricing Rule
            </CardTitle>
            <CardDescription className="text-xs">
              Prices are calculated from verified market values and marketplace
              fees before your card is listed. Cards with an unconfirmed finish
              or missing market value are skipped for manual review.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading defaults...
              </div>
            ) : (
              <form onSubmit={handleSave} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Pricing Strategy</Label>
                    <select
                      value={strategy}
                      onChange={(e) =>
                        setStrategy(e.target.value as StudioPricingStrategy)
                      }
                      className="h-9 w-full rounded-md border bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {(
                        Object.entries(STUDIO_PRICING_STRATEGY_LABELS) as Array<
                          [StudioPricingStrategy, string]
                        >
                      ).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">
                      {strategy.includes("percent") ||
                      strategy === "profit_margin"
                        ? "Adjustment (%)"
                        : "Adjustment ($)"}
                    </Label>
                    <Input
                      type="number"
                      step="0.01"
                      value={adjustmentValue}
                      onChange={(e) => setAdjustmentValue(e.target.value)}
                      disabled={strategy === "match_market"}
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Minimum Price Floor ($)</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={minPrice}
                      onChange={(e) => setMinPrice(e.target.value)}
                      placeholder="No floor"
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Price Rounding</Label>
                    <select
                      value={roundToCents}
                      onChange={(e) =>
                        setRoundToCents(e.target.value as "none" | "99" | "95")
                      }
                      className="h-9 w-full rounded-md border bg-background px-2 text-xs"
                    >
                      <option value="none">Exact price</option>
                      <option value="99">End in .99</option>
                      <option value="95">End in .95</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-[11px] text-muted-foreground">
                    These defaults do not change active listings.
                  </p>
                  <Button type="submit" size="sm" disabled={saving}>
                    {saving ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Save Defaults
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>

        <Card className="shadow-xs lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-sm">Try the Rule</CardTitle>
            <CardDescription className="text-xs">
              See the price and estimated profit for an example card.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Market Value ($)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={sampleMarket}
                  onChange={(e) => setSampleMarket(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Acquisition Cost ($)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={sampleCost}
                  onChange={(e) => setSampleCost(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Marketplace</Label>
              <select
                value={sampleProvider}
                onChange={(e) => setSampleProvider(e.target.value)}
                className="h-8 w-full rounded-md border bg-background px-2 text-xs"
              >
                {SAMPLE_PROVIDERS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            {preview.result.needsReview || preview.result.price === null ? (
              <p className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                {preview.result.reviewReason ||
                  "Manual review needed for this example."}
              </p>
            ) : (
              <div className="space-y-1 rounded-md border bg-muted/30 p-3 text-xs">
                <p className="flex justify-between">
                  <span className="text-muted-foreground">Listing price</span>
                  <span className="font-semibold tabular-nums">
                    {formatCurrencyAmount(preview.result.price, "USD")}
                  </span>
                </p>
                <p className="flex justify-between">
                  <span className="text-muted-foreground">Estimated fees</span>
                  <span className="tabular-nums">
                    {preview.profit
                      ? formatCurrencyAmount(preview.profit.estimatedFees, "USD")
                      : "—"}
                  </span>
                </p>
                <p className="flex justify-between">
                  <span className="text-muted-foreground">Estimated profit</span>
                  <span className="tabular-nums font-medium">
                    {preview.profit && preview.profit.netProfit !== null
                      ? formatCurrencyAmount(preview.profit.netProfit, "USD")
                      : "—"}
                  </span>
                </p>
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              Need different rules per card?{" "}
              <Link
                href="/listings/settings/templates"
                className="font-medium text-primary underline"
              >
                Use a listing template
              </Link>
              .
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
