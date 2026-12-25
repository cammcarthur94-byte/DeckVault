"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
} from "lucide-react";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import type { CatalogCardResult } from "@/lib/scanning/types";
import {
  formatConditionLabel,
  type ScanItemRecord,
} from "@/components/scanning/types";
import { Button } from "@/components/ui/button";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { CardMagnifier } from "@/components/scanning/card-magnifier";
import { formatCurrencyValue } from "@/lib/pricing/currency";

interface ReviewItemDialogProps {
  item: ScanItemRecord | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: () => void;
  showSuggestions?: boolean;
  currency?: string;
}

const CONDITIONS = [
  { value: "near_mint", label: "Near Mint" },
  { value: "lightly_played", label: "Lightly Played" },
  { value: "moderately_played", label: "Moderately Played" },
  { value: "heavily_played", label: "Heavily Played" },
  { value: "damaged", label: "Damaged" },
];

const FINISH_OPTIONS = [
  { value: "all", label: "Any Finish" },
  { value: "normal", label: "Normal / Non-Foil" },
  { value: "holofoil", label: "Holofoil / Foil" },
  { value: "reverseHolofoil", label: "Reverse Holofoil" },
  { value: "1stEditionHolofoil", label: "1st Edition Holofoil" },
  { value: "1stEditionNormal", label: "1st Edition Normal" },
  { value: "unlimitedHolofoil", label: "Unlimited Holofoil" },
  { value: "etched", label: "Etched Foil" },
];

const PRINTING_OPTIONS = [
  { value: "all", label: "Any Printing" },
  { value: "standard", label: "Standard" },
  { value: "promo", label: "Promo" },
  { value: "full_art", label: "Full Art" },
  { value: "alt_art", label: "Alt Art / Illustration" },
  { value: "borderless", label: "Borderless" },
  { value: "showcase", label: "Showcase" },
];

const LANGUAGE_OPTIONS = [
  { value: "en", label: "English (EN)" },
  { value: "all", label: "All Languages" },
  { value: "ja", label: "Japanese (JA)" },
  { value: "fr", label: "French (FR)" },
  { value: "de", label: "German (DE)" },
  { value: "es", label: "Spanish (ES)" },
  { value: "it", label: "Italian (IT)" },
  { value: "pt", label: "Portuguese (PT)" },
  { value: "ko", label: "Korean (KO)" },
  { value: "zh", label: "Chinese (ZH)" },
];

const RARITY_BY_GAME: Record<string, Array<{ value: string; label: string }>> = {
  pokemon: [
    { value: "all", label: "Any Rarity" },
    { value: "Common", label: "Common" },
    { value: "Uncommon", label: "Uncommon" },
    { value: "Rare", label: "Rare" },
    { value: "Rare Holo", label: "Rare Holo" },
    { value: "Rare Holo EX", label: "Rare Holo EX" },
    { value: "Rare Holo GX", label: "Rare Holo GX" },
    { value: "Rare Holo V", label: "Rare Holo V" },
    { value: "Rare Holo VMAX", label: "Rare Holo VMAX" },
    { value: "Double Rare", label: "Double Rare" },
    { value: "Ultra Rare", label: "Ultra Rare" },
    { value: "Illustration Rare", label: "Illustration Rare" },
    { value: "Special Illustration Rare", label: "Special Illustration Rare" },
    { value: "Hyper Rare", label: "Hyper Rare" },
    { value: "Rare Secret", label: "Secret Rare" },
    { value: "Promo", label: "Promo" },
  ],
  mtg: [
    { value: "all", label: "Any Rarity" },
    { value: "common", label: "Common" },
    { value: "uncommon", label: "Uncommon" },
    { value: "rare", label: "Rare" },
    { value: "mythic", label: "Mythic Rare" },
    { value: "special", label: "Special" },
    { value: "bonus", label: "Bonus" },
  ],
  yugioh: [
    { value: "all", label: "Any Rarity" },
    { value: "Common", label: "Common" },
    { value: "Rare", label: "Rare" },
    { value: "Super Rare", label: "Super Rare" },
    { value: "Ultra Rare", label: "Ultra Rare" },
    { value: "Secret Rare", label: "Secret Rare" },
    { value: "Ultimate Rare", label: "Ultimate Rare" },
    { value: "Ghost Rare", label: "Ghost Rare" },
    { value: "Starlight Rare", label: "Starlight Rare" },
    { value: "Quarter Century Secret Rare", label: "Quarter Century Secret" },
  ],
  lorcana: [
    { value: "all", label: "Any Rarity" },
    { value: "common", label: "Common" },
    { value: "uncommon", label: "Uncommon" },
    { value: "rare", label: "Rare" },
    { value: "super_rare", label: "Super Rare" },
    { value: "legendary", label: "Legendary" },
    { value: "enchanted", label: "Enchanted" },
  ],
  "star-wars-unlimited": [
    { value: "all", label: "Any Rarity" },
    { value: "common", label: "Common" },
    { value: "uncommon", label: "Uncommon" },
    { value: "rare", label: "Rare" },
    { value: "legendary", label: "Legendary" },
    { value: "special", label: "Special" },
  ],
  digimon: [
    { value: "all", label: "Any Rarity" },
    { value: "Common", label: "Common" },
    { value: "Uncommon", label: "Uncommon" },
    { value: "Rare", label: "Rare" },
    { value: "Super Rare", label: "Super Rare" },
    { value: "Secret Rare", label: "Secret Rare" },
    { value: "Promo", label: "Promo" },
  ],
  "one-piece": [
    { value: "all", label: "Any Rarity" },
    { value: "C", label: "Common (C)" },
    { value: "UC", label: "Uncommon (UC)" },
    { value: "R", label: "Rare (R)" },
    { value: "SR", label: "Super Rare (SR)" },
    { value: "SEC", label: "Secret Rare (SEC)" },
    { value: "L", label: "Leader (L)" },
    { value: "SP", label: "Special (SP)" },
  ],
  "flesh-and-blood": [
    { value: "all", label: "Any Rarity" },
    { value: "Common", label: "Common" },
    { value: "Rare", label: "Rare" },
    { value: "Super Rare", label: "Super Rare" },
    { value: "Majestic", label: "Majestic" },
    { value: "Legendary", label: "Legendary" },
    { value: "Fabled", label: "Fabled" },
    { value: "Marvel", label: "Marvel" },
    { value: "Promo", label: "Promo" },
  ],
  riftbound: [
    { value: "all", label: "Any Rarity" },
    { value: "common", label: "Common" },
    { value: "uncommon", label: "Uncommon" },
    { value: "rare", label: "Rare" },
    { value: "epic", label: "Epic" },
    { value: "showcase", label: "Showcase" },
  ],
};

