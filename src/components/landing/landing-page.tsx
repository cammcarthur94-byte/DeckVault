import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  Layers,
  ListChecks,
  MapPin,
  PackageCheck,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Store,
} from "lucide-react";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import { MARKETPLACE_REGISTRY } from "@/lib/marketplaces/registry";
import { LandingNavbar } from "@/components/landing/landing-navbar";
import { ProductTour } from "@/components/landing/product-tour";
import { VaultSpecShowcase } from "@/components/landing/vault-spec-showcase";
import { MarketplacesSection } from "@/components/landing/marketplaces-section";
import { BookDemoSection } from "@/components/landing/book-demo-section";
import { PricingSection } from "@/components/landing/pricing-section";
import { GameIcon } from "@/components/landing/game-icon";
import { Reveal } from "@/components/landing/reveal";
import { ScreenshotFrame } from "@/components/landing/screenshot-frame";

interface LandingPageProps {
  isAuthenticated: boolean;
  currentPlanKey?: string | null;
  planStatus?: string | null;
}

const HERO_SPECS = [
  { value: "< 0.8s", label: "Card match time" },
  { value: "40+ / min", label: "Phone scan rate" },
  { value: String(MARKETPLACE_REGISTRY.length), label: "Sales channels" },
  { value: String(SUPPORTED_GAMES.length), label: "Games supported" },
] as const;

const FEATURE_CARDS = [
  {
    icon: ScanLine,
    title: "AI card scanning",
    description:
      "Scan from your computer or phone. Review matches and set prices before cards enter stock.",
  },
  {
    icon: MapPin,
    title: "Bin-level inventory",
    description:
      "Track every card by warehouse, shelf, box, and row. Every move is written to the ledger.",
  },
  {
    icon: PackageCheck,
    title: "Orders and pick batches",
    description:
      "Group ready orders into batches, print pick lists, and mark items picked as you walk the vault.",
  },
  {
    icon: ShieldCheck,
    title: "Safe pricing",
    description:
      "Set margin floors and price ceilings. Lock any card with a manual price. Nothing changes without your approval.",
  },
  {
    icon: RefreshCw,
    title: "Fast stock cleanup",
    description:
      "Find duplicates, fix missing locations, and undo a bad CSV import in one click.",
  },
  {
    icon: Store,
    title: "Marketplace sync",
    description:
      "Connect live channels for stock and order sync, or export ready-to-upload CSV files including Cardmarket.",
  },
] as const;

const TCG_GAMES = SUPPORTED_GAMES.filter((game) => game.category === "tcg");
const SPORTS_GAMES = SUPPORTED_GAMES.filter(
  (game) => game.category === "sports"
);

