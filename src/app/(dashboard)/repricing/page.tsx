import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { RepricingRuleRecord } from "@/lib/repricing/engine";
import {
  buildMarketplacePricingSummaries,
  type MarketplacePricingInventoryItem,
  type MarketplacePricingSummary,
} from "@/lib/repricing/marketplace-pricing";
import { MARKETPLACE_REGISTRY } from "@/lib/marketplaces/registry";
import { extractConnectionFeeOverride } from "@/lib/marketplaces/fee-schedules";
import { RepricingWorkspace } from "@/components/repricing/repricing-workspace";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";

export const metadata = { title: "Price Rules" };

interface RepricingConnectionOption {
  id: string;
  provider: string;
  label: string;
  status: string;
}

async function RepricingContent() {
  const tenant = await getTenantContext();
  if (tenant.status !== "ready" || !tenant.activeBusiness) {
    return (
      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Business Workspace Required</AlertTitle>
        <AlertDescription className="text-xs">
          Sign in and select a business workspace on the{" "}
          <Link href="/dashboard" className="underline font-medium">
            Dashboard
          </Link>{" "}
          to configure market pricing and repricing rules.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  let rules: RepricingRuleRecord[] = [];
  let connections: RepricingConnectionOption[] = [];
  let marketplacePricing: MarketplacePricingSummary[] = [];

  if (supabase) {
    const [{ data: ruleData }, { data: connectionData }, { data: inventoryData }] = await Promise.all([
      supabase
        .from("repricing_rules")
        .select("*")
        .eq("business_id", tenant.activeBusiness.id)
        .order("created_at", { ascending: true }),
      supabase
        .from("marketplace_connections")
        .select("id, provider, account_identifier, shop_domain, region, currency, status, settings")
        .eq("business_id", tenant.activeBusiness.id)
        .order("provider", { ascending: true }),
      supabase
        .from("inventory_items")
        .select("quantity, acquisition_cost, market_price, estimated_market_value")
        .eq("business_id", tenant.activeBusiness.id)
        .is("archived_at", null)
        .limit(2000),
    ]);
    rules = (ruleData as RepricingRuleRecord[] | null) ?? [];
    const rawConnections = connectionData ?? [];
    const connectionLabel = (c: (typeof rawConnections)[number]) =>
      (c.account_identifier as string | null) ||
      (c.shop_domain as string | null) ||
      (c.region as string | null) ||
      String(c.provider ?? "Account");
    connections = rawConnections.map((c) => ({
      id: c.id as string,
      provider: String(c.provider ?? "").toLowerCase(),
      label: connectionLabel(c),
      status: String(c.status ?? "disconnected"),
    }));
    marketplacePricing = buildMarketplacePricingSummaries(
      rawConnections.map((c) => {
        const provider = String(c.provider ?? "").toLowerCase();
        const registryEntry = MARKETPLACE_REGISTRY.find((m) => m.provider === provider);
        return {
          id: c.id as string,
          provider,
          providerName: registryEntry?.name ?? provider,
          label: connectionLabel(c),
          status: String(c.status ?? "disconnected"),
          region: (c.region as string | null) ?? null,
          currency: (c.currency as string | null) ?? null,
          connectionFeeOverride: extractConnectionFeeOverride(c.settings),
        };
      }),
      (inventoryData as MarketplacePricingInventoryItem[] | null) ?? [],
      rules
    );
  }

  return (
    <RepricingWorkspace
      initialRules={rules}
      businessName={tenant.activeBusiness.name}
      connections={connections}
      marketplacePricing={marketplacePricing}
    />
  );
}

export default function RepricingPage() {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={3} />}>
      <RepricingContent />
    </Suspense>
  );
}
