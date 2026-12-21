"use client";

import { useState } from "react";
import { MARKETPLACE_REGISTRY } from "@/lib/marketplaces/registry";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { cn } from "@/lib/utils";

type ChannelFilter = "all" | "live_api" | "oauth" | "csv";

const FILTER_OPTIONS: readonly { id: ChannelFilter; label: string }[] = [
  { id: "all", label: "All Channels (9)" },
  { id: "live_api", label: "Live API Sync" },
  { id: "oauth", label: "OAuth 2.0" },
  { id: "csv", label: "CSV Export" },
];

const MARQUEE_ROW_TOP = [...MARKETPLACE_REGISTRY, ...MARKETPLACE_REGISTRY];
const MARQUEE_ROW_BOTTOM = [
  ...MARKETPLACE_REGISTRY.slice(4),
  ...MARKETPLACE_REGISTRY.slice(0, 4),
  ...MARKETPLACE_REGISTRY.slice(4),
  ...MARKETPLACE_REGISTRY.slice(0, 4),
];

export function MarketplacesSection() {
  const [filter, setFilter] = useState<ChannelFilter>("all");

  const filteredChannels = MARKETPLACE_REGISTRY.filter((channel) => {
    if (filter === "all") return true;
    if (filter === "live_api") return channel.capabilities.productListing;
    if (filter === "oauth") return channel.capabilities.authentication === "oauth";
    return channel.capabilities.csvExportFallback;
  });

  return (
    <section
      id="marketplaces"
      className="relative overflow-hidden border-t border-white/[0.08] bg-black py-28 sm:py-36"
    >
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        {/* Centered Apple Keynote Chapter Header */}
        <div className="mx-auto max-w-3xl text-center">
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-sky-400">
            03 / Multichannel Distribution
          </p>
          <h2 className="mt-4 bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-4xl font-semibold tracking-[-0.035em] text-transparent sm:text-6xl sm:leading-[1.04]">
            One ledger. Nine channels.
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-zinc-400 sm:text-lg">
            Publish listings, sync inventory, and ingest orders through direct
            OAuth and REST integrations—backed by precision CSV exports for
            every channel.
          </p>
        </div>
      </div>

      {/* Dual-Row Opposing Marketplace Favicon Marquee */}
      <div
        aria-label="Supported marketplaces marquee"
        className="group relative mx-auto mt-14 max-w-[1440px] space-y-4 overflow-hidden py-4"
      >
        {/* Left & Right Seamless Black Vignette Masks */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-24 bg-gradient-to-r from-black via-black/85 to-transparent sm:w-44"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 z-10 w-24 bg-gradient-to-l from-black via-black/85 to-transparent sm:w-44"
        />

        {/* Top Track — Scrolls Left */}
        <div className="flex w-max gap-4 animate-marquee-left group-hover:[animation-play-state:paused]">
          {MARQUEE_ROW_TOP.map((channel, index) => {
            const isLive = channel.capabilities.productListing;
            return (
              <div
                key={`top-${channel.provider}-${index}`}
                className="flex items-center gap-4 rounded-2xl border border-white/[0.1] bg-white/[0.03] px-5 py-3.5 backdrop-blur-md transition-all duration-300 hover:border-white/[0.22] hover:bg-white/[0.06]"
              >
                <MarketplaceIcon
                  provider={channel.provider}
                  size="lg"
                  className="h-12 w-12 rounded-xl shadow-md ring-1 ring-white/15"
                />
                <div className="pr-2">
                  <p className="text-sm font-semibold tracking-tight text-white">
                    {channel.name}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        isLive ? "bg-emerald-400" : "bg-sky-400"
                      )}
                    />
                    {channel.capabilities.authentication === "oauth"
                      ? "OAuth 2.0 Sync"
                      : channel.capabilities.authentication === "api_key"
                        ? "Seller API"
                        : "Seller CSV"}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom Track — Scrolls Right */}
        <div className="flex w-max gap-4 animate-marquee-right group-hover:[animation-play-state:paused]">
          {MARQUEE_ROW_BOTTOM.map((channel, index) => {
            const isLive = channel.capabilities.productListing;
            return (
              <div
                key={`bottom-${channel.provider}-${index}`}
                className="flex items-center gap-4 rounded-2xl border border-white/[0.08] bg-[#07090E] px-5 py-3.5 transition-all duration-300 hover:border-white/[0.2] hover:bg-white/[0.05]"
              >
                <MarketplaceIcon
                  provider={channel.provider}
                  size="lg"
                  className="h-12 w-12 rounded-xl shadow-md ring-1 ring-white/15"
                />
                <div className="pr-2">
                  <p className="text-sm font-semibold tracking-tight text-white">
                    {channel.name}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        isLive ? "bg-emerald-400" : "bg-sky-400"
                      )}
                    />
                    {channel.supportedRegions.length > 1
                      ? `${channel.supportedRegions.length} Regions`
                      : "US Channel"}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        {/* Minimal Filter Bar */}
        <div className="mt-12 flex justify-center">
          <div
            role="tablist"
            aria-label="Filter marketplace connections"
            className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.03] p-1"
          >
            {FILTER_OPTIONS.map((option) => {
              const active = filter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(option.id)}
                  className={cn(
                    "rounded-full px-4 py-1.5 text-xs font-medium transition-all",
                    active
                      ? "bg-white text-black"
                      : "text-zinc-400 hover:text-white"
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Hairline Obsidian Marketplace Matrix */}
        <div className="mt-10 grid gap-px overflow-hidden rounded-3xl border border-white/[0.09] bg-white/[0.09] sm:grid-cols-2 lg:grid-cols-3">
          {filteredChannels.map((channel) => {
            const authLabel =
              channel.capabilities.authentication === "oauth"
                ? "OAUTH 2.0"
                : channel.capabilities.authentication === "api_key"
                  ? "REST API"
                  : "SELLER CSV";

            const caps = [
              channel.capabilities.productListing && "Publish",
              channel.capabilities.inventorySynchronization && "Stock Sync",
              channel.capabilities.orderRetrieval && "Orders",
              channel.capabilities.priceUpdates && "Pricing",
              channel.capabilities.csvExportFallback && "CSV",
            ].filter(Boolean) as string[];

            return (
              <div
                key={channel.provider}
                className="group flex flex-col justify-between bg-[#050608] p-7 transition-colors duration-300 hover:bg-[#0B0D13]"
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5">
                      <MarketplaceIcon
                        provider={channel.provider}
                        size="md"
                        className="ring-white/15"
                      />
                      <div>
                        <h3 className="text-base font-medium tracking-tight text-white">
                          {channel.name}
                        </h3>
                        <p className="font-mono text-[10px] tracking-wider text-zinc-500">
                          {channel.supportedRegions.length > 1
                            ? channel.supportedRegions.map((r) => r.code).join(" · ")
                            : channel.supportedRegions[0]?.code ?? "GLOBAL"}
                        </p>
                      </div>
                    </div>

                    <span className="font-mono text-[10px] tracking-widest text-sky-400">
                      {authLabel}
                    </span>
                  </div>

                  <p className="mt-4 text-sm leading-relaxed text-zinc-400">
                    {channel.apiNotes}
                  </p>
                </div>

                <div className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-white/[0.07] pt-4 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                  {caps.map((cap, idx) => (
                    <span key={cap} className="inline-flex items-center gap-2">
                      <span>{cap}</span>
                      {idx < caps.length - 1 && (
                        <span className="text-zinc-700">/</span>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
