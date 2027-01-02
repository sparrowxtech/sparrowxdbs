import * as React from "react";
import { cn } from "@/lib/utils";

function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("motion-safe:animate-pulse rounded-md bg-white/[0.07]", className)}
      {...props}
    />
  );
}

/**
 * Full-page dashboard shell skeleton for Suspense fallbacks & route pending states.
 * Preserves topbar + KPI strip + 2-column card geometry so loading never flashes a blank screen or causes CLS.
 */
function DashboardShellSkeleton({
  kpiCount = 4,
  label = "Loading workspace…",
  className,
}: {
  kpiCount?: 3 | 4;
  label?: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className={cn("min-h-dvh w-full bg-[#000000] text-zinc-400", className)}
    >
      <span className="sr-only">{label}</span>
      {/* Sticky header placeholder */}
      <div className="border-b border-white/[0.08] bg-[#050505]">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Skeleton className="size-7 rounded-lg" />
            <Skeleton className="h-4 w-32" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="hidden sm:block h-8 w-24 rounded-lg" />
            <Skeleton className="h-8 w-20 rounded-lg" />
          </div>
        </div>
      </div>

      {/* Main workspace body */}
      <div className="mx-auto max-w-[1280px] px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2">
            <Skeleton className="h-6 w-52 max-w-full" />
            <Skeleton className="h-3.5 w-72 max-w-full" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-9 w-28 rounded-lg" />
            <Skeleton className="h-9 w-28 rounded-lg" />
          </div>
        </div>

        <div
          className={cn(
            "grid grid-cols-1 sm:grid-cols-2 gap-4",
            kpiCount === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3",
          )}
        >
          {Array.from({ length: kpiCount }).map((_, idx) => (
            <div key={idx} className="rounded-xl border border-white/[0.08] bg-[#050505] p-5 space-y-3">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-7 w-20" />
              <Skeleton className="h-3 w-28" />
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {[0, 1].map((panel) => (
            <div key={panel} className="rounded-xl border border-white/[0.08] bg-[#050505] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3.5 w-16" />
              </div>
              <div className="space-y-3">
                {[0, 1, 2].map((row) => (
                  <div
                    key={row}
                    className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-white/[0.02] px-4 py-3"
                  >
                    <div className="space-y-2 flex-1 min-w-0">
                      <Skeleton className="h-3.5 w-40 max-w-full" />
                      <Skeleton className="h-3 w-56 max-w-full" />
                    </div>
                    <Skeleton className="h-5 w-16 rounded-full shrink-0" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Reusable skeleton list for tables, file vaults, and service lists.
 */
function CardListSkeleton({
  rows = 4,
  label = "Loading items…",
  className,
}: {
  rows?: number;
  label?: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className={cn("divide-y divide-white/[0.06]", className)}
    >
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="px-4 sm:px-5 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <Skeleton className="size-9 rounded-lg shrink-0" />
            <div className="space-y-2 flex-1 min-w-0">
              <Skeleton className="h-3.5 w-44 max-w-[75%]" />
              <Skeleton className="h-3 w-64 max-w-[90%]" />
            </div>
          </div>
          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <Skeleton className="h-8 w-20 rounded-lg" />
            <Skeleton className="h-8 w-20 rounded-lg" />
          </div>
        </div>
      ))}
    </div>
  );
}

export { Skeleton, DashboardShellSkeleton, CardListSkeleton };
