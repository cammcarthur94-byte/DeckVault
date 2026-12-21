import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { RepricingRuleRecord } from "@/lib/repricing/engine";
import { RepricingWorkspace } from "@/components/repricing/repricing-workspace";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Repricing" };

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
  const { data } = supabase
    ? await supabase
        .from("repricing_rules")
        .select("*")
        .eq("business_id", tenant.activeBusiness.id)
        .order("created_at", { ascending: true })
    : { data: [] };

  return (
    <RepricingWorkspace
      initialRules={(data as RepricingRuleRecord[] | null) ?? []}
      businessName={tenant.activeBusiness.name}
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
