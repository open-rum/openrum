import { tr } from "@/i18n";
import { useContext, useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { ConsolePage } from "@/components/layout/ConsolePage";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { RouteLoadingInShellContext } from "./routeLoadingContext";

/** The router reveals this fallback only when a route stays pending. */
export function RouteLoading() {
  const inShell = useContext(RouteLoadingInShellContext);

  if (!inShell) {
    return (
      <div data-route-startup="" className="grid min-h-svh place-items-center" role="status">
        <div className="flex flex-col items-center gap-2">
          <span
            className="loading loading-spinner text-(color:--color-primary) motion-reduce:rounded-full motion-reduce:border-2 motion-reduce:border-primary/25 motion-reduce:border-t-primary motion-reduce:bg-transparent motion-reduce:mask-none"
            aria-hidden="true"
          />
          <span className="text-xs text-base-content/70">{tr("正在加载…")}</span>
        </div>
      </div>
    );
  }

  return (
    <ConsolePage
      width="fluid"
      data-route-skeleton=""
      className="flex flex-col gap-4"
      aria-label={tr("正在加载页面")}
      aria-busy="true"
    >
      <Skeleton className="h-8 w-44" aria-hidden="true" />
      <Skeleton className="h-4 w-72 max-w-full" aria-hidden="true" />
      <Skeleton className="mt-3 h-24 w-full" aria-hidden="true" />
      <Skeleton className="h-48 w-full" aria-hidden="true" />
    </ConsolePage>
  );
}

export function RouteProgress() {
  const navigating = useRouterState({
    select: (state) => state.isLoading && state.resolvedLocation !== undefined,
  });
  return navigating ? <DelayedRouteProgress /> : null;
}

function DelayedRouteProgress() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 120);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;
  return (
    <div data-route-progress="" className="absolute inset-x-0 top-full" role="status">
      <span className="sr-only">{tr("正在加载页面…")}</span>
      <Progress className="block h-0.5 rounded-none" aria-hidden="true" />
    </div>
  );
}
