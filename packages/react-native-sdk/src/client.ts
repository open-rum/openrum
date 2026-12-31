import type {
  APIEvent,
  CustomEvent,
  DeviceContext,
  ErrorEvent,
  EventV1,
  LogEvent,
  LogLevel,
  MobileVitalEvent,
  MobileVitalName,
  PageViewEvent,
} from "@openrum/protocol";
import { fetchRemoteConfig, type RemoteConfig } from "./config.ts";
import { ContextManager } from "./context.ts";
import {
  ErrorLimiter,
  errorKey,
  normalizeErrorLimits,
  type CapturedErrorRecord,
} from "./errorLimits.ts";
import { uuidV4 } from "./ids.ts";
import { installAppStateIntegration } from "./integrations/appState.ts";
import { installGlobalErrorHandlers } from "./integrations/errors.ts";
import { installNetworkIntegration } from "./integrations/network.ts";
import { FrameRateMonitor, rateMobileVital } from "./integrations/vitals.ts";
import { NativeCollector } from "./native.ts";
import { parseNativeDSN, scrubAttributes, scrubMeasurements, scrubText } from "./privacy.ts";
import { resolveRuntime } from "./runtime.ts";
import {
  deterministicFraction,
  normalizeSamplingOptions,
  sampleRateFor,
  sessionSampled,
  shouldSample,
  type SamplingOptions,
} from "./sampling.ts";
import { SDK_VERSION, Transport, storageScope } from "./transport.ts";
import type {
  BreadcrumbInput,
  CaptureCustomEventOptions,
  CaptureErrorOptions,
  DiagnosticsSnapshot,
  LogOptions,
  Logger,
  ReactNativeClientOptions,
} from "./types.ts";

const MODULE_LOADED_AT =
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
const DEFAULT_SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const VALID_ENVIRONMENTS = new Set(["development", "test", "staging", "production"]);

export class ReactNativeClient {
  readonly #options: ReactNativeClientOptions;
  readonly #context: ContextManager;
  readonly #transport: Transport;
  readonly #errorLimiter: ErrorLimiter;
  readonly #cleanups: Array<() => void> = [];
  readonly #configEndpoint: string | null;
  readonly #dsnKey: string;
  readonly #fetchFn: typeof globalThis.fetch;
  #sampling: SamplingOptions;
  #sessionFraction: number;
  #remoteConfig: RemoteConfig | null = null;
  #configTimer?: ReturnType<typeof setTimeout>;
  #throttledErrors = 0;
  #closed = false;
  #screenStartedAt = nowMs();
  #coldStartEmitted = false;
  #screenGeneration = 0;
  #foreground = true;
  #native?: NativeCollector;
  #hydrating: Promise<void>;
  #nativeReady = false;
  #bootstrap: Promise<void>;
  #frameMonitor?: FrameRateMonitor;

