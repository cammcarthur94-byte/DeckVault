import type { Metadata } from "next";
import { getPublicEnv } from "@/lib/config/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { LandingPage } from "@/components/landing/landing-page";

export const instant = false;

export const metadata: Metadata = {
  title: "DeckLedger — The Operating System for Modern TCG Businesses",
  description:
    "Scan thousands of trading cards with AI, sift automatically by value, track bin-level warehouse locations, reprice with margin guardrails, and sync across 9 marketplaces.",
};

export default async function HomePage() {
  let isAuthenticated = false;
  const env = getPublicEnv();

  if (env.isSupabaseConfigured) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      isAuthenticated = Boolean(user);
    }
  }

  return <LandingPage isAuthenticated={isAuthenticated} />;
}