const DEFAULT_RARITIES = [
  { value: "all", label: "Any Rarity" },
  { value: "Common", label: "Common" },
  { value: "Uncommon", label: "Uncommon" },
  { value: "Rare", label: "Rare" },
  { value: "Super Rare", label: "Super Rare" },
  { value: "Ultra Rare", label: "Ultra Rare" },
  { value: "Secret Rare", label: "Secret Rare" },
  { value: "Promo", label: "Promo" },
];

const PROVIDER_LABELS: Record<string, string> = {
  pokemontcg: "Pokémon TCG Database",
  tcgdex: "TCGdex Database",
  scryfall: "Scryfall MTG Database",
  ygoprodeck: "YGOPRODeck Database",
  digimoncard: "DigimonCard Database",
  lorcast: "Lorcast Lorcana Database",
  swudb: "SWU-DB Database",
  optcg: "OPTCG One Piece Database",
  openrift: "OpenRift Riftbound Database",
  goagain: "GoAgain Flesh & Blood Database",
};

function resolveInitialRarity(
  gameSlug: string,
  raw: string | null | undefined
): string {
  if (!raw?.trim()) return "all";
  const needle = raw.trim().toLowerCase();
  const options = RARITY_BY_GAME[gameSlug] ?? DEFAULT_RARITIES;
  const exact = options.find(
    (o) =>
      o.value !== "all" &&
      (o.value.toLowerCase() === needle || o.label.toLowerCase() === needle)
  );
  if (exact) return exact.value;
  const partial = options.find(
    (o) =>
      o.value !== "all" &&
      (needle.includes(o.value.toLowerCase()) ||
        o.value.toLowerCase().includes(needle))
  );
  if (partial) return partial.value;
  // Preserve exact verified catalog rarity string rather than resetting to "Any Rarity"
  return raw.trim();
}

function resolveInitialFinish(raw: string | null | undefined): string {
  if (!raw?.trim()) return "all";
  const norm = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (norm.includes("reverse")) return "reverseHolofoil";
  if (norm.includes("etched")) return "etched";
  if (norm.includes("1stedition") && norm.includes("holo")) {
    return "1stEditionHolofoil";
  }
  if (norm.includes("1stedition")) return "1stEditionNormal";
  if (norm.includes("unlimited") && norm.includes("holo")) {
    return "unlimitedHolofoil";
  }
  if (norm.includes("nonfoil") || norm === "normal" || norm === "standard") {
    return "normal";
  }
  if (norm.includes("holo") || norm.includes("foil")) {
    return "holofoil";
  }
  return "all";
}

function resolveInitialPrinting(raw: string | null | undefined): string {
  if (!raw?.trim()) return "all";
  const norm = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (norm.includes("promo")) return "promo";
  if (norm.includes("fullart")) return "full_art";
  if (norm.includes("altart") || norm.includes("illustration")) return "alt_art";
  if (norm.includes("borderless")) return "borderless";
  if (norm.includes("showcase")) return "showcase";
  if (norm === "standard" || norm === "normal") return "standard";
  return "all";
}

function formatFinishLabel(raw: string | null | undefined): string {
  if (!raw) return "Standard";
  const map: Record<string, string> = {
    normal: "Normal",
    "non-foil": "Non-Foil",
    nonfoil: "Non-Foil",
    holofoil: "Holofoil",
    holo: "Holofoil",
    foil: "Foil",
    reverseHolofoil: "Reverse Holo",
    "reverse-holo": "Reverse Holo",
    "1stEditionHolofoil": "1st Ed. Holo",
    "1stEditionNormal": "1st Ed. Normal",
    "1stEdition": "1st Edition",
    unlimitedHolofoil: "Unlimited Holo",
    unlimited: "Unlimited",
    etched: "Etched Foil",
  };
  return (
    map[raw] ||
    raw
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase())
  );
}

