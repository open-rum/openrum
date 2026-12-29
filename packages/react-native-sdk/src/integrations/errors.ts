import type { CaptureErrorOptions, ReactNativeRuntime } from "../types.ts";

export function installGlobalErrorHandlers(
  runtime: ReactNativeRuntime,
  capture: (error: unknown, options: CaptureErrorOptions) => void,
): () => void {
  const cleanups: Array<() => void> = [];

  // 1. Chain React Native's global ErrorUtils handler so RedBox / fatal crash reporting stays intact.
  const errorUtils = runtime.errorUtils;
  if (errorUtils?.getGlobalHandler && errorUtils?.setGlobalHandler) {
    const previous = errorUtils.getGlobalHandler();
    const wrapped = (error: unknown, isFatal?: boolean): void => {
      try {
        capture(error, {
          handled: false,
          mechanism: isFatal ? "rn.fatal_error" : "rn.global_error",
        });
      } catch {
        // Never interfere with the host error handler.
      }
      if (typeof previous === "function") {
        previous(error, isFatal);
      }
    };
    errorUtils.setGlobalHandler(wrapped);
    cleanups.push(() => {
      if (previous) errorUtils.setGlobalHandler?.(previous);
    });
  }

  // 2. Listen for unhandled Promise rejections when the runtime exposes global event listeners.
  const g = globalThis as unknown as {
    addEventListener?: (type: string, listener: (event: { reason?: unknown }) => void) => void;
    removeEventListener?: (type: string, listener: (event: { reason?: unknown }) => void) => void;
  };
  if (typeof g.addEventListener === "function" && typeof g.removeEventListener === "function") {
    const onRejection = (event: { reason?: unknown }): void => {
      capture(event?.reason ?? new Error("Unhandled promise rejection"), {
        handled: false,
        mechanism: "rn.unhandledrejection",
      });
    };
    g.addEventListener("unhandledrejection", onRejection);
    cleanups.push(() => {
      g.removeEventListener?.("unhandledrejection", onRejection);
    });
  }

  return () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
  };
}
