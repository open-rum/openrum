// The loader snippet, built to dist/loader.min.js and inlined in <head> ahead of
// an async SDK <script>. It stands in for the global `OpenRUM` until the bundle
// arrives: calls are queued with their time, and uncaught errors and rejections
// are held as they happen. The bundle replays the queue in drainLoader().
// Keep it tiny and dependency-free; check-sdk-size enforces the byte budget.
import type { LoaderStub } from "./replay.ts";

((w: Window & { OpenRUM?: LoaderStub }) => {
  if (w.OpenRUM) return;
  const q: LoaderStub["q"] = [];
  const stub: LoaderStub = { v: 1, q, logger: {} };
  const queue =
    (name: string) =>
    (...args: unknown[]) => {
      q.push([name, args, Date.now()]);
    };
  for (const name of [
    "init",
    "captureEvent",
    "setUser",
    "setTag",
    "setRoute",
    "addBreadcrumb",
    "close",
  ]) {
    stub[name] = queue(name);
  }
  for (const level of ["trace", "debug", "info", "warn", "error", "fatal"]) {
    stub.logger[level] = queue("logger." + level);
  }
  // Errors after the bundle takes over are the bundle's own; it also removes this.
  stub.e = (event: Event) => {
    if (w.OpenRUM === stub) q.push([event.type, [event], Date.now()]);
  };
  w.addEventListener("error", stub.e, true);
  w.addEventListener("unhandledrejection", stub.e);
  w.OpenRUM = stub;
})(window);
