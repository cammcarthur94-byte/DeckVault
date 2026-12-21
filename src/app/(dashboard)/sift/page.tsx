import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { detectRuleConflicts } from "@/lib/sift/engine";
import type { SiftRuleRecord } from "@/lib/sift/types";
import { SiftWorkspace } from "@/components/sift/sift-workspace";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Scan & Sift" };

async function SiftContent() {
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
          to configure Scan &amp; Sift rules.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  const [{ data: rulesData }, { data: sessionsData }] = supabase
    ? await Promise.all([
        supabase
          .from("sift_rules")
          .select("*")
          .eq("business_id", tenant.activeBusiness.id)
          .order("priority", { ascending: true })
          .order("created_at", { ascending: true }),
        supabase
          .from("scan_sessions")
          .select("id, name, total_items")
          .eq("business_id", tenant.activeBusiness.id)
          .order("created_at", { ascending: false })
          .limit(30),
      ])
    : [{ data: [] }, { data: [] }];

  const rules = (rulesData as SiftRuleRecord[] | null) ?? [];
  const conflicts = detectRuleConflicts(rules);

  return (
    <SiftWorkspace
      initialRules={rules}
      initialConflicts={conflicts}
      sessions={sessionsData ?? []}
      businessName={tenant.activeBusiness.name}
    />
  );
}

export default function SiftPage() {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={4} />}>
      <SiftContent />
    </Suspense>
  );
}
