"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Loader2, Plus, Trash2 } from "lucide-react";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import {
  STUDIO_PRICING_STRATEGY_LABELS,
  type StudioPricingStrategy,
} from "@/lib/listings/pricing";
import type {
  SavedListingTemplate,
  StudioImagePreference,
  StudioListingType,
} from "@/lib/listings/templates";
import { PageHeader } from "@/components/shared/page-header";
import { ListingSettingsNav } from "@/components/listings/listing-settings-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const MARKETPLACE_OPTIONS = [
  { value: "all", label: "All Marketplaces" },
  { value: "ebay", label: "eBay" },
  { value: "shopify", label: "Shopify" },
  { value: "tcgplayer", label: "TCGplayer" },
  { value: "whatnot", label: "Whatnot" },
  { value: "mana_pool", label: "Mana Pool" },
  { value: "square", label: "Square" },
  { value: "wix", label: "Wix" },
  { value: "woocommerce", label: "WooCommerce" },
  { value: "misprint", label: "Misprint" },
];

const CONDITION_OPTIONS = [
  { value: "all", label: "All Conditions" },
  { value: "near_mint", label: "Near Mint" },
  { value: "lightly_played", label: "Lightly Played" },
  { value: "moderately_played", label: "Moderately Played" },
  { value: "heavily_played", label: "Heavily Played" },
  { value: "damaged", label: "Damaged" },
];

