"use client";

import { useRouter } from "next/navigation";
import {
  ClipboardList,
  Filter,
  MapPin,
  Plus,
  Store,
  Tag,
  Upload,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const ITEMS = [
  {
    label: "New Listing",
    href: "/listings/create",
    icon: Tag,
    description: "Create a marketplace listing",
  },
  {
    label: "New Pick List",
    href: "/orders?tab=ready",
    icon: ClipboardList,
    description: "Select orders and create a pick batch",
  },
  {
    label: "Import Inventory",
    href: "/inventory",
    icon: Upload,
    description: "Open inventory CSV import",
  },
  {
    label: "Add Location",
    href: "/locations",
    icon: MapPin,
    description: "Add a shelf, box, or binder",
  },
  {
    label: "Sifting Rules",
    href: "/sift",
    icon: Filter,
    description: "Create or edit sift rules",
  },
  {
    label: "Connect Marketplace",
    href: "/marketplaces",
    icon: Store,
    description: "Manage marketplace connections",
  },
] as const;

export function QuickCreateMenu({ canMutate }: { canMutate: boolean }) {
  const router = useRouter();

  if (!canMutate) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Quick create"
        className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-input bg-background px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground sm:h-9"
      >
        <Plus className="h-3.5 w-3.5" />
        <span className="hidden md:inline">Create</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Quick Create
          </DropdownMenuLabel>
          {ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <DropdownMenuItem
                key={item.href}
                onClick={() => router.push(item.href)}
                className="items-start gap-2 py-1.5"
              >
                <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0">
                  <span className="block text-xs font-medium">{item.label}</span>
                  <span className="block break-words text-[10px] leading-snug text-muted-foreground">
                    {item.description}
                  </span>
                </span>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={() => router.push("/scanning")}
            className="gap-2"
          >
            <Plus className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-xs">Open Scanning</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
