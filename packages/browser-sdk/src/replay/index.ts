import type { Integration, OpenRUMClient } from "../client.ts";
import { getClient } from "../index.ts";
import { ReplayController } from "./controller.ts";
import type { FlushReplayOptions, ReplayIntegrationOptions } from "./types.ts";

export type {
  FlushReplayOptions,
  ReplayEvent,
  ReplayIntegrationOptions,
  ReplayLifecycleState,
  ReplayPrivacyMode,
  ReplayRecorderHandle,
  ReplayRecorderOptions,
  ReplayRuntime,
  ReplaySegmentPayload,
  ReplayTriggerKind,
} from "./types.ts";
export { ReplayRingBuffer } from "./buffer.ts";
export { buildPrivacyRecorderOptions } from "./privacy.ts";
export { ReplayController } from "./controller.ts";

let activeController: ReplayController | undefined;

/**
 * Creates the Session Replay integration for `@openrum/browser`.
 * Pass it to `init({ dsn, replay: replayIntegration() })` or attach it after
 * `init()` via `attachReplay()`.
 */
export function replayIntegration(options: ReplayIntegrationOptions = {}): Integration {
  return {
    name: "replay",
    setup(client: OpenRUMClient) {
      const controller = new ReplayController(client, options);
      activeController = controller;
      const teardown = controller.start();
      return () => {
        teardown();
        if (activeController === controller) {
          activeController = undefined;
        }
      };
    },
  };
}

function resolveActiveClient(): OpenRUMClient | undefined {
  const local = getClient();
  if (local) return local;
  if (typeof window !== "undefined") {
    const globalOpenRUM = (
      window as unknown as { OpenRUM?: { getClient?: () => OpenRUMClient | undefined } }
    ).OpenRUM;
    return globalOpenRUM?.getClient?.();
  }
  return undefined;
}

/**
 * Attaches Session Replay to the currently running `init()` client.
 * Works for both ESM (`@openrum/browser/replay`) and standalone IIFE (`openrum-replay.min.js`)
 * where the main SDK bundle owns `window.OpenRUM.getClient()`.
 */
export function attachReplay(options: ReplayIntegrationOptions = {}): void {
  const client = resolveActiveClient();
  if (!client) return;
  client.addIntegration(replayIntegration(options));
}

/**
 * Manually flushes the current pre-error buffer and starts a short capture
 * window, even when no uncaught JavaScript error occurred.
 */
export function flushReplay(options?: FlushReplayOptions): void {
  activeController?.flush(options);
}
