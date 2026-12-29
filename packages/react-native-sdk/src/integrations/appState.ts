import type { ReactNativeRuntime } from "../types.ts";

export interface AppStateIntegrationOptions {
  runtime: ReactNativeRuntime;
  sessionTimeoutMs: number;
  now?: () => number;
  onBackground: () => void;
  onForeground: (rotatedSession: boolean) => void;
  setInForeground: (inForeground: boolean) => void;
  rotateSession: () => void;
}

export function installAppStateIntegration(options: AppStateIntegrationOptions): () => void {
  if (!options.runtime.addAppStateListener) return () => {};
  const now = options.now ?? (() => Date.now());
  let backgroundedAt: number | null = null;

  const subscription = options.runtime.addAppStateListener((nextState) => {
    if (nextState === "background" || nextState === "inactive") {
      if (backgroundedAt === null) {
        backgroundedAt = now();
      }
      options.setInForeground(false);
      options.onBackground();
      return;
    }
    if (nextState === "active") {
      options.setInForeground(true);
      const elapsed = backgroundedAt !== null ? now() - backgroundedAt : 0;
      const shouldRotate = backgroundedAt !== null && elapsed >= options.sessionTimeoutMs;
      backgroundedAt = null;
      if (shouldRotate) {
        options.rotateSession();
      }
      options.onForeground(shouldRotate);
    }
  });

  return () => {
    if (typeof subscription === "function") {
      subscription();
    } else if (subscription && typeof subscription.remove === "function") {
      subscription.remove();
    }
  };
}