export function LandingPage({
  isAuthenticated,
  currentPlanKey = null,
  planStatus = null,
}: LandingPageProps) {
  const primaryHref = isAuthenticated ? "/dashboard" : "/signup";
  const primaryLabel = isAuthenticated ? "Open Dashboard" : "Start Free Workspace";

  return (
    <div className="min-h-screen bg-black text-white selection:bg-sky-500/30 selection:text-white">
      <LandingNavbar isAuthenticated={isAuthenticated} />

      <main>
        {/* HERO */}
        <section className="relative overflow-hidden bg-black pt-28 sm:pt-36">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-[560px] max-w-5xl bg-[radial-gradient(ellipse_at_top,rgba(99,102,241,0.2),transparent_68%)]"
          />

          <div className="relative z-10 mx-auto max-w-7xl px-5 sm:px-8">
            <div className="animate-fade-up mx-auto max-w-4xl text-center">
              <p className="font-mono text-[11px] uppercase tracking-[0.26em] text-sky-400">
                Card scanning · Inventory · Orders · Marketplace sync
              </p>

              <h1 className="mt-6 bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-5xl font-semibold tracking-[-0.04em] text-transparent sm:text-7xl lg:text-[82px] lg:leading-[0.98]">
                Run your whole card business from one screen.
              </h1>

              <p className="mx-auto mt-6 max-w-2xl text-base font-normal leading-relaxed text-zinc-400 sm:text-xl sm:leading-relaxed">
                DeckLedger scans cards with AI, keeps every card in the right
                box, protects your prices, and syncs stock and orders across{" "}
                {MARKETPLACE_REGISTRY.length} marketplaces.
              </p>

              <div className="mt-9 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Link
                  href={primaryHref}
                  className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-white px-7 text-sm font-medium text-black transition-all hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:w-auto"
                >
                  {primaryLabel}
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <a
                  href="#tour"
                  className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-6 text-sm font-normal text-zinc-200 backdrop-blur-md transition-colors hover:border-white/30 hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:w-auto"
                >
                  Take the product tour
                  <ArrowDown className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>

            <div className="animate-fade-up mx-auto mt-14 max-w-6xl sm:mt-16 [animation-delay:140ms]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-8 top-40 -z-10 h-64 rounded-full bg-gradient-to-r from-indigo-500/20 via-sky-500/15 to-violet-500/20 blur-3xl"
              />
              <ScreenshotFrame
                src="/landing/app-dashboard.png"
                alt="DeckLedger live dashboard showing inventory value, active listings, revenue, open orders, priority actions, and marketplace status"
                priority
              />
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-zinc-500">
                <span className="text-zinc-300">Live dashboard</span>
                <span className="text-zinc-400">Value · Listings · Orders · Priority tasks</span>
              </div>
            </div>
          </div>

          <div className="relative z-10 mt-16 border-y border-white/[0.08] bg-black/80">
            <div className="mx-auto grid max-w-7xl grid-cols-2 divide-x divide-white/[0.08] px-5 sm:px-8 lg:grid-cols-4">
              {HERO_SPECS.map((spec) => (
                <div key={spec.label} className="px-4 py-6 first:pl-0 last:pr-0">
                  <p className="font-mono text-xl font-medium tracking-tight text-white sm:text-2xl">
                    {spec.value}
                  </p>
                  <p className="mt-1 text-xs text-zinc-400">{spec.label}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FEATURES */}
        <section
          id="features"
          className="relative overflow-hidden border-t border-white/[0.08] bg-black py-24 sm:py-32"
        >
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <Reveal className="mx-auto max-w-3xl text-center">
              <p className="font-mono text-xs uppercase tracking-[0.22em] text-sky-400">
                Everything in one workspace
              </p>
              <h2 className="mt-4 bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-4xl font-semibold tracking-[-0.035em] text-transparent sm:text-6xl sm:leading-[1.04]">
                Built for the work you do every day.
              </h2>
              <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-zinc-400 sm:text-lg">
                Replace scraped spreadsheets, sticky notes, and a pile of
                browser tabs with one clear screen.
              </p>
            </Reveal>

            <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURE_CARDS.map((feature, index) => (
                <Reveal key={feature.title} delay={index * 70} className="h-full">
                  <article className="group flex h-full flex-col rounded-3xl border border-white/[0.09] bg-[#050608] p-6 transition-all duration-300 hover:-translate-y-1 hover:border-sky-400/35 hover:bg-[#080A0F]">
                    <div className="flex items-start justify-between gap-3">
                      <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-white/[0.1] bg-white/[0.04] text-sky-300 transition-colors duration-300 group-hover:border-sky-400/30 group-hover:bg-sky-400/10">
                        <feature.icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="font-mono text-[11px] tracking-widest text-zinc-500">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                    </div>
                    <h3 className="mt-5 text-lg font-semibold tracking-tight text-white">
                      {feature.title}
                    </h3>
                    <p className="mt-2.5 text-sm leading-relaxed text-zinc-400">
                      {feature.description}
                    </p>
                  </article>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* 01 — PRODUCT TOUR */}
        <ProductTour />

        {/* 02 — PRICING & CLEANUP */}
        <VaultSpecShowcase />

        {/* 03 — SALES CHANNELS */}
        <MarketplacesSection />

        {/* 04 — GAMES */}
        <section
          id="games"
          className="relative overflow-hidden border-t border-white/[0.08] bg-black py-28 sm:py-32"
        >
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <Reveal className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
              <div className="max-w-2xl">
                <p className="font-mono text-xs uppercase tracking-[0.22em] text-sky-400">
                  04 / Game Support
                </p>
                <h2 className="mt-4 bg-gradient-to-b from-white to-zinc-400 bg-clip-text text-3xl font-semibold tracking-[-0.03em] text-transparent sm:text-5xl">
                  {SUPPORTED_GAMES.length} games. One catalog.
                </h2>
              </div>
              <p className="max-w-md text-sm leading-relaxed text-zinc-400">
                Trade card games and sports cards share one intake, inventory,
                and pricing flow. Pick your games in Settings and the workspace
                adapts.
              </p>
            </Reveal>

            <Reveal delay={80} className="mt-8">
              <div className="flex flex-wrap gap-2">
                <span className="rounded-full border border-white/[0.1] bg-white/[0.04] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider text-zinc-300">
                  {TCG_GAMES.length} trading card games
                </span>
                <span className="rounded-full border border-white/[0.1] bg-white/[0.04] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider text-zinc-300">
                  {SPORTS_GAMES.length} sports card catalog
                </span>
              </div>
            </Reveal>

            <div className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {SUPPORTED_GAMES.map((game, index) => (
                <Reveal key={game.slug} delay={index * 40} className="h-full">
                  <article className="group flex h-full items-start gap-4 rounded-2xl border border-white/[0.09] bg-[#050608] px-5 py-5 transition-all duration-300 hover:-translate-y-1 hover:border-sky-400/35 hover:bg-[#080A0F]">
                    <GameIcon
                      slug={game.slug}
                      className="h-12 w-12 rounded-2xl transition-transform duration-300 group-hover:scale-105 [&_svg]:h-7 [&_svg]:w-7"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="truncate text-sm font-semibold text-white">
                          {game.name}
                        </h3>
                        <span className="shrink-0 rounded-full border border-white/[0.1] px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-zinc-400">
                          {game.category === "tcg" ? "TCG" : "Sports"}
                        </span>
                      </div>
                      <p className="mt-1.5 truncate font-mono text-[11px] text-zinc-400">
                        {game.catalogProviderHint}
                      </p>
                    </div>
                  </article>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* 05 — BOOK A DEMO */}
        <BookDemoSection />

        {/* 06 — PRICING */}
        <PricingSection
          isAuthenticated={isAuthenticated}
          currentPlanKey={currentPlanKey}
          planStatus={planStatus}
        />

        {/* CLOSING CTA */}
        <section className="relative overflow-hidden border-t border-white/[0.08] bg-black py-32 sm:py-40">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-72 max-w-3xl bg-[radial-gradient(ellipse_at_top,rgba(56,189,248,0.16),transparent_70%)]"
          />
          <Reveal className="relative mx-auto max-w-3xl px-5 text-center sm:px-8">
            <div className="mx-auto mb-7 flex h-11 w-11 items-center justify-center rounded-xl bg-white text-black">
              <Layers className="h-5 w-5" />
            </div>
            <h2 className="bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-4xl font-semibold tracking-[-0.04em] text-transparent sm:text-6xl sm:leading-[1.04]">
              Built for the next generation of card shops.
            </h2>
            <p className="mx-auto mt-6 max-w-lg text-base text-zinc-400 sm:text-lg">
              Create your workspace in under a minute. Scan your first stack,
              map your shelves, and connect your sales channels.
            </p>
            <div className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
              <Link
                href={primaryHref}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-white px-8 text-sm font-medium text-black transition-all hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
              >
                {primaryLabel}
                <ArrowRight className="h-4 w-4" />
              </Link>
              {!isAuthenticated && (
                <Link
                  href="/login"
                  className="inline-flex h-12 items-center justify-center rounded-full border border-white/15 px-8 text-sm font-normal text-zinc-300 transition-colors hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                >
                  Sign in
                </Link>
              )}
            </div>
          </Reveal>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="border-t border-white/[0.08] bg-black py-10">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-5 text-xs text-zinc-400 sm:px-8 lg:flex-row">
          <div className="flex items-center gap-2.5">
            <span className="font-medium text-white">DeckLedger</span>
            <span>·</span>
            <span>Card Scanning, Inventory, Orders &amp; Marketplace Sync</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
            <a href="#tour" className="rounded-sm transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70">
              Product Tour
            </a>
            <a href="#vault" className="rounded-sm transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70">
              Pricing &amp; Cleanup
            </a>
            <a href="#marketplaces" className="rounded-sm transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70">
              Marketplaces
            </a>
            <a href="#games" className="rounded-sm transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70">
              Games
            </a>
            <a href="#pricing" className="rounded-sm transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70">
              Pricing
            </a>
            <a href="#book-demo" className="rounded-sm transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70">
              Book a Demo
            </a>
            <Link
              href="/privacy"
              className="rounded-sm transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70"
            >
              Privacy Policy
            </Link>
            <Link
              href="/terms"
              className="rounded-sm transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70"
            >
              Terms of Service
            </Link>
            <Link
              href={isAuthenticated ? "/dashboard" : "/login"}
              className="rounded-sm text-zinc-300 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70"
            >
              {isAuthenticated ? "Dashboard" : "Sign in"}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
