import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { MARKETPLACE_REGISTRY } from "@/lib/marketplaces/registry";
import { getEbayConfig } from "@/lib/marketplaces/ebay";
import { getShopifyConfig } from "@/lib/marketplaces/shopify";
import { getSquareConfig } from "@/lib/marketplaces/square";
import { getWixConfig } from "@/lib/marketplaces/wix";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import { MarketplacesWorkspace } from "@/components/marketplaces/marketplaces-workspace";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Marketplaces" };

async function MarketplacesContent() {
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
          to manage marketplaces.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data } = supabase
    ? await supabase
        .from("marketplace_connections")
        .select("*")
        .eq("business_id", tenant.activeBusiness.id)
        .order("provider", { ascending: true })
    : { data: [] };

  const ebay = getEbayConfig();
  const shopify = getShopifyConfig();
  const square = getSquareConfig();
  const wix = getWixConfig();

  return (
    <MarketplacesWorkspace
      initialConnections={(data as MarketplaceConnectionRecord[] | null) ?? []}
      registry={MARKETPLACE_REGISTRY}
      ebayOAuthReady={ebay.isConfigured}
      ebayEnvironment={ebay.environment}
      shopifyOAuthReady={shopify.isConfigured}
      shopifyWebhookUrl={shopify.webhookUrl}
      shopifyRedirectUri={shopify.redirectUri}
      shopifyPrivacyPolicyUrl={shopify.privacyPolicyUrl}
      shopifyTermsOfServiceUrl={shopify.termsOfServiceUrl}
      squareOAuthReady={square.isConfigured && square.redirectUriValid}
      squareEnvironment={square.environment}
      squareRedirectUri={square.redirectUri}
      wixOAuthReady={wix.isConfigured}
      wixRedirectUri={wix.redirectUri}
      businessName={tenant.activeBusiness.name}
    />
  );
}

export default function MarketplacesPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-muted-foreground">
          Loading marketplaces...
        </div>
      }
    >
      <MarketplacesContent />
    </Suspense>
  );
}