function formatPrintingLabel(raw: string | null | undefined): string {
  if (!raw || raw === "standard") return "Standard";
  return raw
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function ReviewItemDialog({
  item,
  open,
  onOpenChange,
  onUpdated,
  showSuggestions = true,
  currency = "USD",
}: ReviewItemDialogProps) {
  const isNeedsReview = item?.status === "needs_review";
  const topCandidateCard =
    [...(item?.candidates ?? [])].sort((a, b) => a.rank - b.rank)[0]?.card ??
    null;
  const referenceCard = item?.matched_card ?? topCandidateCard;
  const initialGame =
    referenceCard?.game_slug ||
    item?.vision_raw?.gameSlug ||
    item?.game_hint ||
    "pokemon";

  const [searchGame, setSearchGame] = useState(initialGame);
  const [searchQuery, setSearchQuery] = useState(
    isNeedsReview
      ? item?.vision_raw?.cardName || referenceCard?.card_name || ""
      : referenceCard?.card_name || item?.vision_raw?.cardName || ""
  );
  const [searchNumber, setSearchNumber] = useState(
    referenceCard?.card_number || item?.vision_raw?.cardNumber || ""
  );
  const [searchSet, setSearchSet] = useState(
    referenceCard?.set_name ||
      item?.vision_raw?.setName ||
      referenceCard?.set_code ||
      item?.vision_raw?.setCode ||
      ""
  );
  const [searchRarity, setSearchRarity] = useState(
    resolveInitialRarity(
      initialGame,
      referenceCard?.rarity || item?.vision_raw?.raritySymbol
    )
  );
  const [searchFinish, setSearchFinish] = useState(
    resolveInitialFinish(
      item?.finish_override ||
        referenceCard?.finish ||
        item?.vision_raw?.finishHint
    )
  );
  const [searchPrinting, setSearchPrinting] = useState(
    resolveInitialPrinting(
      referenceCard?.printing || item?.vision_raw?.variantHints?.[0]
    )
  );
  const [searchLanguage, setSearchLanguage] = useState(
    item?.language_override ||
      referenceCard?.language ||
      item?.vision_raw?.language ||
      "en"
  );
  const initialYear =
    item?.vision_raw?.copyrightYear ??
    (typeof referenceCard?.metadata?.releaseYear === "number"
      ? referenceCard.metadata.releaseYear
      : null);
  const [searchYear, setSearchYear] = useState(
    initialYear ? String(initialYear) : ""
  );
  const [searchPage, setSearchPage] = useState(1);

  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<CatalogCardResult[]>([]);
  const [searchMeta, setSearchMeta] = useState<{
    provider: string;
    totalCount: number;
    page: number;
    pageSize: number;
    hasMore: boolean;
  } | null>(null);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [selectedFinishes, setSelectedFinishes] = useState<
    Record<string, string>
  >({});
  const [previewCard, setPreviewCard] = useState<CatalogCardResult | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!item) return null;

  const baseRarityOptions = RARITY_BY_GAME[searchGame] ?? DEFAULT_RARITIES;
  const rarityOptions =
    searchRarity !== "all" &&
    !baseRarityOptions.some((o) => o.value === searchRarity)
      ? [...baseRarityOptions, { value: searchRarity, label: searchRarity }]
      : baseRarityOptions;
  const activeGameLabel =
    SUPPORTED_GAMES.find((g) => g.slug === searchGame)?.name ?? searchGame;
  const activeRarityLabel =
    rarityOptions.find((r) => r.value === searchRarity)?.label ?? searchRarity;
  const activeFinishLabel =
    FINISH_OPTIONS.find((f) => f.value === searchFinish)?.label ?? searchFinish;
  const activePrintingLabel =
    PRINTING_OPTIONS.find((p) => p.value === searchPrinting)?.label ??
    searchPrinting;
  const activeLanguageLabel =
    LANGUAGE_OPTIONS.find((l) => l.value === searchLanguage)?.label ??
    searchLanguage.toUpperCase();
  const activeConditionLabel =
    CONDITIONS.find((c) => c.value === item.condition_override)?.label ??
    "Override condition...";

  async function runCatalogSearch(
    pageToFetch = 1,
    overrides?: Partial<{
      game: string;
      q: string;
      number: string;
      set: string;
      rarity: string;
      finish: string;
      printing: string;
      lang: string;
      year: string;
    }>
  ) {
    const game = overrides?.game ?? searchGame;
    const q = (overrides?.q ?? searchQuery).trim();
    const number = (overrides?.number ?? searchNumber).trim();
    const set = (overrides?.set ?? searchSet).trim();
    const rarity = overrides?.rarity ?? searchRarity;
    const finish = overrides?.finish ?? searchFinish;
    const printing = overrides?.printing ?? searchPrinting;
    const lang = overrides?.lang ?? searchLanguage;
    const year = (overrides?.year ?? searchYear).trim();

    setSearching(true);
    setSearchMessage(null);
    setError(null);
    try {
      const qs = new URLSearchParams({
        game,
        page: String(pageToFetch),
        limit: "24",
      });
      if (q) qs.set("q", q);
      if (number) qs.set("number", number);
      if (set) qs.set("set", set);
      if (rarity && rarity !== "all") qs.set("rarity", rarity);
      if (finish && finish !== "all") qs.set("finish", finish);
      if (printing && printing !== "all") qs.set("printing", printing);
      if (lang) qs.set("lang", lang);
      if (year) qs.set("year", year);

      const res = await fetch(`/api/catalog/search?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Catalog search failed.");
        return;
      }

      const cards: CatalogCardResult[] = json.cards ?? [];
      setSearchResults(cards);
      setSearchPage(json.page ?? pageToFetch);
      setSearchMeta({
        provider: json.provider || "catalog",
        totalCount: json.totalCount ?? cards.length,
        page: json.page ?? pageToFetch,
        pageSize: json.pageSize ?? 24,
        hasMore: Boolean(json.hasMore),
      });
      setSelectedFinishes({});
      if (json.message) {
        setSearchMessage(json.message);
      } else if (cards.length === 0) {
        setSearchMessage(
          "No matching cards found. Try clearing Set, Number, Rarity, or Finish filters to broaden results."
        );
      }
    } catch {
      setError("Network error during catalog search.");
    } finally {
      setSearching(false);
    }
  }

  async function handleManualSearch(e: React.FormEvent) {
    e.preventDefault();
    await runCatalogSearch(1);
  }

  function handleClearFilters() {
    setSearchQuery("");
    setSearchNumber("");
    setSearchSet("");
    setSearchRarity("all");
    setSearchFinish("all");
    setSearchPrinting("all");
    setSearchLanguage("en");
    setSearchYear("");
    setSearchPage(1);
    setSearchResults([]);
    setSearchMeta(null);
    setSearchMessage(null);
    setPreviewCard(null);
  }

  async function handleSelectExistingCandidate(catalogId: string) {
    if (!item) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/scanning/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matchedCatalogId: catalogId }),
      });
      if (!res.ok) {
        const j = await res.json();
        setError(j.error || "Failed to confirm candidate.");
        return;
      }
      onUpdated();
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleSelectCatalogResult(card: CatalogCardResult) {
    if (!item) return;
    const cardKey = `${card.externalProvider}:${card.externalId}`;
    const chosenFinish = selectedFinishes[cardKey] ?? card.finish;
    const finishPrices =
      (card.metadata?.finishPrices as Record<string, number | null> | undefined) ??
      {};
    const chosenPrice =
      chosenFinish && finishPrices[chosenFinish] !== undefined
        ? finishPrices[chosenFinish]
        : card.marketValue;

    const cardToSave: CatalogCardResult = {
      ...card,
      finish: chosenFinish ?? card.finish,
      edition:
        chosenFinish && chosenFinish.toLowerCase().includes("1stedition")
          ? "1st Edition"
          : card.edition,
      marketValue: chosenPrice ?? null,
      currency: chosenPrice !== null && chosenPrice !== undefined ? (card.currency ?? "USD") : null,
    };

    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/scanning/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectedCatalogCard: cardToSave }),
      });
      if (!res.ok) {
        const j = await res.json();
        setError(j.error || "Failed to assign catalog card.");
        return;
      }
      onUpdated();
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleConditionOverride(condition: string) {
    if (!item) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/scanning/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conditionOverride: condition }),
      });
      if (!res.ok) {
        const j = await res.json();
        setError(j.error || "Failed to update condition.");
        return;
      }
      onUpdated();
    } finally {
      setSaving(false);
    }
  }

  async function handleRetryRecognition() {
    if (!item) return;
    setRetrying(true);
    setError(null);
    try {
      const res = await fetch(`/api/scanning/items/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry", gameHint: searchGame }),
      });
      const j = await res.json();
      if (!res.ok) {
        setError(j.error || "Retry failed.");
        return;
      }
      onUpdated();
    } finally {
      setRetrying(false);
    }
  }

  const sortedCandidates = [...(item.candidates ?? [])].sort(
    (a, b) => a.rank - b.rank
  );

  const detectedSet = item.vision_raw?.setName || item.vision_raw?.setCode;
  const detectedSetSymbol = item.vision_raw?.setSymbolDescription;
  const detectedRaritySymbol = item.vision_raw?.raritySymbol;
  const detectedNumber = item.vision_raw?.cardNumber;
  const detectedFinish = item.vision_raw?.finishHint;
  const detectedYear = item.vision_raw?.copyrightYear;
  const confidenceBreakdown = item.vision_raw?.confidenceBreakdown ?? null;
  const userConfirmed = item.vision_raw?.userConfirmed ?? null;
  const rawTier = (item.vision_raw as Record<string, unknown> | null | undefined)
    ?.verificationTier;
  const verificationTier: "verified_match" | "possible_match" | "unidentified" =
    rawTier === "verified_match" ||
    rawTier === "possible_match" ||
    rawTier === "unidentified"
      ? rawTier
      : item.status === "matched"
        ? "verified_match"
        : sortedCandidates.length > 0
          ? "possible_match"
          : "unidentified";
  const verificationLabel =
    verificationTier === "verified_match"
      ? "Verified Match"
      : verificationTier === "possible_match"
        ? "Possible Match"
        : "Unidentified";
  const uncertainFields = Array.isArray(
    (item.vision_raw as Record<string, unknown> | null | undefined)?.uncertainFields
  )
    ? ((item.vision_raw as Record<string, unknown>).uncertainFields as unknown[]).filter(
        (f): f is string => typeof f === "string" && f.length > 0
      )
    : [];
  const totalPages =
    searchMeta && searchMeta.pageSize > 0
      ? Math.max(1, Math.ceil(searchMeta.totalCount / searchMeta.pageSize))
      : 1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-6xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Card Review &amp; Image Comparison</DialogTitle>
          <DialogDescription>
            Hover over any card image to magnify fine details (set symbol,
            collector #, rarity star) or click to open full-screen zoom. Compare
            side-by-side against catalog candidates or search the full database.
          </DialogDescription>
        </DialogHeader>

        {item.review_reason && (
          <Alert>
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription className="text-xs">
              {item.review_reason}
            </AlertDescription>
          </Alert>
        )}

        {error && (
          <Alert variant="destructive">
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        <div className="grid gap-6 md:grid-cols-12">
          {/* Left: Scanned Image(s) with Magnifier & Condition Override */}
          <div className="md:col-span-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">
                  Scanned Front
                </p>
                {item.front_signed_url ? (
                  <CardMagnifier
                    src={item.front_signed_url}
                    alt="Scanned card front"
                    label="Scanned Front"
                    compareSrc={
                      previewCard?.imageUrl ||
                      item.matched_card?.image_url ||
                      item.back_signed_url ||
                      null
                    }
                    compareLabel={
                      previewCard
                        ? `Catalog: ${previewCard.cardName}`
                        : item.matched_card?.image_url
                          ? `Matched: ${item.matched_card.card_name}`
                          : "Scanned Back"
                    }
                  />
                ) : (
                  <div className="aspect-[2.5/3.5] overflow-hidden rounded-md border bg-muted flex items-center justify-center">
                    <span className="text-xs text-muted-foreground">
                      No preview
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <p className="text-xs font-medium text-muted-foreground truncate">
                    {previewCard
                      ? "Catalog Preview"
                      : item.matched_card?.image_url
                        ? "Matched Catalog"
                        : "Scanned Back"}
                  </p>
                  {previewCard && (
                    <button
                      type="button"
                      onClick={() => setPreviewCard(null)}
                      className="text-[10px] text-muted-foreground hover:text-foreground underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {previewCard?.imageUrl ? (
                  <CardMagnifier
                    src={previewCard.imageUrl}
                    alt={previewCard.cardName}
                    label={`Catalog: ${previewCard.cardName}`}
                    compareSrc={item.front_signed_url}
                    compareLabel="Scanned Front"
                  />
                ) : item.matched_card?.image_url ? (
                  <CardMagnifier
                    src={item.matched_card.image_url}
                    alt={item.matched_card.card_name}
                    label={`Matched: ${item.matched_card.card_name}`}
                    compareSrc={item.front_signed_url}
                    compareLabel="Scanned Front"
                  />
                ) : item.back_signed_url ? (
                  <CardMagnifier
                    src={item.back_signed_url}
                    alt="Scanned card back"
                    label="Scanned Back"
                    compareSrc={item.front_signed_url}
                    compareLabel="Scanned Front"
                  />
                ) : (
                  <div className="aspect-[2.5/3.5] overflow-hidden rounded-md border bg-muted flex items-center justify-center">
                    <span className="text-xs text-muted-foreground px-2 text-center">
                      No back/catalog image
                    </span>
                  </div>
                )}
              </div>
            </div>

            {previewCard && (
              <div className="rounded-md border border-primary/30 bg-primary/5 p-2.5 text-[11px] space-y-1">
                <p className="font-semibold text-foreground truncate">
                  {previewCard.cardName}
                </p>
                <p className="text-muted-foreground">
                  {previewCard.setName}
                  {previewCard.setCode ? ` (${previewCard.setCode})` : ""}
                  {previewCard.cardNumber ? ` · #${previewCard.cardNumber}` : ""}
                </p>
                <p className="text-muted-foreground">
                  {[
                    previewCard.rarity,
                    formatFinishLabel(
                      selectedFinishes[
                        `${previewCard.externalProvider}:${previewCard.externalId}`
                      ] ?? previewCard.finish
                    ),
                    previewCard.releaseYear ? String(previewCard.releaseYear) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
            )}

            <div className="rounded-md border p-3 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Verification Tier</span>
                <Badge
                  variant={
                    verificationTier === "verified_match"
                      ? "default"
                      : verificationTier === "possible_match"
                        ? "secondary"
                        : "destructive"
                  }
                >
                  {verificationLabel}
                </Badge>
              </div>
              {uncertainFields.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  <span className="text-muted-foreground">Uncertain:</span>
                  {uncertainFields.map((field) => (
                    <Badge key={field} variant="outline" className="text-[10px] py-0">
                      {field}
                    </Badge>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Condition Estimate</span>
                <Badge variant="outline">
                  {formatConditionLabel(item.condition_estimate)} (Estimate)
                </Badge>
              </div>
              {item.image_quality_notes && (
                <p className="text-[11px] text-muted-foreground">
                  Quality notes: {item.image_quality_notes}
                </p>
              )}
              {confidenceBreakdown && (
                <div className="space-y-1 border-t pt-2">
                  <p className="text-[11px] font-medium text-muted-foreground">
                    Evidence confidence
                  </p>
                  {(
                    [
                      ["Card identity", confidenceBreakdown.cardIdentityConfidence],
                      ["Set", confidenceBreakdown.setConfidence],
                      ["Exact printing", confidenceBreakdown.exactVariantConfidence],
                      ["Finish", confidenceBreakdown.finishConfidence],
                      ["Condition", confidenceBreakdown.conditionConfidence],
                    ] as Array<[string, number | null | undefined]>
                  ).map(([label, value]) => (
                    <div
                      key={label}
                      className="flex items-center justify-between text-[11px]"
                    >
                      <span className="text-muted-foreground">{label}</span>
                      <span>
                        {typeof value === "number"
                          ? `${Math.round(value * 100)}%`
                          : "Unknown"}
                      </span>
                    </div>
                  ))}
                  {userConfirmed && (
                    <p className="text-[10px] text-muted-foreground pt-1">
                      Confirmed manually; original AI confidence is preserved.
                    </p>
                  )}
                </div>
              )}
              <div className="space-y-1.5">
                <Label className="text-xs">Manual Condition Override</Label>
                <Select
                  value={item.condition_override || ""}
                  onValueChange={(val) => {
                    if (val) handleConditionOverride(val);
                  }}
                  disabled={saving}
                >
                  <SelectTrigger className="w-full h-8 text-xs">
                    <SelectValue>{activeConditionLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {CONDITIONS.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={handleRetryRecognition}
                disabled={retrying}
              >
                {retrying ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                )}
                Re-run Hybrid Recognition
              </Button>
            </div>
          </div>

          {/* Right: Top Candidates + Full Manual Catalog Search */}
          <div className="md:col-span-7 space-y-5">
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">
                Top Catalog Candidates ({sortedCandidates.length})
              </h4>
              {!showSuggestions ? (
                <p className="text-xs text-muted-foreground rounded-md border border-dashed p-3">
                  Recognition suggestions are hidden in your scanning preferences.
                  Use the catalog search below to select the card manually.
                </p>
              ) : sortedCandidates.length === 0 ? (
                <p className="text-xs text-muted-foreground rounded-md border border-dashed p-3">
                  No automatic candidates ranked for this scan. Use the full
                  catalog database search below to match it directly.
                </p>
              ) : (
                <div className="space-y-2">
                  {sortedCandidates.map((cand) => {
                    if (!cand.card) return null;
                    const isSelected = item.matched_catalog_id === cand.card.id;
                    return (
                      <div
                        key={cand.id}
                        className="flex items-center justify-between gap-3 rounded-md border p-2.5"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {cand.card.image_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={cand.card.image_url}
                              alt={cand.card.card_name}
                              className="h-14 w-10 rounded object-cover border shrink-0"
                            />
                          ) : (
                            <div className="h-14 w-10 rounded bg-muted border shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">
                              #{cand.rank} {cand.card.card_name}
                            </p>
                            <p className="text-xs text-muted-foreground truncate">
                              {cand.card.set_name}
                              {cand.card.card_number ? ` · #${cand.card.card_number}` : ""}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-1">
                              <Badge variant="secondary" className="text-[10px]">
                                {Math.round(cand.confidence_score * 100)}% match
                              </Badge>
                              {cand.card.rarity && (
                                <Badge variant="outline" className="text-[10px]">
                                  {cand.card.rarity}
                                </Badge>
                              )}
                              {cand.card.finish && (
                                <Badge variant="outline" className="text-[10px]">
                                  {cand.card.finish}
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant={isSelected ? "secondary" : "default"}
                          disabled={saving}
                          onClick={() =>
                            handleSelectExistingCandidate(cand.card!.id)
                          }
                        >
                          {isSelected ? (
                            <>
                              <Check className="mr-1 h-3.5 w-3.5" /> Matched
                            </>
                          ) : (
                            "Select"
                          )}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Full Manual Catalog Search */}
            <div className="space-y-3 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-primary" />
                  <h4 className="text-sm font-semibold">
                    Manual Catalog Search
                  </h4>
                </div>
                {(detectedSet ||
                  detectedSetSymbol ||
                  detectedRaritySymbol ||
                  detectedNumber ||
                  detectedFinish ||
                  detectedYear) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] text-muted-foreground">
                      Detected:
                    </span>
                    {detectedSet && (
                      <button
                        type="button"
                        onClick={() => setSearchSet(detectedSet)}
                        className="rounded border bg-muted/50 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                      >
                        Set: {detectedSet}
                      </button>
                    )}
                    {detectedSetSymbol && (
                      <span
                        className="rounded border bg-muted/30 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                        title="Visual set symbol detected by AI Vision"
                      >
                        Symbol: {detectedSetSymbol}
                      </span>
                    )}
                    {detectedRaritySymbol && (
                      <span
                        className="rounded border bg-muted/30 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                        title="Rarity symbol detected by AI Vision"
                      >
                        Rarity: {detectedRaritySymbol}
                      </span>
                    )}
                    {detectedNumber && (
                      <button
                        type="button"
                        onClick={() => setSearchNumber(detectedNumber)}
                        className="rounded border bg-muted/50 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                      >
                        #{detectedNumber}
                      </button>
                    )}
                    {detectedFinish && (
                      <button
                        type="button"
                        onClick={() => {
                          const norm = detectedFinish.toLowerCase();
                          if (norm.includes("reverse")) setSearchFinish("reverseHolofoil");
                          else if (norm.includes("holo") || norm.includes("foil"))
                            setSearchFinish("holofoil");
                          else setSearchFinish("normal");
                        }}
                        className="rounded border bg-muted/50 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                      >
                        Finish: {detectedFinish}
                      </button>
                    )}
                    {detectedYear && (
                      <button
                        type="button"
                        onClick={() => setSearchYear(String(detectedYear))}
                        className="rounded border bg-muted/50 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                      >
                        Year: {detectedYear}
                      </button>
                    )}
                  </div>
                )}
              </div>

              <form onSubmit={handleManualSearch} className="space-y-2.5">
                {/* Row 1: Game, Card Name, Collector Number */}
                <div className="grid gap-2 sm:grid-cols-12">
                  <div className="sm:col-span-4 space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      Game
                    </Label>
                    <Select
                      value={searchGame}
                      onValueChange={(v) => {
                        if (v) {
                          setSearchGame(v);
                          setSearchRarity("all");
                        }
                      }}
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

                  <div className="sm:col-span-5 space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      Card Name
                    </Label>
                    <Input
                      className="h-8 text-xs"
                      placeholder="e.g. Numel, Charizard, Lightning Bolt"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>

                  <div className="sm:col-span-3 space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      Card Number
                    </Label>
                    <Input
                      className="h-8 text-xs font-mono"
                      placeholder="e.g. 69/100"
                      value={searchNumber}
                      onChange={(e) => setSearchNumber(e.target.value)}
                    />
                  </div>
                </div>

                {/* Row 2: Set / Expansion, Rarity, Finish */}
                <div className="grid gap-2 sm:grid-cols-12">
                  <div className="sm:col-span-4 space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      Set / Expansion
                    </Label>
                    <Input
                      className="h-8 text-xs"
                      placeholder="Set name or code (e.g. Sandstorm, ex2)"
                      value={searchSet}
                      onChange={(e) => setSearchSet(e.target.value)}
                    />
                  </div>

                  <div className="sm:col-span-4 space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      Rarity
                    </Label>
                    <Select
                      value={searchRarity}
                      onValueChange={(v) => {
                        if (v) setSearchRarity(v);
                      }}
                    >
                      <SelectTrigger className="h-8 text-xs w-full">
                        <SelectValue>{activeRarityLabel}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {rarityOptions.map((r) => (
                          <SelectItem key={r.value} value={r.value}>
                            {r.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="sm:col-span-4 space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      Finish
                    </Label>
                    <Select
                      value={searchFinish}
                      onValueChange={(v) => {
                        if (v) setSearchFinish(v);
                      }}
                    >
                      <SelectTrigger className="h-8 text-xs w-full">
                        <SelectValue>{activeFinishLabel}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {FINISH_OPTIONS.map((f) => (
                          <SelectItem key={f.value} value={f.value}>
                            {f.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Row 3: Language, Printing/Variant, Year, Actions */}
                <div className="grid gap-2 sm:grid-cols-12 items-end">
                  <div className="sm:col-span-3 space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      Language
                    </Label>
                    <Select
                      value={searchLanguage}
                      onValueChange={(v) => {
                        if (v) setSearchLanguage(v);
                      }}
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

                  <div className="sm:col-span-3 space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      Printing / Variant
                    </Label>
                    <Select
                      value={searchPrinting}
                      onValueChange={(v) => {
                        if (v) setSearchPrinting(v);
                      }}
                    >
                      <SelectTrigger className="h-8 text-xs w-full">
                        <SelectValue>{activePrintingLabel}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {PRINTING_OPTIONS.map((p) => (
                          <SelectItem key={p.value} value={p.value}>
                            {p.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <Label className="text-[11px] text-muted-foreground">
                      Year
                    </Label>
                    <Input
                      className="h-8 text-xs font-mono"
                      placeholder="e.g. 2003"
                      maxLength={4}
                      value={searchYear}
                      onChange={(e) =>
                        setSearchYear(e.target.value.replace(/[^\d]/g, ""))
                      }
                    />
                  </div>

                  <div className="sm:col-span-4 flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 px-2.5 text-xs"
                      onClick={handleClearFilters}
                      disabled={searching}
                      title="Reset search filters"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      className="flex-1 h-8 text-xs"
                      disabled={searching}
                    >
                      {searching ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Search className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Search Database
                    </Button>
                  </div>
                </div>
              </form>

              {searchMeta && searchResults.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground pt-1">
                  <span>
                    Showing{" "}
                    <span className="font-medium text-foreground">
                      {(searchMeta.page - 1) * searchMeta.pageSize + 1}–
                      {(searchMeta.page - 1) * searchMeta.pageSize +
                        searchResults.length}
                    </span>{" "}
                    of{" "}
                    <span className="font-medium text-foreground">
                      {searchMeta.totalCount.toLocaleString()}
                    </span>{" "}
                    cards
                  </span>
                  <Badge variant="outline" className="text-[10px]">
                    {PROVIDER_LABELS[searchMeta.provider] ?? searchMeta.provider}
                  </Badge>
                </div>
              )}

              {searchMessage && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed bg-muted/20 px-3 py-2">
                  <p className="text-xs text-muted-foreground">{searchMessage}</p>
                  {searchResults.length === 0 &&
                    searchQuery.trim() &&
                    (searchSet.trim() ||
                      searchNumber.trim() ||
                      searchRarity !== "all" ||
                      searchFinish !== "all" ||
                      searchYear.trim()) && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={searching}
                        onClick={() => {
                          setSearchSet("");
                          setSearchNumber("");
                          setSearchRarity("all");
                          setSearchFinish("all");
                          setSearchPrinting("all");
                          setSearchYear("");
                          void runCatalogSearch(1, {
                            set: "",
                            number: "",
                            rarity: "all",
                            finish: "all",
                            printing: "all",
                            year: "",
                          });
                        }}
                      >
                        Search &ldquo;{searchQuery.trim()}&rdquo; across all sets
                      </Button>
                    )}
                </div>
              )}

              {searchResults.length > 0 && (
                <div className="space-y-2">
                  <div className="max-h-80 overflow-y-auto space-y-2 pr-1">
                    {searchResults.map((card) => {
                      const cardKey = `${card.externalProvider}:${card.externalId}`;
                      const availableFinishes =
                        (card.metadata?.availableFinishes as
                          | string[]
                          | undefined) ??
                        (card.finish ? [card.finish] : []);
                      const finishPrices =
                        (card.metadata?.finishPrices as
                          | Record<string, number | null>
                          | undefined) ?? {};
                      const activeFinish =
                        selectedFinishes[cardKey] ?? card.finish ?? "normal";
                      const activePrice =
                        finishPrices[activeFinish] !== undefined
                          ? finishPrices[activeFinish]
                          : card.marketValue;
                      const artist = card.metadata?.artist as
                        | string
                        | null
                        | undefined;
                      const isPreviewing =
                        previewCard?.externalId === card.externalId &&
                        previewCard?.externalProvider === card.externalProvider;

                      return (
                        <div
                          key={cardKey}
                          className={`flex items-start justify-between gap-3 rounded-md border p-2.5 transition-colors ${
                            isPreviewing
                              ? "border-primary/60 bg-primary/5"
                              : "hover:bg-muted/30"
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewCard(isPreviewing ? null : card)
                              }
                              className="relative group shrink-0"
                              title="Click to compare side-by-side with scanned card"
                            >
                              {card.imageUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={card.imageUrl}
                                  alt={card.cardName}
                                  className="h-16 w-12 rounded object-cover border"
                                />
                              ) : (
                                <div className="h-16 w-12 rounded bg-muted border" />
                              )}
                              <span className="absolute inset-0 rounded bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                <Eye className="h-3.5 w-3.5 text-white" />
                              </span>
                            </button>

                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="text-xs font-semibold truncate">
                                  {card.cardName}
                                </p>
                                {card.cardNumber && (
                                  <span className="text-[11px] font-mono text-muted-foreground">
                                    #{card.cardNumber}
                                  </span>
                                )}
                              </div>

                              <p className="text-[11px] text-muted-foreground truncate">
                                <span className="text-foreground/90 font-medium">
                                  {card.setName}
                                </span>
                                {card.setCode ? ` (${card.setCode})` : ""}
                                {card.releaseYear ? ` · ${card.releaseYear}` : ""}
                                {artist ? ` · Illus. ${artist}` : ""}
                              </p>

                              <div className="flex flex-wrap items-center gap-1">
                                {card.rarity && (
                                  <Badge
                                    variant="secondary"
                                    className="text-[10px] px-1.5 py-0 h-4"
                                  >
                                    {card.rarity}
                                  </Badge>
                                )}
                                <Badge
                                  variant="outline"
                                  className="text-[10px] px-1.5 py-0 h-4 uppercase"
                                >
                                  {card.language || "en"}
                                </Badge>
                                {card.printing && card.printing !== "standard" && (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] px-1.5 py-0 h-4"
                                  >
                                    {formatPrintingLabel(card.printing)}
                                  </Badge>
                                )}
                                {card.edition && (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] px-1.5 py-0 h-4"
                                  >
                                    {card.edition}
                                  </Badge>
                                )}
                              </div>

                              {/* Interactive Finish Selector */}
                              {availableFinishes.length > 1 ? (
                                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                  <Sparkles className="h-3 w-3 text-muted-foreground shrink-0" />
                                  {availableFinishes.map((fin) => {
                                    const finPrice = finishPrices[fin];
                                    const selected = activeFinish === fin;
                                    return (
                                      <button
                                        key={fin}
                                        type="button"
                                        onClick={() =>
                                          setSelectedFinishes((prev) => ({
                                            ...prev,
                                            [cardKey]: fin,
                                          }))
                                        }
                                        className={`rounded px-1.5 py-0.5 text-[10px] border transition-colors ${
                                          selected
                                            ? "border-primary bg-primary/15 text-foreground font-medium"
                                            : "border-border bg-transparent text-muted-foreground hover:text-foreground"
                                        }`}
                                      >
                                        {formatFinishLabel(fin)}
                                        {typeof finPrice === "number"
                                          ? ` · ${formatCurrencyValue(finPrice, card.currency || currency)}`
                                          : ""}
                                      </button>
                                    );
                                  })}
                                </div>
                              ) : (
                                <p className="text-[11px] text-muted-foreground">
                                  Finish:{" "}
                                  <span className="text-foreground/90">
                                    {formatFinishLabel(activeFinish)}
                                  </span>
                                </p>
                              )}

                              <p className="text-[11px] font-medium">
                                {activePrice !== null &&
                                activePrice !== undefined
                                  ? `${formatCurrencyValue(activePrice, card.currency || currency)}${
                                      card.priceSource
                                        ? ` (${card.priceSource})`
                                        : ""
                                    }`
                                  : "Price Unavailable"}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-col gap-1.5 shrink-0">
                            <Button
                              size="xs"
                              disabled={saving}
                              onClick={() => handleSelectCatalogResult(card)}
                            >
                              Match
                            </Button>
                            {card.imageUrl && (
                              <Button
                                type="button"
                                size="xs"
                                variant={isPreviewing ? "secondary" : "ghost"}
                                onClick={() =>
                                  setPreviewCard(isPreviewing ? null : card)
                                }
                              >
                                {isPreviewing ? "Comparing" : "Compare"}
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Pagination Controls */}
                  {searchMeta && (searchMeta.hasMore || searchPage > 1) && (
                    <div className="flex items-center justify-between border-t pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={searching || searchPage <= 1}
                        onClick={() => runCatalogSearch(searchPage - 1)}
                      >
                        <ChevronLeft className="mr-1 h-3.5 w-3.5" />
                        Previous
                      </Button>
                      <span className="text-[11px] text-muted-foreground">
                        Page {searchPage} of {totalPages}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={searching || !searchMeta.hasMore}
                        onClick={() => runCatalogSearch(searchPage + 1)}
                      >
                        Next
                        <ChevronRight className="ml-1 h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
