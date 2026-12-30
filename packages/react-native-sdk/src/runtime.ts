import type { ReactNativeRuntime } from "./types.ts";

interface GlobalErrorUtils {
  getGlobalHandler?: () => ((error: unknown, isFatal?: boolean) => void) | undefined;
  setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
}

export interface ReactNativeModuleLike {
  Platform?: {
    OS?: string;
    Version?: string | number;
    constants?: { Release?: string; Model?: string; Manufacturer?: string };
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

declare const require: ((id: string) => unknown) | undefined;

/**
 * Extracts runtime metadata and AppState hooks from a `react-native` module object.
 * Most React Native / Expo apps do not need to call this manually because the SDK
 * auto-detects `react-native` at runtime; it stays exported for custom bundlers and tests.
 */
export function fromReactNative(rn: ReactNativeModuleLike): ReactNativeRuntime {
  const screen = rn.Dimensions?.get?.("window");
  const android = rn.Platform?.OS === "android" ? rn.Platform.constants : undefined;
  return {
    androidRelease: android?.Release,
    model: android?.Model,
    manufacturer: android?.Manufacturer,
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

function detectReactNativeModule(): ReactNativeModuleLike | undefined {
  try {
    // Metro resolves literal `require("react-native")` calls inside React Native / Expo
    // apps, while pure Node ESM test environments leave `require` undefined.
    if (typeof require === "function") {
      return require("react-native") as ReactNativeModuleLike;
    }
  } catch {
    // Running outside React Native (for example in Node tests or web SSR).
  }
  return undefined;
}

/**
 * Resolves the React Native runtime environment automatically via `react-native`
 * and `globalThis.ErrorUtils`, with optional caller overrides taking precedence.
 */
export function resolveRuntime(overrides?: ReactNativeRuntime): ReactNativeRuntime {
  const rnModule = detectReactNativeModule();
  const detected: ReactNativeRuntime = rnModule ? fromReactNative(rnModule) : {};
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
