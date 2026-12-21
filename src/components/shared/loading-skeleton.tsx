import { cn } from "@/lib/utils";

export function SkeletonBar({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "animate-pulse rounded-md bg-muted",
        className
      )}
    />
  );
}

export function PageLoadingSkeleton({ cards = 4 }: { cards?: number }) {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <SkeletonBar className="h-7 w-48" />
        <SkeletonBar className="h-4 w-80" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: cards }).map((_, i) => (
          <div key={i} className="rounded-lg border bg-card p-4 space-y-3">
            <SkeletonBar className="h-3.5 w-24" />
            <SkeletonBar className="h-7 w-20" />
            <SkeletonBar className="h-3 w-32" />
          </div>
        ))}
      </div>
      <div className="rounded-lg border bg-card p-4 space-y-3">
        <SkeletonBar className="h-5 w-40" />
        <SkeletonBar className="h-9 w-full" />
        <SkeletonBar className="h-9 w-full" />
        <SkeletonBar className="h-9 w-full" />
      </div>
    </div>
  );
}
