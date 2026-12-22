import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { getTenantContext } from "@/lib/tenant/context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { detectRuleConflicts } from "@/lib/sift/engine";
import { buildSiftCatalogOptions } from "@/lib/sift/catalog";
import {
  extractRuleSetsFromMetadata,
  normalizeRuleSets,
} from "@/lib/sift/rule-sets";
import type { SiftRuleRecord } from "@/lib/sift/types";
import { SiftWorkspace } from "@/components/sift/sift-workspace";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export const metadata = { title: "Sifting Rules" };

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
          to configure Sifting Rules.
        </AlertDescription>
      </Alert>
    );
  }

  const businessId = tenant.activeBusiness.id;
  const supabase = await createSupabaseServerClient();

  const [rulesRes, sessionsRes, gamesRes, cardsRes, locationsRes, userRes] = supabase
    ? await Promise.all([
        supabase
          .from("sift_rules")
          .select("*")
          .eq("business_id", businessId)
          .order("priority", { ascending: true })
          .order("created_at", { ascending: true }),
        supabase
          .from("scan_sessions")
          .select("id, name, total_items")
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(30),
        supabase
          .from("games")
          .select("slug, name")
          .eq("is_active", true)
          .order("sort_order", { ascending: true }),
        supabase
          .from("card_catalog")
          .select("game_slug, set_name, rarity, finish, language, edition, card_name")
          .limit(2000),
        supabase
          .from("inventory_locations")
          .select("id, name, code, path")
          .eq("business_id", businessId)
          .eq("is_archived", false)
          .order("name", { ascending: true })
          .limit(100),
        supabase.auth.getUser(),
      ])
    : [
        { data: [] },
        { data: [] },
        { data: [] },
        { data: [] },
        { data: [] },
        { data: { user: null } },
      ];

  const rules = (rulesRes.data as SiftRuleRecord[] | null) ?? [];
  const conflicts = detectRuleConflicts(rules);
  const catalogOptions = buildSiftCatalogOptions({
    games: (gamesRes.data as Array<{ slug: string; name: string }> | null) ?? [],
    cards:
      (cardsRes.data as Array<{
        game_slug?: string | null;
        set_name?: string | null;
        rarity?: string | null;
        finish?: string | null;
        language?: string | null;
        edition?: string | null;
        card_name?: string | null;
      }> | null) ?? [],
    locations:
      (locationsRes.data as Array<{
        id: string;
        name: string;
        code?: string | null;
        path?: string | null;
      }> | null) ?? [],
  });
  const rawManifest = extractRuleSetsFromMetadata(
    userRes?.data?.user?.user_metadata as Record<string, unknown> | undefined,
    businessId
  );
  const initialRuleSets = normalizeRuleSets(
    rawManifest,
    rules.map((r) => r.id)
  );

  return (
    <SiftWorkspace
      initialRules={rules}
      initialRuleSets={initialRuleSets}
      initialConflicts={conflicts}
      sessions={sessionsRes.data ?? []}
      catalogOptions={catalogOptions}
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
