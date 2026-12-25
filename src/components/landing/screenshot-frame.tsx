"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Maximize2, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface ScreenshotFrameProps {
  src: string;
  alt: string;
  priority?: boolean;
  className?: string;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const dialogEl = dialogRef.current;
    if (!dialogEl) return;

    // Make the rest of the page inert while the lightbox is open.
    const hiddenSiblings: Array<{
      element: Element;
      ariaHidden: string | null;
      inert: boolean;
    }> = [];
    for (const child of Array.from(document.body.children)) {
      if (child === dialogEl || child.contains(dialogEl)) continue;
      if (child.tagName === "SCRIPT" || child.tagName === "STYLE") continue;
      hiddenSiblings.push({
        element: child,
        ariaHidden: child.getAttribute("aria-hidden"),
        inert: (child as HTMLElement).inert === true,
      });
      child.setAttribute("aria-hidden", "true");
      if ("inert" in child) (child as HTMLElement).inert = true;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(
        dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) {
        event.preventDefault();
        dialogEl.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialogEl.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialogEl.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.addEventListener("keydown", onKeyDown);
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      for (const entry of hiddenSiblings) {
        if (entry.ariaHidden === null) {
          entry.element.removeAttribute("aria-hidden");
        } else {
          entry.element.setAttribute("aria-hidden", entry.ariaHidden);
        }
        if ("inert" in entry.element) {
          (entry.element as HTMLElement).inert = entry.inert;
        }
      }
      triggerRef.current?.focus();
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Enlarge screenshot: ${alt}`}
        aria-haspopup="dialog"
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

      {open
        ? createPortal(
            <div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-label={`Enlarged screenshot: ${alt}`}
              tabIndex={-1}
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-[120] flex items-center justify-center bg-black/90 p-3 backdrop-blur-xl focus:outline-none sm:p-8"
            >
              <button
                type="button"
                autoFocus
                onClick={() => setOpen(false)}
                aria-label="Close enlarged screenshot"
                className="absolute right-4 top-4 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 sm:right-6 sm:top-6"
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
            </div>,
            document.body
          )
        : null}
    </>
  );
}
