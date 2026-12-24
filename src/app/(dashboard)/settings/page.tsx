import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { canManageBusinessSettings } from "@/lib/tenant/permissions";
import type { BusinessRole } from "@/types/database";
import { DEFAULT_USER_PREFERENCES } from "@/lib/settings/preferences";
import { SettingsWorkspace } from "@/components/settings/settings-workspace";
import type { ShopifyPrivacyRequestView } from "@/components/settings/privacy-requests-section";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  defaultEntitlement,
  getScanQuotaPeriod,
  getScanUsageSummary,
  type ScanUsageSummary,
} from "@/lib/entitlements";
import { isStripeCheckoutConfigured } from "@/lib/billing/stripe";

export const metadata = {
  title: "Settings",
};

const AUTH_PROVIDER_NAMES = new Set(["email", "google", "apple"]);

async function SettingsContent() {
  const tenant = await getTenantContext();

  if (
    tenant.status !== "ready" ||
    !tenant.activeBusiness ||
    !tenant.user
  ) {
    return (
      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle className="text-xs font-semibold">
          Business workspace required
        </AlertTitle>
        <AlertDescription className="text-xs">
          Sign in and select a business workspace on the{" "}
          <Link href="/dashboard" className="font-medium underline">
            Dashboard
          </Link>{" "}
          to manage settings.
        </AlertDescription>
      </Alert>
    );
  }

  const supabase = await createSupabaseServerClient();
  const businessId = tenant.activeBusiness.id;
  const now = new Date();
  const monthLabel = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(now);

  const canManageBusiness = canManageBusinessSettings(tenant.activeRole);
  const [locationsResult, usageResult, connectionsResult, authResult, membersResult, privacyRequestsResult] =
    await Promise.all([
      supabase
        ? supabase
            .from("inventory_locations")
            .select("id, code, path")
            .eq("business_id", businessId)
            .eq("is_archived", false)
            .order("path", { ascending: true })
        : Promise.resolve({ data: [] }),
      supabase
        ? getScanUsageSummary(supabase, {
            businessId,
            userId: tenant.user.id,
            now,
          })
        : Promise.resolve({
            summary: {
              businessId,
              userId: tenant.user.id,
              periodStart: getScanQuotaPeriod(now).periodStart,
              resetsAt: getScanQuotaPeriod(now).resetsAt,
              used: 0,
              userUsed: 0,
              quota: defaultEntitlement(businessId).monthlyScanQuota,
              remaining: defaultEntitlement(businessId).monthlyScanQuota,
              bonusCredits: 0,
              quotaExceeded: false,
              plan: defaultEntitlement(businessId),
            } satisfies ScanUsageSummary,
          }),
      supabase
        ? supabase
            .from("marketplace_connections")
            .select("id", { count: "exact", head: true })
            .eq("business_id", businessId)
        : Promise.resolve({ count: 0 }),
      supabase
        ? supabase.auth.getUser()
        : Promise.resolve({ data: { user: null } }),
      supabase
        ? supabase
            .from("business_members")
            .select("user_id, role, created_at")
            .eq("business_id", businessId)
            .order("created_at", { ascending: true })
        : Promise.resolve({ data: [] }),
      supabase && canManageBusiness
        ? supabase
            .from("shopify_privacy_requests")
            .select(
              "id, shop_domain, shopify_data_request_id, customer_email, order_references, order_data, status, requested_at, handled_at, notification_status, notified_at"
            )
            .eq("business_id", businessId)
            .order("requested_at", { ascending: false })
            .limit(50)
        : Promise.resolve({ data: [] }),
    ]);

  const authUser = authResult.data.user;
  const providers = new Set<string>();
  for (const identity of authUser?.identities ?? []) {
    if (identity.provider && AUTH_PROVIDER_NAMES.has(identity.provider)) {
      providers.add(identity.provider);
    }
  }
  const appProviders = authUser?.app_metadata?.providers;
  if (Array.isArray(appProviders)) {
    for (const provider of appProviders) {
      if (typeof provider === "string" && AUTH_PROVIDER_NAMES.has(provider)) {
        providers.add(provider);
      }
    }
  }
  const hasEmailIdentity = providers.has("email");

  const rawMembers = (membersResult.data ?? []) as Array<{
    user_id: string;
    role: BusinessRole;
    created_at: string;
  }>;
  const profileById = new Map<
    string,
    { full_name: string | null; email: string | null; avatar_url: string | null }
  >();
  if (rawMembers.length > 0) {
    // Profiles are self-read under RLS; use the server admin client only to
    // resolve display names for members who already belong to this workspace.
    const admin = createSupabaseAdminClient();
    const profileClient = admin ?? supabase;
    if (profileClient) {
      const { data: profiles } = await profileClient
        .from("profiles")
        .select("id, full_name, email, avatar_url")
        .in(
          "id",
          rawMembers.map((member) => member.user_id)
        );
      for (const profile of profiles ?? []) {
        profileById.set(String(profile.id), {
          full_name: (profile.full_name as string | null) ?? null,
          email: (profile.email as string | null) ?? null,
          avatar_url: (profile.avatar_url as string | null) ?? null,
        });
      }
    }
  }
  const privacyRequests = ((privacyRequestsResult.data ?? []) as Array<
    Record<string, unknown>
  >).map((row) => ({
    id: String(row.id),
    shop_domain: String(row.shop_domain ?? ""),
    shopify_data_request_id:
      typeof row.shopify_data_request_id === "string"
        ? row.shopify_data_request_id
        : null,
    customer_email:
      typeof row.customer_email === "string" ? row.customer_email : null,
    order_references: Array.isArray(row.order_references)
      ? (row.order_references as unknown[]).map(String)
      : [],
    order_data: Array.isArray(row.order_data)
      ? (row.order_data as ShopifyPrivacyRequestView["order_data"])
      : [],
    status: row.status === "handled" ? ("handled" as const) : ("pending" as const),
    requested_at: String(row.requested_at ?? ""),
    handled_at: typeof row.handled_at === "string" ? row.handled_at : null,
    notification_status:
      typeof row.notification_status === "string" ? row.notification_status : null,
    notified_at: typeof row.notified_at === "string" ? row.notified_at : null,
  }));

  const teamMembers = rawMembers.map((member) => {
    const isCurrentUser = member.user_id === tenant.user?.id;
    const profile = profileById.get(member.user_id);
    return {
      id: member.user_id,
      name:
        profile?.full_name ??
        (isCurrentUser ? tenant.user?.fullName ?? null : null),
      email:
        profile?.email ??
        (isCurrentUser ? tenant.user?.email ?? null : null),
      avatarUrl:
        profile?.avatar_url ??
        (isCurrentUser ? tenant.user?.avatarUrl ?? null : null),
      role: member.role,
      joinedAt: member.created_at,
      isCurrentUser,
    };
  });

  return (
    <SettingsWorkspace
      user={{
        fullName: tenant.user.fullName,
        email: tenant.user.email,
        avatarUrl: tenant.user.avatarUrl,
      }}
      role={tenant.activeRole}
      canManageBusiness={canManageBusiness}
      business={tenant.activeBusiness}
      preferences={tenant.user.preferences ?? DEFAULT_USER_PREFERENCES}
      locations={
        (locationsResult.data as Array<{ id: string; code: string; path: string }> | null) ??
        []
      }
      connectedProviders={Array.from(providers)}
      hasEmailIdentity={hasEmailIdentity}
      scanUsage={usageResult.summary}
      connectedMarketplaces={connectionsResult.count ?? 0}
      monthLabel={monthLabel}
      teamMembers={teamMembers}
      privacyRequests={privacyRequests}
      billingAvailable={isStripeCheckoutConfigured()}
    />
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={2} />}>
      <SettingsContent />
    </Suspense>
  );
}
