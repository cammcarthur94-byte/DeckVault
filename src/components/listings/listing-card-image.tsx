"use client";

import { useState } from "react";
import { ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface ListingCardImageProps {
  urls: Array<string | null | undefined>;
  alt: string;
  className?: string;
  placeholderLabel?: string;
}

/**
 * Card image with priority fallback. Tries each URL in order; if a URL is
 * missing, expired, or fails to load it moves to the next one and finally
 * shows a styled placeholder. Never renders a broken image icon.
 */
export function ListingCardImage({
  urls,
  alt,
  className,
  placeholderLabel = "No image",
}: ListingCardImageProps) {
  const uniqueUrls = Array.from(
    new Set(
      urls.filter(
        (url): url is string => typeof url === "string" && url.trim().length > 0
      )
    )
  );
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const src = uniqueUrls.find((url) => !failedUrls.includes(url)) ?? null;

  if (!src) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border border-dashed bg-gradient-to-br from-muted via-muted/70 to-muted/30 text-muted-foreground",
          className
        )}
        aria-label={`${alt} — no image available`}
      >
        <ImageIcon className="h-5 w-5 opacity-60" aria-hidden="true" />
        <span className="px-1 text-center text-[9px] font-medium uppercase tracking-wide leading-tight opacity-70">
          {placeholderLabel}
        </span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-lg border bg-muted",
        className
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        key={src}
        src={src}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="h-full w-full object-cover"
        onError={() =>
          setFailedUrls((prev) => (prev.includes(src) ? prev : [...prev, src]))
        }
      />
    </div>
  );
}
