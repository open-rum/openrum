import type { WxPageInstanceLike } from "../types.ts";
import { getActiveWxRoute } from "../wxRuntime.ts";

export interface PagesIntegrationOptions {
  onPageShow: (route: string, instance?: WxPageInstanceLike) => void;
  onPageReady: (route: string, instance?: WxPageInstanceLike) => void;
  debug?: boolean;
}

type AnyFn = (...args: unknown[]) => unknown;
type PageDef = Record<string, unknown>;
type ComponentDef = Record<string, unknown> & { methods?: Record<string, unknown> };

interface GlobalWithConstructors {
  Page?: (options: PageDef) => unknown;
  Component?: (options: ComponentDef) => unknown;
}

interface WrappedConstructor<TDef> {
  (options: TDef): unknown;
  __openrumWrapped?: true;
  __openrumOriginal?: (options: TDef) => unknown;
}

interface WrappedLifecycle extends AnyFn {
  __openrumLifecycleWrapped?: true;
}

// Dynamic hook registry so Page/Component definitions registered before a close()
// or revokeConsent() automatically report to a re-initialized client without
// re-wrapping or stacking lifecycle wrappers.
const activeHooks = new Set<PagesIntegrationOptions>();

function dispatchHook(
  hookName: "onPageShow" | "onPageReady",
  instance: WxPageInstanceLike | undefined,
): void {
  if (activeHooks.size === 0) return;
  const route = resolveInstanceRoute(instance);
  if (!route) return;
  for (const hooks of activeHooks) {
    try {
      hooks[hookName](route, instance);
    } catch {
      // Never break user page lifecycle.
    }
  }
}

export function installPagesIntegration(options: PagesIntegrationOptions): () => void {
  const g = globalThis as unknown as GlobalWithConstructors;
  activeHooks.add(options);

  if (typeof g.Page === "function" && !(g.Page as WrappedConstructor<PageDef>).__openrumWrapped) {
    const originalPage = g.Page;
    const wrappedPage: WrappedConstructor<PageDef> = function (
      this: unknown,
      definition: PageDef,
    ) {
      if (definition && typeof definition === "object") {
        wrapLifecycleMethod(definition, "onShow", "onPageShow");
        wrapLifecycleMethod(definition, "onReady", "onPageReady");
      }
      return originalPage.call(this, definition);
    };
    wrappedPage.__openrumWrapped = true;
    wrappedPage.__openrumOriginal = originalPage;
    assignGlobal(g, "Page", wrappedPage, options.debug);
  }

  if (
    typeof g.Component === "function" &&
    !(g.Component as WrappedConstructor<ComponentDef>).__openrumWrapped
  ) {
    const originalComponent = g.Component;
    const wrappedComponent: WrappedConstructor<ComponentDef> = function (
      this: unknown,
      definition: ComponentDef,
    ) {
      if (definition && typeof definition === "object") {
        const methods = definition.methods;
        // Page-style Components declare onLoad/onShow/onReady inside `methods`.
        const looksLikePage =
          methods &&
          typeof methods === "object" &&
          (typeof methods.onLoad === "function" ||
            typeof methods.onShow === "function" ||
            typeof methods.onReady === "function");
        if (looksLikePage) {
          wrapLifecycleMethod(methods, "onShow", "onPageShow");
          wrapLifecycleMethod(methods, "onReady", "onPageReady");
        }
      }
      return originalComponent.call(this, definition);
    };
    wrappedComponent.__openrumWrapped = true;
    wrappedComponent.__openrumOriginal = originalComponent;
    assignGlobal(g, "Component", wrappedComponent, options.debug);
  }

  return () => {
    activeHooks.delete(options);
    if (activeHooks.size > 0) return;

    const currentPage = g.Page as WrappedConstructor<PageDef> | undefined;
    if (currentPage?.__openrumWrapped && currentPage.__openrumOriginal) {
      assignGlobal(g, "Page", currentPage.__openrumOriginal, false);
    }

    const currentComponent = g.Component as WrappedConstructor<ComponentDef> | undefined;
    if (currentComponent?.__openrumWrapped && currentComponent.__openrumOriginal) {
      assignGlobal(g, "Component", currentComponent.__openrumOriginal, false);
    }
  };
}

function wrapLifecycleMethod(
  target: Record<string, unknown>,
  hookName: "onShow" | "onReady",
  dispatchName: "onPageShow" | "onPageReady",
): void {
  const existing = target[hookName];
  if (typeof existing === "function" && (existing as WrappedLifecycle).__openrumLifecycleWrapped) {
    return;
  }
  const original = typeof existing === "function" ? (existing as AnyFn) : undefined;
  const wrapped: WrappedLifecycle = function (this: WxPageInstanceLike, ...args: unknown[]) {
    dispatchHook(dispatchName, this);
    return original ? original.apply(this, args) : undefined;
  };
  wrapped.__openrumLifecycleWrapped = true;
  target[hookName] = wrapped;
}

function resolveInstanceRoute(instance: WxPageInstanceLike | undefined): string | undefined {
  return instance?.route || instance?.__route__ || instance?.is || getActiveWxRoute();
}

function assignGlobal<K extends keyof GlobalWithConstructors>(
  target: GlobalWithConstructors,
  key: K,
  value: GlobalWithConstructors[K],
  debug?: boolean,
): boolean {
  try {
    Object.defineProperty(target, key, {
      configurable: true,
      writable: true,
      enumerable: true,
      value,
    });
    return true;
  } catch {
    try {
      target[key] = value;
      return true;
    } catch (err) {
      if (debug) {
        console.warn(`[OpenRUM] Unable to instrument global ${String(key)}:`, err);
      }
      return false;
    }
  }
}
