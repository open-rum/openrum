import type {
  AppContext,
  Attributes,
  DeviceContext,
  EventV1,
  LogEvent,
  LogLevel,
  Measurements,
  MobileVitalName,
} from "@openrum/protocol";

export interface QueueStorage {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem?(key: string): void | Promise<void>;
}

/**
 * Reserved extension point for v0.2 native crash / process-start bridges
 * connecting `@openrum/react-native` to `openrum-ios` or `openrum-android`.
 */
export interface NativeBridge {
  syncContext?(context: {
    sessionId: string;
    userId?: string;
    tags?: Attributes;
    release?: string;
    dist?: string;
    environment: string;
  }): void;
  addBreadcrumb?(breadcrumb: {
    timestamp: string;
    category: string;
    message: string;
    level?: "debug" | "info" | "warning" | "error";
    data?: Attributes;
  }): void;
}

export interface ReactNativeAppStateSubscription {
  remove(): void;
}

export interface ReactNativeRuntime {
  platformOS?: string;
  platformVersion?: string | number;
  androidRelease?: string;
  model?: string;
  manufacturer?: string;
  isPad?: boolean;
  isTV?: boolean;
  screen?: { width: number; height: number; scale?: number };
  locale?: string;
  addAppStateListener?: (
    listener: (state: string) => void,
  ) => ReactNativeAppStateSubscription | (() => void);
  currentAppState?: string;
  errorUtils?: {
    getGlobalHandler?: () => ((error: unknown, isFatal?: boolean) => void) | undefined;
    setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
  };
}

export interface BreadcrumbInput {
  category: string;
  message: string;
  level?: "debug" | "info" | "warning" | "error";
  data?: Attributes;
}

export interface CaptureErrorOptions {
  handled?: boolean;
  mechanism?: string;
  fingerprint?: string[];
}

export interface CaptureCustomEventOptions {
  attributes?: Attributes;
  measurements?: Measurements;
}

export interface LogOptions {
  logger?: string;
  attributes?: Attributes;
}

export type BeforeSendHook = (event: EventV1) => EventV1 | null | undefined;
export type BeforeSendLogHook = (event: LogEvent) => LogEvent | null | undefined;

export interface ReactNativeClientOptions {
  /** Public Project DSN (`https://<write_key>@<host>/ingest/v1/envelope`). */
  dsn: string;
  /** Deployment environment: development, test, staging, or production. */
  environment?: string;
  /** Application release version; must match uploaded Hermes/Metro Source Maps. */
  release?: string;
  /** Optional build discriminator (for example `ios-20400` / `android-20400`). */
  dist?: string;
  /** Application bundle identifier / package name used in `app://<packageName><route>`. */
  packageName?: string;
  /** Optional app metadata reported in `context.app`. */
  app?: Partial<AppContext>;
  /** Optional device metadata merged over auto-detected values in `context.device`. */
  device?: Partial<DeviceContext>;
  /** Session sample rate for page views, custom events, vitals, and logs (0–1). */
  eventSampleRate?: number;
  /** Sample rate for fetch/XHR API events (0–1, capped at `eventSampleRate`). */
  apiSampleRate?: number;
  /** Sample rate for error events (0–1, may exceed `eventSampleRate`). */
  errorSampleRate?: number;
  /** Repeat-folding window in milliseconds (0 disables folding, max 60000). */
  errorDedupeWindowMs?: number;
  /** Maximum distinct error events emitted per minute (1–10000). */
  maxErrorsPerMinute?: number;
  /** Maximum interval between batch flushes in milliseconds. */
  flushIntervalMs?: number;
  /** Background inactivity duration before rotating `session_id` (default 30 min). */
  sessionTimeoutMs?: number;
  /** Initial route recorded on startup (default `/`). */
  initialRoute?: string;
  /** Initial screen title recorded on startup. */
  initialTitle?: string;
  /** URL substrings or regexes that receive W3C `traceparent` headers. */
  tracePropagationTargets?: Array<string | RegExp>;
  /** Override `/api/v1/sdk/config` URL, or set `false` to disable remote config. */
  configEndpoint?: string | false;
  /** Capture unhandled JS errors and Promise rejections automatically (default `true`). */
  captureGlobalErrors?: boolean;
  /** Instrument `global.fetch` and `XMLHttpRequest` automatically (default `true`). */
  captureNetwork?: boolean;
  /** Track `AppState` transitions and flush when backgrounded (default `true`). */
  captureAppState?: boolean;
  /** Emit JS-side `mobile_vital` metrics (cold start TTI, TTID/TTFD, frame rates). */
  captureVitals?: boolean;
  /** Optional persistence adapter (e.g. AsyncStorage or MMKV) for offline queueing and stable anonymous IDs. */
  storage?: QueueStorage;
  /** Optional custom `fetch` implementation (useful for tests or custom networking). */
  fetch?: typeof globalThis.fetch;
  /** Optional runtime overrides (useful for Expo modules or tests). */
  runtime?: ReactNativeRuntime;
  /** Optional v0.2 native bridge hook. */
  nativeBridge?: NativeBridge;
  /** Transform or drop any event before sampling and queueing. */
  beforeSend?: BeforeSendHook;
  /** Transform or drop a log event before scrubbing and queueing. */
  beforeSendLog?: BeforeSendLogHook;
  /** Log internal SDK warnings to console when `true`. */
  debug?: boolean;
}

export interface DiagnosticsSnapshot {
  sdkVersion: string;
  sessionId: string;
  pageId: string;
  route: string;
  queuedEvents: number;
  sentEvents: number;
  droppedEvents: number;
  throttledErrors: number;
  stopped: boolean;
  remoteConfigVersion: number | null;
}

export interface Logger {
  trace(message: string, options?: LogOptions): void;
  debug(message: string, options?: LogOptions): void;
  info(message: string, options?: LogOptions): void;
  warn(message: string, options?: LogOptions): void;
  error(message: string, options?: LogOptions): void;
  fatal(message: string, options?: LogOptions): void;
  log(level: LogLevel, message: string, options?: LogOptions): void;
}

export interface VitalRecordInput {
  name: MobileVitalName;
  value: number;
  delta?: number;
}
