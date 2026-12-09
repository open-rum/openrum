import type { App, ComponentPublicInstance } from "vue";
import { getClient } from "./index.ts";

/**
 * Vue errors that never reach the window.
 *
 * Vue routes errors from setup, render, lifecycle hooks, watchers and `v-on`
 * handlers to `app.config.errorHandler`; a production build without one only
 * passes them to `console.error`. The plugin reports them and then calls the
 * handler that was installed before it.
 */

export interface OpenRUMVueOptions {
  /**
   * Logs the error to the console when no earlier handler exists, as Vue does
   * without one. Defaults to true.
   */
  logErrors?: boolean;
}

type ErrorHandler = NonNullable<App["config"]["errorHandler"]>;

export const openRUMVue = {
  install(app: App, options: OpenRUMVueOptions = {}): void {
    const previous: ErrorHandler | undefined = app.config.errorHandler;
    app.config.errorHandler = (error, instance, info) => {
      captureVueError(error, instance, info);
      if (previous) previous(error, instance, info);
      else if (options.logErrors !== false) console.error(error);
    };
  },
};

/** Reports an error with its component and Vue's description of where it was thrown. */
export function captureVueError(
  error: unknown,
  instance: ComponentPublicInstance | null | undefined,
  info: string,
): void {
  const trace = componentTrace(instance);
  const where = describeInfo(info);
  getClient()?.captureError(error, {
    mechanism: "vue.error_handler",
    handled: false,
    breadcrumb: {
      category: "vue",
      message: `Error in ${where}${trace.length ? ` of ${trace.join(" < ")}` : ""}`.slice(0, 512),
      level: "error",
      data: { component: trace[0] ?? "", info: where },
    },
  });
}

/** Component names from the one that threw up to the root, at most ten. */
function componentTrace(instance: ComponentPublicInstance | null | undefined): string[] {
  const names: string[] = [];
  for (let current = instance; current && names.length < 10; current = current.$parent) {
    const component = current.$options as { name?: string; __name?: string };
    names.push(component.name || component.__name || (current.$parent ? "Anonymous" : "Root"));
  }
  return names;
}

// Production builds pass `https://vuejs.org/error-reference/#runtime-<code>` as info.
const runtimeCodes: Record<string, string> = {
  sp: "serverPrefetch hook",
  bc: "beforeCreate hook",
  c: "created hook",
  bm: "beforeMount hook",
  m: "mounted hook",
  bu: "beforeUpdate hook",
  u: "updated hook",
  bum: "beforeUnmount hook",
  um: "unmounted hook",
  a: "activated hook",
  da: "deactivated hook",
  ec: "errorCaptured hook",
  rtc: "renderTracked hook",
  rtg: "renderTriggered hook",
  0: "setup function",
  1: "render function",
  2: "watcher getter",
  3: "watcher callback",
  4: "watcher cleanup function",
  5: "native event handler",
  6: "component event handler",
  7: "vnode hook",
  8: "directive hook",
  9: "transition hook",
  10: "app errorHandler",
  11: "app warnHandler",
  12: "ref function",
  13: "async component loader",
  14: "scheduler flush",
  15: "component update",
  16: "app unmount cleanup function",
};

function describeInfo(info: string): string {
  const code = /#runtime-(\w+)$/.exec(info)?.[1];
  return ((code !== undefined && runtimeCodes[code]) || info || "unknown").slice(0, 200);
}
