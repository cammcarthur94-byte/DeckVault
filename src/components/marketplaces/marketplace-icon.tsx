import { cn } from "@/lib/utils";
import type { MarketplaceProvider } from "@/lib/marketplaces/types";

interface BrandAsset {
  src: string;
  name: string;
  tile: string;
  image: string;
  mode: "mono" | "contain" | "bleed";
}

const BRAND_ASSETS: Record<MarketplaceProvider, BrandAsset> = {
  ebay: {
    src: "/marketplaces/ebay.svg",
    name: "eBay",
    tile: "bg-white ring-1 ring-slate-200",
    image: "text-[#E53238]",
    mode: "mono",
  },
  shopify: {
    src: "/marketplaces/shopify.svg",
    name: "Shopify",
    tile: "bg-white ring-1 ring-slate-200",
    image: "text-[#7AB55C]",
    mode: "mono",
  },
  square: {
    src: "/marketplaces/square.svg",
    name: "Square",
    tile: "bg-white ring-1 ring-slate-200",
    image: "text-slate-800",
    mode: "mono",
  },
  wix: {
    src: "/marketplaces/wix.svg",
    name: "Wix",
    tile: "bg-white ring-1 ring-slate-200",
    image: "text-[#0C6EFC]",
    mode: "mono",
  },
  woocommerce: {
    src: "/marketplaces/woocommerce.svg",
    name: "WooCommerce",
    tile: "bg-white ring-1 ring-slate-200",
    image: "text-[#96588A]",
    mode: "mono",
  },
  tcgplayer: {
    src: "/marketplaces/tcgplayer.png",
    name: "TCGplayer",
    tile: "bg-sky-50 ring-1 ring-sky-200/70",
    image: "",
    mode: "contain",
  },
  whatnot: {
    src: "/marketplaces/whatnot.png",
    name: "Whatnot",
    tile: "ring-1 ring-black/10",
    image: "",
    mode: "bleed",
  },
  mana_pool: {
    src: "/marketplaces/manapool.svg",
    name: "Mana Pool",
    tile: "bg-white ring-1 ring-slate-200",
    image: "",
    mode: "contain",
  },
  misprint: {
    src: "/marketplaces/misprint.png",
    name: "Misprint",
    tile: "bg-white ring-1 ring-slate-200",
    image: "",
    mode: "bleed",
  },
  cardmarket: {
    src: "/marketplaces/cardmarket.svg",
    name: "Cardmarket",
    tile: "bg-white ring-1 ring-slate-200",
    image: "",
    mode: "contain",
  },
};

const TILE_SIZES = {
  sm: "h-8 w-8 rounded-lg",
  md: "h-10 w-10 rounded-xl",
  lg: "h-12 w-12 rounded-2xl",
} as const;

const MONO_SIZES = {
  sm: "h-4 w-4",
  md: "h-5 w-5",
  lg: "h-6 w-6",
} as const;

interface MarketplaceIconProps {
  provider: MarketplaceProvider;
  size?: keyof typeof TILE_SIZES;
  className?: string;
}

export function MarketplaceIcon({
  provider,
  size = "md",
  className,
}: MarketplaceIconProps) {
  const asset = BRAND_ASSETS[provider] ?? BRAND_ASSETS.square;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden shadow-2xs",
        TILE_SIZES[size],
        asset.tile,
        className
      )}
      title={asset.name}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={asset.src}
        alt=""
        aria-hidden="true"
        className={cn(
          asset.mode === "mono" && MONO_SIZES[size],
          asset.mode === "mono" && "object-contain",
          asset.mode === "contain" && "h-full w-full object-contain p-1.5",
          asset.mode === "bleed" && "h-full w-full object-cover",
          asset.image
        )}
      />
    </span>
  );
}
