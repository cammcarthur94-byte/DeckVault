import { Suspense } from "react";
import type { Metadata } from "next";
import { getPublicEnv } from "@/lib/config/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenant/context";
import { getBusinessEntitlement } from "@/lib/entitlements";
import { LandingPage } from "@/components/landing/landing-page";

export const metadata: Metadata = {
  title: "DeckLedger — The Operating System for Modern TCG Businesses",
  description:
    "Scan thousands of trading cards with AI, sift automatically by value, track bin-level locations, protect prices with guardrails and manual overrides, and sync across 9 marketplaces including Cardmarket CSV.",
};

async function AuthAwareLandingPage() {
  let isAuthenticated = false;
  let currentPlanKey: string | null = null;
  let planStatus: string | null = null;
  const env = getPublicEnv();

  if (env.isSupabaseConfigured) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      isAuthenticated = Boolean(user);

      if (user) {
        try {
          const tenant = await getTenantContext();
          if (tenant.status === "ready" && tenant.activeBusiness) {
            const { entitlement } = await getBusinessEntitlement(
              supabase,
              tenant.activeBusiness.id
            );
            currentPlanKey = entitlement.planKey;
            planStatus = entitlement.status;
          }
        } catch {
          // The pricing section falls back to the logged-in unpaid state.
        }
      }
    }
  }

  return (
    <LandingPage
      isAuthenticated={isAuthenticated}
      currentPlanKey={currentPlanKey}
      planStatus={planStatus}
    />
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<LandingPage isAuthenticated={false} />}>
      <AuthAwareLandingPage />
    </Suspense>
  );
}
