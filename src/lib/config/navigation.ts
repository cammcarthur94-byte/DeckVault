export type NavSection =
  | "overview"
  | "intake"
  | "inventory"
  | "commerce"
  | "workspace";

export interface NavItem {
  id: string;
  label: string;
  href: string;
  icon:
    | "layout-dashboard"
    | "scan-line"
    | "filter"
    | "boxes"
    | "map-pin"
    | "tag"
    | "shopping-cart"
    | "clipboard-list"
    | "trending-up"
    | "store"
    | "bar-chart-3"
    | "settings";
  section: NavSection;
  description: string;
}

export const NAV_SECTION_LABELS: Record<NavSection, string> = {
  overview: "Overview",
  intake: "Card Intake",
  inventory: "Stock & Storage",
  commerce: "Sales & Channels",
  workspace: "Workspace",
};

export const SIDEBAR_NAVIGATION: readonly NavItem[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    href: "/dashboard",
    icon: "layout-dashboard",
    section: "overview",
    description: "Business KPIs, inventory valuation, and pending operational actions.",
  },
  {
    id: "reports",
    label: "Analytics",
    href: "/reports",
    icon: "bar-chart-3",
    section: "overview",
    description: "Inventory breakdowns, sales trends, and scanning performance.",
  },
  {
    id: "scanning",
    label: "Scanning",
    href: "/scanning",
    icon: "scan-line",
    section: "intake",
    description: "AI card scanning, mobile QR pairing, batch uploads, and review.",
  },
  {
    id: "sift",
    label: "Scan & Sift",
    href: "/sift",
    icon: "filter",
    section: "intake",
    description: "Automated rule-based card sorting, templates, and overrides.",
  },
  {
    id: "inventory",
    label: "Inventory",
    href: "/inventory",
    icon: "boxes",
    section: "inventory",
    description: "Centralized card catalog, SKU management, and CSV workflows.",
  },
  {
    id: "locations",
    label: "Locations",
    href: "/locations",
    icon: "map-pin",
    section: "inventory",
    description: "Hierarchical warehouse, shelf, box, row, and binder tracking.",
  },
  {
    id: "listings",
    label: "Listings",
    href: "/listings",
    icon: "tag",
    section: "commerce",
    description: "Multichannel listing composer, publishing, and channel CSV exports.",
  },
  {
    id: "orders",
    label: "Orders",
    href: "/orders",
    icon: "shopping-cart",
    section: "commerce",
    description: "Centralized marketplace orders, stock allocation, and fulfillment.",
  },
  {
    id: "pick-lists",
    label: "Pick Lists",
    href: "/pick-lists",
    icon: "clipboard-list",
    section: "commerce",
    description: "Location-grouped individual and batch picking sheets.",
  },
  {
    id: "repricing",
    label: "Repricing",
    href: "/repricing",
    icon: "trending-up",
    section: "commerce",
    description: "Market price monitoring, pricing rules, approvals, and guardrails.",
  },
  {
    id: "marketplaces",
    label: "Marketplaces",
    href: "/marketplaces",
    icon: "store",
    section: "commerce",
    description: "Connected sales channels including eBay, TCGplayer, Shopify, and Whatnot.",
  },
  {
    id: "settings",
    label: "Settings",
    href: "/settings",
    icon: "settings",
    section: "workspace",
    description: "Business workspace profile, team roles, currency, and integrations.",
  },
] as const;
