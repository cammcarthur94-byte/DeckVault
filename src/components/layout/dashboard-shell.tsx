"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ChevronDown,
  ChevronRight,
  Layers,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ScanLine,
  Sun,
} from "lucide-react";
import {
  NAV_SECTION_LABELS,
  NAV_SECTION_ORDER,
  SIDEBAR_NAVIGATION,
  findActiveNavItem,
  type NavBadgeKey,
  type NavSection,
} from "@/lib/config/navigation";
import type { TenantContext } from "@/types/database";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  canManageBusinessSettings,
  canMutateOperationalData,
} from "@/lib/tenant/permissions";
import { cn } from "@/lib/utils";
import { NavIcon } from "@/components/layout/nav-icon";
import { BusinessSwitcher } from "@/components/layout/business-switcher";
import { GlobalSearch } from "@/components/layout/global-search";
import { QuickCreateMenu } from "@/components/layout/quick-create-menu";
import { useTheme } from "@/components/shared/theme-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Separator } from "@/components/ui/separator";
import { PrivacyRequestBanner } from "@/components/layout/privacy-request-banner";

interface DashboardShellProps {
  tenant: TenantContext;
  children: React.ReactNode;
}

type BadgeCounts = Record<NavBadgeKey, number>;

const ZERO_BADGES: BadgeCounts = {
  scans: 0,
  listings: 0,
  cleanup: 0,
  orders: 0,
  marketplaces: 0,
};

const SECTION_STORAGE_KEY = "deckledger-sidebar-sections-v1";

function readCollapsedSections(): Record<string, boolean> {
  if (typeof window === "undefined") return {};
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(SECTION_STORAGE_KEY) || "{}"
    );
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, boolean>)
      : {};
  } catch {
    return {};
  }
}

function persistCollapsedSections(value: Record<string, boolean>) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(value));
}

function formatBadgeCount(count: number): string {
  return count > 99 ? "99+" : String(count);
}

