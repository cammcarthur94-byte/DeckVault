export type HelpCategory =
  | "Getting Started"
  | "Scanning"
  | "Inventory"
  | "Selling"
  | "Workspace"
  | "Troubleshooting";

export interface HelpLink {
  label: string;
  href: string;
  external?: boolean;
}

export interface HelpTopic {
  id: string;
  title: string;
  category: HelpCategory;
  summary: string;
  keywords: string[];
  steps: string[];
  links?: HelpLink[];
}

export const HELP_CATEGORIES: readonly HelpCategory[] = [
  "Getting Started",
  "Scanning",
  "Inventory",
  "Selling",
  "Workspace",
  "Troubleshooting",
] as const;

export interface HelpDocumentation {
  id: string;
  title: string;
  description: string;
  href: string;
}

export const HELP_DOCUMENTATION: readonly HelpDocumentation[] = [
  {
    id: "inventory-import",
    title: "Universal Inventory CSV Importer",
    description:
      "Supported platform formats, column mapping, card matching, duplicate prevention, location mapping, background processing, and import rollback.",
    href: "/docs/UNIVERSAL_INVENTORY_IMPORT.md",
  },
  {
    id: "ui-modernization",
    title: "UI/UX Modernization & Mobile QR Setup",
    description:
      "Mobile scanning HTTPS setup, Supabase redirect URLs, workspace layout, scanning workflow, inventory tools, and dashboard analytics.",
    href: "/docs/UI_MODERNIZATION_AND_MOBILE_QR.md",
  },
] as const;

