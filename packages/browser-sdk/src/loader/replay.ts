import type { OpenRUMClient } from "../client.ts";
import {
  captureRejection,
  captureWindowError,
  type ErrorLikeEvent,
  type RejectionLikeEvent,
} from "../integrations/errors.ts";

/** One queued call: its name, its arguments and when it was made (epoch ms). */
export type LoaderCall = [name: string, args: unknown[], at: number];

/** The global the loader snippet installs as `OpenRUM` until the bundle loads. */
export interface LoaderStub {
  v: number;
  q: LoaderCall[];
  logger: Record<string, (...args: unknown[]) => void>;
  e?: (event: Event) => void;
  [method: string]: unknown;
}

interface LoaderRuntime {
  OpenRUM?: unknown;
  removeEventListener(type: string, listener: EventListener, options?: boolean): void;
}

// Calls held until the first init(): replaying them needs a running client.
const pending: LoaderCall[] = [];

/**
 * Takes over from the loader snippet: stops its listeners, then runs its first
 * queued init(), which replays the rest through replayPending(). Without a
 * queued init the calls wait for the page's own init().
 */
export function drainLoader(
  init: (options: never) => unknown,
  runtime: LoaderRuntime | undefined = typeof window === "undefined" ? undefined : window,
): void {
  const stub = runtime?.OpenRUM as LoaderStub | undefined;
  if (!runtime || !stub || !Array.isArray(stub.q)) return;
  if (stub.e) {
    runtime.removeEventListener("error", stub.e, true);
    runtime.removeEventListener("unhandledrejection", stub.e);
  }
  const calls = stub.q.splice(0);
  const first = calls.findIndex(([name]) => name === "init");
  const [initCall] = first < 0 ? [] : calls.splice(first, 1);
  pending.push(...calls);
  if (initCall) {
    try {
      init(initCall[1][0] as never);
    } catch {
      // init() reports its own failures; the bundle must still finish loading.
    }
  }
}

/** Replays what the loader snippet queued, in order and at the original times. */
export function replayPending(client: OpenRUMClient): void {
  for (const [name, args, at] of pending.splice(0)) {
    client.replayAt(new Date(at).toISOString(), () => {
      if (name === "error") captureWindowError(client, args[0] as ErrorLikeEvent);
      else if (name === "unhandledrejection") {
        captureRejection(client, args[0] as RejectionLikeEvent);
      } else if (name.startsWith("logger.")) {
        const level = name.slice(7) as keyof OpenRUMClient["logger"];
        client.logger[level]?.(...(args as Parameters<OpenRUMClient["logger"][typeof level]>));
      } else if (name === "close") void client.close();
      else if (replayable.has(name)) {
        (client[name as Replayable] as (...values: unknown[]) => void).apply(client, args);
      }
    });
  }
}

type Replayable = "captureEvent" | "setUser" | "setTag" | "setRoute" | "addBreadcrumb";
const replayable = new Set<string>([
  "captureEvent",
  "setUser",
  "setTag",
  "setRoute",
  "addBreadcrumb",
]);
