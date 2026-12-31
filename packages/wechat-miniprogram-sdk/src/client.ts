import type {
  APIEvent,
  CustomEvent,
  DeviceContext,
  ErrorEvent,
  EventContext,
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
import { installPagesIntegration } from "./integrations/pages.ts";
import { installVitalsIntegration, rateMobileVital } from "./integrations/vitals.ts";
import {
  buildAppPageUrl,
  normalizeRoutePath,
  parseMiniProgramDSN,
  scrubAttributes,
  scrubMeasurements,
  scrubText,
} from "./privacy.ts";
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
  HttpTransportFn,
  LogOptions,
  Logger,
  WeChatMiniProgramClientOptions,
  WxPageInstanceLike,
} from "./types.ts";
import {
  createWxHttpRequest,
  createWxStorage,
  getActiveWxRoute,
  mapEnvVersionToEnvironment,
  normalizeWxNetworkType,
  readWxAccountInfo,
  readWxDeviceContext,
  readWxRuntimeTags,
  wxScene,
  resolveWx,
} from "./wxRuntime.ts";

const MODULE_LOADED_AT = nowMs();
const DEFAULT_SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const VITAL_OBSERVER_GRACE_MS = 1_500;
const MAX_RECENT_PAGES = 20;
const VALID_ENVIRONMENTS = new Set(["development", "test", "staging", "production"]);

interface PageTtidState {
  route: string;
  startedAt: number;
  emitted: boolean;
  nativeFirstRenderSeen: boolean;
  possibleNextRender?: { duration: number; at: number };
  contextSnapshot: EventContext;
  pendingRouteMs?: number;
  pendingFallbackMs?: number;
  timer?: ReturnType<typeof setTimeout>;
}

export class WeChatMiniProgramClient {
  private readonly options: WeChatMiniProgramClientOptions;
  private readonly appId: string;
  private readonly identityReady: Promise<void>;
  private readonly context: ContextManager;
  private readonly transport: Transport;
  private readonly errorLimiter: ErrorLimiter;
  private readonly cleanups: Array<() => void> = [];
  private readonly configEndpoint: string | null;
  private readonly dsnKey: string;
  private readonly httpRequest: HttpTransportFn;
  private sampling: SamplingOptions;
  private sessionFraction: number;
  private remoteConfig: RemoteConfig | null = null;
  private configTimer?: ReturnType<typeof setTimeout>;
  private throttledErrors = 0;
  private closed = false;
  private screenStartedAt = nowMs();
  private hasPerformanceObserver = false;
  private coldStartEmitted = false;
  private pendingColdStartFallbackMs: number | null = null;
  private coldStartFallbackTimer?: ReturnType<typeof setTimeout>;
  private readonly pageTtidStates = new WeakMap<object, PageTtidState>();
  private readonly recentPagesByRoute = new Map<string, PageTtidState>();
  private currentPageState: PageTtidState | null = null;
  private readonly earlyFirstRenderByRoute = new Map<string, number>();
  private readonly earlyRouteByRoute = new Map<string, number>();

