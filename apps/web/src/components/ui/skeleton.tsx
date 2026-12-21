import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Refined daisyUI `skeleton` with soft pulse and consistent field radius. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("skeleton rounded-field", className)}
      aria-hidden="true"
      {...props}
    />
  );
}

/**
 * Wraps a skeleton region with a subtle 110ms anti-flash delay so fast responses
 * never flicker a single frame of placeholder blocks.
 */
function SkeletonGroup({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-skeleton-group="" aria-busy="true" className={className} {...props} />;
}

/**
 * Transitions loaded content in with the transitions.dev 14-skeleton-reveal
 * cross-blur + fade motion (respecting `prefers-reduced-motion`).
 */
function SkeletonReveal({
  loading,
  skeleton,
  children,
  className,
}: {
  loading: boolean;
  skeleton: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  if (loading) return <>{skeleton}</>;
  return <div className={cn("t-skel-reveal", className)}>{children}</div>;
}

const CHART_BAR_HEIGHTS = [34, 58, 46, 72, 62, 84, 52, 68, 76, 48, 64, 54];
const ROW_PRIMARY_WIDTHS = ["w-44", "w-36", "w-52", "w-40", "w-48", "w-32", "w-44"];

/** Compact page title + optional action pill placeholder. */
function PageHeaderSkeleton({
  withDescription = false,
  withAction = true,
}: {
  withDescription?: boolean;
  withAction?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="grid gap-2">
        <Skeleton className="h-7 w-36" />
        {withDescription ? <Skeleton className="h-3.5 w-64 max-w-full" /> : null}
      </div>
      {withAction ? (
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-28" />
        </div>
      ) : null}
    </div>
  );
}

/** Structured KPI card strip matching daisyUI card outlines instead of solid grey slabs. */
function KpiGridSkeleton({ count = 4, className }: { count?: number; className?: string }) {
  return (
    <div
      className={cn(
        "grid gap-3",
        count <= 3
          ? "grid-cols-1 sm:grid-cols-3"
          : count === 4
            ? "grid-cols-2 xl:grid-cols-4"
            : "grid-cols-2 lg:grid-cols-3 xl:grid-cols-6",
        className,
      )}
    >
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="card card-border bg-base-100">
          <div className="card-body gap-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-4 w-10 rounded-full" />
            </div>
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-28" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Structured chart card placeholder with header lines and gentle varied-height bars. */
function ChartCardSkeleton({
  heightClass = "h-48",
  className,
}: {
  heightClass?: string;
  className?: string;
}) {
  return (
    <div className={cn("card card-border bg-base-100", className)}>
      <div className="card-body gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid gap-1.5">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-48 max-w-full" />
          </div>
          <Skeleton className="h-6 w-20" />
        </div>
        <div className={cn("flex items-end gap-2 pt-4", heightClass)}>
          {CHART_BAR_HEIGHTS.map((pct, index) => (
            <Skeleton
              key={index}
              className="flex-1 rounded-t-field rounded-b-none"
              style={{ height: `${pct}%` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Structured table card placeholder with toolbar, column headers, and staggered rows. */
function TableCardSkeleton({
  rows = 6,
  columns = 5,
  withToolbar = true,
  className,
}: {
  rows?: number;
  columns?: number;
  withToolbar?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("card card-border bg-base-100", className)}>
      {withToolbar ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-base-300/70 px-5 py-3.5">
          <div className="grid gap-1.5">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-48 max-w-full" />
          </div>
          <Skeleton className="h-8 w-44" />
        </div>
      ) : null}
      <div className="divide-y divide-base-200/75 px-5 py-1">
        <div className="flex items-center gap-4 py-3">
          <Skeleton className="h-3 w-28" />
          <div className="ml-auto flex items-center gap-6">
            {Array.from({ length: Math.max(1, columns - 1) }, (_, col) => (
              <Skeleton key={col} className="hidden h-3 w-12 sm:block" />
            ))}
          </div>
        </div>
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex items-center gap-4 py-3.5">
            <div className="grid min-w-0 flex-1 gap-1.5">
              <Skeleton
                className={cn(
                  "h-3.5 max-w-full",
                  ROW_PRIMARY_WIDTHS[row % ROW_PRIMARY_WIDTHS.length],
                )}
              />
              <Skeleton className="h-2.5 w-24" />
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-6">
              {Array.from({ length: Math.max(1, columns - 1) }, (_, col) => (
                <Skeleton
                  key={col}
                  className={cn(
                    "h-3.5",
                    col === 0 ? "w-14" : "hidden sm:block",
                    col === 1 ? "w-16" : "w-12",
                  )}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export {
  ChartCardSkeleton,
  KpiGridSkeleton,
  PageHeaderSkeleton,
  Skeleton,
  SkeletonGroup,
  SkeletonReveal,
  TableCardSkeleton,
};
