import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  NAV_BADGE_KEYS,
  type NavBadgeKey,
} from "@/lib/config/navigation";
import { loadNavigationBadgeData } from "@/lib/navigation/load-badges";
import { buildScanIssueRows } from "@/lib/scanning/issues";
import {
  ActionCenterWorkspace,
  type ActionCenterCategory,
  type ActionCenterCleanupCategory,
} from "@/components/action-center/action-center-workspace";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Action Center" };

function parseCategory(value: string | undefined): NavBadgeKey | null {
  return NAV_BADGE_KEYS.includes(value as NavBadgeKey)
    ? (value as NavBadgeKey)
    : null;
}

async function ActionCenterContent({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const [tenant, params] = await Promise.all([
    getTenantContext(),
    searchParams,
  ]);

  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return (
      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Business Workspace Required</AlertTitle>
        <AlertDescription className="text-xs">
          Sign in and select a business workspace on the{" "}
          <Link href="/dashboard" className="font-medium underline">
            Dashboard
          </Link>{" "}
          to review open issues.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return (
      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Workspace Connection Required</AlertTitle>
        <AlertDescription className="text-xs">
          Configure Supabase to load open issues in the Action Center.
        </AlertDescription>
      </Alert>
    );
  }

  const data = await loadNavigationBadgeData(
    supabase,
    tenant.activeBusiness.id
  );
  const { badges } = data;

  const categories: ActionCenterCategory[] = [
    {
      key: "scans",
      label: "Scanning",
      description: "Scanned cards that need review or that failed to save.",
      count: badges.scans,
      href: "/scanning/issues",
      openLabel: "Open Scan Issues",
    },
    {
      key: "marketplaces",
      label: "Marketplace conflicts",
      description: "Inventory items with open listing errors, sync failures, or stock conflicts.",
      count: badges.marketplaces,
      href: "/inventory/cleanup?category=marketplace_conflicts",
      openLabel: "Open Conflicts",
    },
    {
      key: "listings",
      label: "Listings with errors",
      description: "Active listings that have an error or failed sync.",
      count: badges.listings,
      href: "/listings?status=error",
      openLabel: "Open Listings",
    },
    {
      key: "cleanup",
      label: "Inventory cleanup",
      description: "Inventory items with duplicates, missing details, or missing costs.",
      count: badges.cleanup,
      href: "/inventory/cleanup",
      openLabel: "Open Cleanup",
    },
    {
      key: "orders",
      label: "Order Management",
      description: "Open orders waiting to be picked, packed, or fulfilled.",
      count: badges.orders,
      href: "/orders",
      openLabel: "Open Orders",
    },
  ];

  const cleanupCategories: ActionCenterCleanupCategory[] = (
    data.cleanup?.categories ?? []
  )
    .filter((category) => category.count > 0)
    .map((category) => ({
      id: category.id,
      label: category.label,
      description: category.description,
      count: category.count,
      unit: category.unit,
      href: `/inventory/cleanup?category=${encodeURIComponent(category.id)}`,
    }));

  return (
    <div className="space-y-4">
      {!data.complete && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Some counts could not load</AlertTitle>
          <AlertDescription className="text-xs">
            Reload the page to get the full list. Your cleared badge counts are
            kept while a count source is unavailable.
          </AlertDescription>
        </Alert>
      )}
      <ActionCenterWorkspace
        businessId={tenant.activeBusiness.id}
        categories={categories}
        scanRows={buildScanIssueRows(data.scanItems, data.scanSessions)}
        cleanupCategories={cleanupCategories}
        listingErrors={data.listingErrors}
        selectedCategory={parseCategory(params?.category)}
        dataComplete={data.complete}
      />
    </div>
  );
}

export default function ActionCenterPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={3} />}>
      <ActionCenterContent searchParams={searchParams} />
    </Suspense>
  );
}
