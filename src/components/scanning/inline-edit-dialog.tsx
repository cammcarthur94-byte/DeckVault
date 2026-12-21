"use client";

import { useState } from "react";
import { Loader2, Pencil, RotateCcw } from "lucide-react";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import {
  resolveEffectiveCardFields,
  type ScanItemRecord,
} from "@/components/scanning/types";
import { useToast } from "@/components/shared/toast-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const LANGUAGE_OPTIONS = [
  { value: "en", label: "English (EN)" },
  { value: "ja", label: "Japanese (JA)" },
  { value: "fr", label: "French (FR)" },
  { value: "de", label: "German (DE)" },
  { value: "es", label: "Spanish (ES)" },
  { value: "it", label: "Italian (IT)" },
  { value: "pt", label: "Portuguese (PT)" },
  { value: "ko", label: "Korean (KO)" },
  { value: "zh", label: "Chinese (ZH)" },
];

const CONDITION_OPTIONS = [
  { value: "near_mint", label: "Near Mint" },
  { value: "lightly_played", label: "Lightly Played" },
  { value: "moderately_played", label: "Moderately Played" },
  { value: "heavily_played", label: "Heavily Played" },
  { value: "damaged", label: "Damaged" },
];

const FINISH_OPTIONS = [
  { value: "normal", label: "Normal / Non-Foil" },
  { value: "holofoil", label: "Holofoil" },
  { value: "reverseHolofoil", label: "Reverse Holofoil" },
  { value: "foil", label: "Foil" },
  { value: "etched", label: "Etched Foil" },
  { value: "1stEditionHolofoil", label: "1st Edition Holofoil" },
  { value: "1stEditionNormal", label: "1st Edition Normal" },
  { value: "unlimitedHolofoil", label: "Unlimited Holofoil" },
];

const RARITY_OPTIONS_BY_GAME: Record<string, string[]> = {
  pokemon: [
    "Common",
    "Uncommon",
    "Rare",
    "Holo Rare",
    "Rare Holo",
    "Double Rare",
    "Ultra Rare",
    "Illustration Rare",
    "Special Illustration Rare",
    "Hyper Rare",
    "Ace Spec Rare",
    "Shiny Rare",
    "Shiny Ultra Rare",
    "Secret Rare",
    "Holo Rare V",
    "Rare Holo V",
    "Rare Holo VMAX",
    "Rare Holo VSTAR",
    "Rare Holo EX",
    "Rare Holo GX",
    "Black Star Promo",
    "Promo",
  ],
  mtg: ["Common", "Uncommon", "Rare", "Mythic Rare", "Special", "Bonus"],
  yugioh: [
    "Common",
    "Rare",
    "Super Rare",
    "Ultra Rare",
    "Secret Rare",
    "Ultimate Rare",
    "Ghost Rare",
    "Starlight Rare",
    "Quarter Century Secret Rare",
  ],
  lorcana: [
    "Common",
    "Uncommon",
    "Rare",
    "Super Rare",
    "Legendary",
    "Enchanted",
    "Promo",
  ],
  "one-piece": [
    "Common (C)",
    "Uncommon (UC)",
    "Rare (R)",
    "Super Rare (SR)",
    "Secret Rare (SEC)",
    "Leader (L)",
    "Special (SP)",
    "Promo",
  ],
};

const DEFAULT_RARITY_OPTIONS = [
  "Common",
  "Uncommon",
  "Rare",
  "Super Rare",
  "Ultra Rare",
  "Secret Rare",
  "Promo",
];

function normalizeFinishValue(raw: string | null | undefined): string {
  const s = (raw ?? "").trim();
  if (!s) return "";
  const norm = s.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (norm === "normal" || norm === "nonfoil" || norm === "standard") return "normal";
  if (norm.includes("reverse")) return "reverseHolofoil";
  if (norm.includes("etched")) return "etched";
  if (norm.includes("1stedition") && norm.includes("holo")) return "1stEditionHolofoil";
  if (norm.includes("1stedition")) return "1stEditionNormal";
  if (norm.includes("unlimited") && norm.includes("holo")) return "unlimitedHolofoil";
  if (norm === "holo" || norm === "holofoil") return "holofoil";
  if (norm === "foil") return "foil";
  return s;
}

