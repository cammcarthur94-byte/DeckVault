"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Layers, Menu, X } from "lucide-react";

interface LandingNavbarProps {
  isAuthenticated: boolean;
}

const NAV_LINKS = [
  { label: "Product Tour", href: "#tour" },
  { label: "Pricing & Cleanup", href: "#vault" },
  { label: "Marketplaces", href: "#marketplaces" },
  { label: "Games", href: "#games" },
  { label: "Book a Demo", href: "#book-demo" },
  { label: "Pricing", href: "#pricing" },
] as const;

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black";

export function LandingNavbar({ isAuthenticated }: LandingNavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileOpen(false);
        toggleRef.current?.focus();
      }
    };
    const previousOverflow = document.body.style.overflow;
    document.addEventListener("keydown", onKeyDown);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileOpen]);

  return (
    <header className="fixed inset-x-0 top-0 z-50 border-b border-white/[0.08] bg-black/70 backdrop-blur-2xl">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-5 sm:px-8">
        {/* Brand */}
        <Link
          href="/"
          className={`group flex min-h-10 items-center gap-2.5 rounded-md ${FOCUS_RING}`}
        >
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-white text-black transition-transform duration-300 group-hover:scale-105">
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
          </div>
          <span className="text-sm font-semibold tracking-[-0.02em] text-white">
            DeckLedger
          </span>
        </Link>

        {/* Desktop Nav */}
        <nav aria-label="Primary" className="hidden items-center gap-7 md:flex">
          {NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className={`inline-flex min-h-10 items-center rounded-md px-1 text-[13px] font-normal tracking-wide text-zinc-400 transition-colors duration-200 hover:text-white ${FOCUS_RING}`}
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
              className={`hidden min-h-10 items-center gap-1.5 rounded-full bg-white px-4 text-xs font-medium text-black transition-all hover:bg-zinc-200 sm:inline-flex ${FOCUS_RING}`}
            >
              Open Dashboard
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          ) : (
            <div className="hidden items-center gap-4 sm:flex">
              <Link
                href="/login"
                className={`inline-flex min-h-10 items-center rounded-md px-1 text-xs font-normal text-zinc-300 transition-colors hover:text-white ${FOCUS_RING}`}
              >
                Sign in
              </Link>
              <Link
                href="/signup"
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-full bg-white px-4 text-xs font-medium text-black transition-all hover:bg-zinc-200 ${FOCUS_RING}`}
              >
                Get Started
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            </div>
          )}

          {/* Mobile Toggle */}
          <button
            ref={toggleRef}
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileOpen}
            aria-controls="landing-mobile-menu"
            className={`inline-flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 transition-colors hover:bg-white/10 hover:text-white md:hidden ${FOCUS_RING}`}
          >
            {mobileOpen ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          id="landing-mobile-menu"
          className="max-h-[calc(100dvh-3.5rem)] overflow-y-auto border-t border-white/[0.08] bg-black/95 px-5 py-6 backdrop-blur-2xl md:hidden"
        >
          <nav aria-label="Mobile" className="flex flex-col gap-1">
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`inline-flex min-h-11 items-center rounded-lg px-2 text-sm text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-white ${FOCUS_RING}`}
              >
                {item.label}
              </a>
            ))}
          </nav>
          <div className="mt-6 flex flex-col gap-3 border-t border-white/[0.08] pt-5">
            {isAuthenticated ? (
              <Link
                href="/dashboard"
                onClick={() => setMobileOpen(false)}
                className={`inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-white px-4 text-xs font-medium text-black ${FOCUS_RING}`}
              >
                Open Dashboard
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link
                  href="/signup"
                  onClick={() => setMobileOpen(false)}
                  className={`inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-white px-4 text-xs font-medium text-black ${FOCUS_RING}`}
                >
                  Get Started
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <Link
                  href="/login"
                  onClick={() => setMobileOpen(false)}
                  className={`inline-flex min-h-11 w-full items-center justify-center rounded-full border border-white/15 px-4 text-xs font-medium text-zinc-200 ${FOCUS_RING}`}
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
