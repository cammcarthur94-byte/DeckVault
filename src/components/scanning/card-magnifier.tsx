"use client";

import { useState, useRef } from "react";
import {
  Maximize2,
  Minimize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
  Columns2,
} from "lucide-react";
import { Button } from "@/components/ui/button";

interface CardMagnifierProps {
  src: string;
  alt: string;
  label?: string;
  compareSrc?: string | null;
  compareLabel?: string;
}

const ZOOM_STEPS = [1, 1.5, 2, 3, 4];

/**
 * Interactive TCG card image viewer with:
 * - Hover-to-magnify 2.75x loupe for reading tiny collector numbers, set symbols & rarity stars
 * - Click-to-expand full-screen lightbox with 1x-4x zoom, wheel zoom, drag-to-pan,
 *   one-click Bottom-Left / Bottom-Right corner focus, and Side-by-Side catalog comparison
 */
export function CardMagnifier({
  src,
  alt,
  label = "Scanned Front",
  compareSrc,
  compareLabel = "Catalog Reference",
}: CardMagnifierProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [zoom, setZoom] = useState(1.5);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [sideBySide, setSideBySide] = useState(false);

  function handleMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
    setHoverPos({ x, y });
  }

  function openLightbox(initialSideBySide = false) {
    setZoom(initialSideBySide ? 1.25 : 1.75);
    setPan({ x: 0, y: 0 });
    setSideBySide(initialSideBySide && Boolean(compareSrc));
    setLightboxOpen(true);
  }

  function focusCorner(corner: "bl" | "br" | "reset") {
    if (corner === "reset") {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    setZoom(3);
    // Shift image so the bottom-left or bottom-right corner sits center-stage
    setPan(corner === "bl" ? { x: 110, y: -150 } : { x: -110, y: -150 });
  }

  function stepZoom(direction: 1 | -1) {
    setZoom((prev) => {
      if (direction === 1) {
        const next = ZOOM_STEPS.find((s) => s > prev);
        return next ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
      }
      const reversed = [...ZOOM_STEPS].reverse();
      const next = reversed.find((s) => s < prev);
      const target = next ?? ZOOM_STEPS[0];
      if (target <= 1) setPan({ x: 0, y: 0 });
      return target;
    });
  }

  function handleWheel(e: React.WheelEvent<HTMLDivElement>) {
    e.preventDefault();
    setZoom((prev) => {
      const delta = e.deltaY < 0 ? 0.35 : -0.35;
      const next = Math.max(1, Math.min(4.5, Number((prev + delta).toFixed(2))));
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }

  function handlePointerDown(e: React.MouseEvent<HTMLDivElement>) {
    if (zoom <= 1) return;
    setDragging(true);
    setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
  }

  function handlePointerMove(e: React.MouseEvent<HTMLDivElement>) {
    if (!dragging) return;
    setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
  }

  function handlePointerUp() {
    setDragging(false);
  }

  return (
    <>
      <div
        ref={containerRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverPos(null)}
        onClick={() => openLightbox(false)}
        className="group relative aspect-[2.5/3.5] w-full overflow-hidden rounded-md border bg-muted flex items-center justify-center cursor-zoom-in select-none"
        title="Hover to magnify · Click to open full-screen zoom"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          className="h-full w-full object-contain transition-opacity duration-150"
          draggable={false}
        />

        {/* Hover-to-magnify loupe overlay */}
        {hoverPos && (
          <div
            className="pointer-events-none absolute inset-0 z-10 bg-no-repeat"
            style={{
              backgroundImage: `url(${src})`,
              backgroundSize: "275%",
              backgroundPosition: `${hoverPos.x}% ${hoverPos.y}%`,
            }}
          />
        )}

        {/* Subtle zoom badge */}
        <div className="pointer-events-none absolute bottom-1.5 right-1.5 z-20 flex items-center gap-1 rounded bg-background/85 px-1.5 py-0.5 text-[10px] font-medium text-foreground shadow-sm border backdrop-blur-sm opacity-90 group-hover:opacity-100">
          <ZoomIn className="h-3 w-3 text-primary" />
          <span>{hoverPos ? "2.75x · Click" : "Zoom"}</span>
        </div>
      </div>

      {/* Full-Screen Inspection Lightbox */}
      {lightboxOpen && (
        <div
          className="fixed inset-0 z-[100] flex flex-col bg-black/90 backdrop-blur-sm"
          onClick={() => setLightboxOpen(false)}
        >
          {/* Top toolbar */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-black/70 px-4 py-2.5 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-semibold truncate">{label}</span>
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[11px] font-mono tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <span className="hidden sm:inline text-[11px] text-white/60">
                Scroll to zoom · Drag to pan
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => focusCorner("bl")}
                title="Zoom into bottom-left (set code / collector # / rarity)"
              >
                Bottom-Left
              </Button>
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => focusCorner("br")}
                title="Zoom into bottom-right (set symbol / collector # / rarity)"
              >
                Bottom-Right
              </Button>
              {compareSrc && (
                <Button
                  type="button"
                  size="xs"
                  variant={sideBySide ? "default" : "secondary"}
                  onClick={() => setSideBySide((v) => !v)}
                >
                  <Columns2 className="mr-1 h-3 w-3" />
                  {sideBySide ? "Single View" : "Side-by-Side"}
                </Button>
              )}
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => stepZoom(-1)}
                disabled={zoom <= 1}
                title="Zoom out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => stepZoom(1)}
                disabled={zoom >= 4}
                title="Zoom in"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => focusCorner("reset")}
                title="Reset zoom & pan"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="xs"
                variant="destructive"
                onClick={() => setLightboxOpen(false)}
                title="Close zoom view"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          {/* Zoom canvas */}
          <div
            className={`flex-1 overflow-hidden flex items-center justify-center p-4 ${
              zoom > 1 ? (dragging ? "cursor-grabbing" : "cursor-grab") : "cursor-default"
            }`}
            onClick={(e) => e.stopPropagation()}
            onWheel={handleWheel}
            onMouseDown={handlePointerDown}
            onMouseMove={handlePointerMove}
            onMouseUp={handlePointerUp}
            onMouseLeave={handlePointerUp}
          >
            {sideBySide && compareSrc ? (
              <div className="grid grid-cols-2 gap-6 max-w-5xl w-full h-full items-center">
                <div className="flex flex-col items-center gap-2 h-full justify-center overflow-hidden">
                  <span className="text-xs font-medium text-white/80">{label}</span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={src}
                    alt={alt}
                    draggable={false}
                    className="max-h-[78vh] w-auto object-contain rounded-lg shadow-2xl transition-transform duration-75"
                    style={{
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    }}
                  />
                </div>
                <div className="flex flex-col items-center gap-2 h-full justify-center overflow-hidden">
                  <span className="text-xs font-medium text-white/80">
                    {compareLabel}
                  </span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={compareSrc}
                    alt={compareLabel}
                    draggable={false}
                    className="max-h-[78vh] w-auto object-contain rounded-lg shadow-2xl transition-transform duration-75"
                    style={{
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    }}
                  />
                </div>
              </div>
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={src}
                alt={alt}
                draggable={false}
                className="max-h-[84vh] max-w-[92vw] object-contain rounded-lg shadow-2xl transition-transform duration-75"
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                }}
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}

// Re-export icons used by callers if needed
export { Maximize2, Minimize2 };
