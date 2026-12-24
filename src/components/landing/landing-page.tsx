import Link from "next/link";
import { ArrowDown, ArrowRight, Layers } from "lucide-react";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import { LandingNavbar } from "@/components/landing/landing-navbar";
import { VaultSpecShowcase } from "@/components/landing/vault-spec-showcase";
import { MarketplacesSection } from "@/components/landing/marketplaces-section";
import { BookDemoSection } from "@/components/landing/book-demo-section";
import { PricingSection } from "@/components/landing/pricing-section";
import { GameIcon } from "@/components/landing/game-icon";

interface LandingPageProps {
  isAuthenticated: boolean;
  currentPlanKey?: string | null;
  planStatus?: string | null;
}

const HERO_SPECS = [
  { value: "< 0.8s", label: "Optical OCR + Vision Match" },
  { value: "40+ / min", label: "QR-Paired Mobile Scan Rate" },
  { value: "9 Channels", label: "Direct API + Cardmarket CSV" },
  { value: "12 Games", label: "TCG & Sports Card Catalogs" },
] as const;

const SCAN_SIFT_PILLARS = [
  {
    index: "01",
    title: "Start from Computer, Phone QR, or Scan & Sift",
    description:
      "Upload card images or entire folders from your computer, capture directly from your phone via QR code, or jump straight into Scan & Sift rules from one workspace.",
  },
  {
    index: "02",
    title: "Resume Any Scan Session",
    description:
      "Recent Scan Sessions show card counts and how many cards still need review. Open an active or completed batch in one click, or start a fresh session.",
  },
  {
    index: "03",
    title: "Review, Set Price, and Push to Inventory",
    description:
      "Verify matches, set a manual price on any card, and push verified cards to inventory with automatic next-box location suggestions.",
  },
] as const;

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
        {/* HERO — Apple Pro Keynote Display Showcase */}
        <section className="relative overflow-hidden bg-black pt-28 sm:pt-36">
          {/* Subtle top ambient light */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-[520px] max-w-5xl bg-[radial-gradient(ellipse_at_top,rgba(99,102,241,0.18),transparent_68%)]"
          />

          <div className="relative z-10 mx-auto max-w-7xl px-5 sm:px-8">
            <div className="mx-auto max-w-4xl text-center">
              <p className="font-mono text-[11px] uppercase tracking-[0.26em] text-sky-400">
                Optical Intake · Automated Sift · Multichannel OS
              </p>

              <h1 className="mt-6 bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-5xl font-semibold tracking-[-0.04em] text-transparent sm:text-7xl lg:text-[82px] lg:leading-[0.98]">
                Precision for every card you move.
              </h1>

              <p className="mx-auto mt-6 max-w-2xl text-base font-normal leading-relaxed text-zinc-400 sm:text-xl sm:leading-relaxed">
                Scan thousands of singles with AI, sift them automatically by
                value, protect prices with guardrails and manual overrides,
                and sync across nine marketplaces—including Cardmarket CSV.
              </p>

              <div className="mt-9 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Link
                  href={primaryHref}
                  className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-white px-7 text-sm font-medium text-black transition-all hover:bg-zinc-200 sm:w-auto"
                >
                  {primaryLabel}
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <a
                  href="#scan-sift"
                  className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-6 text-sm font-normal text-zinc-200 backdrop-blur-md transition-colors hover:border-white/30 hover:bg-white/[0.08] hover:text-white sm:w-auto"
                >
                  Explore the system
                  <ArrowDown className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>

            {/* Real Live App Screenshot — Apple Pro Beveled Hardware Frame */}
            <div className="relative mx-auto mt-14 max-w-6xl sm:mt-16">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-x-6 -top-8 -z-10 h-64 rounded-full bg-gradient-to-r from-indigo-500/20 via-sky-500/15 to-violet-500/20 blur-3xl"
              />
              <div className="overflow-hidden rounded-2xl border border-white/[0.14] bg-[#0B0D12] p-1.5 shadow-[0_40px_120px_-20px_rgba(0,0,0,0.95)] ring-1 ring-white/[0.06] sm:rounded-[24px] sm:p-2">
                <div className="overflow-hidden rounded-xl border border-white/[0.08] sm:rounded-[18px]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/landing/app-dashboard.png"
                    alt="DeckLedger live dashboard showing inventory value, active listings, revenue, open orders, priority actions, and marketplace status"
                    className="block w-full h-auto"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Razor-Thin TAG Telemetry Strip */}
          <div className="relative z-10 mt-16 border-y border-white/[0.08] bg-black/80">
            <div className="mx-auto grid max-w-7xl grid-cols-2 divide-x divide-white/[0.08] px-5 sm:px-8 lg:grid-cols-4">
              {HERO_SPECS.map((spec) => (
                <div key={spec.label} className="px-4 py-6 first:pl-0 last:pr-0">
                  <p className="font-mono text-xl font-medium tracking-tight text-white sm:text-2xl">
                    {spec.value}
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">{spec.label}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* CHAPTER 01 — SCAN & SIFT (Real Card Scanning Workspace Screenshot) */}
        <section
          id="scan-sift"
          className="relative overflow-hidden bg-black py-28 sm:py-36"
        >
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-mono text-xs uppercase tracking-[0.22em] text-sky-400">
                01 / Scan &amp; Sift
              </p>
              <h2 className="mt-4 bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-4xl font-semibold tracking-[-0.035em] text-transparent sm:text-6xl sm:leading-[1.04]">
                Scan once. Sorted forever.
              </h2>
              <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-zinc-400 sm:text-lg">
                Pair your phone via QR code or drop entire folders of card
                images. DeckLedger identifies every card and routes it by your
                Scan &amp; Sift rules.
              </p>
            </div>

            {/* Real Scanning App Screenshot */}
            <div className="relative mx-auto mt-14 max-w-6xl">
              <div className="overflow-hidden rounded-2xl border border-white/[0.14] bg-[#0B0D12] p-1.5 shadow-[0_32px_90px_-20px_rgba(0,0,0,0.9)] sm:rounded-[24px] sm:p-2">
                <div className="overflow-hidden rounded-xl border border-white/[0.08] sm:rounded-[18px]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/landing/app-scanning.png"
                    alt="DeckLedger Card Scanning workspace with Upload from Computer, Mobile Upload QR code, Scan & Sift, and Recent Scan Sessions"
                    className="block w-full h-auto"
                  />
                </div>
              </div>
            </div>

            {/* Minimal Hairline 3-Column Spec Row */}
            <div className="mt-16 grid gap-10 border-t border-white/[0.08] pt-12 md:grid-cols-3 md:gap-12">
              {SCAN_SIFT_PILLARS.map((pillar) => (
                <div key={pillar.index}>
                  <p className="font-mono text-xs text-zinc-500">
                    {pillar.index}
                  </p>
                  <h3 className="mt-3 text-lg font-medium tracking-tight text-white">
                    {pillar.title}
                  </h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-zinc-400">
                    {pillar.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* CHAPTER 02 — VAULT, INVENTORY & REPRICING (Real Inventory Screenshot) */}
        <VaultSpecShowcase />

        {/* CHAPTER 03 — MULTICHANNEL DISTRIBUTION (Real Marketplaces Screenshot + Matrix) */}
        <MarketplacesSection />

        {/* CHAPTER 04 — 12 SUPPORTED GAMES (TAG Spec Index) */}
        <section
          id="games"
          className="border-t border-white/[0.08] bg-black py-28 sm:py-32"
        >
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
              <div className="max-w-2xl">
                <p className="font-mono text-xs uppercase tracking-[0.22em] text-sky-400">
                  04 / Catalog Coverage
                </p>
                <h2 className="mt-4 bg-gradient-to-b from-white to-zinc-400 bg-clip-text text-3xl font-semibold tracking-[-0.03em] text-transparent sm:text-5xl">
                  Twelve ecosystems. One intake engine.
                </h2>
              </div>
              <p className="max-w-sm text-sm leading-relaxed text-zinc-400">
                Modular catalog adapters pair live card databases with local OCR
                and visual ranking across TCGs and sports.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.08] sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {SUPPORTED_GAMES.map((game) => (
                <div
                  key={game.slug}
                  className="group flex items-center gap-3.5 bg-[#050608] px-5 py-5 transition-colors hover:bg-[#0B0D13]"
                >
                  <GameIcon
                    slug={game.slug}
                    className="transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-white">
                        {game.name}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] uppercase tracking-widest text-zinc-600">
                        {game.category}
                      </span>
                    </div>
                    <p className="mt-1 truncate font-mono text-[11px] text-zinc-500">
                      {game.catalogProviderHint}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* CHAPTER 05 — BOOK A DEMO */}
        <BookDemoSection />

        {/* CHAPTER 06 — PRICING */}
        <PricingSection
          isAuthenticated={isAuthenticated}
          currentPlanKey={currentPlanKey}
          planStatus={planStatus}
        />

        {/* CLOSING KEYNOTE FINALE */}
        <section className="relative overflow-hidden border-t border-white/[0.08] bg-black py-32 sm:py-40">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-72 max-w-3xl bg-[radial-gradient(ellipse_at_top,rgba(56,189,248,0.16),transparent_70%)]"
          />
          <div className="relative mx-auto max-w-3xl px-5 text-center sm:px-8">
            <div className="mx-auto mb-7 flex h-11 w-11 items-center justify-center rounded-xl bg-white text-black">
              <Layers className="h-5 w-5" />
            </div>
            <h2 className="bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-4xl font-semibold tracking-[-0.04em] text-transparent sm:text-6xl sm:leading-[1.04]">
              Built for the next generation of TCG retail.
            </h2>
            <p className="mx-auto mt-6 max-w-lg text-base text-zinc-400 sm:text-lg">
              Create your workspace in under a minute. Pair your phone, scan
              your first stack, and connect your sales channels.
            </p>
            <div className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
              <Link
                href={primaryHref}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-white px-8 text-sm font-medium text-black transition-all hover:bg-zinc-200"
              >
                {primaryLabel}
                <ArrowRight className="h-4 w-4" />
              </Link>
              {!isAuthenticated && (
                <Link
                  href="/login"
                  className="inline-flex h-12 items-center justify-center rounded-full border border-white/15 px-8 text-sm font-normal text-zinc-300 transition-colors hover:border-white/30 hover:text-white"
                >
                  Sign in
                </Link>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* ULTRA-MINIMAL FOOTER */}
      <footer className="border-t border-white/[0.08] bg-black py-10">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-5 text-xs text-zinc-500 sm:flex-row sm:px-8">
          <div className="flex items-center gap-2.5">
            <span className="font-medium text-white">DeckLedger</span>
            <span>·</span>
            <span>TCG Inventory, Scanning &amp; Marketplace OS</span>
          </div>
          <div className="flex items-center gap-6">
            <a href="#scan-sift" className="transition-colors hover:text-white">
              Scan &amp; Sift
            </a>
            <a href="#vault" className="transition-colors hover:text-white">
              Vault
            </a>
            <a href="#marketplaces" className="transition-colors hover:text-white">
              Marketplaces
            </a>
            <a href="#book-demo" className="transition-colors hover:text-white">
              Book a Demo
            </a>
            <a href="#pricing" className="transition-colors hover:text-white">
              Pricing
            </a>
            <Link
              href="/privacy"
              className="transition-colors hover:text-white"
            >
              Privacy Policy
            </Link>
            <Link
              href="/terms"
              className="transition-colors hover:text-white"
            >
              Terms of Service
            </Link>
            <Link
              href={isAuthenticated ? "/dashboard" : "/login"}
              className="text-zinc-300 transition-colors hover:text-white"
            >
              {isAuthenticated ? "Dashboard" : "Sign in"}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