interface InlineEditDialogProps {
  item: ScanItemRecord | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

export function InlineEditDialog({
  item,
  open,
  onOpenChange,
  onSaved,
}: InlineEditDialogProps) {
  const { notify } = useToast();
  const initial = item ? resolveEffectiveCardFields(item) : null;
  const baseCard = item?.matched_card ?? initial?.topCandidate?.card ?? null;

  const [cardName, setCardName] = useState(
    initial?.cardName === "Unidentified Card" ? "" : (initial?.cardName ?? "")
  );
  const [gameSlug, setGameSlug] = useState(initial?.gameSlug || "pokemon");
  const [setName, setSetName] = useState(initial?.setName ?? "");
  const [cardNumber, setCardNumber] = useState(initial?.cardNumber ?? "");
  const [language, setLanguage] = useState(initial?.language || "en");
  const [rarity, setRarity] = useState(initial?.rarity ?? "");
  const [finish, setFinish] = useState(normalizeFinishValue(initial?.finish));
  const [condition, setCondition] = useState(
    item?.condition_override ||
      (item?.condition_estimate && item.condition_estimate !== "review_required"
        ? item.condition_estimate
        : "near_mint")
  );
  const [quantity, setQuantity] = useState(String(initial?.quantity ?? 1));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!item || !initial) return null;

  const baseRarityList =
    RARITY_OPTIONS_BY_GAME[gameSlug] ?? DEFAULT_RARITY_OPTIONS;
  const rarityList =
    rarity && !baseRarityList.some((r) => r.toLowerCase() === rarity.toLowerCase())
      ? [rarity, ...baseRarityList]
      : baseRarityList;
  const matchedRarityValue =
    rarityList.find((r) => r.toLowerCase() === rarity.toLowerCase()) ?? "";

  const finishList =
    finish && !FINISH_OPTIONS.some((f) => f.value === finish)
      ? [{ value: finish, label: finish }, ...FINISH_OPTIONS]
      : FINISH_OPTIONS;

