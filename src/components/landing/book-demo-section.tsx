"use client";

import Script from "next/script";
import { CalendarDays,Clock, Video } from "lucide-react";

function getBookingUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_DEMO_BOOKING_URL?.trim() || "";
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (url.hostname !== "calendly.com" && !url.hostname.endsWith(".calendly.com")) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

const DEMO_POINTS = [
  {
    icon: CalendarDays,
    title: "45–60 minutes",
    description: "A live walkthrough of scanning, sifting, vault locations, and marketplace sync.",
  },
  {
    icon: Clock,
    title: "Open slots only",
    description: "The calendar reads the host's connected calendar, so booked or busy times stay hidden.",
  },
  {
    icon: Video,
    title: "Works with your calendar",
    description: "Google, Outlook, and Exchange sync automatically. The invite lands in both calendars.",
  },
] as const;

export function BookDemoSection() {
  const bookingUrl = getBookingUrl();

  const embedUrl = bookingUrl
    ? `${bookingUrl}${bookingUrl.includes("?") ? "&" : "?"}hide_gdpr_banner=1&background_color=0b0d12&text_color=e4e4e7&primary_color=38bdf8`
    : null;

  return (
    <section
      id="book-demo"
      className="relative overflow-hidden border-t border-white/[0.08] bg-black py-28 sm:py-36"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-72 max-w-4xl bg-[radial-gradient(ellipse_at_top,rgba(56,189,248,0.14),transparent_70%)]"
      />

      <div className="relative mx-auto max-w-7xl px-5 sm:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-sky-400">
            05 / Book a Demo
          </p>
          <h2 className="mt-4 bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-4xl font-semibold tracking-[-0.035em] text-transparent sm:text-6xl sm:leading-[1.04]">
            See DeckLedger live.
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-zinc-400 sm:text-lg">
            Pick a date and a time that works for you. Pick an open slot for a
            45 to 60 minute walkthrough of the full system.
          </p>
        </div>

        <div className="mt-14 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] lg:items-start">
          <div className="space-y-6">
            {DEMO_POINTS.map((point) => (
              <div key={point.title} className="flex items-start gap-3.5">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.04] text-sky-400">
                  <point.icon className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-medium tracking-tight text-white">
                    {point.title}
                  </h3>
                  <p className="mt-1 text-sm leading-relaxed text-zinc-400">
                    {point.description}
                  </p>
                </div>
              </div>
            ))}
          </div>

          <div className="overflow-hidden rounded-2xl border border-white/[0.12] bg-[#0B0D12] p-1.5 shadow-[0_32px_90px_-20px_rgba(0,0,0,0.9)] sm:rounded-[24px] sm:p-2">
            <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b0d12] sm:rounded-[18px]">
              {embedUrl ? (
                <>
                  <div
                    className="calendly-inline-widget"
                    data-url={embedUrl}
                    style={{ minWidth: 320, height: 720 }}
                  />
                  <Script
                    src="https://assets.calendly.com/assets/external/widget.js"
                    strategy="afterInteractive"
                  />
                </>
              ) : (
                <div className="flex min-h-[420px] flex-col items-center justify-center px-6 py-16 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-black">
                    <CalendarDays className="h-5 w-5" />
                  </div>
                  <h3 className="mt-5 text-lg font-medium tracking-tight text-white">
                    Online booking is not set up yet.
                  </h3>
                  <p className="mt-2 max-w-sm text-sm leading-relaxed text-zinc-400">
                    To show open demo times here, set{" "}
                    <code className="font-mono text-sky-400">
                      NEXT_PUBLIC_DEMO_BOOKING_URL
                    </code>{" "}
                    to a Calendly event link with a 45 to 60 minute duration.
                    Connect Google, Outlook, or Exchange in Calendly so the
                    calendar hides busy times.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
