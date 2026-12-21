import { connection } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  DEFAULT_USER_PREFERENCES,
  getPreferencesForBusiness,
} from "@/lib/settings/preferences";
import type {
  Business,
  BusinessMembership,
  BusinessRole,
  TenantContext,
} from "@/types/database";

interface RawMembershipRow {
  business_id: string;
  user_id: string;
  role: BusinessRole;
  businesses: Business | Business[] | null;
}

export async function getTenantContext(): Promise<TenantContext> {
  // Tenant data depends on the signed-in request; wait for request time before
  // Supabase auth reads the session clock or cookies during prerendering.
  await connection();
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return {
      status: "unconfigured",
      user: null,
      activeBusiness: null,
      activeRole: null,
      memberships: [],
    };
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      status: "unauthenticated",
      user: null,
      activeBusiness: null,
      activeRole: null,
      memberships: [],
    };
  }

  const [{ data: profile }, { data: rawMemberships, error: memberError }] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("active_business_id, full_name, avatar_url")
        .eq("id", user.id)
        .maybeSingle(),
      supabase
        .from("business_members")
        .select("business_id, user_id, role, businesses(*)")
        .eq("user_id", user.id),
    ]);

  const userSummary = {
    id: user.id,
    email: user.email ?? null,
    fullName:
      profile?.full_name ??
      (user.user_metadata?.full_name as string | undefined) ??
      null,
    avatarUrl:
      profile?.avatar_url ??
      (user.user_metadata?.avatar_url as string | undefined) ??
      null,
    preferences: DEFAULT_USER_PREFERENCES,
  };

  if (memberError) {
    return {
      status: "no_business",
      user: userSummary,
      activeBusiness: null,
      activeRole: null,
      memberships: [],
      errorMessage: memberError.message,
    };
  }

  const memberships: BusinessMembership[] = (
    (rawMemberships as unknown as RawMembershipRow[] | null) ?? []
  )
    .map((row) => {
      const biz = Array.isArray(row.businesses)
        ? row.businesses[0]
        : row.businesses;
      if (!biz) return null;
      return {
        business_id: row.business_id,
        user_id: row.user_id,
        role: row.role,
        business: biz,
      };
    })
    .filter((m): m is BusinessMembership => m !== null);

  if (memberships.length === 0) {
    return {
      status: "no_business",
      user: userSummary,
      activeBusiness: null,
      activeRole: null,
      memberships: [],
    };
  }

  const activeMembership =
    memberships.find((m) => m.business_id === profile?.active_business_id) ??
    memberships[0];

  return {
    status: "ready",
    user: {
      ...userSummary,
      preferences: getPreferencesForBusiness(
        user.user_metadata,
        activeMembership.business_id
      ),
    },
    activeBusiness: activeMembership.business,
    activeRole: activeMembership.role,
    memberships,
  };
}
