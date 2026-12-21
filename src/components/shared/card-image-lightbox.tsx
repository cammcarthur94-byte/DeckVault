"use client";

import { useMemo, useState } from "react";
import {
  Columns2,
  ExternalLink,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface CardLightboxImage {
  src: string;
  label: string;
  alt?: string;
}

interface CardImageLightboxProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  images: CardLightboxImage[];
  initialIndex?: number;
  title: string;
  subtitle?: string;
}

export function CardImageLightbox({
  open,
  onOpenChange,
  images,
  initialIndex = 0,
  title,
  subtitle,
}: CardImageLightboxProps) {
  const validImages = useMemo(
    () => images.filter((img) => Boolean(img.src)),
    [images]
  );

  const safeInitialIndex =
    initialIndex >= 0 && initialIndex < validImages.length ? initialIndex : 0;

  if (validImages.length === 0) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <CardImageLightboxBody
          key={`${safeInitialIndex}-${validImages.map((i) => i.src).join("|")}`}
          validImages={validImages}
          initialIndex={safeInitialIndex}
          title={title}
          subtitle={subtitle}
        />
      )}
    </Dialog>
  );
}

function CardImageLightboxBody({
  validImages,
  initialIndex,
  title,
  subtitle,
}: {
  validImages: CardLightboxImage[];
  initialIndex: number;
  title: string;
  subtitle?: string;
}) {
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [zoomed, setZoomed] = useState(false);
  const [sideBySide, setSideBySide] = useState(false);

  const currentIndex =
    activeIndex >= 0 && activeIndex < validImages.length ? activeIndex : 0;
  const activeImage = validImages[currentIndex];
  const hasMultiple = validImages.length > 1;

  return (
      <DialogContent
        className={cn(
          "gap-3 p-4 sm:max-w-2xl",
          sideBySide && hasMultiple && "sm:max-w-4xl"
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <DialogHeader className="pr-8">
          <DialogTitle className="truncate">{title}</DialogTitle>
          {subtitle && (
            <DialogDescription className="truncate text-xs">
              {subtitle}
            </DialogDescription>
          )}
        </DialogHeader>

        {/* Controls bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {hasMultiple &&
              validImages.map((img, idx) => (
                <Button
                  key={`${img.label}-${idx}`}
                  type="button"
                  size="xs"
                  variant={
                    !sideBySide && idx === currentIndex ? "default" : "outline"
                  }
                  onClick={() => {
                    setSideBySide(false);
                    setActiveIndex(idx);
                    setZoomed(false);
                  }}
                >
                  {img.label}
                </Button>
              ))}
          </div>

          <div className="flex items-center gap-1.5">
            {hasMultiple && (
              <Button
                type="button"
                size="xs"
                variant={sideBySide ? "default" : "outline"}
                onClick={() => {
                  setSideBySide((prev) => !prev);
                  setZoomed(false);
                }}
                title="Compare images side by side"
              >
                <Columns2 className="mr-1 h-3.5 w-3.5" />
                Side by side
              </Button>
            )}
            {!sideBySide && (
              <Button
                type="button"
                size="xs"
                variant={zoomed ? "default" : "outline"}
                onClick={() => setZoomed((prev) => !prev)}
                title={zoomed ? "Fit to view" : "Zoom in for fine details"}
              >
                {zoomed ? (
                  <>
                    <ZoomOut className="mr-1 h-3.5 w-3.5" />
                    Fit
                  </>
                ) : (
                  <>
                    <ZoomIn className="mr-1 h-3.5 w-3.5" />
                    Zoom
                  </>
                )}
              </Button>
            )}
            <a
              href={activeImage.src}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-6 items-center gap-1 rounded-[min(var(--radius-md),10px)] border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              title="Open full resolution image in a new tab"
            >
              <ExternalLink className="h-3 w-3" />
              <span className="hidden sm:inline">Original</span>
            </a>
          </div>
        </div>

        {/* Image stage */}
        {sideBySide && hasMultiple ? (
          <div className="grid max-h-[74vh] grid-cols-1 gap-3 overflow-auto rounded-lg border bg-muted/40 p-3 sm:grid-cols-2">
            {validImages.map((img, idx) => (
              <div
                key={`${img.label}-${idx}`}
                className="flex flex-col items-center gap-1.5"
              >
                <span className="text-[11px] font-medium text-muted-foreground">
                  {img.label}
                </span>
                <div className="flex w-full flex-1 items-center justify-center rounded-md bg-background/60 p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img.src}
                    alt={img.alt || `${title} - ${img.label}`}
                    className="max-h-[62vh] w-auto max-w-full rounded object-contain shadow-sm"
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div
            className={cn(
              "relative flex max-h-[75vh] min-h-[260px] w-full overflow-auto rounded-lg border bg-muted/40 p-3",
              zoomed ? "items-start justify-start" : "items-center justify-center"
            )}
          >
            <button
              type="button"
              onClick={() => setZoomed((prev) => !prev)}
              className={cn(
                "block rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                zoomed ? "cursor-zoom-out" : "cursor-zoom-in"
              )}
              aria-label={
                zoomed
                  ? `Zoom out ${title}`
                  : `Zoom in on ${title} for closer inspection`
              }
              title={zoomed ? "Click to fit" : "Click to zoom in"}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activeImage.src}
                alt={activeImage.alt || title}
                className={cn(
                  "rounded object-contain shadow-md transition-all duration-150",
                  zoomed
                    ? "h-auto w-[min(92vw,760px)] max-w-none"
                    : "max-h-[70vh] w-auto max-w-full"
                )}
              />
            </button>
          </div>
        )}
      </DialogContent>
  );
}

interface EnlargeableCardThumbnailProps {
  src: string;
  alt: string;
  title?: string;
  subtitle?: string;
  label?: string;
  extraImages?: CardLightboxImage[];
  className?: string;
  imgClassName?: string;
}

export function EnlargeableCardThumbnail({
  src,
  alt,
  title,
  subtitle,
  label = "Card Image",
  extraImages = [],
  className,
  imgClassName,
}: EnlargeableCardThumbnailProps) {
  const [open, setOpen] = useState(false);

  const images = useMemo<CardLightboxImage[]>(
    () => [{ src, label, alt }, ...extraImages.filter((i) => Boolean(i.src))],
    [src, label, alt, extraImages]
  );

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        className={cn(
          "group/thumb relative inline-flex shrink-0 cursor-zoom-in overflow-hidden rounded border bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className
        )}
        aria-label={`Enlarge ${title || alt}`}
        title={`Click to enlarge ${title || alt}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          className={cn("object-cover", imgClassName)}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition-all group-hover/thumb:bg-black/35 group-hover/thumb:opacity-100 group-focus-visible/thumb:bg-black/35 group-focus-visible/thumb:opacity-100"
        >
          <ZoomIn className="h-3.5 w-3.5 drop-shadow" />
        </span>
      </button>

      {open && (
        <CardImageLightbox
          open={open}
          onOpenChange={setOpen}
          images={images}
          initialIndex={0}
          title={title || alt}
          subtitle={subtitle}
        />
      )}
    </>
  );
}
