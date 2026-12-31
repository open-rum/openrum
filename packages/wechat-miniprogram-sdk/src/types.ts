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
  /** Synchronous write used during `wx.onAppHide` before the Mini Program suspends. */
  setItemSync?(key: string, value: string): void;
  getItemSync?(key: string): string | null;
  removeItemSync?(key: string): void;
}

export interface HttpResponseLike {
  status: number;
  headers?: Record<string, string | undefined>;
  data?: unknown;
}

export interface HttpRequestInput {
  url: string;
  method: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
}

export type HttpTransportFn = (input: HttpRequestInput) => Promise<HttpResponseLike>;

export interface WxRequestSuccessResult {
  statusCode: number;
  header?: Record<string, string>;
  data?: unknown;
}

export interface WxFailResult {
  errMsg?: string;
}

export interface WxRequestOption {
  url: string;
  method?: string;
  data?: unknown;
  header?: Record<string, string>;
  success?: (res: WxRequestSuccessResult) => void;
  fail?: (err: WxFailResult) => void;
  complete?: (res: unknown) => void;
  [key: string]: unknown;
}

export interface WxUploadFileOption {
  url: string;
  filePath?: string;
  name?: string;
  header?: Record<string, string>;
  success?: (res: { statusCode: number; data?: string }) => void;
  fail?: (err: WxFailResult) => void;
  complete?: (res: unknown) => void;
  [key: string]: unknown;
}

export interface WxDownloadFileOption {
  url: string;
  header?: Record<string, string>;
  success?: (res: { statusCode: number; tempFilePath?: string }) => void;
  fail?: (err: WxFailResult) => void;
  complete?: (res: unknown) => void;
  [key: string]: unknown;
}

export interface WxAccountInfo {
  miniProgram?: {
    appId?: string;
    envVersion?: "develop" | "trial" | "release" | string;
    version?: string;
  };
}

export interface WxDeviceInfo {
  brand?: string;
  model?: string;
  system?: string;
  platform?: string;
}

export interface WxWindowInfo {
  screenWidth?: number;
  screenHeight?: number;
  pixelRatio?: number;
}

export interface WxAppBaseInfo {
  language?: string;
  SDKVersion?: string;
  version?: string;
}

export interface WxSystemInfo extends WxDeviceInfo, WxWindowInfo, WxAppBaseInfo {}

export interface WxPerformanceEntry {
  entryType?: string;
  name?: string;
  duration?: number;
  startTime?: number;
  path?: string;
}

export interface WxPerformanceObserver {
  observe(options: { entryTypes: string[] }): void;
  disconnect(): void;
}

export interface WxLike {
  request?: (options: WxRequestOption) => unknown;
  uploadFile?: (options: WxUploadFileOption) => unknown;
  downloadFile?: (options: WxDownloadFileOption) => unknown;
  getStorageSync?: (key: string) => unknown;
  setStorageSync?: (key: string, data: unknown) => void;
  removeStorageSync?: (key: string) => void;
  getLaunchOptionsSync?: () => { scene?: number };
  getEnterOptionsSync?: () => { scene?: number };
  getAccountInfoSync?: () => WxAccountInfo;
  getDeviceInfo?: () => WxDeviceInfo;
  getWindowInfo?: () => WxWindowInfo;
  getAppBaseInfo?: () => WxAppBaseInfo;
  getSystemInfoSync?: () => WxSystemInfo;
  getNetworkType?: (options: {
    success?: (res: { networkType?: string }) => void;
    fail?: () => void;
  }) => void;
  onNetworkStatusChange?: (
    listener: (res: { isConnected?: boolean; networkType?: string }) => void,
  ) => void;
  offNetworkStatusChange?: (
    listener: (res: { isConnected?: boolean; networkType?: string }) => void,
  ) => void;
  onError?: (listener: (error: unknown) => void) => void;
  offError?: (listener: (error: unknown) => void) => void;
  onUnhandledRejection?: (listener: (res: { reason?: unknown; promise?: unknown }) => void) => void;
  offUnhandledRejection?: (
    listener: (res: { reason?: unknown; promise?: unknown }) => void,
  ) => void;
  onPageNotFound?: (
    listener: (res: {
      path?: string;
      query?: Record<string, unknown>;
      isEntryPage?: boolean;
    }) => void,
  ) => void;
  offPageNotFound?: (
    listener: (res: {
      path?: string;
      query?: Record<string, unknown>;
      isEntryPage?: boolean;
    }) => void,
  ) => void;
  onMemoryWarning?: (listener: (res: { level?: number }) => void) => void;
  offMemoryWarning?: (listener: (res: { level?: number }) => void) => void;
  onAppShow?: (listener: (res?: unknown) => void) => void;
  offAppShow?: (listener: (res?: unknown) => void) => void;
  onAppHide?: (listener: () => void) => void;
  offAppHide?: (listener: () => void) => void;
  getPerformance?: () => {
    createObserver?: (
      callback: (entryList: { getEntries: () => WxPerformanceEntry[] }) => void,
    ) => WxPerformanceObserver;
  };
}

