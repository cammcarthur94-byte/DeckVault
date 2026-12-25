"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CornerDownLeft,
  Plus,
  Search,
} from "lucide-react";
import {
  EXTRA_SEARCH_PAGES,
  SIDEBAR_NAVIGATION,
} from "@/lib/config/navigation";
import { NavIcon } from "@/components/layout/nav-icon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

interface SearchEntry {
  id: string;
  label: string;
  href: string;
  description: string;
  group: "Pages" | "Quick actions";
  keywords: string;
  iconName?: (typeof SIDEBAR_NAVIGATION)[number]["icon"];
}

const QUICK_ACTIONS: readonly SearchEntry[] = [
  {
    id: "action-new-listing",
    label: "New Listing",
    href: "/listings/create",
    description: "Create a listing from inventory",
    group: "Quick actions",
    keywords: "create new listing sell publish marketplace",
  },
  {
    id: "action-start-scan",
    label: "Start Scanning",
    href: "/scanning",
    description: "Open the scanning workspace",
    group: "Quick actions",
    keywords: "scan card camera mobile qr upload",
  },
  {
    id: "action-import-inventory",
    label: "Import Inventory",
    href: "/inventory",
    description: "Open Inventory and start a CSV import",
    group: "Quick actions",
    keywords: "import csv upload inventory",
  },
  {
    id: "action-pick-list",
    label: "Order Management & Pick Lists",
    href: "/orders?tab=ready",
    description: "Create and work through pick batches",
    group: "Quick actions",
    keywords: "pick list pick batch order management fulfillment",
  },
  {
    id: "action-location",
    label: "Add Location",
    href: "/locations",
    description: "Create a storage location",
    group: "Quick actions",
    keywords: "location box shelf binder storage",
  },
  {
    id: "action-sift-rules",
    label: "Sifting Rules",
    href: "/sift",
    description: "Build and test sifting rules",
    group: "Quick actions",
    keywords: "sift rules sort bulk keep",
  },
];

export function GlobalSearch({ canMutate }: { canMutate: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const entries = useMemo<SearchEntry[]>(() => {
    const pages: SearchEntry[] = SIDEBAR_NAVIGATION.map((item) => ({
      id: `page-${item.id}`,
      label: item.label,
      href: item.href,
      description: item.description,
      group: "Pages",
      keywords: `${item.label} ${item.section} ${item.description}`,
      iconName: item.icon,
    }));
    const extras: SearchEntry[] = EXTRA_SEARCH_PAGES.map((item, i) => ({
      id: `extra-${i}`,
      label: item.label,
      href: item.href,
      description: item.description,
      group: "Pages",
      keywords: `${item.label} ${item.keywords}`,
    }));
    return [
      ...pages,
      ...extras,
      ...(canMutate ? QUICK_ACTIONS : []),
    ];
  }, [canMutate]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    const terms = q.split(/\s+/).filter(Boolean);
    return entries.filter((entry) => {
      const haystack = `${entry.label} ${entry.keywords}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [entries, query]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setQuery("");
        setActiveIndex(0);
        setOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(timer);
  }, [open]);

  function openSearch() {
    setQuery("");
    setActiveIndex(0);
    setOpen(true);
  }

  function handleQueryChange(value: string) {
    setQuery(value);
    setActiveIndex(0);
  }

  function choose(entry: SearchEntry | undefined) {
    if (!entry) return;
    setOpen(false);
    router.push(entry.href);
  }

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((i) => Math.min(results.length - 1, i + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(results[activeIndex]);
    }
  }

  const grouped = useMemo(() => {
    const pages = results.filter((r) => r.group === "Pages");
    const actions = results.filter((r) => r.group === "Quick actions");
    return { pages, actions };
  }, [results]);

  function renderEntries(list: SearchEntry[]) {
    return list.map((entry) => {
      const index = results.indexOf(entry);
      const active = index === activeIndex;
      return (
        <button
          key={entry.id}
          type="button"
          role="option"
          aria-selected={active}
          onMouseEnter={() => setActiveIndex(index)}
          onClick={() => choose(entry)}
          className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 ${
            active ? "bg-accent text-accent-foreground" : "hover:bg-muted/60"
          }`}
        >
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border bg-background text-muted-foreground">
            {entry.iconName ? (
              <NavIcon name={entry.iconName} className="h-3.5 w-3.5" />
            ) : entry.group === "Quick actions" ? (
              <Plus className="h-3.5 w-3.5" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-xs font-medium">
              {entry.label}
            </span>
            <span className="mt-0.5 block break-words text-[11px] leading-snug text-muted-foreground">
              {entry.description}
            </span>
          </span>
          {active && (
            <CornerDownLeft className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
        </button>
      );
    });
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-10 gap-1.5 rounded-lg px-2.5 text-xs text-muted-foreground sm:h-9"
        onClick={openSearch}
        aria-label="Search pages and actions"
      >
        <Search className="h-3.5 w-3.5" />
        <span className="hidden lg:inline">Search...</span>
        <kbd className="hidden items-center rounded border bg-muted px-1 font-sans text-[10px] text-muted-foreground lg:inline-flex">
          Ctrl K
        </kbd>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="top-[12%] translate-y-0 gap-0 p-0 sm:max-w-lg">
          <DialogHeader className="sr-only">
            <DialogTitle>Search DeckLedger</DialogTitle>
            <DialogDescription>
              Search pages and quick actions.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2 border-b px-3">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            <Input
              ref={inputRef}
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder="Search pages, features, and actions..."
              className="h-11 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0"
              aria-label="Search pages and actions"
            />
            <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 font-sans text-[10px] text-muted-foreground sm:inline">
              Esc
            </kbd>
          </div>
          <div
            role="listbox"
            aria-label="Search results"
            className="max-h-[65vh] overflow-y-auto p-2"
          >
            {results.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-muted-foreground">
                No pages or actions match &ldquo;{query.trim()}&rdquo;.
              </div>
            ) : (
              <div className="space-y-2">
                {grouped.pages.length > 0 && (
                  <div>
                    <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Pages
                    </p>
                    <div className="space-y-0.5">
                      {renderEntries(grouped.pages)}
                    </div>
                  </div>
                )}
                {grouped.actions.length > 0 && (
                  <div>
                    <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Quick actions
                    </p>
                    <div className="space-y-0.5">
                      {renderEntries(grouped.actions)}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