export const HELP_TOPICS: readonly HelpTopic[] = [
  {
    id: "quick-start",
    title: "Quick start: core business workflow",
    category: "Getting Started",
    summary:
      "DeckLedger follows the flow of a trading-card business: scan or import cards, organize inventory, list on marketplaces, fulfill orders, and monitor results.",
    keywords: [
      "start",
      "workflow",
      "overview",
      "onboarding",
      "scan",
      "inventory",
      "sell",
      "orders",
      "dashboard",
    ],
    steps: [
      "Open Settings to confirm your business name, base currency, SKU format, time zone, and inventory defaults.",
      "Add storage Locations (building, shelf, box, binder) before assigning stock.",
      "Scan cards from Scanning, or import an existing catalog from Inventory with Import Inventory.",
      "Resolve low-confidence scans and cleanup issues before publishing so listings use accurate card data.",
      "Create Listings from Inventory, connect sales channels in Marketplaces, and process paid orders in Orders and Pick Lists.",
    ],
    links: [
      { label: "Open Dashboard", href: "/dashboard" },
      { label: "Open Settings", href: "/settings" },
      { label: "Start Scanning", href: "/scanning" },
    ],
  },
  {
    id: "scan-cards",
    title: "Scan cards and run a scan session",
    category: "Scanning",
    summary:
      "Start a scan session, upload card photos from your desktop, or pair a phone with the mobile QR workflow.",
    keywords: [
      "scanning",
      "camera",
      "upload",
      "session",
      "qr",
      "mobile",
      "phone",
      "batch",
      "images",
    ],
    steps: [
      "Open Scanning and create a scan session (or open an existing one from Scan History).",
      "Drag and drop card images or folders into Desktop Upload, or use the Mobile QR panel to connect a phone.",
      "Watch Session Progress for total scans, processed items, items awaiting review, failed scans, and connected devices.",
      "Review results in the Scan Results table; items are marked matched, added to inventory, needs review, or failed.",
      "Add matched cards to Inventory, and review or correct anything that needs attention.",
    ],
    links: [
      { label: "Open Scanning", href: "/scanning" },
      { label: "View Scan History", href: "/scan-history" },
      {
        label: "Mobile QR setup documentation",
        href: "/docs/UI_MODERNIZATION_AND_MOBILE_QR.md",
      },
    ],
  },
  {
    id: "scan-history",
    title: "Review, filter, and resume past scan sessions",
    category: "Scanning",
    summary:
      "Scan History lists recorded sessions with scan counts, recognition results, and links to review or resume each session.",
    keywords: [
      "history",
      "sessions",
      "resume",
      "review",
      "recognition",
      "filter",
      "search",
      "past scans",
    ],
    steps: [
      "Open Scan History to see every scan session in the current workspace, newest first.",
      "Search by session name or card name, filter by session status or result type, and sort by date, size, or items needing review.",
      "Expand a session to inspect up to 60 recent scan items with recognition status, confidence, and recorded market value.",
      "Use Review to open sessions with unresolved items, or Resume to continue the session in the Scanning workspace.",
    ],
    links: [
      { label: "Open Scan History", href: "/scan-history" },
      { label: "Open Scanning", href: "/scanning" },
    ],
  },
  {
    id: "sifting-rules",
    title: "Automate sorting decisions with Sifting Rules",
    category: "Scanning",
    summary:
      "Scan & Sift keeps sifting rules, reusable templates, rule sets, testing, and safeguards in one builder.",
    keywords: [
      "sift",
      "sifting",
      "rules",
      "filter",
      "keep",
      "flag",
      "templates",
      "bulk",
      "safeguards",
    ],
    steps: [
      "Open Scan & Sift to see active rules and summary metrics for cards sifted, kept, and flagged.",
      "Create a rule with conditions (for example game, set, rarity, condition, price, or confidence) and actions (keep or flag).",
      "Use the rule simulator to test conditions against sample cards before enabling a rule.",
      "Enable, reorder, edit, or disable rules; reuse the built-in templates to start faster.",
      "Keep the digital-uncertainty safeguard enabled so low-confidence cards are not silently filtered out.",
    ],
    links: [
      { label: "Open Scan & Sift", href: "/sift" },
      { label: "Open Scanning", href: "/scanning" },
    ],
  },
  {
    id: "inventory-import",
    title: "Import inventory from CSV",
    category: "Inventory",
    summary:
      "Import Inventory supports TCGplayer, ManaBox, BinderPOS, generic CSV headers, and manual mapping for other formats.",
    keywords: [
      "csv",
      "import",
      "tcgplayer",
      "manabox",
      "binderpos",
      "sortswift",
      "tcg automate",
      "mapping",
      "preview",
      "rollback",
    ],
    steps: [
      "Open Inventory and choose Import Inventory.",
      "Select a CSV file. Confirm the detected platform or choose one manually and review the column mapping.",
      "Review the preview: matched, needs review, unmatched, invalid, and potential duplicate rows. Correct fields or pick catalog candidates before confirming.",
      "Map imported location values to existing locations, create missing locations, or leave rows unassigned.",
      "Choose a duplicate strategy (skip, merge compatible records, or add as new) and confirm the import.",
      "Open History in the import dialog to inspect results, retry failed rows, correct unresolved rows, or roll back safe rows.",
    ],
    links: [
      { label: "Open Inventory", href: "/inventory" },
      {
        label: "Universal Inventory CSV Importer guide",
        href: "/docs/UNIVERSAL_INVENTORY_IMPORT.md",
      },
    ],
  },
  {
    id: "inventory-cleanup",
    title: "Resolve inventory cleanup issues",
    category: "Inventory",
    summary:
      "Inventory Cleanup groups unresolved inventory issues into categories and links directly to affected records.",
    keywords: [
      "cleanup",
      "duplicates",
      "missing details",
      "location",
      "cost",
      "conflict",
      "unresolved",
      "health",
      "merge",
    ],
    steps: [
      "Open Inventory Cleanup to see unique affected items across duplicates, missing details, unassigned locations, marketplace conflicts, and missing costs.",
      "Select a category to see the affected items and the reasons each item needs attention.",
      "Use the direct link on an item to open it in Inventory, or open Find Duplicates for merge review.",
      "For marketplace conflicts, review the consolidated issue and run the available repair action, then refresh the report.",
      "Nothing in cleanup changes automatically; each merge, edit, or fix is an explicit action.",
    ],
    links: [
      { label: "Open Inventory Cleanup", href: "/inventory/cleanup" },
      { label: "Find Duplicates", href: "/inventory/duplicates" },
      { label: "Open Inventory", href: "/inventory" },
    ],
  },
  {
    id: "inventory-bulk",
    title: "Search, edit, and bulk-manage inventory",
    category: "Inventory",
    summary:
      "Inventory combines filtering, saved views, inline quick edits, movement history, and bulk operations in one workspace.",
    keywords: [
      "inventory",
      "bulk",
      "edit",
      "move",
      "export",
      "saved views",
      "sku",
      "location",
      "adjust",
    ],
    steps: [
      "Use search, game, status, and location filters, then save frequently used combinations as views for this browser and workspace.",
      "Use inline quick edit to change quantity, listing price, or location; use the item dialog for full details and movement history.",
      "Select multiple items for Bulk Operations such as moving to another location or exporting selected rows.",
      "Use Locations to keep the storage hierarchy organized; items link to their location path.",
    ],
    links: [
      { label: "Open Inventory", href: "/inventory" },
      { label: "Open Locations", href: "/locations" },
    ],
  },
  {
    id: "listings-templates",
    title: "Create listings, use templates, and run bulk listing actions",
    category: "Selling",
    summary:
      "Listings keeps listing creation, listing templates, bulk operations, marketplace publishing, and CSV exports together.",
    keywords: [
      "listings",
      "templates",
      "publish",
      "bulk",
      "marketplace",
      "ebay",
      "shopify",
      "csv",
      "errors",
    ],
    steps: [
      "Open Listings to see all marketplace listings and any sync or publishing errors.",
      "Use Create / Listing Studio to build listings from inventory; save reusable Listing Templates for repeated descriptions and settings.",
      "Select multiple listings for bulk publishing, delisting, repricing, or export operations.",
      "Filter to listings with errors, open the specific issue reason, and resolve missing data or marketplace diagnostics before retrying.",
      "Use New Listing in the quick-create menu from any page to jump straight into creation.",
    ],
    links: [
      { label: "Open Listings", href: "/listings" },
      { label: "Create Listings", href: "/listings/create" },
      { label: "Listing Studio", href: "/listings/studio" },
    ],
  },
  {
    id: "orders-pick-lists",
    title: "Process orders and pick batches",
    category: "Selling",
    summary:
      "Order Management combines marketplace orders, pick batches, and the picking workflow in one workspace.",
    keywords: [
      "orders",
      "order management",
      "pick list",
      "pick batch",
      "fulfillment",
      "reserve",
      "pack",
      "cancel",
      "stock",
      "pick",
    ],
    steps: [
      "Open Order Management to review marketplace orders, payment status, fulfillment status, and picking status.",
      "Use the Ready to Pick tab to select eligible orders and create a pick batch. Active batches block duplicate assignments.",
      "Print the pick list, then click Start Picking as a separate action, enter picked quantities (including partial picks and shortages), then mark picked and packed. Printing never starts picking.",
      "Picking status is internal and does not change marketplace payment or fulfillment status. Use Update local order status for DeckLedger only. Use Marketplace fulfillment & tracking to save carrier/tracking and confirm fulfillment with eBay or Shopify; other marketplaces save local fulfillment only.",
    ],
    links: [
      { label: "Open Order Management", href: "/orders" },
      { label: "Open Ready to Pick", href: "/orders?tab=ready" },
    ],
  },
  {
    id: "repricing",
    title: "Set Pricing Rules and Review Repricing",
    category: "Selling",
    summary:
      "Price Rules shows each connected marketplace with estimated fees, cost basis, and profit margin at the Estimated Market price. Set a price floor and a pricing strategy per marketplace, then review repricing proposals in the Repricing section.",
    keywords: [
      "price rules",
      "repricing",
      "pricing",
      "intelligence",
      "market price",
      "estimated fees",
      "cost basis",
      "price floor",
      "rules",
      "guardrails",
      "margin",
      "price",
    ],
    steps: [
      "Open Price Rules to see each connected marketplace with its estimated fees, cost basis, and profit margin at the Estimated Market price.",
      "Set or edit a pricing rule for a marketplace. Choose a strategy (% margin, % above or below market, $ above or below market, and more) and a price floor.",
      "Run a repricing pass and review the Repricing section. Apply price changes deliberately and review any guardrail warnings before confirming.",
    ],
    links: [{ label: "Open Price Rules", href: "/repricing" }],
  },
  {
    id: "marketplaces-diagnostics",
    title: "Connect marketplaces and use diagnostics",
    category: "Selling",
    summary:
      "Marketplaces manages connected sales channels and keeps diagnostics and sync health in the same workspace.",
    keywords: [
      "marketplaces",
      "diagnostics",
      "connection",
      "sync",
      "error",
      "ebay",
      "shopify",
      "whatnot",
      "wix",
      "woocommerce",
      "square",
    ],
    steps: [
      "Open Marketplaces to connect or review sales channels for this business workspace.",
      "Open Marketplace Diagnostics to see connection status, policy issues, listing sync failures, and repair actions.",
      "Run the available repair action for a consolidated issue, then refresh the diagnostics and cleanup report.",
      "Check Listings for individual listings reporting a sync error and fix missing required fields.",
    ],
    links: [
      { label: "Open Marketplaces", href: "/marketplaces" },
      { label: "Open Listings", href: "/listings" },
    ],
  },
  {
    id: "workspace-team-billing",
    title: "Manage workspace, team, and billing in Settings",
    category: "Workspace",
    summary:
      "Settings holds personal preferences, Team Management, business settings, notifications, and Billing & Subscription for the active business.",
    keywords: [
      "settings",
      "team",
      "members",
      "roles",
      "billing",
      "subscription",
      "workspace",
      "business",
      "preferences",
    ],
    steps: [
      "Open Settings to manage account details, scanning/inventory preferences, and notifications.",
      "Use Team Management to review workspace members and their roles. Owners and admins can manage business settings; staff can work with inventory and selling tools; viewers have read-only access.",
      "Use Business Settings for name, currency, SKU format, and time zone (owners and admins).",
      "Use Billing & Subscription to review your plan and usage for the workspace.",
      "Switch workspaces from the business switcher at the top of the sidebar; navigation counts and pages follow the active workspace.",
    ],
    links: [{ label: "Open Settings", href: "/settings" }],
  },
  {
    id: "activity-log",
    title: "Trace recorded changes in Activity Log",
    category: "Workspace",
    summary:
      "Activity Log turns real recorded inventory movements, item creation, scan sessions, listings, orders, and conflicts into a searchable timeline.",
    keywords: [
      "activity",
      "log",
      "history",
      "audit",
      "events",
      "movements",
      "orders",
      "filter",
      "pagination",
    ],
    steps: [
      "Open Activity Log to view events from the active workspace, newest first.",
      "Filter by category (Inventory, Scanning, Marketplace, Orders, Issues) or search event titles and details.",
      "Sort oldest or newest and move through pages of events.",
      "Use Open on an event to jump to the related inventory item, scan session, listing, order, or cleanup report.",
    ],
    links: [
      { label: "Open Activity Log", href: "/activity-log" },
      { label: "Open Inventory", href: "/inventory" },
    ],
  },
  {
    id: "troubleshoot-mobile-qr",
    title: "Troubleshooting: Mobile QR shows Configuration Required",
    category: "Troubleshooting",
    summary:
      "Mobile browsers require a public HTTPS origin with camera access. Localhost or plain HTTP cannot be used for phone scanning.",
    keywords: [
      "qr",
      "mobile",
      "configuration required",
      "https",
      "localhost",
      "camera",
      "phone",
      "tunnel",
      "expired",
      "redirect",
    ],
    steps: [
      "Use an HTTPS development tunnel or deployment preview (for example https://your-tunnel.example), or your production HTTPS domain.",
      "Set NEXT_PUBLIC_MOBILE_APP_URL to that public HTTPS origin for testing, or set NEXT_PUBLIC_APP_URL to your production HTTPS origin.",
      "Add https://your-origin/auth/callback to Supabase Authentication → URL Configuration → Redirect URLs.",
      "Rebuild and restart the app because NEXT_PUBLIC_* values are embedded at build time.",
      "Create a scanning session on desktop and scan the QR code from the phone. If the session expired, start a new session and scan again.",
    ],
    links: [
      { label: "Open Scanning", href: "/scanning" },
      {
        label: "Mobile QR documentation",
        href: "/docs/UI_MODERNIZATION_AND_MOBILE_QR.md",
      },
    ],
  },
  {
    id: "troubleshoot-marketplace-sync",
    title: "Troubleshooting: marketplace sync failures and conflicts",
    category: "Troubleshooting",
    summary:
      "Most marketplace sync errors come from missing listing fields, marketplace policy requirements, or stock conflicts between connected channels.",
    keywords: [
      "sync",
      "error",
      "failed",
      "conflict",
      "marketplace",
      "policy",
      "listing",
      "diagnostics",
      "repair",
    ],
    steps: [
      "Open Marketplaces → Diagnostics to see consolidated issues and available repair actions.",
      "Open Listings and inspect the error reason on the affected listing; fill missing card details, price, or quantity, then retry.",
      "Open Inventory Cleanup for marketplace conflicts and oversell risks; resolve duplicate listings or stock mismatches.",
      "If a connection itself is disconnected or rejected, reconnect it from Marketplaces and check account permissions and policies.",
      "After repairs, refresh Marketplaces, Inventory Cleanup, and Listings to confirm the badge counts drop to zero.",
    ],
    links: [
      { label: "Open Marketplaces", href: "/marketplaces" },
      { label: "Open Inventory Cleanup", href: "/inventory/cleanup" },
      { label: "Open Listings", href: "/listings" },
    ],
  },
  {
    id: "troubleshoot-scans",
    title: "Troubleshooting: scans need review or failed",
    category: "Troubleshooting",
    summary:
      "Low-confidence recognition, provider outages, or ambiguous printings cause scans to stay in Needs Review or fail.",
    keywords: [
      "scan",
      "needs review",
      "failed",
      "confidence",
      "recognition",
      "matched",
      "catalog",
      "retry",
      "blurry",
    ],
    steps: [
      "Open Scanning (or Scan History and choose Review) to see scans awaiting review or marked failed.",
      "Use clearer, well-lit images with the full card visible to improve recognition confidence.",
      "Pick the correct catalog candidate or enter details manually for items needing review, then add them to inventory.",
      "For failed scans, check Session Progress and retry the upload; transient provider failures can succeed on retry.",
      "Open Scan History to review past sessions and confirm the session's recognition rate after corrections.",
    ],
    links: [
      { label: "Open Scanning", href: "/scanning" },
      { label: "Review Scan History", href: "/scan-history" },
    ],
  },
  {
    id: "troubleshoot-import",
    title: "Troubleshooting: CSV import rows need review or are unmatched",
    category: "Troubleshooting",
    summary:
      "Imported rows are never silently guessed. Ambiguous printings, missing identifiers, conflicting fields, or provider failures go to needs review or unmatched.",
    keywords: [
      "csv",
      "import",
      "unmatched",
      "needs review",
      "invalid",
      "mapping",
      "rollback",
      "failed",
      "duplicate",
      "skip",
    ],
    steps: [
      "Confirm the selected platform and column mapping; use manual mapping for unverified formats such as SortSwift or TCG Automate.",
      "In the preview, correct condition, language, finish, set, collector number, or location for rows needing review, then choose a catalog candidate.",
      "After import, open Import History → Details and use Correct on a single row to fix and re-match it without re-importing the file.",
      "If too few rows matched, use Download unresolved rows to correct the CSV and import again. Repeated files are protected by deterministic fingerprints.",
      "Use rollback in History only for rows with no later movements, listings, orders, repricing, or pick-list references; blocked rows stay applied and are reported.",
    ],
    links: [
      { label: "Open Inventory", href: "/inventory" },
      {
        label: "Universal Inventory CSV Importer guide",
        href: "/docs/UNIVERSAL_INVENTORY_IMPORT.md",
      },
    ],
  },
] as const;