  const activeGameLabel =
    SUPPORTED_GAMES.find((g) => g.slug === gameSlug)?.name ?? gameSlug;
  const activeLanguageLabel =
    LANGUAGE_OPTIONS.find((l) => l.value === language)?.label ??
    language.toUpperCase();
  const activeConditionLabel =
    CONDITION_OPTIONS.find((c) => c.value === condition)?.label ?? condition;
  const activeFinishLabel =
    finishList.find((f) => f.value === finish)?.label ?? "Select finish...";

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!item) return;

    const parsedQty = Number.parseInt(quantity.trim() || "1", 10);
    if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > 9999) {
      setError("Quantity must be a whole number between 1 and 9999.");
      return;
    }

    const baseName = baseCard?.card_name ?? item.vision_raw?.cardName ?? "";
    const baseGame =
      baseCard?.game_slug ?? item.vision_raw?.gameSlug ?? item.game_hint ?? "";
    const baseSet = baseCard?.set_name ?? item.vision_raw?.setName ?? "";
    const baseNumber = baseCard?.card_number ?? item.vision_raw?.cardNumber ?? "";
    const baseRarity = baseCard?.rarity ?? "";
    const baseLang = baseCard?.language ?? item.vision_raw?.language ?? "en";
    const baseFinish = baseCard?.finish ?? item.vision_raw?.finishHint ?? "";

    const manualOverrides = {
      cardName: cardName.trim() !== baseName ? cardName.trim() || null : null,
      gameSlug: gameSlug !== baseGame ? gameSlug : null,
      setName: setName.trim() !== baseSet ? setName.trim() || null : null,
      cardNumber:
        cardNumber.trim() !== baseNumber ? cardNumber.trim() || null : null,
      rarity: rarity.trim() !== baseRarity ? rarity.trim() || null : null,
      quantity: parsedQty !== 1 ? parsedQty : null,
    };

    const payload = {
      action: "update",
      conditionOverride: condition,
      languageOverride: language !== baseLang ? language : null,
      finishOverride:
        finish.trim() !== baseFinish ? finish.trim() || null : null,
      manualOverrides,
    };

    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/scanning/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not save edits.");
        return;
      }
      notify({
        variant: "success",
        title: "Card attributes updated",
        description: "Manual overrides saved without modifying catalog records.",
      });
      onSaved();
      onOpenChange(false);
    } catch {
      setError("Network error while saving card attributes.");
    } finally {
      setSaving(false);
    }
  }

  async function handleResetOverrides() {
    if (!item) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/scanning/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          conditionOverride: null,
          finishOverride: null,
          languageOverride: null,
          manualOverrides: null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not reset overrides.");
        return;
      }
      notify({
        variant: "info",
        title: "Manual overrides cleared",
        description: "Restored verified catalog and recognition values.",
      });
      onSaved();
      onOpenChange(false);
    } catch {
      setError("Network error while resetting overrides.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Pencil className="h-4 w-4 text-primary" />
            Edit Card Attributes
            {initial.hasAnyOverride && (
              <Badge variant="secondary" className="text-[10px]">
                Manually Overridden
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Override recognized attributes for this scan item. Verified catalog
            data is preserved and any overridden fields are clearly marked.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-3 py-1">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-muted-foreground">
                Card Name
              </label>
              {initial.overriddenFields.cardName && baseCard?.card_name && (
                <span className="text-[10px] text-amber-400">
                  Catalog: {baseCard.card_name}
                </span>
              )}
            </div>
            <Input
              className="h-8 text-xs"
              value={cardName}
              onChange={(e) => setCardName(e.target.value)}
              placeholder="Card name"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Game
              </label>
              <Select
                value={gameSlug}
                onValueChange={(v) => v && setGameSlug(v)}
              >
                <SelectTrigger className="h-8 text-xs w-full">
                  <SelectValue>{activeGameLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {SUPPORTED_GAMES.map((g) => (
                    <SelectItem key={g.slug} value={g.slug}>
                      {g.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Set
                </label>
                {initial.overriddenFields.setName && baseCard?.set_name && (
                  <span className="text-[10px] text-amber-400 truncate max-w-[110px]">
                    Catalog: {baseCard.set_name}
                  </span>
                )}
              </div>
              <Input
                className="h-8 text-xs"
                value={setName}
                onChange={(e) => setSetName(e.target.value)}
                placeholder="Set name"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Card #
              </label>
              <Input
                className="h-8 text-xs font-mono"
                value={cardNumber}
                onChange={(e) => setCardNumber(e.target.value)}
                placeholder="e.g. 4/102"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Language
              </label>
              <Select
                value={language}
                onValueChange={(v) => v && setLanguage(v)}
              >
                <SelectTrigger className="h-8 text-xs w-full">
                  <SelectValue>{activeLanguageLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {LANGUAGE_OPTIONS.map((l) => (
                    <SelectItem key={l.value} value={l.value}>
                      {l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Quantity
              </label>
              <Input
                type="number"
                min={1}
                max={9999}
                className="h-8 text-xs tabular-nums"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Rarity
              </label>
              <Select
                value={matchedRarityValue}
                onValueChange={(v) => setRarity(v === "__clear__" ? "" : (v ?? ""))}
              >
                <SelectTrigger className="h-8 text-xs w-full">
                  <SelectValue>
                    {matchedRarityValue || "Select rarity..."}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__clear__">Not Specified</SelectItem>
                  {rarityList.map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Finish
              </label>
              <Select
                value={finish}
                onValueChange={(v) => setFinish(v === "__clear__" ? "" : (v ?? ""))}
              >
                <SelectTrigger className="h-8 text-xs w-full">
                  <SelectValue>{activeFinishLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__clear__">Not Specified</SelectItem>
                  {finishList.map((f) => (
                    <SelectItem key={f.value} value={f.value}>
                      {f.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Condition
              </label>
              <Select
                value={condition}
                onValueChange={(v) => v && setCondition(v)}
              >
                <SelectTrigger className="h-8 text-xs w-full">
                  <SelectValue>{activeConditionLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {CONDITION_OPTIONS.map((c) => (
                    <SelectItem key={c.value} value={c.value}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {error && <p className="text-xs text-destructive">{error}</p>}

          <DialogFooter className="flex-row items-center justify-between sm:justify-between gap-2 pt-1">
            {initial.hasAnyOverride ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={handleResetOverrides}
                disabled={saving}
              >
                <RotateCcw className="mr-1 h-3 w-3" />
                Reset Overrides
              </Button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving && (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                )}
                Save Changes
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
