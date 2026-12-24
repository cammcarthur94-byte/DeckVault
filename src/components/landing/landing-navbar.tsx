"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Layers, Menu, X } from "lucide-react";

interface LandingNavbarProps {
  isAuthenticated: boolean;
}

const NAV_LINKS = [
  { label: "Scan & Sift", href: "#scan-sift" },
  { label: "Vault & Pricing", href: "#vault" },
  { label: "Marketplaces", href: "#marketplaces" },
  { label: "Games", href: "#games" },
  { label: "Pricing", href: "#pricing" },
  { label: "Book a Demo", href: "#book-demo" },
] as const;

export function LandingNavbar({ isAuthenticated }: LandingNavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="fixed inset-x-0 top-0 z-50 border-b border-white/[0.08] bg-black/70 backdrop-blur-2xl">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-5 sm:px-8">
        {/* Brand */}
        <Link href="/" className="group flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-white text-black transition-transform duration-300 group-hover:scale-105">
            <Layers className="h-3.5 w-3.5" />
          </div>
          <span className="text-sm font-semibold tracking-[-0.02em] text-white">
            DeckLedger
          </span>
        </Link>

        {/* Desktop Nav */}
        <nav aria-label="Primary" className="hidden items-center gap-8 md:flex">
          {NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="text-xs font-normal tracking-wide text-zinc-400 transition-colors duration-200 hover:text-white"
            >
              {item.label}
            </a>
          ))}
        </nav>

        {/* Actions */}
        <div className="flex items-center gap-3">
          {isAuthenticated ? (
            <Link
              href="/dashboard"
              className="hidden items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-medium text-black transition-all hover:bg-zinc-200 sm:inline-flex"
            >
              Open Dashboard
              <ArrowRight className="h-3 w-3" />
            </Link>
          ) : (
            <div className="hidden items-center gap-4 sm:flex">
              <Link
                href="/login"
                className="text-xs font-normal text-zinc-300 transition-colors hover:text-white"
              >
                Sign in
              </Link>
              <Link
                href="/signup"
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-medium text-black transition-all hover:bg-zinc-200"
              >
                Get Started
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          )}

          {/* Mobile Toggle */}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label="Toggle menu"
            aria-expanded={mobileOpen}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-zinc-300 transition-colors hover:bg-white/10 hover:text-white md:hidden"
          >
            {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="border-t border-white/[0.08] bg-black/95 px-5 py-6 backdrop-blur-2xl md:hidden">
          <nav className="flex flex-col gap-4">
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="text-sm text-zinc-300 transition-colors hover:text-white"
              >
                {item.label}
              </a>
            ))}
          </nav>
          <div className="mt-6 flex flex-col gap-3 border-t border-white/[0.08] pt-5">
            {isAuthenticated ? (
              <Link
                href="/dashboard"
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-white py-2.5 text-xs font-medium text-black"
              >
                Open Dashboard
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <>
                <Link
                  href="/signup"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-white py-2.5 text-xs font-medium text-black"
                >
                  Get Started
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  href="/login"
                  className="inline-flex w-full items-center justify-center rounded-full border border-white/15 py-2.5 text-xs font-medium text-zinc-200"
                >
                  Sign in
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
