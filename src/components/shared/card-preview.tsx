import { cn } from "@/lib/utils";

interface CardPreviewProps {
  imageUrl?: string | null;
  secondaryImageUrl?: string | null;
  title: string;
  subtitle?: string;
  wrapTitle?: boolean;
  wrapSubtitle?: boolean;
  className?: string;
}

export function CardPreview({
  imageUrl,
  secondaryImageUrl,
  title,
  subtitle,
  wrapTitle = false,
  wrapSubtitle = false,
  className,
}: CardPreviewProps) {
  return (
    <div className={cn("flex items-center gap-2.5 min-w-0", className)}>
      <div className="flex -space-x-2 shrink-0">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl}
            alt={title}
            className="h-11 w-8 rounded border bg-muted object-cover shadow-2xs"
          />
        ) : (
          <div className="h-11 w-8 rounded border bg-muted/70" />
        )}
        {secondaryImageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={secondaryImageUrl}
            alt={`${title} catalog reference`}
            className="h-11 w-8 rounded border bg-muted object-cover shadow-2xs"
          />
        )}
      </div>
      <div className="min-w-0">
        <p
          className={cn(
            "text-xs font-medium text-foreground",
            wrapTitle ? "break-words" : "truncate"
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
      </div>
    </div>
  );
}
