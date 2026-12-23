import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildActivityLog,
  type RawActivityConflict,
  type RawActivityInventoryItem,
  type RawActivityListing,
  type RawActivityMovement,
  type RawActivityOrder,
  type RawActivityScanSession,
} from "@/lib/activity/log";
import { ActivityLogWorkspace } from "@/components/activity/activity-log-workspace";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Activity Log" };

async function ActivityLogContent() {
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
          to view recorded activity.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  const businessId = tenant.activeBusiness.id;

  const [
    movementsRes,
    itemsRes,
    sessionsRes,
    listingsRes,
    ordersRes,
    conflictsRes,
  ] = supabase
    ? await Promise.all([
        supabase
          .from("inventory_movements")
          .select(
            "id, movement_type, quantity_delta, notes, created_at, reference_type, reference_id, inventory_item:inventory_items(card_name, sku), from_location:inventory_locations!inventory_movements_from_location_id_fkey(code), to_location:inventory_locations!inventory_movements_to_location_id_fkey(code)"
          )
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(500),
        supabase
          .from("inventory_items")
          .select("id, sku, card_name, quantity, created_at")
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(300),
        supabase
          .from("scan_sessions")
          .select("id, name, total_items, status, created_at")
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(150),
        supabase
          .from("marketplace_listings")
          .select(
            "id, title, status, quantity, last_error, created_at, updated_at, connection:marketplace_connections(provider, account_identifier, shop_domain)"
          )
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(300),
        supabase
          .from("orders")
          .select(
            "id, marketplace, external_order_id, order_date, customer_reference, total_value, currency, order_status, fulfillment_status, created_at"
          )
          .eq("business_id", businessId)
          .order("order_date", { ascending: false })
          .limit(200),
        supabase
          .from("inventory_conflicts")
          .select("id, conflict_type, severity, status, details, created_at")
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(200),
      ])
    : [
        { data: [] },
        { data: [] },
        { data: [] },
        { data: [] },
        { data: [] },
        { data: [] },
      ];

  const loadErrors = [
    movementsRes.error ? `Inventory movements: ${movementsRes.error.message}` : null,
    itemsRes.error ? `Inventory items: ${itemsRes.error.message}` : null,
    sessionsRes.error ? `Scan sessions: ${sessionsRes.error.message}` : null,
    listingsRes.error ? `Listings: ${listingsRes.error.message}` : null,
    ordersRes.error ? `Orders: ${ordersRes.error.message}` : null,
    conflictsRes.error ? `Conflicts: ${conflictsRes.error.message}` : null,
  ].filter((value): value is string => Boolean(value));

  if (loadErrors.length > 0) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Could not load the full activity log</AlertTitle>
        <AlertDescription className="text-xs">
          {loadErrors.join(" ")} Reload the page to try again.
        </AlertDescription>
      </Alert>
    );
  }

  const events = buildActivityLog({
    movements: (movementsRes.data as RawActivityMovement[] | null) ?? [],
    inventoryItems: (itemsRes.data as RawActivityInventoryItem[] | null) ?? [],
    scanSessions: (sessionsRes.data as RawActivityScanSession[] | null) ?? [],
    listings: (listingsRes.data as RawActivityListing[] | null) ?? [],
    orders: (ordersRes.data as RawActivityOrder[] | null) ?? [],
    conflicts: (conflictsRes.data as RawActivityConflict[] | null) ?? [],
  });

  return (
    <ActivityLogWorkspace
      events={events}
      businessName={tenant.activeBusiness.name}
    />
  );
}

export default function ActivityLogPage() {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={4} />}>
      <ActivityLogContent />
    </Suspense>
  );
}
