import { MARKETPLACE_REGISTRY } from "@/lib/marketplaces/registry";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { cn } from "@/lib/utils";

const MARQUEE_ROW = [...MARKETPLACE_REGISTRY, ...MARKETPLACE_REGISTRY];

export function MarketplacesSection() {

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
            OAuth and REST integrations—plus PowerTools-compatible Cardmarket
            CSV exports with EU condition mapping and EUR pricing.
          </p>
        </div>
      </div>

      {/* Real Marketplaces Workspace Screenshot */}
      <div className="relative mx-auto mt-14 max-w-6xl px-5 sm:px-8">
        <div className="overflow-hidden rounded-2xl border border-white/[0.14] bg-[#0B0D12] p-1.5 shadow-[0_32px_90px_-20px_rgba(0,0,0,0.9)] sm:rounded-[24px] sm:p-2">
          <div className="overflow-hidden rounded-xl border border-white/[0.08] sm:rounded-[18px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/landing/app-marketplaces.png"
              alt="DeckLedger live Marketplaces workspace showing connected accounts, Cardmarket CSV channel, and channel directory"
              className="block w-full h-auto"
            />
          </div>
        </div>
      </div>

      {/* Single-Row Marketplace Favicon Marquee */}
      <div
        aria-label="Supported marketplaces marquee"
        className="group relative mx-auto mt-14 max-w-[1440px] overflow-hidden py-4"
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

        <div className="flex w-max gap-5 animate-marquee-left group-hover:[animation-play-state:paused]">
          {MARQUEE_ROW.map((channel, index) => {
            const isLive = channel.capabilities.productListing;
            return (
              <div
                key={`marquee-${channel.provider}-${index}`}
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
                    {channel.directorySubtitle ??
                      (channel.capabilities.authentication === "oauth"
                        ? "OAuth 2.0 Sync"
                        : channel.capabilities.authentication === "api_key"
                          ? "Seller API"
                          : "Seller CSV")}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
