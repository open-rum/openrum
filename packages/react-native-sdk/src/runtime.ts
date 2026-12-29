import type { ReactNativeRuntime } from "./types.ts";

interface GlobalErrorUtils {
  getGlobalHandler?: () => ((error: unknown, isFatal?: boolean) => void) | undefined;
  setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
}

export interface ReactNativeModuleLike {
  Platform?: {
    OS?: string;
    Version?: string | number;
    isPad?: boolean;
    isTV?: boolean;
  };
  Dimensions?: {
    get?: (dim: "window" | "screen") => { width: number; height: number; scale?: number };
  };
  AppState?: {
    currentState?: string;
    addEventListener?: (
      type: "change",
      listener: (state: string) => void,
    ) => { remove(): void } | (() => void);
  };
}

/**
 * Extracts runtime metadata and AppState hooks from the `react-native` module
 * without hard-coupling the SDK bundle to a specific RN version.
 */
export function fromReactNative(rn: ReactNativeModuleLike): ReactNativeRuntime {
  const screen = rn.Dimensions?.get?.("window");
  return {
    platformOS: rn.Platform?.OS,
    platformVersion: rn.Platform?.Version,
    isPad: rn.Platform?.isPad,
    isTV: rn.Platform?.isTV,
    screen,
    currentAppState: rn.AppState?.currentState,
    addAppStateListener: rn.AppState?.addEventListener
      ? (listener) => rn.AppState!.addEventListener!("change", listener)
      : undefined,
  };
}

/**
 * Resolves the React Native runtime environment without creating a hard
 * bundler-time dependency when tests run in Node.js.
 */
export function resolveRuntime(overrides?: ReactNativeRuntime): ReactNativeRuntime {
  const detected: ReactNativeRuntime = {};
  const g = globalThis as unknown as { ErrorUtils?: GlobalErrorUtils };
  if (g.ErrorUtils) {
    detected.errorUtils = g.ErrorUtils;
  }
  return {
    ...detected,
    ...overrides,
    errorUtils: overrides?.errorUtils ?? detected.errorUtils,
  };
}
