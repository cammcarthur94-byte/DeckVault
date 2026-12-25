"use client";

import { useEffect, useState } from "react";
import { Maximize2, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface ScreenshotFrameProps {
  src: string;
  alt: string;
  priority?: boolean;
  className?: string;
}

/**
 * Large product screenshot that opens in a full-size lightbox when clicked.
 */
export function ScreenshotFrame({
  src,
  alt,
  priority = false,
  className,
}: ScreenshotFrameProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.addEventListener("keydown", onKeyDown);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Enlarge screenshot: ${alt}`}
        className={cn(
          "group relative block w-full cursor-zoom-in overflow-hidden rounded-2xl border border-white/[0.14] bg-[#0B0D12] p-1.5 text-left shadow-[0_36px_110px_-24px_rgba(0,0,0,0.95)] ring-1 ring-white/[0.05] transition-all duration-500 ease-out hover:-translate-y-1 hover:border-sky-400/40 hover:shadow-[0_44px_130px_-24px_rgba(56,189,248,0.24)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 sm:rounded-[24px] sm:p-2",
          className
        )}
      >
        <span className="block overflow-hidden rounded-xl border border-white/[0.08] sm:rounded-[18px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={alt}
            loading={priority ? "eager" : "lazy"}
            className="block h-auto w-full transition-transform duration-700 ease-out group-hover:scale-[1.012]"
          />
        </span>
        <span className="pointer-events-none absolute right-4 top-4 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/75 px-3 py-1.5 font-mono text-[10px] uppercase tracking-widest text-zinc-100 opacity-0 backdrop-blur-md transition-opacity duration-300 group-hover:opacity-100 group-focus-visible:opacity-100 sm:right-6 sm:top-6">
          <Maximize2 className="h-3 w-3" aria-hidden="true" />
          Click to enlarge
        </span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={alt}
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/90 p-3 backdrop-blur-xl sm:p-8"
        >
          <button
            type="button"
            autoFocus
            onClick={() => setOpen(false)}
            aria-label="Close enlarged screenshot"
            className="absolute right-4 top-4 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white transition-colors hover:bg-white/10 sm:right-6 sm:top-6"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
          <div
            className="w-full max-w-[1500px] overflow-hidden rounded-2xl border border-white/15 bg-[#0B0D12] p-1.5 shadow-2xl sm:p-2"
            onClick={(event) => event.stopPropagation()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={alt}
              className="mx-auto block max-h-[88vh] w-auto max-w-full rounded-xl"
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
