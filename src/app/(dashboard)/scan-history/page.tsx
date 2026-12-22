import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildScanHistorySessions,
  type RawScanItemRow,
  type RawScanSessionRow,
} from "@/lib/scanning/history";
import { ScanHistoryWorkspace } from "@/components/scanning/scan-history-workspace";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Scan History" };

async function ScanHistoryContent() {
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
          to review scan history.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  const businessId = tenant.activeBusiness.id;
  const [sessionsRes, itemsRes] = supabase
    ? await Promise.all([
        supabase
          .from("scan_sessions")
          .select(
            "id, name, status, total_items, processed_items, needs_review_items, created_at, updated_at"
          )
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(200),
        supabase
          .from("scan_items")
          .select(
            "id, session_id, status, confidence_score, market_price_snapshot, created_at, matched_card:card_catalog(card_name, set_name, rarity)"
          )
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(4000),
      ])
    : [{ data: [] }, { data: [] }];

  const sessions = buildScanHistorySessions(
    (sessionsRes.data as RawScanSessionRow[] | null) ?? [],
    (itemsRes.data as RawScanItemRow[] | null) ?? []
  );

  return (
    <ScanHistoryWorkspace
      sessions={sessions}
      businessName={tenant.activeBusiness.name}
    />
  );
}

export default function ScanHistoryPage() {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={4} />}>
      <ScanHistoryContent />
    </Suspense>
  );
}