export interface WxPageInstanceLike {
  route?: string;
  __route__?: string;
  is?: string;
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

export interface WeChatMiniProgramClientOptions {
  /** Public Project DSN (`https://<write_key>@<host>/ingest/v1/envelope`). */
  dsn: string;
  /** Deployment environment: development, test, staging, or production. Defaults from `envVersion`. */
  environment?: string;
  /** Mini Program release version; must match uploaded Source Maps. Defaults to `miniProgram.version` if set. */
  release?: string;
  /** Optional build discriminator. */
  dist?: string;
  /** Mini Program AppID used in `app://<appId>/<route>`. Auto-detected via `wx.getAccountInfoSync()` when omitted. */
  appId?: string;
  /** Optional app metadata merged over auto-detected values in `context.app`. */
  app?: Partial<AppContext>;
  /** Optional device metadata merged over auto-detected values in `context.device`. */
  device?: Partial<DeviceContext>;
  /** Session sample rate for page views, custom events, vitals, and logs (0–1). */
  eventSampleRate?: number;
  /** Sample rate for API events (0–1, capped at `eventSampleRate`). */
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
  /** Initial route recorded on startup (defaults to active page route or `/`). */
  initialRoute?: string;
  /** Initial screen title recorded on startup. */
  initialTitle?: string;
  /** URL substrings or regexes that receive W3C `traceparent` headers. */
  tracePropagationTargets?: Array<string | RegExp>;
  /** Override `/api/v1/sdk/config` URL, or set `false` to disable remote config. */
  configEndpoint?: string | false;
  /** Capture `wx.onError`, `wx.onUnhandledRejection`, and `wx.onPageNotFound` automatically (default `true`). */
  captureGlobalErrors?: boolean;
  /** Proxy global `Page` and page-style `Component` lifecycle hooks automatically (default `true`). */
  capturePages?: boolean;
  /** Proxy `wx.request` automatically (default `true`). */
  captureNetwork?: boolean;
  /** Also proxy `wx.uploadFile` and `wx.downloadFile` when `captureNetwork` is enabled (default `false`). */
  captureUploadDownload?: boolean;
  /** Hook `wx.onAppShow` / `wx.onAppHide` for background persistence and session rotation (default `true`). */
  captureAppState?: boolean;
  /** Capture `mobile_vital` startup and render metrics via `wx.getPerformance()` (default `true`). */
  captureVitals?: boolean;
  /** Optional custom storage adapter (defaults to `wx.getStorageSync`/`setStorageSync`/`removeStorageSync`). */
  storage?: QueueStorage;
  /** Optional custom HTTP transport (defaults to `wx.request`). */
  httpRequest?: HttpTransportFn;
  /** Optional `wx` runtime override (useful for unit tests). */
  wx?: WxLike;
  /** Transform or drop any event before sampling and queueing. */
  beforeSend?: BeforeSendHook;
  /** Transform or drop a log event before scrubbing and queueing. */
  beforeSendLog?: BeforeSendLogHook;
  /** Log internal SDK diagnostics to console when `true`. */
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
  storageFailures: number;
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
