import type { NavigationType } from "@openrum/protocol";
import type { Integration, OpenRUMClient } from "../client.ts";

interface HistoryLike {
  pushState(data: unknown, unused: string, url?: string | URL | null): unknown;
  replaceState(data: unknown, unused: string, url?: string | URL | null): unknown;
}

export interface PageRuntime {
  history: HistoryLike;
  location: { href: string };
  addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions): void;
  removeEventListener(type: string, listener: EventListener, options?: EventListenerOptions): void;
  performance?: { getEntriesByType(type: string): ArrayLike<{ type?: string }> };
}

/**
 * Page views wait until the end of the current task (or `routeWaitMs`) so a
 * router hook that calls `setRoute` for the same navigation names the page
 * view with its template. The page id and URL change at once, so nothing that
 * happens meanwhile is credited to the previous page.
 */
export function pageIntegration(runtime: PageRuntime | undefined = browserRuntime()): Integration {
  return {
    name: "page-views",
    setup(client) {
      if (!runtime) return;
      const pageRuntime = runtime;
      const wait = Math.min(Math.max(Number(client.options.routeWaitMs) || 0, 0), 10_000);
      let pending:
        { type: NavigationType; at: string; timer: ReturnType<typeof setTimeout> } | undefined;

      const send = () => {
        if (!pending) return;
        const { type, at, timer } = pending;
        pending = undefined;
        clearTimeout(timer);
        capturePage(client, type, at);
      };
      const begin = (navigationType: NavigationType, renewPage: boolean) => {
        send();
        try {
          if (renewPage) client.startPage();
          pending = {
            type: navigationType,
            at: new Date().toISOString(),
            timer: setTimeout(send, wait),
          };
        } catch {
          // Public client methods are already guarded; this protects custom client-like wrappers.
        }
      };

      client.onRoute(send);
      begin(readNavigationType(pageRuntime), false);

      const originalPushState = pageRuntime.history.pushState;
      const originalReplaceState = pageRuntime.history.replaceState;
      const onRouteChange = () => begin("route_change", true);
      const onPageShow: EventListener = (event) => {
        if ((event as PageTransitionEvent).persisted) begin("back_forward", true);
      };

      function pushState(this: HistoryLike, ...args: Parameters<HistoryLike["pushState"]>) {
        const before = pageRuntime.location.href;
        const result = originalPushState.apply(this, args);
        if (pageRuntime.location.href !== before) onRouteChange();
        return result;
      }

      function replaceState(this: HistoryLike, ...args: Parameters<HistoryLike["replaceState"]>) {
        const before = pageRuntime.location.href;
        const result = originalReplaceState.apply(this, args);
        if (pageRuntime.location.href !== before) onRouteChange();
        return result;
      }

      pageRuntime.history.pushState = pushState;
      pageRuntime.history.replaceState = replaceState;
      pageRuntime.addEventListener("popstate", onRouteChange);
      pageRuntime.addEventListener("pageshow", onPageShow);
      // Capture phase, so a waiting page view is queued before the sender's
      // own pagehide listener flushes the queue.
      pageRuntime.addEventListener("pagehide", send, { capture: true });

      return () => {
        if (pageRuntime.history.pushState === pushState) {
          pageRuntime.history.pushState = originalPushState;
        }
        if (pageRuntime.history.replaceState === replaceState) {
          pageRuntime.history.replaceState = originalReplaceState;
        }
        pageRuntime.removeEventListener("popstate", onRouteChange);
        pageRuntime.removeEventListener("pageshow", onPageShow);
        pageRuntime.removeEventListener("pagehide", send, { capture: true });
        client.onRoute(undefined);
        send();
      };
    },
  };
}

function capturePage(client: OpenRUMClient, navigationType: NavigationType, at: string): void {
  try {
    const route = client.getContext().page.route;
    client.addBreadcrumb({
      category: "navigation",
      message: navigationType,
      ...(route ? { data: { route } } : {}),
    });
    client.capture({ type: "page_view", navigation_type: navigationType, timestamp: at });
  } catch {
    // Public client methods are already guarded; this protects custom client-like wrappers.
  }
}

function readNavigationType(runtime: PageRuntime): NavigationType {
  try {
    const type = runtime.performance?.getEntriesByType("navigation")[0]?.type;
    if (type === "reload" || type === "back_forward" || type === "prerender") return type;
  } catch {
    // Some privacy modes block access to performance entries.
  }
  return "navigate";
}

function browserRuntime(): PageRuntime | undefined {
  if (typeof window === "undefined") return undefined;
  return window as unknown as PageRuntime;
}
