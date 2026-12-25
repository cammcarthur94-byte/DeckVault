import { MARKETPLACE_REGISTRY } from "@/lib/marketplaces/registry";
import type { MarketplaceDefinition } from "@/lib/marketplaces/types";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { ScreenshotFrame } from "@/components/landing/screenshot-frame";
import { Reveal } from "@/components/landing/reveal";
import { cn } from "@/lib/utils";

const MARQUEE_ROW = [...MARKETPLACE_REGISTRY, ...MARKETPLACE_REGISTRY];
const LIVE_CHANNELS = MARKETPLACE_REGISTRY.filter(
  (channel) => channel.capabilities.productListing
);
const CSV_CHANNELS = MARKETPLACE_REGISTRY.filter(
  (channel) => !channel.capabilities.productListing
);

function connectionLabel(channel: MarketplaceDefinition): string {
  if (!channel.capabilities.productListing) {
    return channel.directorySubtitle ?? "Ready-to-upload CSV";
  }
  if (channel.capabilities.authentication === "oauth") {
    return "Live sync via OAuth";
  }
  if (channel.capabilities.authentication === "api_key") {
    return "Live sync via seller API";
  }
  return "Live sync";
}

function capabilityChips(channel: MarketplaceDefinition): string[] {
  if (!channel.capabilities.productListing) {
    const chips = ["CSV export"];
    if (channel.provider === "cardmarket") {
      chips.push("EU conditions", "EUR prices");
    }
    return chips;
  }
  const chips: string[] = [];
  if (channel.capabilities.productListing) chips.push("Listings");
  if (channel.capabilities.inventorySynchronization) chips.push("Stock sync");
  if (channel.capabilities.orderRetrieval) chips.push("Orders");
  if (channel.capabilities.priceUpdates) chips.push("Prices");
  return chips;
}

function ChannelCard({
  channel,
  delay,
}: {
  channel: MarketplaceDefinition;
  delay: number;
}) {
  const live = channel.capabilities.productListing;
  return (
    <Reveal delay={delay} className="h-full">
      <article className="group h-full rounded-2xl border border-white/[0.09] bg-[#050608] p-4 transition-all duration-300 hover:-translate-y-1 hover:border-sky-400/35 hover:bg-[#080A0F]">
        <div className="flex items-start gap-3.5">
          <MarketplaceIcon
            provider={channel.provider}
            size="lg"
            className="h-14 w-14 rounded-2xl ring-1 ring-white/15"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h4 className="truncate text-base font-semibold tracking-tight text-white">
                {channel.name}
              </h4>
              <span
                aria-hidden="true"
                className={cn(
                  "h-2 w-2 shrink-0 rounded-full",
                  live ? "bg-emerald-400" : "bg-sky-400"
                )}
              />
            </div>
            <p className="mt-1 font-mono text-[11px] uppercase tracking-wider text-zinc-500">
              {connectionLabel(channel)}
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {capabilityChips(channel).map((chip) => (
                <span
                  key={chip}
                  className="rounded-full border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-zinc-300"
                >
                  {chip}
                </span>
              ))}
            </div>
          </div>
        </div>
      </article>
    </Reveal>
  );
}

export function MarketplacesSection() {
  return (
    <section
      id="marketplaces"
      className="relative overflow-hidden border-t border-white/[0.08] bg-black py-28 sm:py-36"
    >
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <Reveal className="mx-auto max-w-3xl text-center">
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-sky-400">
            03 / Sales Channels
          </p>
          <h2 className="mt-4 bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-4xl font-semibold tracking-[-0.035em] text-transparent sm:text-6xl sm:leading-[1.04]">
            One ledger. {MARKETPLACE_REGISTRY.length} sales channels.
          </h2>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-zinc-400 sm:text-lg">
            Publish listings, sync stock, and pull in orders through live
            connections. Or export ready-to-upload CSV files, including
            Cardmarket with EU condition mapping and EUR prices.
          </p>
        </Reveal>
      </div>

      <Reveal delay={80} className="relative mx-auto mt-14 max-w-6xl px-5 sm:px-8">
        <ScreenshotFrame
          src="/landing/app-marketplaces.png"
          alt="DeckLedger Marketplaces workspace showing connected accounts, Cardmarket CSV channel, and the channel directory"
        />
      </Reveal>

      <Reveal delay={120}>
        <div
          role="region"
          aria-label="Supported marketplaces marquee"
          className="group relative mx-auto mt-14 max-w-[1440px] overflow-hidden py-4"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 z-10 w-24 bg-gradient-to-r from-black via-black/85 to-transparent sm:w-44"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 z-10 w-24 bg-gradient-to-l from-black via-black/85 to-transparent sm:w-44"
          />

          <div className="flex w-max gap-5 animate-marquee-left group-hover:[animation-play-state:paused]">
            {MARQUEE_ROW.map((channel, index) => {
              const isLive = channel.capabilities.productListing;
              const isDuplicate = index >= MARKETPLACE_REGISTRY.length;
              return (
                <div
                  key={`marquee-${channel.provider}-${index}`}
                  aria-hidden={isDuplicate ? "true" : undefined}
                  tabIndex={isDuplicate ? -1 : undefined}
                  className="flex items-center gap-5 rounded-3xl border border-white/[0.1] bg-white/[0.03] px-6 py-4 backdrop-blur-md transition-all duration-300 hover:border-white/[0.22] hover:bg-white/[0.06]"
                >
                  <MarketplaceIcon
                    provider={channel.provider}
                    size="lg"
                    className="h-20 w-20 rounded-2xl shadow-md ring-1 ring-white/15"
                  />
                  <div className="pr-3">
                    <p className="text-base font-semibold tracking-tight text-white">
                      {channel.name}
                    </p>
                    <p className="mt-1 flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          isLive ? "bg-emerald-400" : "bg-sky-400"
                        )}
                      />
                      {connectionLabel(channel)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Reveal>

      <div className="mx-auto mt-14 grid max-w-7xl gap-12 px-5 sm:px-8 lg:grid-cols-[1.35fr_1fr] lg:gap-10">
        <div>
          <Reveal>
            <div className="flex items-baseline gap-3">
              <h3 className="text-2xl font-semibold tracking-tight text-white">
                Live connections
              </h3>
              <span className="font-mono text-sm text-emerald-400">
                {String(LIVE_CHANNELS.length).padStart(2, "0")}
              </span>
            </div>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-zinc-400">
              Connect once with OAuth or a seller key. Listings, stock, prices,
              and orders stay in sync.
            </p>
          </Reveal>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {LIVE_CHANNELS.map((channel, index) => (
              <ChannelCard
                key={channel.provider}
                channel={channel}
                delay={index * 50}
              />
            ))}
          </div>
        </div>

        <div>
          <Reveal>
            <div className="flex items-baseline gap-3">
              <h3 className="text-2xl font-semibold tracking-tight text-white">
                Ready-to-upload CSV
              </h3>
              <span className="font-mono text-sm text-sky-400">
                {String(CSV_CHANNELS.length).padStart(2, "0")}
              </span>
            </div>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-zinc-400">
              Export a file that matches the channel&apos;s import format. No
              API key is needed.
            </p>
          </Reveal>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {CSV_CHANNELS.map((channel, index) => (
              <ChannelCard
                key={channel.provider}
                channel={channel}
                delay={index * 60}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
