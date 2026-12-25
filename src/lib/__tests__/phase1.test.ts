import { describe, expect, it, afterEach } from "vitest";
import {
  canManageBusinessSettings,
  canMutateOperationalData,
  hasMinimumRole,
  slugifyBusinessName,
} from "@/lib/tenant/permissions";
import { isAuthPath, isProtectedPath } from "@/lib/supabase/proxy";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import { SIDEBAR_NAVIGATION } from "@/lib/config/navigation";
import { getPublicEnv } from "@/lib/config/env";

describe("Phase 1: Tenant RBAC & Business Slug Helpers", () => {
  it("enforces role hierarchy strictly", () => {
    expect(hasMinimumRole("owner", "admin")).toBe(true);
    expect(hasMinimumRole("admin", "admin")).toBe(true);
    expect(hasMinimumRole("staff", "admin")).toBe(false);
    expect(hasMinimumRole("viewer", "staff")).toBe(false);
    expect(hasMinimumRole(null, "viewer")).toBe(false);
  });

  it("separates settings management from operational mutations", () => {
    expect(canManageBusinessSettings("owner")).toBe(true);
    expect(canManageBusinessSettings("admin")).toBe(true);
    expect(canManageBusinessSettings("staff")).toBe(false);
    expect(canMutateOperationalData("staff")).toBe(true);
    expect(canMutateOperationalData("viewer")).toBe(false);
  });

  it("slugifies business names cleanly", () => {
    expect(slugifyBusinessName("Apex Card Vault LLC!")).toBe(
      "apex-card-vault-llc"
    );
    expect(slugifyBusinessName("   ")).toBe("business");
  });
});

describe("Phase 1: Route Protection Matchers", () => {
  it("protects all sidebar workspace paths", () => {
    for (const item of SIDEBAR_NAVIGATION) {
      expect(isProtectedPath(item.href)).toBe(true);
    }
    expect(isProtectedPath("/inventory/item-123")).toBe(true);
    expect(isProtectedPath("/login")).toBe(false);
    expect(isProtectedPath("/")).toBe(false);
  });

  it("identifies auth routes accurately", () => {
    expect(isAuthPath("/login")).toBe(true);
    expect(isAuthPath("/signup")).toBe(true);
    expect(isAuthPath("/dashboard")).toBe(false);
  });
});

describe("Phase 1: Supported Games & Navigation Registry", () => {
  it("includes all 12 required TCG and sports categories", () => {
    const slugs = SUPPORTED_GAMES.map((g) => g.slug);
    expect(slugs).toEqual(
      expect.arrayContaining([
        "pokemon",
        "mtg",
        "yugioh",
        "riftbound",
        "lorcana",
        "one-piece",
        "naruto",
        "star-wars-unlimited",
        "flesh-and-blood",
        "digimon",
        "dragon-ball-super",
        "sports",
      ])
    );
  });

  it("exposes all expected sidebar navigation modules", () => {
    const labels = SIDEBAR_NAVIGATION.map((n) => n.label);
    expect(labels).toEqual([
      "Dashboard",
      "Action Center",
      "Analytics",
      "Scanning",
      "Scan & Sift",
      "Scan History",
      "Inventory",
      "Locations",
      "Inventory Cleanup",
      "Listings",
      "Order Management",
      "Price Rules",
      "Marketplaces",
      "Activity Log",
      "Settings",
      "Help & Support",
    ]);
  });
});

describe("Phase 1: Environment Configuration Detection", () => {
  const origUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const origKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  afterEach(() => {
    if (origUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = origUrl;
    if (origKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = origKey;
  });

  it("reports unconfigured when Supabase credentials are missing", () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    expect(getPublicEnv().isSupabaseConfigured).toBe(false);
  });

  it("reports configured when valid Supabase URL and anon key are set", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test";
    expect(getPublicEnv().isSupabaseConfigured).toBe(true);
  });
});
