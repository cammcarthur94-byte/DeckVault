import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildScanIssueRows,
  type RawScanIssueItem,
  type RawScanIssueSession,
} from "@/lib/scanning/issues";
import { ScanIssuesWorkspace } from "@/components/scanning/scan-issues-workspace";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Scan Issues" };

async function ScanIssuesContent() {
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
          to review scanned cards with issues.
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
          Configure Supabase to load scanned cards with issues.
        </AlertDescription>
      </Alert>
    );
  }

  const businessId = tenant.activeBusiness.id;
  const [itemsRes, sessionsRes] = await Promise.all([
    supabase
      .from("scan_items")
      .select(
        "id, session_id, status, review_reason, error_message, diagnostic_reason, confidence_score, created_at, vision_raw, matched_card:card_catalog(card_name, set_name, rarity, card_number)"
      )
      .eq("business_id", businessId)
      .in("status", ["needs_review", "failed"])
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase
      .from("scan_sessions")
      .select("id, name")
      .eq("business_id", businessId),
  ]);

  if (itemsRes.error) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Could not load scan issues</AlertTitle>
        <AlertDescription className="text-xs">
          {itemsRes.error.message}
        </AlertDescription>
      </Alert>
    );
  }

  const rows = buildScanIssueRows(
    (itemsRes.data as RawScanIssueItem[] | null) ?? [],
    (sessionsRes.data as RawScanIssueSession[] | null) ?? []
  );

  return (
    <ScanIssuesWorkspace
      rows={rows}
      businessName={tenant.activeBusiness.name}
    />
  );
}

export default function ScanIssuesPage() {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={3} />}>
      <ScanIssuesContent />
    </Suspense>
  );
}
