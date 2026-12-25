"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { Check } from "lucide-react";
import { ScreenshotFrame } from "@/components/landing/screenshot-frame";
import { Reveal } from "@/components/landing/reveal";
import { cn } from "@/lib/utils";

interface TourStep {
  id: string;
  tab: string;
  eyebrow: string;
  title: string;
  copy: string;
  bullets: readonly string[];
  image: string;
  imageAlt: string;
}

const TOUR_STEPS: readonly TourStep[] = [
  {
    id: "scan",
    tab: "Scan & Sift",
    eyebrow: "Step 01 · Card intake",
    title: "Scan a stack in minutes, not hours.",
    copy: "Upload from your computer or pair your phone with a QR code. Scan & Sift sorts each card by your rules. Recent sessions live on their own Scan History page, so you can resume any batch.",
    bullets: [
      "Upload card photos or whole folders from your computer",
      "Scan with your phone at 40+ cards per minute",
      "Review matches, set a price, and push cards to inventory",
    ],
    image: "/landing/app-scanning.png",
    imageAlt:
      "DeckLedger Card Scanning workspace with Upload from Computer, Mobile Upload QR code, Scan & Sift, and a Recent Sessions button",
  },
  {
    id: "inventory",
    tab: "Inventory",
    eyebrow: "Step 02 · Stock & locations",
    title: "Know exactly where every card sits.",
    copy: "Every SKU gets a storage path: warehouse, shelf, box, and row. Moves are logged, duplicates are easy to merge, and manual prices stay locked until you change them.",
    bullets: [
      "Bin-level locations with a full movement ledger",
      "Find duplicates, fix missing locations, and undo bad imports",
      "CSV import and export with safe rollback",
    ],
    image: "/landing/app-inventory.png",
    imageAlt:
      "DeckLedger Inventory workspace showing SKU records, card images, market prices, manual price badges, and cost basis",
  },
  {
    id: "orders",
    tab: "All Orders",
    eyebrow: "Step 03 · Orders",
    title: "Every order in one clear list.",
    copy: "Orders from every connected channel land in one table. Search, filter, and select orders to start a pick batch.",
    bullets: [
      "One inbox for every marketplace and store order",
      "Search and filter by status, channel, or buyer",
      "Select orders and group them into a pick batch",
    ],
    image: "/landing/app-orders.png",
    imageAlt:
      "DeckLedger Order Management screen showing order tabs, filters, and the All Orders table",
  },
  {
    id: "ready",
    tab: "Ready to Pick",
    eyebrow: "Step 04 · Pick batches",
    title: "Group ready orders into one pass.",
    copy: "Turn ready orders into a pick batch. Print the list, then walk the vault once for the whole batch.",
    bullets: [
      "Group ready orders in a single batch",
      "Print a pick list sorted by warehouse path",
      "Stock is reserved as soon as an order arrives",
    ],
    image: "/landing/app-orders-ready.png",
    imageAlt:
      "DeckLedger Ready to Pick tab showing ready orders and a pick batch with Print Pick List and Start Picking actions",
  },
  {
    id: "picking",
    tab: "Picking",
    eyebrow: "Step 05 · Fulfillment",
    title: "Pick each item and mark it done.",
    copy: "Work through the batch in shelf order. Mark each item picked as you go, and reprint the list any time.",
    bullets: [
      "Mark items picked with one click",
      "Reprint the pick list whenever you need it",
      "Oversell protection updates stock in real time",
    ],
    image: "/landing/app-orders-picking.png",
    imageAlt:
      "DeckLedger Picking tab showing an active pick batch with Mark Picked and Reprint Pick List actions",
  },
  {
    id: "marketplaces",
    tab: "Marketplaces",
    eyebrow: "Step 06 · Sales channels",
    title: "Connect channels and sync your stock.",
    copy: "Connect live channels with OAuth or a seller key, or export ready-to-upload CSV files, including Cardmarket with EU conditions and EUR prices.",
    bullets: [
      "Live listing, stock, price, and order sync",
      "Cardmarket CSV with EU condition mapping and EUR prices",
      "One inventory source for every channel",
    ],
    image: "/landing/app-marketplaces.png",
    imageAlt:
      "DeckLedger Marketplaces workspace showing connected accounts, Cardmarket CSV channel, and the channel directory",
  },
];

