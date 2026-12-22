export type NavSection =
  | "overview"
  | "scan"
  | "inventory"
  | "selling"
  | "workspace";

export type NavBadgeKey =
  | "scans"
  | "listings"
  | "cleanup"
  | "orders"
  | "marketplaces";

export interface NavItem {
  id: string;
  label: string;
  href: string;
  icon:
    | "layout-dashboard"
    | "bar-chart-3"
    | "scan-line"
    | "filter"
    | "history"
    | "boxes"
    | "map-pin"
    | "wrench"
    | "tag"
    | "shopping-cart"
    | "clipboard-list"
    | "trending-up"
    | "store"
    | "activity"
    | "settings"
    | "circle-help";
  section: NavSection;
  description: string;
  /** Optional contextual badge key fed by real unresolved counts. */
  badgeKey?: NavBadgeKey;
  badgeTitle?: string;
}

export const NAV_SECTION_ORDER: readonly NavSection[] = [
  "overview",
  "scan",
  "inventory",
  "selling",
  "workspace",
] as const;

export const NAV_SECTION_LABELS: Record<NavSection, string> = {
  overview: "Overview",
  scan: "Scan & Process",
  inventory: "Inventory",
  selling: "Selling",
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
    section: "scan",
    description: "AI card scanning, mobile QR pairing, batch uploads, and review.",
    badgeKey: "scans",
    badgeTitle: "scans need review",
  },
  {
    id: "sift",
    label: "Scan & Sift",
    href: "/sift",
    icon: "filter",
    section: "scan",
    description: "Sifting rules, templates, testing, and overrides.",
  },
  {
    id: "scan-history",
    label: "Scan History",
    href: "/scan-history",
    icon: "history",
    section: "scan",
    description: "Past scan sessions, counts, recognition results, and resume links.",
  },
  {
    id: "inventory",
    label: "Inventory",
    href: "/inventory",
    icon: "boxes",
    section: "inventory",
    description: "Centralized card catalog, bulk operations, SKU management, and CSV workflows.",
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
    id: "inventory-cleanup",
    label: "Inventory Cleanup",
    href: "/inventory/cleanup",
    icon: "wrench",
    section: "inventory",
    description: "Unresolved duplicates, missing details, locations, costs, and marketplace conflicts.",
    badgeKey: "cleanup",
    badgeTitle: "inventory items need cleanup",
  },
  {
    id: "listings",
    label: "Listings",
    href: "/listings",
    icon: "tag",
    section: "selling",
    description: "Listings, bulk operations, listing templates, publishing, and CSV exports.",
    badgeKey: "listings",
    badgeTitle: "listings have errors",
  },
  {
    id: "orders",
    label: "Orders",
    href: "/orders",
    icon: "shopping-cart",
    section: "selling",
    description: "Centralized marketplace orders, stock allocation, and fulfillment.",
    badgeKey: "orders",
    badgeTitle: "open orders",
  },
  {
    id: "pick-lists",
    label: "Pick Lists",
    href: "/pick-lists",
    icon: "clipboard-list",
    section: "selling",
    description: "Location-grouped individual and batch picking sheets.",
  },
  {
    id: "repricing",
    label: "Repricing",
    href: "/repricing",
    icon: "trending-up",
    section: "selling",
    description: "Pricing intelligence, market price monitoring, rules, and guardrails.",
  },
  {
    id: "marketplaces",
    label: "Marketplaces",
    href: "/marketplaces",
    icon: "store",
    section: "selling",
    description: "Connected sales channels, diagnostics, and sync health.",
    badgeKey: "marketplaces",
    badgeTitle: "open marketplace sync conflicts",
  },
  {
    id: "activity-log",
    label: "Activity Log",
    href: "/activity-log",
    icon: "activity",
    section: "workspace",
    description: "Recorded inventory, scanning, marketplace, and order events.",
  },
  {
    id: "settings",
    label: "Settings",
    href: "/settings",
    icon: "settings",
    section: "workspace",
    description: "Account, team management, business profile, billing, and integrations.",
  },
  {
    id: "help",
    label: "Help & Support",
    href: "/help",
    icon: "circle-help",
    section: "workspace",
    description: "Documentation, guides, and troubleshooting help.",
  },
] as const;

/**
 * Returns the best matching navigation item for a pathname.
 * The longest matching href wins, so /inventory/cleanup highlights
 * "Inventory Cleanup" and not "Inventory".
 */
export function findActiveNavItem(
  pathname: string,
  items: readonly NavItem[] = SIDEBAR_NAVIGATION
): NavItem | null {
  if (!pathname) return null;
  let best: NavItem | null = null;
  for (const item of items) {
    const matches =
      pathname === item.href || pathname.startsWith(`${item.href}/`);
    if (!matches) continue;
    if (!best || item.href.length > best.href.length) {
      best = item;
    }
  }
  return best;
}

export function getNavItemsBySection(section: NavSection): NavItem[] {
  return SIDEBAR_NAVIGATION.filter((item) => item.section === section);
}

/** Extra searchable destinations that are not primary sidebar links. */
export const EXTRA_SEARCH_PAGES: readonly {
  label: string;
  href: string;
  description: string;
  keywords: string;
}[] = [
  {
    label: "Find Duplicates",
    href: "/inventory/duplicates",
    description: "Review potential duplicate inventory records and combine cards.",
    keywords: "duplicate merge combine inventory cleanup",
  },
  {
    label: "Create Listings",
    href: "/listings/create",
    description: "Start a new listing workflow from inventory.",
    keywords: "new listing publish marketplace",
  },
  {
    label: "Listing Studio",
    href: "/listings/studio",
    description: "Build listing drafts with saved templates.",
    keywords: "template description listing studio",
  },
] as const;
