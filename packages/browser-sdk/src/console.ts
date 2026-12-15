import {
  OpenRUMClient,
  resolveClientOptions,
  type EventInput,
  type Integration,
} from "./client.ts";
import { monitoringEndpoints, startRemoteConfig } from "./config.ts";
import { behaviorIntegration } from "./integrations/behavior.ts";
import { fetchIntegration } from "./integrations/fetch.ts";
import { xhrIntegration } from "./integrations/xhr.ts";
import { resourceIntegration } from "./integrations/resources.ts";
import { pageIntegration } from "./integrations/page.ts";
import { webVitalsIntegration } from "./integrations/webVitals.ts";
import { createBrowserSender } from "./transport/sender.ts";
import type { StorageLike } from "./session.ts";

// The built-in project shares the SDK's sampling and feature negotiation, but
// its administrative requests must never opt into reading headers or bodies.
class ConsoleClient extends OpenRUMClient {
  override updateCapture(): void {
    // Ignore remote capture rules, including cached ones.
  }

  override capture(event: EventInput, hint?: { originalException?: unknown }): void {
    if (event.type === "api") {
      const prefix = window.location.origin + "/api/v1/";
      const url = event.request.url;
      // Invitation tokens are path segments, not query parameters.
      if (
        !url.startsWith(prefix) ||
        url.startsWith(prefix + "invitations/") ||
        url === prefix + "console-monitoring" ||
        url === prefix + "sdk/config"
      )
        return;
    }
    if (event.type === "resource") {
      // Vite serves local source files under /@fs/<absolute path>.
      const url = event.resource.url;
      if (
        url.startsWith(window.location.origin + "/@fs/") ||
        url.startsWith(window.location.origin + "/api/") ||
        url.startsWith(window.location.origin + "/ingest/")
      )
        return;
    }
    super.capture(event, hint);
  }
}

export function startConsoleMonitoring(
  dsn: string,
  userId: string,
  readRoute: () => string,
  {
    flushFirstView = false,
    apiSampleRate,
  }: { flushFirstView?: boolean; apiSampleRate?: number } = {},
): OpenRUMClient {
  const options = resolveClientOptions({ dsn, apiSampleRate, flushIntervalMs: 3_000 });
  const ownEndpoints = monitoringEndpoints(options);
  const sender = createBrowserSender(options);
  const client = new ConsoleClient(
    {
      ...options,
      integrations: [
        // Install the authenticated identity before any integration can emit.
        { name: "console-user", setup: (client) => client.setUser(userId) },
        pageIntegration(),
        behaviorIntegration(),
        consoleErrors(),
        webVitalsIntegration(),
        fetchIntegration(ownEndpoints),
        xhrIntegration(ownEndpoints),
        resourceIntegration(ownEndpoints),
      ],
    },
    {
      sink: sender,
      // The same tab can sign in as a different user within the SDK timeout.
      sessionStorage: consoleStorage("sessionStorage", userId),
      localStorage: consoleStorage("localStorage"),
      pageReader: () => {
        const route = readRoute();
        return { route, url: new URL(route, window.location.origin).href };
      },
    },
  );
  client.registerTeardown(
    startRemoteConfig(client, { ...options, bootstrapApiSampleRate: apiSampleRate }),
  );
  if (flushFirstView) {
    // setRoute releases the page integration's pending view. Use the real
    // route and normal sampling, without waiting for the batching interval.
    client.setRoute(readRoute());
    void sender?.flush();
  }
  return client;
}

function consoleStorage(name: "sessionStorage" | "localStorage", userId?: string): StorageLike {
  const prefix = userId ? `openrum.console.${userId}.` : "openrum.console.";
  const scopedKey = (key: string) => prefix + key;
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
        if (!rejection && !runtime) client.resourceError(event.target);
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
