"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const ITEMS = [
  { href: "/listings/settings/templates", label: "Listing Templates" },
  { href: "/listings/settings/smart-pricing", label: "Smart Pricing" },
  { href: "/marketplaces", label: "Marketplace Connections" },
];

export function ListingSettingsNav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Listing settings"
      className="flex flex-wrap items-center gap-1.5"
    >
      {ITEMS.map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              "inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium transition-colors",
              active
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
