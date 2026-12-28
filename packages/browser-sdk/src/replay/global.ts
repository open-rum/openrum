import { attachReplay, flushReplay, replayIntegration } from "./index.ts";

export { attachReplay, flushReplay, replayIntegration };

if (typeof window !== "undefined") {
  const host = (window as unknown as { OpenRUM?: Record<string, unknown> }).OpenRUM;
  if (host && typeof host === "object") {
    host.replayIntegration = replayIntegration;
    host.attachReplay = attachReplay;
    host.flushReplay = flushReplay;
  }
}