export function ProductTour() {
  const [activeIndex, setActiveIndex] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const active = TOUR_STEPS[activeIndex];

  const focusStep = (index: number) => {
    const next = (index + TOUR_STEPS.length) % TOUR_STEPS.length;
    setActiveIndex(next);
    tabRefs.current[next]?.focus();
  };

  const onTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      focusStep(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusStep(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusStep(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusStep(TOUR_STEPS.length - 1);
    }
  };

  return (
    <section
      id="tour"
      className="relative overflow-hidden border-t border-white/[0.08] bg-black py-28 sm:py-36"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-80 max-w-5xl bg-[radial-gradient(ellipse_at_top,rgba(56,189,248,0.12),transparent_70%)]"
      />

      <div className="relative mx-auto max-w-7xl px-5 sm:px-8">
        <Reveal className="mx-auto max-w-3xl text-center">
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-sky-400">
            01 / Product Tour
          </p>
          <h2 className="mt-4 bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-4xl font-semibold tracking-[-0.035em] text-transparent sm:text-6xl sm:leading-[1.04]">
            See every part of the workspace.
          </h2>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-zinc-400 sm:text-lg">
            Real screens from DeckLedger. Pick a step to switch the view. Click
            any screen to open it full size.
          </p>
        </Reveal>

        <Reveal delay={100} className="mt-12">
          <div
            role="tablist"
            aria-label="Product tour steps"
            className="mx-auto flex max-w-5xl gap-1.5 overflow-x-auto rounded-2xl border border-white/[0.08] bg-white/[0.025] p-1.5 sm:flex-wrap sm:justify-center"
          >
            {TOUR_STEPS.map((step, index) => {
              const selected = index === activeIndex;
              return (
                <button
                  key={step.id}
                  ref={(node) => {
                    tabRefs.current[index] = node;
                  }}
                  type="button"
                  role="tab"
                  id={`tour-tab-${step.id}`}
                  aria-selected={selected}
                  aria-controls={`tour-panel-${step.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveIndex(index)}
                  onKeyDown={(event) => onTabKeyDown(event, index)}
                  className={cn(
                    "min-h-10 shrink-0 rounded-xl px-4 py-2.5 text-sm font-medium whitespace-nowrap transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black",
                    selected
                      ? "bg-white text-black shadow-lg"
                      : "text-zinc-400 hover:bg-white/[0.06] hover:text-white"
                  )}
                >
                  {step.tab}
                </button>
              );
            })}
          </div>
        </Reveal>

        <div
          key={active.id}
          id={`tour-panel-${active.id}`}
          role="tabpanel"
          aria-labelledby={`tour-tab-${active.id}`}
          className="animate-tab-in mt-10 grid items-center gap-10 lg:grid-cols-[1.55fr_1fr] lg:gap-12"
        >
          <div className="min-w-0">
            <ScreenshotFrame
              src={active.image}
              alt={active.imageAlt}
              priority={active.id === "scan"}
            />
          </div>

          <div className="min-w-0">
            <p className="font-mono text-xs uppercase tracking-[0.22em] text-sky-400">
              {active.eyebrow}
            </p>
            <h3 className="mt-4 text-3xl font-semibold tracking-[-0.03em] text-white sm:text-4xl sm:leading-[1.08]">
              {active.title}
            </h3>
            <p className="mt-4 text-base leading-relaxed text-zinc-400">
              {active.copy}
            </p>
            <ul className="mt-6 space-y-3 border-t border-white/[0.08] pt-6">
              {active.bullets.map((bullet) => (
                <li
                  key={bullet}
                  className="flex items-start gap-3 text-sm leading-relaxed text-zinc-300"
                >
                  <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-400/15 text-sky-300">
                    <Check className="h-3 w-3" aria-hidden="true" />
                  </span>
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
