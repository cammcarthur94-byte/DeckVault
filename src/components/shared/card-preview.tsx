"use client";

import { useMemo, useState } from "react";
import { ImageOff, ZoomIn } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  CardImageLightbox,
  type CardLightboxImage,
} from "@/components/shared/card-image-lightbox";

interface CardPreviewProps {
  imageUrl?: string | null;
  secondaryImageUrl?: string | null;
  backImageUrl?: string | null;
  primaryLabel?: string;
  secondaryLabel?: string;
  title: string;
  subtitle?: string;
  wrapTitle?: boolean;
  wrapSubtitle?: boolean;
  hidePlaceholder?: boolean;
  onTitleClick?: () => void;
  titleClickHint?: string;
  className?: string;
}

export function CardPreview({
  imageUrl,
  secondaryImageUrl,
  backImageUrl,
  primaryLabel = "Scanned Front",
  secondaryLabel = "Catalog Reference",
  title,
  subtitle,
  wrapTitle = false,
  wrapSubtitle = false,
  hidePlaceholder = false,
  onTitleClick,
  titleClickHint,
  className,
}: CardPreviewProps) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);

  const lightboxImages = useMemo<CardLightboxImage[]>(() => {
    const list: CardLightboxImage[] = [];
    if (imageUrl) {
      list.push({
        src: imageUrl,
        label: secondaryImageUrl || backImageUrl ? primaryLabel : "Card Image",
        alt: title,
      });
    }
    if (backImageUrl) {
      list.push({
        src: backImageUrl,
        label: "Scanned Back",
        alt: `${title} back`,
      });
    }
    if (secondaryImageUrl && secondaryImageUrl !== imageUrl) {
      list.push({
        src: secondaryImageUrl,
        label: secondaryLabel,
        alt: `${title} catalog reference`,
      });
    }
    return list;
  }, [
    imageUrl,
    backImageUrl,
    secondaryImageUrl,
    primaryLabel,
    secondaryLabel,
    title,
  ]);

  const secondaryIdx = useMemo(() => {
    if (!secondaryImageUrl) return 0;
    const idx = lightboxImages.findIndex((i) => i.src === secondaryImageUrl);
    return idx >= 0 ? idx : 0;
  }, [lightboxImages, secondaryImageUrl]);

  const openLightbox = (index: number) => {
    setLightboxIndex(index);
    setLightboxOpen(true);
  };

  const showThumbnails = Boolean(imageUrl || secondaryImageUrl || !hidePlaceholder);

  const textBlock = (
    <>
      <p
        className={cn(
          "text-xs font-medium text-foreground",
          wrapTitle ? "break-words" : "truncate",
          onTitleClick && "group-hover/title:underline"
        )}
        title={title}
      >
        {title}
      </p>
      {subtitle && (
        <p
          className={cn(
            "text-[11px] text-muted-foreground",
            wrapSubtitle ? "break-words" : "truncate"
          )}
          title={subtitle}
        >
          {subtitle}
        </p>
      )}
    </>
  );

  return (
    <div className={cn("flex items-center gap-2.5 min-w-0", className)}>
      {showThumbnails && (
        <div className="flex -space-x-2 shrink-0">
          {imageUrl ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openLightbox(0);
              }}
              className="group/thumb relative h-11 w-8 cursor-zoom-in overflow-hidden rounded-md border bg-muted shadow-2xs transition-transform hover:z-10 hover:scale-105 focus:z-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Enlarge image of ${title}`}
              title="Click to enlarge card image"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageUrl}
                alt={title}
                className="h-full w-full object-cover"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition-all group-hover/thumb:bg-black/40 group-hover/thumb:opacity-100 group-focus-visible/thumb:bg-black/40 group-focus-visible/thumb:opacity-100"
              >
                <ZoomIn className="h-3.5 w-3.5 drop-shadow" />
              </span>
            </button>
          ) : !hidePlaceholder ? (
            <div
              className="flex h-11 w-8 items-center justify-center rounded border bg-muted/70 text-muted-foreground/70"
              aria-label="No card image"
              title="No card image"
            >
              <ImageOff className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
          ) : null}

          {secondaryImageUrl && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openLightbox(secondaryIdx);
              }}
              className="group/thumb relative h-11 w-8 cursor-zoom-in overflow-hidden rounded-md border bg-muted shadow-2xs transition-transform hover:z-10 hover:scale-105 focus:z-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Enlarge catalog reference image of ${title}`}
              title="Click to enlarge catalog image"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={secondaryImageUrl}
                alt={`${title} catalog reference`}
                className="h-full w-full object-cover"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition-all group-hover/thumb:bg-black/40 group-hover/thumb:opacity-100 group-focus-visible/thumb:bg-black/40 group-focus-visible/thumb:opacity-100"
              >
                <ZoomIn className="h-3.5 w-3.5 drop-shadow" />
              </span>
            </button>
          )}
        </div>
      )}

      {onTitleClick ? (
        <button
          type="button"
          onClick={onTitleClick}
          className="group/title min-w-0 flex-1 text-left focus:outline-none focus-visible:underline"
          title={titleClickHint}
        >
          {textBlock}
        </button>
      ) : (
        <div className="min-w-0 flex-1">{textBlock}</div>
      )}

      {lightboxOpen && lightboxImages.length > 0 && (
        <CardImageLightbox
          open={lightboxOpen}
          onOpenChange={setLightboxOpen}
          images={lightboxImages}
          initialIndex={lightboxIndex}
          title={title}
          subtitle={subtitle}
        />
      )}
    </div>
  );
}