  constructor(options: ReactNativeClientOptions) {
    const parsed = parseNativeDSN(options.dsn);
    const environment = VALID_ENVIRONMENTS.has(options.environment ?? "")
      ? options.environment!
      : "production";

    this.#options = options;
    this.#dsnKey = parsed.writeKey;
    this.#fetchFn = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.#sampling = normalizeSamplingOptions({
      eventSampleRate: options.eventSampleRate,
      apiSampleRate: options.apiSampleRate,
      errorSampleRate: options.errorSampleRate,
    });

    const runtime = resolveRuntime(options.runtime);
    this.#foreground =
      options.captureAppState === false ||
      (runtime.currentAppState !== "background" && runtime.currentAppState !== "inactive");
    this.#context = new ContextManager({
      scope: storageScope(parsed.endpoint, parsed.writeKey),
      environment,
      release: options.release,
      dist: options.dist,
      packageName: options.packageName,
      initialRoute: options.initialRoute,
      initialTitle: options.initialTitle,
      device: options.device,
      app: options.app,
      runtime,
      storage: options.storage,
    });
    this.#sessionFraction = deterministicFraction(this.#context.sessionId);

    this.#transport = new Transport({
      endpoint: parsed.endpoint,
      key: parsed.writeKey,
      flushIntervalMs: options.flushIntervalMs,
      fetchFn: this.#fetchFn,
      storage: options.storage,
      debug: options.debug,
    });

    const errorLimits = normalizeErrorLimits({
      errorDedupeWindowMs: options.errorDedupeWindowMs,
      maxErrorsPerMinute: options.maxErrorsPerMinute,
    });
    this.#errorLimiter = new ErrorLimiter(
      errorLimits,
      (first, repeats, lastAt) => this.#emitErrorSummary(first, repeats, lastAt),
      () => Date.now(),
    );

    this.#configEndpoint =
      options.configEndpoint === false
        ? null
        : options.configEndpoint || `${parsed.origin}/api/v1/sdk/config`;

    this.#transport.start();
    if (options.nativeBridge?.monitor) {
      this.#native = new NativeCollector(
        options.nativeBridge.monitor,
        storageScope(parsed.endpoint, parsed.writeKey),
        this.#transport,
        (event) => this.#applyBeforeSend(event),
        () => this.#supportsField("device_context"),
      );
    }
    this.#hydrating = this.#context.hydrateAnonymousId();
    this.#bootstrap = this.#bootstrapAsync();

    // Install integrations
    if (options.captureGlobalErrors !== false) {
      this.#cleanups.push(
        installGlobalErrorHandlers(runtime, (err, errOpts) => this.captureException(err, errOpts)),
      );
    }

    if (options.captureNetwork !== false) {
      const ignoreUrls = [parsed.endpoint];
      if (this.#configEndpoint) ignoreUrls.push(this.#configEndpoint);
      this.#cleanups.push(
        installNetworkIntegration({
          ignoreUrls,
          tracePropagationTargets: options.tracePropagationTargets ?? [],
          getCapture: () => this.#remoteConfig?.capture,
          recordApi: (request, trace) => this.#captureApi(request, trace),
          recordBreadcrumb: (method, url, status, durationMs) => {
            this.addBreadcrumb({
              category: "http",
              message: `${method} ${url}${status !== undefined ? ` (${status})` : ""}`,
              level: status !== undefined && status >= 400 ? "error" : "info",
              data: durationMs !== undefined ? { duration_ms: String(durationMs) } : undefined,
            });
          },
        }),
      );
    }

    if (options.captureAppState !== false) {
      this.#cleanups.push(
        installAppStateIntegration({
          runtime,
          sessionTimeoutMs: options.sessionTimeoutMs ?? DEFAULT_SESSION_TIMEOUT_MS,
          onBackground: () => {
            this.#foreground = false;
            this.#screenGeneration++;
            this.#frameMonitor?.finishWindow();
            this.#frameMonitor?.stop();
            this.#errorLimiter.flush();
            void this.#transport.checkpoint();
            void this.flush();
          },
          onForeground: (rotated) => {
            this.#foreground = true;
            this.#frameMonitor?.start();
            if (rotated) {
              this.#sessionFraction = deterministicFraction(this.#context.sessionId);
              this.#syncNativeBridge();
            }
          },
          setInForeground: (inForeground) => {
            this.#context.setInForeground(inForeground);
            this.#syncMonitor();
          },
          rotateSession: () => {
            this.#context.rotateSession();
          },
        }),
      );
    }

    if (options.captureVitals !== false) {
      this.#frameMonitor = new FrameRateMonitor((slowPct, frozenPct) => {
        this.recordMobileVital("SLOW_FRAME_RATE", slowPct);
        this.recordMobileVital("FROZEN_FRAME_RATE", frozenPct);
      });
      if (this.#foreground) this.#frameMonitor.start();
      this.#cleanups.push(() => this.#frameMonitor?.stop());
    }

    this.#syncNativeBridge();
  }

  async #bootstrapAsync(): Promise<void> {
    await this.#hydrating;
    const remote = this.#configEndpoint ? this.#refreshRemoteConfig() : undefined;
    if (!this.#native || this.#closed) return;
    // Prefer the project cohort, but never depend on connectivity to capture a crash.
    if (remote) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        remote,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 1000);
        }),
      ]);
      clearTimeout(timer);
    }
    this.#nativeReady = true;
    this.#syncMonitor();
  }

  async #refreshRemoteConfig(): Promise<void> {
    if (this.#closed || !this.#configEndpoint) return;
    const config = await fetchRemoteConfig(this.#configEndpoint, this.#dsnKey, this.#fetchFn);
    if (!config && this.#remoteConfig) this.#remoteConfig.capture = undefined;
    if (config && !this.#closed) {
      this.#remoteConfig = config;
      this.#sampling = config.sampling;
      this.#syncMonitor();
      if (config.errorLimits) {
        this.#errorLimiter.options = normalizeErrorLimits(
          config.errorLimits,
          this.#errorLimiter.options,
        );
      }
    }
    if (!this.#closed) {
      const delayMs = (this.#remoteConfig?.refreshAfterSeconds ?? 300) * 1000;
      this.#configTimer = setTimeout(() => {
        void this.#refreshRemoteConfig();
      }, delayMs);
      if (typeof (this.#configTimer as { unref?: () => void }).unref === "function") {
        (this.#configTimer as { unref: () => void }).unref();
      }
    }
  }

  #supportsField(field: string): boolean {
    if (!this.#remoteConfig) return true;
    return this.#remoteConfig.eventFields.has(field);
  }

  #syncMonitor(): void {
    if (!this.#closed && this.#nativeReady)
      this.#native?.sync(
        this.#context.snapshot({ includeDeviceContext: this.#supportsField("device_context") }),
        this.#context.snapshotBreadcrumbs(),
        this.#sampling,
      );
  }

  #syncNativeBridge(): void {
    this.#syncMonitor();
    this.#options.nativeBridge?.syncContext?.({
      sessionId: this.#context.sessionId,
      userId: this.#context.userId,
      tags: this.#context.tags,
      release: this.#context.release,
      dist: this.#context.dist,
      environment: this.#context.environment,
    });
  }

  trackScreen(route: string, title?: string): void {
    if (this.#closed) return;
    const now = nowMs();
    const generation = ++this.#screenGeneration;
    this.#frameMonitor?.finishWindow(now);
    this.#context.setRoute(route, title);
    this.#syncMonitor();
    if (!this.#coldStartEmitted && this.#options.captureVitals !== false) {
      this.#coldStartEmitted = true;
      const coldMs = Math.max(0, Math.round((now - MODULE_LOADED_AT) * 100) / 100);
      this.recordMobileVital("APP_START_COLD", coldMs);
    }

    this.#screenStartedAt = now;
    const navType = this.#supportsField("screen_change") ? "screen_change" : "route_change";
    const event: PageViewEvent = {
      event_id: uuidV4(),
      type: "page_view",
      timestamp: new Date().toISOString(),
      navigation_type: navType,
    };
    this.#enqueueEvent(event);

    if (
      this.#options.captureVitals !== false &&
      this.#foreground &&
      typeof globalThis.requestAnimationFrame === "function"
    ) {
      const started = this.#screenStartedAt;
      globalThis.requestAnimationFrame(() => {
        if (this.#closed || !this.#foreground || generation !== this.#screenGeneration) return;
        const ttid = Math.max(0, Math.round((nowMs() - started) * 100) / 100);
        this.recordMobileVital("TTID", ttid);
      });
    }
  }

  markScreenInteractive(): void {
    if (this.#closed || this.#options.captureVitals === false) return;
    const ttfd = Math.max(0, Math.round((nowMs() - this.#screenStartedAt) * 100) / 100);
    this.recordMobileVital("TTFD", ttfd);
  }

  recordMobileVital(name: MobileVitalName, value: number, delta?: number): void {
    if (this.#closed || !Number.isFinite(value) || value < 0) return;
    if (!this.#supportsField("mobile_vital")) return;
    const event: MobileVitalEvent = {
      event_id: uuidV4(),
      type: "mobile_vital",
      timestamp: new Date().toISOString(),
      metric: {
        name,
        value: Math.round(value * 100) / 100,
        ...(delta !== undefined && Number.isFinite(delta) ? { delta } : {}),
        rating: rateMobileVital(name, value),
      },
    };
    this.#enqueueEvent(event);
  }

  captureException(error: unknown, options: CaptureErrorOptions = {}): void {
    if (this.#closed) return;
    const normalized = normalizeThrownError(error);
    const breadcrumbs = this.#context.snapshotBreadcrumbs();
    const fingerprint = options.fingerprint
      ?.map((item) => scrubText(item, 128))
      .filter(Boolean)
      .slice(0, 10);

    const event: ErrorEvent = {
      event_id: uuidV4(),
      type: "error",
      timestamp: new Date().toISOString(),
      error: {
        name: scrubText(normalized.name || "Error", 128),
        message: scrubText(normalized.message || "Unknown error", 2048),
        ...(normalized.stack ? { stack: scrubText(normalized.stack, 65536) } : {}),
        handled: options.handled ?? true,
        ...(options.mechanism ? { mechanism: scrubText(options.mechanism, 64) } : {}),
      },
      ...(fingerprint && fingerprint.length > 0 ? { fingerprint } : {}),
      ...(breadcrumbs.length > 0 ? { breadcrumbs } : {}),
    };

    const transformed = this.#applyBeforeSend(event);
    if (!transformed || transformed.type !== "error") return;

    const fatal = options.mechanism === "rn.fatal_error";
    const key = (fatal ? "fatal:" : "") + errorKey(transformed);
    if (this.#errorLimiter.repeat(key, transformed.timestamp)) {
      return;
    }

    if (!shouldSample(this.#sessionFraction, "error", this.#sampling)) {
      return;
    }

    if (!this.#errorLimiter.admit()) {
      this.#throttledErrors += 1;
      return;
    }

    const rate = sampleRateFor("error", this.#sampling);
    const enriched: ErrorEvent = {
      ...transformed,
      sample_rate: rate,
      ...(!sessionSampled(this.#sessionFraction, this.#sampling) &&
      this.#supportsField("session_sampled")
        ? { session_sampled: false }
        : {}),
    };
    const context = this.#context.snapshot({
      includeDeviceContext: this.#supportsField("device_context"),
    });
    this.#errorLimiter.track(key, { event: enriched, context });
    this.#transport.enqueue({ event: enriched, context }, fatal);
  }

  captureEvent(name: string, options: CaptureCustomEventOptions = {}): void {
    if (this.#closed) return;
    const cleanName = name.trim().slice(0, 80);
    if (!cleanName) return;
    const attributes = scrubAttributes(options.attributes);
    const measurements = scrubMeasurements(options.measurements);
    const event: CustomEvent = {
      event_id: uuidV4(),
      type: "custom",
      timestamp: new Date().toISOString(),
      name: cleanName,
      ...(attributes ? { attributes } : {}),
      ...(measurements ? { measurements } : {}),
    };
    this.#enqueueEvent(event);
  }

  captureLog(level: LogLevel, message: string, options: LogOptions = {}): void {
    if (this.#closed) return;
    const trimmed = message.trim();
    if (!trimmed) return;
    let event: LogEvent = {
      event_id: uuidV4(),
      type: "log",
      timestamp: new Date().toISOString(),
      level,
      message: scrubText(trimmed, 4096),
      ...(options.logger ? { logger: scrubText(options.logger, 80) } : {}),
      ...(options.attributes ? { attributes: scrubAttributes(options.attributes) } : {}),
    };
    if (this.#options.beforeSendLog) {
      try {
        const next = this.#options.beforeSendLog(event);
        if (!next) return;
        event = {
          ...next,
          message: scrubText(next.message, 4096),
          ...(next.attributes ? { attributes: scrubAttributes(next.attributes) } : {}),
        };
      } catch (err) {
        if (this.#options.debug) console.warn("[OpenRUM] beforeSendLog threw:", err);
      }
    }
    this.#enqueueEvent(event);
  }

  readonly logger: Logger = {
    trace: (message, options) => this.captureLog("trace", message, options),
    debug: (message, options) => this.captureLog("debug", message, options),
    info: (message, options) => this.captureLog("info", message, options),
    warn: (message, options) => this.captureLog("warn", message, options),
    error: (message, options) => this.captureLog("error", message, options),
    fatal: (message, options) => this.captureLog("fatal", message, options),
    log: (level, message, options) => this.captureLog(level, message, options),
  };

  setUser(userId: string | null | undefined): void {
    if (this.#closed) return;
    this.#context.setUser(userId);
    this.#syncNativeBridge();
  }

  setTag(key: string, value: string | null | undefined): void {
    if (this.#closed) return;
    this.#context.setTag(key, value);
    this.#syncNativeBridge();
  }

  updateDeviceContext(patch: Partial<DeviceContext>): void {
    if (this.#closed) return;
    this.#context.updateDevice(patch);
    this.#syncMonitor();
  }

  addBreadcrumb(input: BreadcrumbInput): void {
    if (this.#closed) return;
    const item = this.#context.addBreadcrumb(input);
    this.#options.nativeBridge?.addBreadcrumb?.(item);
    this.#syncMonitor();
  }

  async flush(): Promise<void> {
    this.#errorLimiter.flush();
    if (this.#native) {
      await this.#bootstrap;
      await this.#native.read();
    }
    await this.#transport.flush();
  }

  async revokeConsent(): Promise<void> {
    await this.#shutdown(true);
  }

  async close(): Promise<void> {
    await this.#shutdown(false);
  }

  async #shutdown(purge: boolean): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#native?.stop();
    if (this.#configTimer) clearTimeout(this.#configTimer);
    for (const cleanup of this.#cleanups) {
      cleanup();
    }
    this.#cleanups.length = 0;
    if (purge) {
      this.#errorLimiter.discard();
      await Promise.all([
        this.#native?.purge(),
        this.#transport.purge(),
        this.#hydrating.then(() => this.#context.forgetIdentity()),
      ]);
    } else {
      this.#errorLimiter.flush();
      const delivery = this.#transport.close();
      this.#native?.finish(delivery);
      await delivery;
    }
  }

  diagnostics(): DiagnosticsSnapshot {
    return {
      sdkVersion: SDK_VERSION,
      sessionId: this.#context.sessionId,
      pageId: this.#context.pageId,
      route: this.#context.route,
      queuedEvents: this.#transport.queuedEvents,
      sentEvents: this.#transport.sentEvents,
      droppedEvents: this.#transport.droppedEvents,
      throttledErrors: this.#throttledErrors,
      stopped: this.#transport.stopped,
      remoteConfigVersion: this.#remoteConfig?.version ?? null,
    };
  }

  #captureApi(request: APIEvent["request"], trace?: { trace_id: string; span_id?: string }): void {
    const event: APIEvent = {
      event_id: uuidV4(),
      type: "api",
      timestamp: new Date().toISOString(),
      request,
    };
    this.#enqueueEvent(event, trace);
  }

  #emitErrorSummary(first: CapturedErrorRecord, repeats: number, lastAt: string): void {
    if (!this.#supportsField("repeat_count")) return;
    const summary: ErrorEvent = {
      ...first.event,
      event_id: uuidV4(),
      timestamp: lastAt,
      repeat_count: Math.min(1_000_000, Math.max(1, repeats)),
    };
    this.#transport.enqueue({ event: summary, context: first.context });
  }

  #enqueueEvent(event: EventV1, trace?: { trace_id: string; span_id?: string }): void {
    const transformed = this.#applyBeforeSend(event);
    if (!transformed) return;
    if (!shouldSample(this.#sessionFraction, transformed.type, this.#sampling)) return;

    const rate = sampleRateFor(transformed.type, this.#sampling);
    const enriched: EventV1 = { ...transformed, sample_rate: rate };
    const context = this.#context.snapshot({
      includeDeviceContext: this.#supportsField("device_context"),
      trace,
    });
    this.#transport.enqueue({ event: enriched, context });
  }

  #applyBeforeSend(event: EventV1): EventV1 | null {
    if (!this.#options.beforeSend) return event;
    try {
      const next = this.#options.beforeSend(event);
      return next ?? null;
    } catch (err) {
      if (this.#options.debug) console.warn("[OpenRUM] beforeSend threw:", err);
      return event;
    }
  }
}

function normalizeThrownError(error: unknown): { name: string; message: string; stack?: string } {
  if (error instanceof Error) {
    return {
      name: error.name || "Error",
      message: error.message || String(error),
      stack: error.stack,
    };
  }
  if (typeof error === "string") {
    return { name: "Error", message: error };
  }
  if (error && typeof error === "object") {
    const obj = error as Record<string, unknown>;
    return {
      name: typeof obj.name === "string" ? obj.name : "Error",
      message: typeof obj.message === "string" ? obj.message : safeStringify(error),
      stack: typeof obj.stack === "string" ? obj.stack : undefined,
    };
  }
  return { name: "Error", message: String(error) };
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}