  constructor(options: WeChatMiniProgramClientOptions) {
    const parsed = parseMiniProgramDSN(options.dsn);
    const wx = resolveWx(options.wx);
    const account = readWxAccountInfo(wx);
    const environment = VALID_ENVIRONMENTS.has(options.environment ?? "")
      ? options.environment!
      : mapEnvVersionToEnvironment(account.envVersion);
    const release = options.release?.trim() || account.version;
    const appId = options.appId?.trim() || account.appId;
    const storage = options.storage ?? createWxStorage(wx);

    // Capture raw wx.request before network instrumentation proxies it.
    this.httpRequest = options.httpRequest ?? createWxHttpRequest(wx);
    this.options = options;
    this.appId = appId || options.app?.package_name?.trim() || "wechat.miniprogram";
    this.dsnKey = parsed.writeKey;
    this.sampling = normalizeSamplingOptions({
      eventSampleRate: options.eventSampleRate,
      apiSampleRate: options.apiSampleRate,
      errorSampleRate: options.errorSampleRate,
    });

    const detectedDevice = readWxDeviceContext(wx);
    const initialRoute = options.initialRoute ?? getActiveWxRoute() ?? "/";
    this.context = new ContextManager({
      scope: storageScope(parsed.endpoint, parsed.writeKey),
      environment,
      release,
      dist: options.dist,
      appId,
      buildType: account.envVersion,
      versionName: account.version,
      initialRoute,
      initialTitle: options.initialTitle,
      detectedDevice,
      device: options.device,
      app: options.app,
      storage,
    });
    Object.assign(
      this.context.runtimeTags,
      readWxRuntimeTags(wx, options.captureAppState !== false),
    );
    this.sessionFraction = deterministicFraction(this.context.sessionId);

    this.transport = new Transport({
      endpoint: parsed.endpoint,
      key: parsed.writeKey,
      flushIntervalMs: options.flushIntervalMs,
      httpRequest: this.httpRequest,
      storage,
      debug: options.debug,
    });

    const errorLimits = normalizeErrorLimits({
      errorDedupeWindowMs: options.errorDedupeWindowMs,
      maxErrorsPerMinute: options.maxErrorsPerMinute,
    });
    this.errorLimiter = new ErrorLimiter(
      errorLimits,
      (first, repeats, lastAt) => this.emitErrorSummary(first, repeats, lastAt),
      () => Date.now(),
    );

    this.configEndpoint =
      options.configEndpoint === false
        ? null
        : options.configEndpoint || `${parsed.origin}/api/v1/sdk/config`;

    this.transport.start();
    this.identityReady = this.context.hydrateAnonymousId();
    void this.bootstrapAsync();

    // Observe network type if available.
    if (wx && typeof wx.getNetworkType === "function") {
      try {
        wx.getNetworkType({
          success: (res) => {
            if (!this.closed && res?.networkType) {
              this.context.updateDetectedDevice({
                network_type: normalizeWxNetworkType(res.networkType),
              });
            }
          },
        });
      } catch {
        // Ignore network type errors.
      }
    }
    if (wx && typeof wx.onNetworkStatusChange === "function") {
      const onNetChange = (res: { isConnected?: boolean; networkType?: string }) => {
        if (this.closed) return;
        const type = res?.isConnected === false ? "none" : normalizeWxNetworkType(res?.networkType);
        this.context.updateDetectedDevice({ network_type: type });
      };
      wx.onNetworkStatusChange(onNetChange);
      this.cleanups.push(() => {
        wx.offNetworkStatusChange?.(onNetChange);
      });
    }

    if (options.captureGlobalErrors !== false) {
      this.cleanups.push(
        installGlobalErrorHandlers(
          wx,
          (err, errOpts) => this.captureException(err, errOpts),
          (crumb) => this.addBreadcrumb(crumb),
        ),
      );
    }

    if (options.captureNetwork !== false) {
      const ignoreUrls = [parsed.endpoint];
      if (this.configEndpoint) ignoreUrls.push(this.configEndpoint);
      this.cleanups.push(
        installNetworkIntegration({
          wx,
          ignoreUrls,
          tracePropagationTargets: options.tracePropagationTargets ?? [],
          captureUploadDownload: options.captureUploadDownload === true,
          debug: options.debug,
          getCapture: () => this.remoteConfig?.capture,
          recordApi: (request, trace) => this.captureApi(request, trace),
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

    if (options.captureVitals !== false) {
      this.cleanups.push(
        installVitalsIntegration({
          wx,
          onObserverReady: () => {
            this.hasPerformanceObserver = true;
          },
          onAppLaunch: (duration) => this.handleObserverColdStart(duration),
          onFirstRender: (duration, path) => this.handleObserverFirstRender(duration, path),
          onRoute: (duration, path) => this.handleObserverRoute(duration, path),
        }),
      );
    }

    if (options.capturePages !== false) {
      this.cleanups.push(
        installPagesIntegration({
          debug: options.debug,
          onPageShow: (route, instance) => {
            this.trackScreenInternal(route, undefined, instance);
          },
          onPageReady: (route, instance) => {
            this.handlePageReady(route, instance);
          },
        }),
      );
    }

    if (options.captureAppState !== false) {
      this.cleanups.push(
        installAppStateIntegration({
          wx,
          sessionTimeoutMs: options.sessionTimeoutMs ?? DEFAULT_SESSION_TIMEOUT_MS,
          onBackground: () => {
            this.flushPendingVitals(false);
            this.errorLimiter.flush();
            // Synchronously persist before WeChat suspends the JS thread, then best-effort flush.
            this.transport.checkpointSync();
            void this.flush();
          },
          onForeground: (rotated, entry) => {
            if (entry !== undefined) {
              const scene = wxScene(entry);
              if (scene) this.context.runtimeTags["wx.scene"] = scene;
              else delete this.context.runtimeTags["wx.scene"];
            }
            if (rotated) {
              this.sessionFraction = deterministicFraction(this.context.sessionId);
            }
            void this.flush();
          },
          setInForeground: (inForeground) => this.context.setInForeground(inForeground),
          rotateSession: () => {
            this.context.rotateSession();
          },
        }),
      );
    }
  }

  private async bootstrapAsync(): Promise<void> {
    await this.identityReady;
    if (this.configEndpoint) {
      await this.refreshRemoteConfig();
    }
  }

  private async refreshRemoteConfig(): Promise<void> {
    if (this.closed || !this.configEndpoint) return;
    const config = await fetchRemoteConfig(this.configEndpoint, this.dsnKey, this.httpRequest);
    if (!config && this.remoteConfig) this.remoteConfig.capture = undefined;
    if (config && !this.closed) {
      this.remoteConfig = config;
      this.sampling = config.sampling;
      if (config.errorLimits) {
        this.errorLimiter.options = normalizeErrorLimits(
          config.errorLimits,
          this.errorLimiter.options,
        );
      }
    }
    if (!this.closed) {
      const delayMs = (this.remoteConfig?.refreshAfterSeconds ?? 300) * 1000;
      this.configTimer = setTimeout(() => {
        void this.refreshRemoteConfig();
      }, delayMs);
      if (typeof (this.configTimer as { unref?: () => void }).unref === "function") {
        (this.configTimer as { unref: () => void }).unref();
      }
    }
  }

  private supportsField(field: string): boolean {
    if (!this.remoteConfig) return true;
    return this.remoteConfig.eventFields.has(field);
  }

  private snapshotContext(): EventContext {
    return this.context.snapshot({
      includeDeviceContext: this.supportsField("device_context"),
    });
  }

  private rememberRecentPage(state: PageTtidState): void {
    this.recentPagesByRoute.delete(state.route);
    this.recentPagesByRoute.set(state.route, state);
    if (this.recentPagesByRoute.size > MAX_RECENT_PAGES) {
      const oldestKey = this.recentPagesByRoute.keys().next().value;
      if (oldestKey !== undefined) this.recentPagesByRoute.delete(oldestKey);
    }
  }

  private handleObserverColdStart(durationMs: number): void {
    if (this.closed || this.coldStartEmitted || this.options.captureVitals === false) return;
    this.clearColdStartFallback();
    this.coldStartEmitted = true;
    this.recordMobileVital("APP_START_COLD", durationMs);
  }

  private scheduleColdStartFallback(fallbackMs: number): void {
    if (this.coldStartEmitted || this.options.captureVitals === false) return;
    if (!this.hasPerformanceObserver) {
      this.coldStartEmitted = true;
      this.recordMobileVital("APP_START_COLD", fallbackMs);
      return;
    }
    if (this.pendingColdStartFallbackMs !== null) return;
    this.pendingColdStartFallbackMs = fallbackMs;
    this.coldStartFallbackTimer = setTimeout(() => {
      this.coldStartFallbackTimer = undefined;
      this.flushPendingColdStart();
    }, VITAL_OBSERVER_GRACE_MS);
    if (typeof (this.coldStartFallbackTimer as { unref?: () => void }).unref === "function") {
      (this.coldStartFallbackTimer as { unref: () => void }).unref();
    }
  }

  private clearColdStartFallback(): void {
    if (this.coldStartFallbackTimer) {
      clearTimeout(this.coldStartFallbackTimer);
      this.coldStartFallbackTimer = undefined;
    }
    this.pendingColdStartFallbackMs = null;
  }

  private flushPendingColdStart(): void {
    if (this.closed || this.coldStartEmitted || this.pendingColdStartFallbackMs === null) {
      this.clearColdStartFallback();
      return;
    }
    const duration = this.pendingColdStartFallbackMs;
    this.clearColdStartFallback();
    this.coldStartEmitted = true;
    this.recordMobileVital("APP_START_COLD", duration);
  }

  private emitPageTtid(state: PageTtidState, durationMs: number, useStateContext: boolean): void {
    if (this.closed || state.emitted || this.options.captureVitals === false) return;
    this.clearPageTtidTimer(state);
    state.pendingRouteMs = undefined;
    state.pendingFallbackMs = undefined;
    state.emitted = true;
    this.recordMobileVital(
      "TTID",
      durationMs,
      undefined,
      useStateContext ? state.contextSnapshot : undefined,
    );
  }

  private clearPageTtidTimer(state: PageTtidState): void {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = undefined;
    }
  }

  private schedulePageTtidFallback(state: PageTtidState): void {
    if (state.emitted || state.timer) return;
    state.timer = setTimeout(() => {
      state.timer = undefined;
      this.flushPageTtid(state, state !== this.currentPageState);
    }, VITAL_OBSERVER_GRACE_MS);
    if (typeof (state.timer as { unref?: () => void }).unref === "function") {
      (state.timer as { unref: () => void }).unref();
    }
  }

  private flushPageTtid(state: PageTtidState | null, useStateContext: boolean): void {
    if (!state || state.emitted || this.closed || this.options.captureVitals === false) {
      if (state) this.clearPageTtidTimer(state);
      return;
    }
    const value = state.pendingRouteMs ?? state.pendingFallbackMs;
    if (value !== undefined) {
      this.emitPageTtid(state, value, useStateContext);
    } else {
      this.clearPageTtidTimer(state);
    }
  }

  private flushPendingVitals(isClosing: boolean): void {
    this.flushPendingColdStart();
    this.flushPageTtid(this.currentPageState, false);
    // Keep unmatched early firstRender entries across ordinary flush() / onAppHide calls
    // so they attach to the upcoming page's onShow instead of being attributed to the
    // currently active unrelated page. Only emit remaining orphans on close(), and always
    // attribute them to their own route.
    if (isClosing && !this.closed && this.options.captureVitals !== false) {
      for (const [route, duration] of this.earlyFirstRenderByRoute) {
        const base = this.snapshotContext();
        const routeContext: EventContext = {
          ...base,
          page: {
            url: buildAppPageUrl(this.appId, route),
            route,
          },
        };
        this.recordMobileVital("TTID", duration, undefined, routeContext);
      }
      this.earlyFirstRenderByRoute.clear();
    }
  }

  private clearAllPendingVitals(): void {
    this.clearColdStartFallback();
    if (this.currentPageState) {
      this.clearPageTtidTimer(this.currentPageState);
      this.currentPageState.pendingRouteMs = undefined;
      this.currentPageState.pendingFallbackMs = undefined;
    }
    for (const state of this.recentPagesByRoute.values()) {
      this.clearPageTtidTimer(state);
      state.pendingRouteMs = undefined;
      state.pendingFallbackMs = undefined;
    }
    this.recentPagesByRoute.clear();
    this.earlyFirstRenderByRoute.clear();
    this.earlyRouteByRoute.clear();
  }

  private handleObserverFirstRender(durationMs: number, rawPath?: string): void {
    if (this.closed || this.options.captureVitals === false) return;
    const path = rawPath ? normalizeRoutePath(rawPath) : undefined;
    const current = this.currentPageState;
    if (current && (!path || current.route === path)) {
      current.nativeFirstRenderSeen = true;
      if (this.recentPagesByRoute.get(current.route) === current) {
        this.recentPagesByRoute.delete(current.route);
      }
      this.emitPageTtid(current, durationMs, false);
      return;
    }
    if (path) {
      const recent = this.recentPagesByRoute.get(path);
      if (recent && !recent.nativeFirstRenderSeen) {
        // A fallback already counted this instance. Keep the ambiguous sample
        // briefly, only for a different instance that actually shows this route.
        if (recent.emitted) {
          recent.possibleNextRender = { duration: durationMs, at: nowMs() };
          return;
        }
        recent.nativeFirstRenderSeen = true;
        this.recentPagesByRoute.delete(path);
        this.emitPageTtid(recent, durationMs, true);
        return;
      }
      this.earlyRouteByRoute.delete(path);
      this.earlyFirstRenderByRoute.set(path, durationMs);
      return;
    }
    this.recordMobileVital("TTID", durationMs);
  }

  private handleObserverRoute(durationMs: number, rawPath?: string): void {
    if (this.closed || this.options.captureVitals === false) return;
    const path = rawPath ? normalizeRoutePath(rawPath) : undefined;
    const current = this.currentPageState;
    if (current && (!path || current.route === path)) {
      if (current.emitted) return;
      current.pendingRouteMs = durationMs;
      this.schedulePageTtidFallback(current);
      return;
    }
    if (path) {
      const recent = this.recentPagesByRoute.get(path);
      if (recent && !recent.nativeFirstRenderSeen) {
        if (!recent.emitted) {
          recent.pendingRouteMs = durationMs;
          this.schedulePageTtidFallback(recent);
        }
        return;
      }
      if (this.earlyFirstRenderByRoute.has(path)) return;
      this.earlyRouteByRoute.set(path, durationMs);
    }
  }

  private handlePageReady(route: string, instance?: WxPageInstanceLike): void {
    if (this.closed || this.options.captureVitals === false) return;
    const normalizedRoute = normalizeRoutePath(route);
    let state =
      instance && typeof instance === "object" ? this.pageTtidStates.get(instance) : undefined;
    if (!state && this.currentPageState && this.currentPageState.route === normalizedRoute) {
      state = this.currentPageState;
    }
    if (!state) {
      state = {
        route: normalizedRoute,
        startedAt: this.screenStartedAt,
        emitted: false,
        nativeFirstRenderSeen: false,
        contextSnapshot: this.snapshotContext(),
      };
      if (instance && typeof instance === "object") {
        this.pageTtidStates.set(instance, state);
      }
      this.rememberRecentPage(state);
      this.currentPageState = state;
    }
    if (state.emitted) return;

    const ttid = Math.max(0, Math.round((nowMs() - state.startedAt) * 100) / 100);
    if (!this.hasPerformanceObserver) {
      this.emitPageTtid(state, ttid, state !== this.currentPageState);
      return;
    }
    state.pendingFallbackMs = ttid;
    this.schedulePageTtidFallback(state);
  }

  trackScreen(route: string, title?: string): void {
    this.trackScreenInternal(route, title);
  }

  private trackScreenInternal(route: string, title?: string, instance?: WxPageInstanceLike): void {
    if (this.closed) return;
    const now = nowMs();

    // Settle the outgoing page's pending TTID BEFORE mutating context to the incoming page,
    // so the outgoing page's TTID is attributed to its own route and page_id.
    const existingState =
      instance && typeof instance === "object" ? this.pageTtidStates.get(instance) : undefined;
    if (this.currentPageState && this.currentPageState !== existingState) {
      this.flushPageTtid(this.currentPageState, true);
    }

    const prevRoute = this.context.route;
    const updated = this.context.setRoute(route, title);

    if (prevRoute !== updated.route) {
      this.addBreadcrumb({
        category: "navigation",
        message: `${prevRoute} -> ${updated.route}`,
        level: "info",
      });
    }

    if (!this.coldStartEmitted && this.options.captureVitals !== false) {
      const coldMs = Math.max(0, Math.round((now - MODULE_LOADED_AT) * 100) / 100);
      this.scheduleColdStartFallback(coldMs);
    }

    // Resolve or create per-page-instance TTID state with the incoming page's context snapshot.
    let nextState = existingState;
    if (!nextState) {
      nextState = {
        route: updated.route,
        startedAt: now,
        emitted: false,
        nativeFirstRenderSeen: false,
        contextSnapshot: this.snapshotContext(),
      };
      if (instance && typeof instance === "object") {
        this.pageTtidStates.set(instance, nextState);
      }
    } else {
      nextState.contextSnapshot = this.snapshotContext();
    }
    const previous = this.recentPagesByRoute.get(updated.route);
    const candidate = previous?.possibleNextRender;
    if (previous) previous.possibleNextRender = undefined;
    this.currentPageState = nextState;

    if (!nextState.emitted) {
      const earlyFirstRender =
        this.earlyFirstRenderByRoute.get(updated.route) ??
        (!existingState && candidate && now - candidate.at <= VITAL_OBSERVER_GRACE_MS
          ? candidate.duration
          : undefined);
      if (earlyFirstRender !== undefined) {
        this.earlyFirstRenderByRoute.delete(updated.route);
        this.earlyRouteByRoute.delete(updated.route);
        nextState.nativeFirstRenderSeen = true;
        this.emitPageTtid(nextState, earlyFirstRender, false);
      } else {
        if (this.earlyRouteByRoute.has(updated.route)) {
          nextState.pendingRouteMs = this.earlyRouteByRoute.get(updated.route);
          this.earlyRouteByRoute.delete(updated.route);
          this.schedulePageTtidFallback(nextState);
        }
        this.rememberRecentPage(nextState);
      }
    }

    this.screenStartedAt = now;
    const navType = this.supportsField("screen_change") ? "screen_change" : "route_change";
    const event: PageViewEvent = {
      event_id: uuidV4(),
      type: "page_view",
      timestamp: new Date().toISOString(),
      navigation_type: navType,
    };
    this.enqueueEvent(event);
  }

  markScreenInteractive(): void {
    if (this.closed || this.options.captureVitals === false) return;
    const ttfd = Math.max(0, Math.round((nowMs() - this.screenStartedAt) * 100) / 100);
    this.recordMobileVital("TTFD", ttfd);
  }

  recordMobileVital(
    name: MobileVitalName,
    value: number,
    delta?: number,
    explicitContext?: EventContext,
  ): void {
    if (this.closed || !Number.isFinite(value) || value < 0) return;
    if (!this.supportsField("mobile_vital")) return;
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
    this.enqueueEvent(event, undefined, explicitContext);
  }

  captureException(error: unknown, options: CaptureErrorOptions = {}): void {
    if (this.closed) return;
    const normalized = normalizeThrownError(error);
    const breadcrumbs = this.context.snapshotBreadcrumbs();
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

    const transformed = this.applyBeforeSend(event);
    if (!transformed || transformed.type !== "error") return;

    const fatal = options.handled === false && options.mechanism === "wx.on_error";
    const key = (fatal ? "fatal:" : "") + errorKey(transformed);
    if (this.errorLimiter.repeat(key, transformed.timestamp)) {
      return;
    }

    if (!shouldSample(this.sessionFraction, "error", this.sampling)) {
      return;
    }

    if (!this.errorLimiter.admit()) {
      this.throttledErrors += 1;
      return;
    }

    const rate = sampleRateFor("error", this.sampling);
    const enriched: ErrorEvent = {
      ...transformed,
      sample_rate: rate,
      ...(!sessionSampled(this.sessionFraction, this.sampling) &&
      this.supportsField("session_sampled")
        ? { session_sampled: false }
        : {}),
    };
    const context = this.snapshotContext();
    this.errorLimiter.track(key, { event: enriched, context });
    this.transport.enqueue({ event: enriched, context }, fatal);
  }

  captureEvent(name: string, options: CaptureCustomEventOptions = {}): void {
    if (this.closed) return;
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
    this.enqueueEvent(event);
  }

  captureLog(level: LogLevel, message: string, options: LogOptions = {}): void {
    if (this.closed) return;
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
    if (this.options.beforeSendLog) {
      try {
        const next = this.options.beforeSendLog(event);
        if (!next) return;
        event = {
          ...next,
          message: scrubText(next.message, 4096),
          ...(next.attributes ? { attributes: scrubAttributes(next.attributes) } : {}),
        };
      } catch (err) {
        if (this.options.debug) console.warn("[OpenRUM] beforeSendLog threw:", err);
      }
    }
    this.enqueueEvent(event);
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
    this.context.setUser(userId);
  }

  setTag(key: string, value: string | null | undefined): void {
    this.context.setTag(key, value);
  }

  updateDeviceContext(patch: Partial<DeviceContext>): void {
    this.context.updateDevice(patch);
  }

  addBreadcrumb(input: BreadcrumbInput): void {
    this.context.addBreadcrumb(input);
  }

  async flush(): Promise<void> {
    this.flushPendingVitals(false);
    this.errorLimiter.flush();
    await this.transport.flush();
  }

  async revokeConsent(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.configTimer) clearTimeout(this.configTimer);
    this.clearAllPendingVitals();
    for (const cleanup of this.cleanups) {
      cleanup();
    }
    this.cleanups.length = 0;
    await this.transport.revokeConsent();
    await this.identityReady;
    await this.context.clearStorage();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.flushPendingVitals(true);
    this.closed = true;
    if (this.configTimer) clearTimeout(this.configTimer);
    this.clearAllPendingVitals();
    for (const cleanup of this.cleanups) {
      cleanup();
    }
    this.cleanups.length = 0;
    this.errorLimiter.flush();
    await this.transport.close();
  }

  diagnostics(): DiagnosticsSnapshot {
    return {
      sdkVersion: SDK_VERSION,
      sessionId: this.context.sessionId,
      pageId: this.context.pageId,
      route: this.context.route,
      queuedEvents: this.transport.queuedEvents,
      sentEvents: this.transport.sentEvents,
      droppedEvents: this.transport.droppedEvents,
      throttledErrors: this.throttledErrors,
      storageFailures: this.transport.storageFailures,
      stopped: this.transport.stopped,
      remoteConfigVersion: this.remoteConfig?.version ?? null,
    };
  }

  private captureApi(
    request: APIEvent["request"],
    trace?: { trace_id: string; span_id?: string },
  ): void {
    const event: APIEvent = {
      event_id: uuidV4(),
      type: "api",
      timestamp: new Date().toISOString(),
      request,
    };
    this.enqueueEvent(event, trace);
  }

  private emitErrorSummary(first: CapturedErrorRecord, repeats: number, lastAt: string): void {
    if (!this.supportsField("repeat_count")) return;
    const summary: ErrorEvent = {
      ...first.event,
      event_id: uuidV4(),
      timestamp: lastAt,
      repeat_count: Math.min(1_000_000, Math.max(1, repeats)),
    };
    this.transport.enqueue({ event: summary, context: first.context });
  }

  private enqueueEvent(
    event: EventV1,
    trace?: { trace_id: string; span_id?: string },
    explicitContext?: EventContext,
  ): void {
    const transformed = this.applyBeforeSend(event);
    if (!transformed) return;
    if (!shouldSample(this.sessionFraction, transformed.type, this.sampling)) return;

    const rate = sampleRateFor(transformed.type, this.sampling);
    const enriched: EventV1 = { ...transformed, sample_rate: rate };
    const context =
      explicitContext ??
      this.context.snapshot({
        includeDeviceContext: this.supportsField("device_context"),
        trace,
      });
    this.transport.enqueue({ event: enriched, context });
  }

  private applyBeforeSend(event: EventV1): EventV1 | null {
    if (!this.options.beforeSend) return event;
    try {
      const next = this.options.beforeSend(event);
      return next ?? null;
    } catch (err) {
      if (this.options.debug) console.warn("[OpenRUM] beforeSend threw:", err);
      return event;
    }
  }
}

const ALLOWED_ERROR_MESSAGE_FIELDS = ["message", "errMsg", "errmsg", "errorMessage"] as const;
const ALLOWED_NUMERIC_ERROR_CODE_FIELDS = ["errCode", "errno", "statusCode", "code"] as const;
const ERROR_NAME_PATTERN = /^[A-Z][A-Za-z0-9_$]{0,62}(?:Error|Exception)$/;

function normalizeThrownError(error: unknown): { name: string; message: string; stack?: string } {
  if (error instanceof Error) {
    return {
      name: error.name || "Error",
      message: error.message || error.name || "Unknown error",
      stack: error.stack,
    };
  }
  if (typeof error === "string") {
    return { name: "Error", message: error };
  }
  if (error === null || error === undefined) {
    return { name: "Error", message: "Unknown error" };
  }
  if (typeof error === "object") {
    const obj = error as Record<string, unknown>;
    const rawName = typeof obj.name === "string" ? obj.name.trim() : "";
    const ctorName = safeConstructorName(error);
    const name = ERROR_NAME_PATTERN.test(rawName)
      ? rawName
      : ctorName && ERROR_NAME_PATTERN.test(ctorName)
        ? ctorName
        : "Error";
    // Never extract `stack` from plain non-Error business objects so arbitrary fields
    // containing timestamps (e.g. `13:26:45`) or secrets can never leak.
    const stack = undefined;

    let message: string | undefined;
    for (const field of ALLOWED_ERROR_MESSAGE_FIELDS) {
      const candidate = obj[field];
      if (typeof candidate === "string" && candidate.trim()) {
        message = candidate.trim();
        break;
      }
    }

    // Only accept numeric error codes so credential strings such as wx.login's `code`
    // can never leak into error messages.
    let codeLabel: string | undefined;
    for (const field of ALLOWED_NUMERIC_ERROR_CODE_FIELDS) {
      const candidate = obj[field];
      if (typeof candidate === "number" && Number.isFinite(candidate)) {
        codeLabel = `${field}: ${candidate}`;
        break;
      }
    }

    if (message) {
      return {
        name,
        message: codeLabel ? `${message} (${codeLabel})` : message,
        stack,
      };
    }

    const typeSummary = Array.isArray(error)
      ? `Non-Error Array captured (length: ${error.length})`
      : `Non-Error ${ctorName || "Object"} captured`;
    return {
      name,
      message: codeLabel ? `${typeSummary} (${codeLabel})` : typeSummary,
      stack,
    };
  }
  return { name: "Error", message: String(error) };
}

function safeConstructorName(value: object): string | undefined {
  try {
    const ctor = (value as { constructor?: { name?: unknown } }).constructor;
    if (typeof ctor?.name === "string" && /^[A-Za-z_$][\w$]{0,63}$/.test(ctor.name)) {
      return ctor.name;
    }
  } catch {
    // Ignore hostile getters.
  }
  return undefined;
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}
