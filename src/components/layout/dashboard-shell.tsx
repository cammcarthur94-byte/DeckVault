"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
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
  SIDEBAR_NAVIGATION,
  type NavSection,
} from "@/lib/config/navigation";
import type { TenantContext } from "@/types/database";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { NavIcon } from "@/components/layout/nav-icon";
import { BusinessSwitcher } from "@/components/layout/business-switcher";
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

interface DashboardShellProps {
  tenant: TenantContext;
  children: React.ReactNode;
}

const SECTION_ORDER: NavSection[] = [
  "overview",
  "intake",
  "inventory",
  "commerce",
  "workspace",
];

function SidebarContent({
  tenant,
  pathname,
  collapsed = false,
  onToggleCollapse,
  onNavigate,
}: {
  tenant: TenantContext;
  pathname: string;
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

      {/* Grouped Navigation */}
      <nav
        aria-label="Primary navigation"
        className={cn(
          "flex-1 overflow-y-auto py-3 space-y-4",
          collapsed ? "px-2" : "px-2.5"
        )}
      >
        {SECTION_ORDER.map((section) => {
          const items = SIDEBAR_NAVIGATION.filter(
            (item) => item.section === section
          );
          return (
            <div key={section} className="space-y-0.5">
              {!collapsed && (
                <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">
                  {NAV_SECTION_LABELS[section]}
                </p>
              )}
              {items.map((item) => {
                const isActive =
                  pathname === item.href ||
                  pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    title={collapsed ? item.label : undefined}
                    onClick={onNavigate}
                    className={cn(
                      "group flex items-center rounded-md text-[13px] font-medium transition-colors",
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
                  </Link>
                );
              })}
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
  const [collapsed, setCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem("deckledger-sidebar-collapsed") === "true";
  });

  function handleToggleCollapse() {
    setCollapsed((prev) => {
      const next = !prev;
      window.localStorage.setItem("deckledger-sidebar-collapsed", String(next));
      return next;
    });
  }

  const currentNav = SIDEBAR_NAVIGATION.find(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`)
  );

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
          pathname={pathname}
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
              <SheetContent side="left" className="w-64 p-0">
                <SheetHeader className="sr-only">
                  <SheetTitle>Navigation</SheetTitle>
                </SheetHeader>
                <SidebarContent
                  tenant={tenant}
                  pathname={pathname}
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
                {currentNav?.label ?? "DeckLedger"}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {pathname !== "/scanning" && (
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
          {children}
        </main>
      </div>
    </div>
  );
}
