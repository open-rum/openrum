import type { DeviceContext, LogLevel } from "@openrum/protocol";
import { ReactNativeClient } from "./client.ts";
import type {
  BreadcrumbInput,
  CaptureCustomEventOptions,
  CaptureErrorOptions,
  DiagnosticsSnapshot,
  LogOptions,
  Logger,
  ReactNativeClientOptions,
} from "./types.ts";

let activeClient: ReactNativeClient | null = null;

export function init(options: ReactNativeClientOptions): ReactNativeClient {
  if (activeClient) {
    void activeClient.close();
  }
  activeClient = new ReactNativeClient(options);
  return activeClient;
}

export function getClient(): ReactNativeClient | null {
  return activeClient;
}

export function trackScreen(route: string, title?: string): void {
  activeClient?.trackScreen(route, title);
}

export function markScreenInteractive(): void {
  activeClient?.markScreenInteractive();
}

export function captureException(error: unknown, options?: CaptureErrorOptions): void {
  activeClient?.captureException(error, options);
}

export function captureEvent(name: string, options?: CaptureCustomEventOptions): void {
  activeClient?.captureEvent(name, options);
}

export function setUser(userId: string | null | undefined): void {
  activeClient?.setUser(userId);
}

export function setTag(key: string, value: string | null | undefined): void {
  activeClient?.setTag(key, value);
}

export function updateDeviceContext(patch: Partial<DeviceContext>): void {
  activeClient?.updateDeviceContext(patch);
}

export function addBreadcrumb(input: BreadcrumbInput): void {
  activeClient?.addBreadcrumb(input);
}

export const logger: Logger = {
  trace: (message, options) => activeClient?.logger.trace(message, options),
  debug: (message, options) => activeClient?.logger.debug(message, options),
  info: (message, options) => activeClient?.logger.info(message, options),
  warn: (message, options) => activeClient?.logger.warn(message, options),
  error: (message, options) => activeClient?.logger.error(message, options),
  fatal: (message, options) => activeClient?.logger.fatal(message, options),
  log: (level: LogLevel, message: string, options?: LogOptions) =>
    activeClient?.logger.log(level, message, options),
};

export async function flush(): Promise<void> {
  await activeClient?.flush();
}

export async function revokeConsent(): Promise<void> {
  const client = activeClient;
  activeClient = null;
  await client?.revokeConsent();
}

export async function close(): Promise<void> {
  const client = activeClient;
  activeClient = null;
  await client?.close();
}

export function diagnostics(): DiagnosticsSnapshot | null {
  return activeClient?.diagnostics() ?? null;
}

export { OpenRUMErrorBoundary, type OpenRUMErrorBoundaryProps } from "./ErrorBoundary.ts";
export { ReactNativeClient } from "./client.ts";
export { fromReactNative, type ReactNativeModuleLike } from "./runtime.ts";
export type {
  BeforeSendHook,
  BeforeSendLogHook,
  BreadcrumbInput,
  CaptureCustomEventOptions,
  CaptureErrorOptions,
  DiagnosticsSnapshot,
  LogOptions,
  Logger,
  NativeBridge,
  QueueStorage,
  ReactNativeClientOptions,
  ReactNativeRuntime,
} from "./types.ts";
