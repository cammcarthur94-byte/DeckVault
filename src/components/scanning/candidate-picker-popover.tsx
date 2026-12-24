"use client";

import { useEffect, useState } from "react";
import { Check, Loader2, Search, X } from "lucide-react";
import type { CardIdentificationCandidate } from "@/config/games/types";
import type { CatalogCardResult } from "@/lib/scanning/types";
import {
  candidateDisplayPrice,
  catalogCardToCandidate,
  getTopCandidates,
} from "@/components/scanning/candidate-selection";
import {
  formatRarityLabel,
  type ScanItemRecord,
} from "@/components/scanning/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface CandidatePickerPopoverProps {
  item: ScanItemRecord;
  anchor: { top: number; left: number };
  saving: boolean;
  onClose: () => void;
  onSelect: (
    candidate: CardIdentificationCandidate,
    catalogCard?: CatalogCardResult | null
  ) => Promise<void> | void;
}

function formatCandidatePrice(candidate: CardIdentificationCandidate): string {
  const price = candidateDisplayPrice(candidate);
  if (price === null) return "Price N/A";
  const currency = candidate.currency?.trim() || "USD";
  const suffix = currency && currency !== "USD" ? ` ${currency}` : "";
  return `$${price.toFixed(2)}${suffix}`;
}

function CandidateOption({
  candidate,
  disabled,
  onClick,
}: {
  candidate: CardIdentificationCandidate;
  disabled: boolean;
  onClick: () => void;
}) {
  const price = candidateDisplayPrice(candidate);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-start gap-2.5 rounded-md border border-transparent px-2 py-2 text-left transition-colors hover:border-border hover:bg-muted/50 focus:border-primary focus:bg-muted/50 focus:outline-none disabled:opacity-60"
    >
      <span className="flex h-14 w-10 shrink-0 items-center justify-center overflow-hidden rounded border bg-muted/40">
        {candidate.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={candidate.image_url}
            alt={candidate.name ?? "Card candidate"}
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="text-[9px] text-muted-foreground">No image</span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold text-foreground">
          {candidate.name || "Unknown Card"}
        </span>
        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
          {[candidate.set || "Unknown set", candidate.card_number ? `#${candidate.card_number}` : null]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
          <span className="text-muted-foreground">
            {formatRarityLabel(candidate.rarity)}
          </span>
          <span
            className={
              price !== null
                ? "font-semibold tabular-nums text-foreground"
                : "text-muted-foreground"
            }
          >
            {formatCandidatePrice(candidate)}
          </span>
        </span>
      </span>
      {disabled ? (
        <Loader2 className="mt-1 h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
      ) : (
        <Check className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      )}
    </button>
  );
}

export function CandidatePickerPopover({
  item,
  anchor,
  saving,
  onClose,
  onSelect,
}: CandidatePickerPopoverProps) {
  const topCandidates = getTopCandidates(item);
  const gameSlug =
    item.vision_raw?.gameSlug || item.game_hint || "pokemon";
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<CatalogCardResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (!q) {
      setSearchResults([]);
      setSearchMessage("Enter a card name, set, or number to search.");
      return;
    }
    setSearching(true);
    setSearchMessage(null);
    try {
      const qs = new URLSearchParams({
        game: gameSlug,
        q,
        limit: "5",
      });
      const res = await fetch(`/api/catalog/search?${qs.toString()}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSearchResults([]);
        setSearchMessage(json.error || "Catalog search failed.");
        return;
      }
      const cards: CatalogCardResult[] = Array.isArray(json.cards)
        ? json.cards
        : [];
      setSearchResults(cards);
      if (cards.length === 0) {
        setSearchMessage(
          json.message || "No matching catalog cards found."
        );
      }
    } catch {
      setSearchResults([]);
      setSearchMessage("Network error during catalog search.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-background/20"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-label="Select card match"
        className="fixed z-[60] w-[min(380px,calc(100vw-16px))] rounded-lg border bg-popover p-2.5 text-popover-foreground shadow-xl"
        style={{ top: anchor.top, left: anchor.left }}
      >
        <div className="mb-2 flex items-center justify-between gap-2 px-1">
          <p className="text-xs font-semibold">Select Match</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close candidate picker"
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="max-h-64 space-y-1 overflow-y-auto">
          {topCandidates.map((candidate, idx) => (
            <CandidateOption
              key={`${candidate.external_id ?? candidate.name ?? "candidate"}-${idx}`}
              candidate={candidate}
              disabled={saving}
              onClick={() => onSelect(candidate)}
            />
          ))}
        </div>

        <div className="mt-2 border-t pt-2">
          <form onSubmit={handleSearch} className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search Catalog"
                aria-label="Search catalog for another match"
                className="h-8 pl-7 text-xs"
              />
            </div>
            <Button
              type="submit"
              size="xs"
              variant="secondary"
              disabled={searching || saving}
            >
              {searching ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                "Search"
              )}
            </Button>
          </form>
          {searchMessage && (
            <p className="mt-1.5 px-1 text-[11px] text-muted-foreground">
              {searchMessage}
            </p>
          )}
          {searchResults.length > 0 && (
            <div className="mt-1.5 space-y-1">
              <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Catalog results
              </p>
              <div className="max-h-48 space-y-1 overflow-y-auto">
                {searchResults.map((card) => {
                  const candidate = catalogCardToCandidate(card);
                  return (
                    <CandidateOption
                      key={`${card.externalProvider}:${card.externalId}`}
                      candidate={candidate}
                      disabled={saving}
                      onClick={() => onSelect(candidate, card)}
                    />
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