function SidebarContent({
  tenant,
  activeItemId,
  badges,
  collapsedSections,
  onToggleSection,
  collapsed = false,
  onToggleCollapse,
  onNavigate,
}: {
  tenant: TenantContext;
  activeItemId: string | null;
  badges: BadgeCounts;
  collapsedSections: Record<string, boolean>;
  onToggleSection: (section: NavSection) => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onNavigate?: () => void;
}) {
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      {/* Brand Bar */}
      <div
        className={cn(
          "flex h-14 items-center border-b border-sidebar-border",
          collapsed ? "justify-center px-2" : "justify-between px-3.5"
        )}
      >
        <Link
          href="/dashboard"
          className="flex items-center gap-2.5 min-w-0"
          onClick={onNavigate}
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
            <Layers className="h-4 w-4" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold tracking-tight">
                DeckLedger
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                Card Business Suite
              </p>
            </div>
          )}
        </Link>

        {!collapsed && onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="hidden lg:inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors"
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Business Workspace Switcher */}
      {!collapsed && (
        <div className="p-3 border-b border-sidebar-border">
          <BusinessSwitcher
            activeBusiness={tenant.activeBusiness}
            memberships={tenant.memberships}
            disabled={
              tenant.status === "unconfigured" ||
              tenant.status === "unauthenticated"
            }
          />
        </div>
      )}

      {/* Grouped, collapsible navigation */}
      <nav
        aria-label="Primary navigation"
        className={cn(
          "flex-1 overflow-y-auto py-2.5 space-y-2",
          collapsed ? "px-2" : "px-2.5"
        )}
      >
        {NAV_SECTION_ORDER.map((section, sectionIndex) => {
          const items = SIDEBAR_NAVIGATION.filter(
            (item) => item.section === section
          );
          const storedOpen = !collapsedSections[section];
          const sectionOpen = collapsed ? true : storedOpen;
          const sectionHasBadge = items.some((item) => {
            if (!item.badgeKey) return false;
            return (badges[item.badgeKey] ?? 0) > 0;
          });
          const sectionHasActive = items.some(
            (item) => item.id === activeItemId
          );
          return (
            <div
              key={section}
              className={cn(
                collapsed && sectionIndex > 0 && "border-t border-sidebar-border pt-2"
              )}
            >
              {!collapsed && (
                <button
                  type="button"
                  onClick={() => onToggleSection(section)}
                  aria-expanded={sectionOpen}
                  aria-controls={`nav-section-${section}`}
                  title={
                    !sectionOpen && sectionHasActive
                      ? `${NAV_SECTION_LABELS[section]} (current page in this section)`
                      : undefined
                  }
                  className={cn(
                    "group/section flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    sectionHasActive
                      ? "text-foreground"
                      : "text-muted-foreground/80"
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    {NAV_SECTION_LABELS[section]}
                    {!sectionOpen && (sectionHasActive || sectionHasBadge) && (
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          sectionHasActive ? "bg-primary" : "bg-amber-500"
                        )}
                        aria-hidden="true"
                      />
                    )}
                  </span>
                  <ChevronDown
                    className={cn(
                      "h-3 w-3 transition-transform duration-200 ease-out",
                      sectionOpen ? "rotate-0" : "-rotate-90"
                    )}
                  />
                </button>
              )}

              <div
                id={`nav-section-${section}`}
                className={cn(
                  "grid transition-[grid-template-rows,opacity] duration-200 ease-out",
                  sectionOpen
                    ? "grid-rows-[1fr] opacity-100"
                    : "grid-rows-[0fr] opacity-0"
                )}
              >
                <div className="overflow-hidden">
                  <div className="space-y-0.5 pt-0.5">
                    {items.map((item) => {
                      const isActive = activeItemId === item.id;
                      const badgeCount = item.badgeKey
                        ? badges[item.badgeKey] ?? 0
                        : 0;
                      return (
                        <Link
                          key={item.id}
                          href={item.href}
                          title={
                            collapsed
                              ? `${item.label}${badgeCount > 0 ? ` (${badgeCount}${item.badgeTitle ? ` ${item.badgeTitle}` : ""})` : ""}`
                              : undefined
                          }
                          onClick={onNavigate}
                          tabIndex={sectionOpen ? undefined : -1}
                          aria-hidden={sectionOpen ? undefined : true}
                          aria-current={isActive ? "page" : undefined}
                          className={cn(
                            "group relative flex items-center rounded-md text-[13px] font-medium transition-all duration-150",
                            collapsed
                              ? "justify-center p-2"
                              : "gap-2.5 px-2.5 py-1.5",
                            isActive
                              ? "bg-primary text-primary-foreground shadow-2xs"
                              : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                          )}
                        >
                          <NavIcon
                            name={item.icon}
                            className={cn(
                              "h-4 w-4 shrink-0 transition-transform duration-150",
                              !isActive && "group-hover:scale-105"
                            )}
                          />
                          {!collapsed && (
                            <span className="truncate">{item.label}</span>
                          )}
                          {badgeCount > 0 && !collapsed && (
                            <span
                              className={cn(
                                "ml-auto min-w-5 rounded-full px-1.5 py-0.5 text-center text-[10px] font-semibold leading-none tabular-nums",
                                isActive
                                  ? "bg-primary-foreground/20 text-primary-foreground"
                                  : "bg-amber-500/15 text-amber-800 dark:text-amber-200"
                              )}
                              title={`${badgeCount} ${item.badgeTitle ?? ""}`}
                            >
                              {formatBadgeCount(badgeCount)}
                              <span className="sr-only">
                                {" "}
                                {item.badgeTitle}
                              </span>
                            </span>
                          )}
                          {badgeCount > 0 && collapsed && (
                            <span
                              className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500"
                              title={`${badgeCount} ${item.badgeTitle ?? ""}`}
                            />
                          )}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </nav>

      {/* Expand button when collapsed */}
      {collapsed && onToggleCollapse && (
        <div className="border-t border-sidebar-border p-2 flex justify-center">
          <button
            type="button"
            onClick={onToggleCollapse}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors"
            title="Expand sidebar"
            aria-label="Expand sidebar"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

export function DashboardShell({ tenant, children }: DashboardShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { resolvedTheme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [badges, setBadges] = useState<BadgeCounts>(ZERO_BADGES);
  const [collapsedSections, setCollapsedSections] = useState<
    Record<string, boolean>
  >(() => readCollapsedSections());
  const [collapsed, setCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem("deckledger-sidebar-collapsed") === "true";
  });

  const activeNav = findActiveNavItem(pathname);
  const activeItemId = activeNav?.id ?? null;
  const canMutate = canMutateOperationalData(tenant.activeRole);
  const lastPathnameRef = useRef(pathname);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/navigation/badges", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json?.badges) return;
        setBadges({ ...ZERO_BADGES, ...json.badges });
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [pathname, tenant.activeBusiness?.id]);

  // Open the target section when navigating to a new page inside a collapsed
  // section. Skip the initial mount so saved collapse preferences survive a
  // reload, even when the current page lives in a collapsed section.
  useEffect(() => {
    const previous = lastPathnameRef.current;
    lastPathnameRef.current = pathname;
    if (previous === pathname) return;
    const section = findActiveNavItem(pathname)?.section;
    if (!section) return;
    const timer = setTimeout(() => {
      setCollapsedSections((prev) => {
        if (!prev[section]) return prev;
        const next = { ...prev };
        delete next[section];
        persistCollapsedSections(next);
        return next;
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [pathname]);

  function handleToggleCollapse() {
    setCollapsed((prev) => {
      const next = !prev;
      window.localStorage.setItem("deckledger-sidebar-collapsed", String(next));
      return next;
    });
  }

  function handleToggleSection(section: NavSection) {
    setCollapsedSections((prev) => {
      const next = { ...prev };
      if (next[section]) {
        delete next[section];
      } else {
        next[section] = true;
      }
      persistCollapsedSections(next);
      return next;
    });
  }

  const initials = tenant.user?.fullName
    ? tenant.user.fullName
        .split(" ")
        .map((n) => n[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()
    : tenant.user?.email?.slice(0, 2).toUpperCase() ?? "DL";

  async function handleSignOut() {
    const supabase = createSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="flex min-h-screen w-full bg-background">
      {/* Collapsible Desktop Sidebar */}
      <aside
        className={cn(
          "hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:flex-col border-r border-sidebar-border transition-[width] duration-200 ease-out print:hidden",
          collapsed ? "lg:w-16" : "lg:w-60"
        )}
      >
        <SidebarContent
          tenant={tenant}
          activeItemId={activeItemId}
          badges={badges}
          collapsedSections={collapsedSections}
          onToggleSection={handleToggleSection}
          collapsed={collapsed}
          onToggleCollapse={handleToggleCollapse}
        />
      </aside>

      {/* Main Content Area */}
      <div
        className={cn(
          "flex flex-1 flex-col min-w-0 transition-[padding] duration-200 ease-out print:pl-0",
          collapsed ? "lg:pl-16" : "lg:pl-60"
        )}
      >
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b bg-background/90 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/70 lg:px-6 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border bg-background hover:bg-accent lg:hidden"
                aria-label="Open navigation menu"
              >
                <Menu className="h-4 w-4" />
              </SheetTrigger>
              <SheetContent side="left" className="w-72 p-0">
                <SheetHeader className="sr-only">
                  <SheetTitle>Navigation</SheetTitle>
                </SheetHeader>
                <SidebarContent
                  tenant={tenant}
                  activeItemId={activeItemId}
                  badges={badges}
                  collapsedSections={collapsedSections}
                  onToggleSection={handleToggleSection}
                  onNavigate={() => setMobileOpen(false)}
                />
              </SheetContent>
            </Sheet>

            {/* Breadcrumb Header */}
            <div className="flex items-center gap-1.5 min-w-0 text-sm">
              {tenant.activeBusiness && (
                <>
                  <span className="hidden sm:inline truncate max-w-[160px] text-muted-foreground">
                    {tenant.activeBusiness.name}
                  </span>
                  <ChevronRight className="hidden sm:inline h-3.5 w-3.5 text-muted-foreground/60 shrink-0" />
                </>
              )}
              <h1 className="truncate font-semibold tracking-tight text-foreground">
                {activeNav?.label ?? "DeckLedger"}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <GlobalSearch canMutate={canMutate} />
            <QuickCreateMenu canMutate={canMutate} />

            {pathname !== "/scanning" && pathname !== "/dashboard" && (
              <Button
                size="sm"
                className="hidden sm:inline-flex h-8 text-xs"
                nativeButton={false}
                render={<Link href="/scanning" />}
              >
                <ScanLine className="mr-1.5 h-3.5 w-3.5" />
                Start Scanning
              </Button>
            )}

            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={toggleTheme}
              title={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} mode`}
              aria-label="Toggle color theme"
            >
              {resolvedTheme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </Button>

            {tenant.status === "ready" && tenant.activeRole && (
              <Badge
                variant="secondary"
                className="hidden md:inline-flex capitalize text-[11px]"
              >
                {tenant.activeRole}
              </Badge>
            )}

            {tenant.user ? (
              <DropdownMenu>
                <DropdownMenuTrigger className="flex items-center gap-2 rounded-full focus:outline-none">
                  <Avatar className="h-8 w-8 border">
                    {tenant.user.avatarUrl ? (
                      <AvatarImage
                        src={tenant.user.avatarUrl}
                        alt={tenant.user.fullName || "Profile picture"}
                      />
                    ) : null}
                    <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="font-normal">
                      <div className="flex flex-col space-y-0.5">
                        <p className="text-sm font-medium leading-none">
                          {tenant.user.fullName || "Account"}
                        </p>
                        <p className="text-xs leading-none text-muted-foreground truncate">
                          {tenant.user.email}
                        </p>
                      </div>
                    </DropdownMenuLabel>
                    <DropdownMenuItem onClick={() => router.push("/settings")}>
                      Workspace Settings
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem onClick={toggleTheme}>
                      Switch to {resolvedTheme === "dark" ? "Light" : "Dark"} Mode
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                  <Separator className="my-1" />
                  <DropdownMenuGroup>
                    <DropdownMenuItem
                      onClick={handleSignOut}
                      className="text-destructive focus:text-destructive"
                    >
                      <LogOut className="mr-2 h-4 w-4" />
                      Sign out
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button
                size="sm"
                variant="outline"
                nativeButton={false}
                render={<Link href="/login" />}
              >
                Sign In
              </Button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          <PrivacyRequestBanner
            enabled={canManageBusinessSettings(tenant.activeRole)}
          />
          {children}
        </main>
      </div>
    </div>
  );
}
