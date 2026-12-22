"use client";

import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import {
  STUDIO_PRICING_STRATEGY_LABELS,
  type StudioPricingStrategy,
} from "@/lib/listings/pricing";
import {
  isBuiltinTemplate,
  type SavedListingTemplate,
  type StudioImagePreference,
  type StudioListingType,
} from "@/lib/listings/templates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface TemplateManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: SavedListingTemplate[];
  onTemplatesChange: (templates: SavedListingTemplate[]) => void;
  onSelectTemplate: (template: SavedListingTemplate) => void;
}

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

export function TemplateManagerDialog({
  open,
  onOpenChange,
  templates,
  onTemplatesChange,
  onSelectTemplate,
}: TemplateManagerDialogProps) {
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Enter a template name.");
      return;
    }
    setSaving(true);
    setError(null);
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
      onTemplatesChange(json.templates);
      if (json.template) {
        onSelectTemplate(json.template);
      }
      setName("");
    } catch {
      setError("Network error while saving template.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(templateId: string) {
    setDeletingId(templateId);
    setError(null);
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
      onTemplatesChange(json.templates);
    } catch {
      setError("Network error while deleting template.");
    } finally {
      setDeletingId(null);
    }
  }

  const customTemplates = templates.filter((t) => !isBuiltinTemplate(t));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Listing Templates</DialogTitle>
          <DialogDescription className="text-xs">
            Save reusable listing rules by game, marketplace, condition, pricing
            formula, title tokens, and shipping/return notes.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}

        {/* Saved custom templates list */}
        {customTemplates.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">
              Your Saved Templates ({customTemplates.length})
            </p>
            <div className="space-y-1.5">
              {customTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium truncate">{tpl.name}</p>
                    <div className="mt-0.5 flex flex-wrap gap-1">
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
                        {tpl.pricingAdjustment ? ` (${tpl.pricingAdjustment})` : ""}
                      </Badge>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        onSelectTemplate(tpl);
                        onOpenChange(false);
                      }}
                    >
                      Apply
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      disabled={deletingId === tpl.id}
                      onClick={() => void handleDelete(tpl.id)}
                    >
                      {deletingId === tpl.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Create new template form */}
        <form onSubmit={handleSave} className="space-y-3 border-t pt-3">
          <p className="text-xs font-semibold">Create New Template</p>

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
                  setImagePreference(e.target.value as StudioImagePreference)
                }
                className="h-8 w-full rounded-md border bg-background px-2 text-xs"
              >
                <option value="scanned_first">Actual Scanned Photo First</option>
                <option value="catalog_first">Licensed Catalog Image First</option>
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
                  setPricingStrategy(e.target.value as StudioPricingStrategy)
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
                (Tokens: {"{cardName} {setName} {cardNumber} {rarity} {finishShort} {conditionShort} {gameShort}"})
              </span>
            </Label>
            <Input
              value={titlePattern}
              onChange={(e) => setTitlePattern(e.target.value)}
              className="h-8 text-xs font-mono"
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

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              Close
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="mr-1.5 h-3.5 w-3.5" />
              )}
              Save &amp; Apply Template
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
