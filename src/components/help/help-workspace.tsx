"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  ExternalLink,
  LifeBuoy,
  Mail,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import {
  HELP_CATEGORIES,
  HELP_DOCUMENTATION,
  HELP_TOPICS,
  type HelpCategory,
} from "@/lib/help/content";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";

interface HelpWorkspaceProps {
  businessName: string;
  supportEmail?: string;
}

function categoryClass(category: HelpCategory): string {
  switch (category) {
    case "Troubleshooting":
      return "bg-amber-500/15 text-amber-800 dark:text-amber-200";
    case "Scanning":
      return "bg-sky-500/15 text-sky-700 dark:text-sky-300";
    case "Inventory":
      return "bg-primary/10 text-primary";
    case "Selling":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
    default:
      return "bg-muted text-muted-foreground";
  }
}

function HelpLinkItem({
  href,
  external,
  children,
}: {
  href: string;
  external?: boolean;
  children: React.ReactNode;
}) {
  if (href.startsWith("/docs/")) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
      >
        {children}
        <ExternalLink className="h-3 w-3" />
      </a>
    );
  }
  if (external) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
      >
        {children}
        <ExternalLink className="h-3 w-3" />
      </a>
    );
  }
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
    >
      {children}
      <ArrowUpRight className="h-3 w-3" />
    </Link>
  );
}

