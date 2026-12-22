import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { RepricingRuleRecord } from "@/lib/repricing/engine";
import { RepricingWorkspace } from "@/components/repricing/repricing-workspace";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Repricing" };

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

  if (supabase) {
    const [{ data: ruleData }, { data: connectionData }] = await Promise.all([
      supabase
        .from("repricing_rules")
        .select("*")
        .eq("business_id", tenant.activeBusiness.id)
        .order("created_at", { ascending: true }),
      supabase
        .from("marketplace_connections")
        .select("id, provider, account_identifier, shop_domain, region, status")
        .eq("business_id", tenant.activeBusiness.id)
        .order("provider", { ascending: true }),
    ]);
    rules = (ruleData as RepricingRuleRecord[] | null) ?? [];
    connections = (connectionData ?? []).map((c) => ({
      id: c.id as string,
      provider: String(c.provider ?? "").toLowerCase(),
      label:
        (c.account_identifier as string | null) ||
        (c.shop_domain as string | null) ||
        (c.region as string | null) ||
        String(c.provider ?? "Account"),
      status: String(c.status ?? "disconnected"),
    }));
  }

  return (
    <RepricingWorkspace
      initialRules={rules}
      businessName={tenant.activeBusiness.name}
      connections={connections}
    />
  );
}

export default function RepricingPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-muted-foreground">
          Loading repricing dashboard...
        </div>
      }
    >
      <RepricingContent />
    </Suspense>
  );
}
