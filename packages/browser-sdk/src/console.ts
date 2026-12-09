import { OpenRUMClient, resolveClientOptions, type Integration } from "./client.ts";
import { startRemoteConfig } from "./config.ts";
import { pageIntegration } from "./integrations/page.ts";
import { webVitalsIntegration } from "./integrations/webVitals.ts";
import { createBrowserSender } from "./transport/sender.ts";
import type { StorageLike } from "./session.ts";

// These events describe the Console runtime. Request, click and log integrations are
// omitted, and page and error details use only a fixed route template and classification.
export function startConsoleMonitoring(dsn: string, readRoute: () => string): OpenRUMClient {
  const options = resolveClientOptions({
    dsn,
    flushIntervalMs: 3_000,
    integrations: [pageIntegration(), consoleErrors(), webVitalsIntegration()],
  });
  const client = new OpenRUMClient(options, {
    sink: createBrowserSender(options),
    sessionStorage: consoleStorage("sessionStorage"),
    localStorage: consoleStorage("localStorage"),
    pageReader: () => {
      const route = readRoute();
      return { route, url: new URL(route, window.location.origin).href };
    },
  });
  client.registerTeardown(startRemoteConfig(client, options));
  return client;
}

function consoleStorage(name: "sessionStorage" | "localStorage"): StorageLike {
  const scopedKey = (key: string) => `openrum.console.${key}`;
  return {
    getItem: (key) => window[name].getItem(scopedKey(key)),
    setItem: (key, value) => window[name].setItem(scopedKey(key), value),
  };
}

function consoleErrors(): Integration {
  return {
    name: "console-errors",
    setup(client) {
      const capture = (event: Event) => {
        const rejection = event.type === "unhandledrejection";
        const runtime = event instanceof ErrorEvent;
        client.capture({
          type: "error",
          error: {
            name: rejection ? "UnhandledRejection" : runtime ? "RuntimeError" : "ResourceError",
            message: rejection
              ? "Unhandled promise rejection"
              : runtime
                ? "Uncaught browser error"
                : "Console resource could not load",
            handled: false,
            mechanism: rejection ? "unhandledrejection" : runtime ? "window.onerror" : "resource",
          },
        });
      };
      window.addEventListener("error", capture, true);
      window.addEventListener("unhandledrejection", capture);
      return () => {
        window.removeEventListener("error", capture, true);
        window.removeEventListener("unhandledrejection", capture);
      };
    },
  };
}
