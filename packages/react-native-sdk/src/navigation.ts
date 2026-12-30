import { addBreadcrumb, trackScreen } from "./index.ts";

export interface NavigationRouteLike {
  name: string;
  key?: string;
  params?: Record<string, unknown>;
  state?: NavigationStateLike;
}

export interface NavigationStateLike {
  index?: number;
  routes: NavigationRouteLike[];
}

export interface NavigationContainerRefLike {
  getCurrentRoute?: () => { name: string; params?: Record<string, unknown> } | undefined;
  getRootState?: () => NavigationStateLike | undefined;
  addListener?: (event: "state", listener: () => void) => (() => void) | void;
}

export interface ReactNavigationIntegrationOptions {
  /** Prefix prepended to screen names when forming the route path (default `"/"`). */
  routePrefix?: string;
  /** Optional custom mapper turning a React Navigation route name into an OpenRUM route. */
  formatRoute?: (name: string) => string;
}

export interface ReactNavigationIntegration {
  /** Attach a React Navigation `NavigationContainerRef` (call inside `onReady`). */
  registerNavigationContainer(ref: NavigationContainerRefLike | null | undefined): () => void;
  /** Manually report a navigation state change (use route templates, e.g. Expo Router `useSegments`). */
  onRouteChange(routeName: string, title?: string): void;
}

export function extractActiveRouteName(state: NavigationStateLike | undefined): string | undefined {
  if (!state || !Array.isArray(state.routes) || state.routes.length === 0) return undefined;
  const index = typeof state.index === "number" ? state.index : state.routes.length - 1;
  const current = state.routes[index] ?? state.routes[state.routes.length - 1];
  if (!current) return undefined;
  if (current.state) {
    return extractActiveRouteName(current.state) ?? current.name;
  }
  return current.name;
}

export function createReactNavigationIntegration(
  options: ReactNavigationIntegrationOptions = {},
): ReactNavigationIntegration {
  let previousRoute: string | undefined;
  const format =
    options.formatRoute ??
    ((name: string) => {
      const cleaned = name.trim();
      if (!cleaned) return "/";
      if (cleaned.startsWith("/")) return cleaned;
      const prefix = options.routePrefix ?? "/";
      return `${prefix.endsWith("/") ? prefix : `${prefix}/`}${cleaned}`;
    });

  const onRouteChange = (routeName: string, title?: string): void => {
    const nextRoute = format(routeName);
    if (nextRoute === previousRoute) return;
    if (previousRoute) {
      addBreadcrumb({
        category: "navigation",
        message: `${previousRoute} -> ${nextRoute}`,
        level: "info",
        data: { from: previousRoute, to: nextRoute },
      });
    }
    previousRoute = nextRoute;
    trackScreen(nextRoute, title ?? routeName);
  };

  const registerNavigationContainer = (
    ref: NavigationContainerRefLike | null | undefined,
  ): (() => void) => {
    if (!ref) return () => {};
    const readName = (): string | undefined =>
      ref.getCurrentRoute?.()?.name ?? extractActiveRouteName(ref.getRootState?.());

    const initial = readName();
    if (initial) onRouteChange(initial);

    const unsubscribe = ref.addListener?.("state", () => {
      const current = readName();
      if (current) onRouteChange(current);
    });
    return typeof unsubscribe === "function" ? unsubscribe : () => {};
  };

  return {
    registerNavigationContainer,
    onRouteChange,
  };
}
