import type { WxPageInstanceLike } from "../types.ts";
import { getActiveWxRoute } from "../wxRuntime.ts";

export interface PagesIntegrationOptions {
  onPageShow: (route: string) => void;
  onPageReady: (route: string) => void;
  debug?: boolean;
}

type AnyFn = (...args: unknown[]) => unknown;
type PageDef = Record<string, unknown>;
type ComponentDef = Record<string, unknown> & { methods?: Record<string, unknown> };

interface GlobalWithConstructors {
  Page?: (options: PageDef) => unknown;
  Component?: (options: ComponentDef) => unknown;
}

export function installPagesIntegration(options: PagesIntegrationOptions): () => void {
  const g = globalThis as unknown as GlobalWithConstructors;
  const cleanups: Array<() => void> = [];

  if (typeof g.Page === "function") {
    const originalPage = g.Page;
    const wrappedPage = function (this: unknown, definition: PageDef) {
      if (definition && typeof definition === "object") {
        wrapLifecycleMethod(definition, "onShow", (instance) => {
          const route = resolveInstanceRoute(instance);
          if (route) options.onPageShow(route);
        });
        wrapLifecycleMethod(definition, "onReady", (instance) => {
          const route = resolveInstanceRoute(instance);
          if (route) options.onPageReady(route);
        });
      }
      return originalPage.call(this, definition);
    };
    if (assignGlobal(g, "Page", wrappedPage, options.debug)) {
      cleanups.push(() => {
        if (g.Page === wrappedPage) {
          assignGlobal(g, "Page", originalPage, false);
        }
      });
    }
  }

  if (typeof g.Component === "function") {
    const originalComponent = g.Component;
    const wrappedComponent = function (this: unknown, definition: ComponentDef) {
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
          wrapLifecycleMethod(methods, "onShow", (instance) => {
            const route = resolveInstanceRoute(instance);
            if (route) options.onPageShow(route);
          });
          wrapLifecycleMethod(methods, "onReady", (instance) => {
            const route = resolveInstanceRoute(instance);
            if (route) options.onPageReady(route);
          });
        }
      }
      return originalComponent.call(this, definition);
    };
    if (assignGlobal(g, "Component", wrappedComponent, options.debug)) {
      cleanups.push(() => {
        if (g.Component === wrappedComponent) {
          assignGlobal(g, "Component", originalComponent, false);
        }
      });
    }
  }

  return () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
  };
}

function wrapLifecycleMethod(
  target: Record<string, unknown>,
  hookName: "onShow" | "onReady",
  callback: (instance: WxPageInstanceLike) => void,
): void {
  const original = typeof target[hookName] === "function" ? (target[hookName] as AnyFn) : undefined;
  target[hookName] = function (this: WxPageInstanceLike, ...args: unknown[]) {
    try {
      callback(this);
    } catch {
      // Never break user page lifecycle.
    }
    return original ? original.apply(this, args) : undefined;
  };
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