export function HelpWorkspace({
  businessName,
  supportEmail = "support@deckledger.app",
}: HelpWorkspaceProps) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<"all" | HelpCategory>("all");
  const [openIds, setOpenIds] = useState<Set<string>>(
    () => new Set(["quick-start", "troubleshoot-mobile-qr"])
  );

  const hasFilters = search.trim() !== "" || category !== "all";

  const matchingDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return HELP_DOCUMENTATION;
    return HELP_DOCUMENTATION.filter((doc) =>
      `${doc.title} ${doc.description}`.toLowerCase().includes(q)
    );
  }, [search]);

  const filteredTopics = useMemo(() => {
    const q = search.trim().toLowerCase();
    return HELP_TOPICS.filter((topic) => {
      if (category !== "all" && topic.category !== category) return false;
      if (!q) return true;
      const haystack = [
        topic.title,
        topic.category,
        topic.summary,
        ...topic.keywords,
        ...topic.steps,
      ]
        .join(" ")
        .toLowerCase();
      return q.split(/\s+/).every((term) => haystack.includes(term));
    });
  }, [search, category]);

  function toggleTopic(id: string) {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function resetFilters() {
    setSearch("");
    setCategory("all");
  }

  const quickLinks = [
    { label: "Scanning", href: "/scanning" },
    { label: "Scan History", href: "/scan-history" },
    { label: "Inventory Cleanup", href: "/inventory/cleanup" },
    { label: "Activity Log", href: "/activity-log" },
    { label: "Settings", href: "/settings" },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Help & Support"
        description={`${businessName} · Search guidance for scanning, inventory, selling, and workspace setup, or open the existing documentation.`}
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Help & Support" },
        ]}
      />

      <Card className="shadow-xs">
        <CardContent className="space-y-2 p-3">
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-primary" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Getting started
            </h3>
          </div>
          <div className="grid gap-1.5 text-[11px] sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["1. Confirm workspace settings", "/settings"],
              ["2. Add inventory locations", "/locations"],
              ["3. Connect a marketplace", "/marketplaces"],
              ["4. Scan or import your first cards", "/scanning"],
            ].map(([label, href]) => (
              <Link
                key={href}
                href={href}
                className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 font-medium hover:bg-muted/40"
              >
                {label}
                <ArrowUpRight className="h-3 w-3 shrink-0 text-muted-foreground" />
              </Link>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="shadow-xs">
        <CardContent className="space-y-3 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search help topics, troubleshooting, and guides..."
              aria-label="Search help content"
              className="h-9 pl-8 pr-8 text-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear help search"
                className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter help by category"
          >
            <button
              type="button"
              onClick={() => setCategory("all")}
              aria-pressed={category === "all"}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                category === "all"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              All topics
            </button>
            {HELP_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                aria-pressed={category === cat}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  category === cat
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                {cat}
              </button>
            ))}
            {hasFilters && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                onClick={resetFilters}
              >
                <RotateCcw className="mr-1 h-3 w-3" />
                Reset
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {(!search.trim() || matchingDocs.length > 0) && (
        <section aria-label="Documentation" className="space-y-2">
          <div className="flex items-center gap-1.5">
            <BookOpen className="h-3.5 w-3.5 text-muted-foreground" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Existing Documentation
            </h3>
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            {matchingDocs.map((doc) => (
              <Card key={doc.id} className="shadow-xs">
                <CardContent className="flex flex-col gap-1.5 p-3">
                  <a
                    href={doc.href}
                    target="_blank"
                    rel="noreferrer"
                    className="group inline-flex items-start justify-between gap-2 text-[13px] font-semibold hover:text-primary"
                  >
                    <span className="flex items-start gap-2">
                      <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      {doc.title}
                    </span>
                    <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
                  </a>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {doc.description}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      )}

      <section aria-label="Help topics" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <LifeBuoy className="h-3.5 w-3.5 text-muted-foreground" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Help Topics & Troubleshooting
            </h3>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {filteredTopics.length} of {HELP_TOPICS.length} topics
          </p>
        </div>

        {filteredTopics.length === 0 ? (
          <Card className="border-dashed shadow-none">
            <CardContent className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <CircleHelp className="h-5 w-5 text-muted-foreground" />
              <p className="text-sm font-semibold">No help topics match your search</p>
              <p className="max-w-md text-xs text-muted-foreground">
                Try fewer words or a different category. Search checks topic
                titles, summaries, steps, and keywords.
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={resetFilters}
              >
                <RotateCcw className="mr-1 h-3 w-3" />
                Reset Help Search
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-2">
            {filteredTopics.map((topic) => {
              const expanded = openIds.has(topic.id);
              return (
                <Card key={topic.id} className="shadow-xs">
                  <CardContent className="p-0">
                    <button
                      type="button"
                      onClick={() => toggleTopic(topic.id)}
                      aria-expanded={expanded}
                      aria-controls={`help-topic-${topic.id}`}
                      className="flex w-full items-start justify-between gap-3 p-3 text-left transition-colors hover:bg-muted/30"
                    >
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-semibold">
                            {topic.title}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${categoryClass(topic.category)}`}
                          >
                            {topic.category}
                          </span>
                        </span>
                        <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">
                          {topic.summary}
                        </span>
                      </span>
                      {expanded ? (
                        <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      )}
                    </button>
                    {expanded && (
                      <div
                        id={`help-topic-${topic.id}`}
                        className="border-t bg-muted/20 px-3 py-3 sm:px-4"
                      >
                        <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-foreground/90">
                          {topic.steps.map((step, idx) => (
                            <li key={idx}>{step}</li>
                          ))}
                        </ol>
                        {topic.links && topic.links.length > 0 && (
                          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-2.5">
                            {topic.links.map((link) => (
                              <HelpLinkItem
                                key={link.href + link.label}
                                href={link.href}
                                external={link.external}
                              >
                                {link.label}
                              </HelpLinkItem>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <section aria-label="Quick links" className="grid gap-2 md:grid-cols-2">
        <Card className="shadow-xs">
          <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Jump to
            </span>
            {quickLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
              >
                {link.label}
                <ArrowUpRight className="h-3 w-3" />
              </Link>
            ))}
          </CardContent>
        </Card>
        <Card className="shadow-xs">
          <CardContent className="flex items-start gap-3 p-3">
            <Mail className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div className="space-y-1">
              <p className="text-xs font-semibold">Contact support</p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Include your workspace name, the page you used, and any error
                reference shown on screen.
              </p>
              <a
                href={`mailto:${supportEmail}?subject=${encodeURIComponent("DeckLedger support request")}`}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
              >
                {supportEmail}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