export function ListingTemplatesSettings() {
  const [loading, setLoading] = useState(true);
  const [templates, setTemplates] = useState<SavedListingTemplate[]>([]);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [gameSlug, setGameSlug] = useState("all");
  const [marketplace, setMarketplace] = useState("all");
  const [condition, setCondition] = useState("all");
  const [listingType, setListingType] =
    useState<StudioListingType>("fixed_price");
  const [titlePattern, setTitlePattern] = useState(
    "{gameShort} {setName} {cardName} {cardNumber} {rarity} {finishShort} {conditionShort}"
  );
  const [descriptionTemplate, setDescriptionTemplate] = useState(
    "Authentic {game} single: {cardName} ({setName} #{cardNumber}). Condition: {condition}. {shippingNote} {returnPolicy}"
  );
  const [pricingStrategy, setPricingStrategy] =
    useState<StudioPricingStrategy>("match_market");
  const [pricingAdjustment, setPricingAdjustment] = useState("0");
  const [minPrice, setMinPrice] = useState("0.99");
  const [shippingNote, setShippingNote] = useState(
    "Ships securely in a penny sleeve and rigid top loader."
  );
  const [returnPolicy, setReturnPolicy] = useState(
    "30-day returns accepted if item arrives damaged or not as described."
  );
  const [categoryHint, setCategoryHint] = useState("CCG Individual Cards");
  const [imagePreference, setImagePreference] =
    useState<StudioImagePreference>("scanned_first");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/listings/templates", {
          cache: "no-store",
        });
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(json.error || "Could not load templates.");
          return;
        }
        setTemplates(json.templates ?? []);
      } catch {
        if (!cancelled) setError("Network error while loading templates.");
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
    if (!name.trim()) {
      setError("Enter a template name.");
      return;
    }
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await fetch("/api/listings/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          gameSlug,
          marketplace,
          condition,
          listingType,
          titlePattern: titlePattern.trim(),
          descriptionTemplate: descriptionTemplate.trim(),
          pricingStrategy,
          pricingAdjustment: Number(pricingAdjustment) || 0,
          minPrice: minPrice.trim() ? Number(minPrice) : null,
          shippingNote: shippingNote.trim(),
          returnPolicy: returnPolicy.trim(),
          categoryHint: categoryHint.trim() || "Trading Card Singles",
          imagePreference,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not save template.");
        return;
      }
      setTemplates(json.templates ?? []);
      setName("");
      setSavedNotice("Template saved. It is available in Create Listing.");
    } catch {
      setError("Network error while saving template.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(templateId: string) {
    setDeletingId(templateId);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await fetch(
        `/api/listings/templates?id=${encodeURIComponent(templateId)}`,
        { method: "DELETE" }
      );
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not delete template.");
        return;
      }
      setTemplates(json.templates ?? []);
    } catch {
      setError("Network error while deleting template.");
    } finally {
      setDeletingId(null);
    }
  }

  const customTemplates = templates.filter((t) => !t.isDefault);
  const builtinTemplates = templates.filter((t) => t.isDefault);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Listing Templates"
        description="Save reusable title, description, and pricing rules for your listings."
        breadcrumbs={[
          { label: "Listings", href: "/listings" },
          { label: "Listing Settings" },
          { label: "Listing Templates" },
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
          <AlertDescription className="text-xs">{savedNotice}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="shadow-xs lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-sm">Create New Template</CardTitle>
            <CardDescription className="text-xs">
              Templates auto-match cards by game, marketplace, and condition in
              the Create Listing workflow.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs">Template Name</Label>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Pokémon eBay NM +10%"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Marketplace</Label>
                  <select
                    value={marketplace}
                    onChange={(e) => setMarketplace(e.target.value)}
                    className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    {MARKETPLACE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Card Game</Label>
                  <select
                    value={gameSlug}
                    onChange={(e) => setGameSlug(e.target.value)}
                    className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="all">All Games</option>
                    {SUPPORTED_GAMES.map((g) => (
                      <option key={g.slug} value={g.slug}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Condition Scope</Label>
                  <select
                    value={condition}
                    onChange={(e) => setCondition(e.target.value)}
                    className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    {CONDITION_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Listing Type</Label>
                  <select
                    value={listingType}
                    onChange={(e) =>
                      setListingType(e.target.value as StudioListingType)
                    }
                    className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="fixed_price">Fixed Price / Buy It Now</option>
                    <option value="storefront">Storefront Product</option>
                    <option value="auction">Auction</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Image Preference</Label>
                  <select
                    value={imagePreference}
                    onChange={(e) =>
                      setImagePreference(
                        e.target.value as StudioImagePreference
                      )
                    }
                    className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="scanned_first">
                      Actual Scanned Photo First
                    </option>
                    <option value="catalog_first">
                      Licensed Catalog Image First
                    </option>
                    <option value="both">Both (Scanned + Catalog)</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label className="text-xs">Pricing Rule</Label>
                  <select
                    value={pricingStrategy}
                    onChange={(e) =>
                      setPricingStrategy(
                        e.target.value as StudioPricingStrategy
                      )
                    }
                    className="h-8 w-full rounded-md border bg-background px-2 text-xs"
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
                  <Label className="text-xs">Adjustment (% or $)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={pricingAdjustment}
                    onChange={(e) => setPricingAdjustment(e.target.value)}
                    disabled={pricingStrategy === "match_market"}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Minimum Price ($)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={minPrice}
                    onChange={(e) => setMinPrice(e.target.value)}
                    placeholder="0.99"
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">
                  Title Format{" "}
                  <span className="font-normal text-muted-foreground">
                    (
                    {
                      "{cardName} {setName} {cardNumber} {rarity} {finishShort} {conditionShort} {gameShort}"
                    }
                    )
                  </span>
                </Label>
                <Input
                  value={titlePattern}
                  onChange={(e) => setTitlePattern(e.target.value)}
                  className="h-8 font-mono text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Description Format</Label>
                <textarea
                  rows={2}
                  value={descriptionTemplate}
                  onChange={(e) => setDescriptionTemplate(e.target.value)}
                  className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs">Shipping Note</Label>
                  <Input
                    value={shippingNote}
                    onChange={(e) => setShippingNote(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Return Policy Note</Label>
                  <Input
                    value={returnPolicy}
                    onChange={(e) => setReturnPolicy(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Product Category Hint</Label>
                <Input
                  value={categoryHint}
                  onChange={(e) => setCategoryHint(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>

              <div className="flex justify-end pt-1">
                <Button type="submit" size="sm" disabled={saving}>
                  {saving ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Save Template
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-4 lg:col-span-2">
          <Card className="shadow-xs">
            <CardHeader>
              <CardTitle className="text-sm">
                Your Saved Templates ({customTemplates.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {loading ? (
                <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Loading templates...
                </div>
              ) : customTemplates.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
                  No custom templates yet. Create one with the form.
                </p>
              ) : (
                customTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="rounded-lg border bg-muted/20 p-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-medium leading-snug">{tpl.name}</p>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        disabled={deletingId === tpl.id}
                        onClick={() => void handleDelete(tpl.id)}
                        aria-label={`Delete ${tpl.name}`}
                      >
                        {deletingId === tpl.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      <Badge variant="outline" className="text-[10px]">
                        {tpl.marketplace === "all"
                          ? "Any Channel"
                          : tpl.marketplace.toUpperCase()}
                      </Badge>
                      <Badge variant="outline" className="text-[10px]">
                        {tpl.gameSlug === "all" ? "All Games" : tpl.gameSlug}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px]">
                        {STUDIO_PRICING_STRATEGY_LABELS[tpl.pricingStrategy]}
                        {tpl.pricingAdjustment
                          ? ` (${tpl.pricingAdjustment})`
                          : ""}
                      </Badge>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card className="shadow-xs">
            <CardHeader>
              <CardTitle className="text-sm">
                Built-in Templates ({builtinTemplates.length})
              </CardTitle>
              <CardDescription className="text-xs">
                Applied automatically when no custom template matches.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {builtinTemplates.map((tpl) => (
                <div key={tpl.id} className="rounded-lg border p-3 text-xs">
                  <p className="font-medium leading-snug">{tpl.name}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    <Badge variant="outline" className="text-[10px]">
                      {tpl.marketplace === "all"
                        ? "Any Channel"
                        : tpl.marketplace.toUpperCase()}
                    </Badge>
                    <Badge variant="secondary" className="text-[10px]">
                      {STUDIO_PRICING_STRATEGY_LABELS[tpl.pricingStrategy]}
                      {tpl.pricingAdjustment
                        ? ` (${tpl.pricingAdjustment})`
                        : ""}
                    </Badge>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <p className="text-xs text-muted-foreground">
            Ready to use them?{" "}
            <Link href="/listings" className="font-medium text-primary underline">
              Go to Listings
            </Link>{" "}
            and select Create Listing.
          </p>
        </div>
      </div>
    </div>
  );
}
