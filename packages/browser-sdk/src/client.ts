import type { ErrorEvent, EventContext, EventV1 } from "@openrum/protocol";
import { parseOpenRUMDSN } from "@openrum/protocol/dsn";
import { ContextManager, type PageReader, type PageSnapshot } from "./context.ts";
import {
  captureCustomEvent,
  sanitizeBreadcrumb,
  type Breadcrumb,
  type BreadcrumbInput,
  type CustomEventInput,
} from "./custom.ts";
import { sanitizeAttribute, sanitizeUserID } from "./privacy/scrub.ts";
import { createLogger, sanitizeLog, type LogInput } from "./logs.ts";
import { consoleLoggingIntegration, type ConsoleLogLevel } from "./integrations/console.ts";
import { describeError } from "./integrations/errors.ts";
import {
  deterministicFraction,
  eventPriority,
  normalizeSamplingOptions,
  sampleRateFor,
  sessionSampled,
  type EventPriority,
  type SamplingOptions,
} from "./sampling.ts";
import {
  ErrorLimiter,
  errorKey,
  normalizeErrorLimits,
  type ErrorLimitOptions,
} from "./errorLimits.ts";
import {
  compileCapture,
  type CaptureSettings,
  type CompiledCapture,
  type CaptureSelection,
} from "./capture.ts";
import { compileFilters, type CompiledFilters, type FilterSettings } from "./filters.ts";
import type { RemoteReplayConfig } from "./config.ts";
import { runSafely, runSafelyAsync, type Diagnostics } from "./safety.ts";
import { createUUID, SessionManager, type SessionDependencies } from "./session.ts";

/** The environments a Project can enable: 开发, 测试, 灰度 and 生产. */
export type Environment = "development" | "test" | "staging" | "production";

const noHeaders: ReadonlySet<string> = new Set();

export interface ClientOptions {
  /** Public connection string copied from the Project's onboarding page. */
  dsn: string;
  /** One of the Project's enabled environments. Defaults to "production". */
  environment?: Environment;
  release?: string;
  dist?: string;
  eventSampleRate?: number;
  apiSampleRate?: number;
  errorSampleRate?: number;
  /**
   * Share of Sessions whose successful static resource loads (scripts,
   * stylesheets, images, fonts) are reported. Defaults to 0.1; failed loads are
   * always reported. Remote configuration overrides it.
   */
  resourceSampleRate?: number;
  /** Report static resource loads and failures. Defaults to true. */
  captureResources?: boolean;
  /**
   * Repeats of one error (same type, message and first stack frame) within this
   * many milliseconds are sent as one count. Defaults to 10 000; 0 turns it off.
   */
  errorDedupeWindowMs?: number;
  /** Errors sent per minute before further ones are dropped. Defaults to 30. */
  maxErrorsPerMinute?: number;
  /**
   * How long a page view waits for `setRoute` before it is sent with the
   * address bar's path. Defaults to 0: the end of the current task.
   */
  routeWaitMs?: number;
  /** Automatically capture privacy-safe interactive element clicks. Defaults to true. */
  captureClicks?: boolean;
  /** @deprecated Compatibility-only; logger calls and captureConsole are independently explicit. */
  enableLogs?: boolean;
  /** Independently opts into selected console methods. Objects are intentionally not serialized. */
  captureConsole?: ConsoleLogLevel[];
  /** Return null to drop a log. Called before the final privacy scrub. */
  beforeSendLog?: (log: LogInput) => LogInput | null;
  /** Changes any event before it is queued, or returns null to drop it. Synchronous. */
  beforeSend?: (event: EventV1, hint: EventHint) => EventV1 | null;
  /** Warns in the console when a callback such as beforeSend throws. Defaults to false. */
  debug?: boolean;
  flushIntervalMs?: number;
  /**
   * @deprecated Ignored. Page-exit data is sent with `fetch` keepalive to the DSN endpoint,
   * because ad blockers drop cross-site sendBeacon requests while reporting success.
   */
  beaconEndpoint?: string;
  /** Defaults to `/api/v1/sdk/config` on the ingest endpoint origin. Set false to disable. */
  configEndpoint?: string | false;
  /** Optional Session Replay integration from `@openrum/browser/replay`. */
  replay?: Integration;
  integrations?: Integration[];
}

export type ResolvedClientOptions = ClientOptions & {
  writeKey: string;
  endpoint: string;
};

export function resolveClientOptions(options: ClientOptions): ResolvedClientOptions {
  return { ...options, ...parseOpenRUMDSN(options.dsn) };
}

export interface ErrorCaptureInput {
  /** Where the error was caught, such as `react.error_boundary`. At most 64 characters. */
  mechanism: string;
  /** True when the application recovered, for example by rendering a fallback. */
  handled: boolean;
  /** Sent with this error only, after the Session's own breadcrumbs. */
  breadcrumb?: BreadcrumbInput;
}

/** What beforeSend receives besides the event. */
export interface EventHint {
  /** The thrown value behind an error event, when there was one. */
  readonly originalException?: unknown;
  /**
   * The Session, page and user the event is sent with. Read-only: changing it
   * changes nothing. Read it only when needed; it is resolved on first access.
   */
  readonly context: EventContext;
}

export interface CapturedEvent {
  context: EventContext;
  event: EventV1;
  priority: EventPriority;
}

export interface EventSink {
  add(captured: CapturedEvent): void;
  close?(): void | Promise<void>;
}

export interface Integration {
  name: string;
  setup(client: OpenRUMClient): void | (() => void);
}

export interface ClientDependencies extends SessionDependencies {
  pageReader?: PageReader;
  sink?: EventSink;
  nowISO?: () => string;
  onClose?: () => void;
}

type OptionalEventBase<Event extends EventV1> = Omit<Event, "event_id" | "timestamp"> &
  Partial<Pick<Event, "event_id" | "timestamp">>;

export type EventInput = EventV1 extends infer Event
  ? Event extends EventV1
    ? OptionalEventBase<Event>
    : never
  : never;

export class OpenRUMClient {
  readonly options: Readonly<
    Required<Pick<ResolvedClientOptions, "environment">> & ResolvedClientOptions
  >;
  readonly #diagnostics: Diagnostics = {
    internalErrors: 0,
    droppedEvents: 0,
    droppedAttributes: 0,
    droppedBreadcrumbs: 0,
    filteredEvents: 0,
    repeatedErrors: 0,
    throttledErrors: 0,
    beforeSendDropped: 0,
    beforeSendErrors: 0,
  };
  readonly #context: ContextManager;
  readonly #sink?: EventSink;
  readonly #nowISO: () => string;
  readonly #randomUUID: () => string;
  readonly #onClose?: () => void;
  #sampling: SamplingOptions;
  readonly #errors: ErrorLimiter;
  readonly #localLimits: ErrorLimitOptions;
  #eventFields: ReadonlySet<string> = noHeaders;
  #fractionOf = "";
  #fraction = 0;
  #onRoute?: () => void;
  #onFields?: () => void;
  #onResourceError?: (target: EventTarget | null) => void;
  #onError?: (event: ErrorEvent, context: EventContext) => void;
  #replayConfig: RemoteReplayConfig | undefined;
  #onReplayConfig?: (config: RemoteReplayConfig | undefined) => void;
  #filters: CompiledFilters | undefined;
  #capture: CompiledCapture | undefined;
  readonly #teardowns: Array<() => void> = [];
  readonly #breadcrumbs: Breadcrumb[] = [];
  readonly #claimedErrors = new WeakSet<object>();
  #state: "running" | "closing" | "closed" = "running";
  #capturingLog = false;
  #replayAt: string | undefined;
  readonly logger = createLogger((log) => this.capture({ type: "log", ...log }));

  constructor(options: ClientOptions, dependencies: ClientDependencies = {}) {
    this.options = Object.freeze({
      ...resolveClientOptions(options),
      environment: options.environment || "production",
    });
    this.#sink = dependencies.sink;
    this.#nowISO = dependencies.nowISO ?? (() => new Date().toISOString());
    this.#randomUUID = dependencies.randomUUID ?? createUUID;
    this.#onClose = dependencies.onClose;
    this.#sampling = normalizeSamplingOptions(this.options);
    this.#localLimits = normalizeErrorLimits(this.options);
    this.#errors = new ErrorLimiter(
      this.#localLimits,
      (first, repeats, lastAt) => {
        // An ingest that predates the field would reject the whole batch; the
        // repeats stay counted in diagnostics instead.
        if (!this.#eventFields.has("repeat_count")) return;
        const event: ErrorEvent = {
          ...(first.event as ErrorEvent),
          event_id: this.#randomUUID(),
          timestamp: lastAt,
          repeat_count: repeats,
        };
        delete event.breadcrumbs;
        this.#sink?.add({ ...first, event });
      },
      dependencies.now ?? Date.now,
    );
    const session = new SessionManager(this.#diagnostics, dependencies);
    this.#context = new ContextManager(
      this.#diagnostics,
      session,
      {
        environment: this.options.environment,
        release: this.options.release,
        dist: this.options.dist,
      },
      dependencies.pageReader,
    );
    const integrations = [...(this.options.integrations ?? [])];
    if (this.options.captureConsole?.length) {
      integrations.push(consoleLoggingIntegration({ levels: this.options.captureConsole }));
    }
    for (const integration of integrations) {
      const teardown = runSafely<ReturnType<Integration["setup"]>>(
        this.#diagnostics,
        undefined,
        () => integration.setup(this),
      );
      if (teardown) this.#teardowns.push(teardown);
    }
  }

  #now(): string {
    return this.#replayAt ?? this.#nowISO();
  }

  /**
   * Runs `operation` with its events and breadcrumbs stamped at `timestamp`.
   * Used to replay calls the loader snippet queued before the SDK arrived.
   * @internal
   */
  replayAt(timestamp: string, operation: () => void): void {
    const previous = this.#replayAt;
    this.#replayAt = timestamp;
    try {
      runSafely(this.#diagnostics, undefined, operation);
    } finally {
      this.#replayAt = previous;
    }
  }

  get state(): "running" | "closed" {
    return this.#state === "running" ? "running" : "closed";
  }

  getContext(): EventContext {
    return this.#context.snapshot();
  }

  startPage(page?: Partial<PageSnapshot>): void {
    runSafely(this.#diagnostics, undefined, () => this.#context.startPage(page));
  }

  /**
   * Names the current page's route with the router's template, such as
   * `/orders/:id`. It applies until the next page view and is sent instead of
   * the address bar's path; a page view still waiting is sent at once.
   */
  setRoute(route: string): void {
    runSafely(this.#diagnostics, undefined, () => {
      if (this.#context.setRoute(route)) this.#onRoute?.();
    });
  }

  /** Lets the page integration hear about setRoute. One listener; undefined removes it. */
  onRoute(listener: (() => void) | undefined): void {
    this.#onRoute = listener;
  }

  setUser(userId: string | undefined): void {
    runSafely(this.#diagnostics, undefined, () => {
      const sanitized = sanitizeUserID(userId);
      if (userId && !sanitized) {
        this.#diagnostics.droppedAttributes += 1;
        return;
      }
      this.#context.setUser(sanitized);
    });
  }

  setTag(key: string, value: string | undefined): void {
    runSafely(this.#diagnostics, undefined, () => {
      if (value === undefined) {
        this.#context.setTag(key, undefined);
        return;
      }
      const sanitized = sanitizeAttribute(key, value);
      if (!sanitized || !this.#context.setTag(sanitized.key, sanitized.value)) {
        this.#diagnostics.droppedAttributes += 1;
      }
    });
  }

  captureEvent(name: string, input: CustomEventInput = {}): void {
    runSafely(this.#diagnostics, undefined, () =>
      captureCustomEvent(this, this.#diagnostics, name, input),
    );
  }

  addBreadcrumb(input: BreadcrumbInput): void {
    runSafely(this.#diagnostics, undefined, () => {
      const breadcrumb = sanitizeBreadcrumb(this.#diagnostics, input, this.#now());
      if (!breadcrumb) return;
      this.#breadcrumbs.push(breadcrumb);
      if (this.#breadcrumbs.length > 50) this.#breadcrumbs.shift();
    });
  }

  /**
   * Marks a thrown object as reported. False when it already was: a framework
   * hook and the window listener can both see one throw, and only the first
   * reports it. Primitives cannot be marked; their repeats fold by error key.
   */
  claimError(value: unknown): boolean {
    if (!value || (typeof value !== "object" && typeof value !== "function")) return true;
    if (this.#claimedErrors.has(value)) return false;
    this.#claimedErrors.add(value);
    return true;
  }

  /**
   * Reports a handled custom error by default, or a framework error with its explicit mechanism,
   * under the same repeat folding, budget and sampling as any other error.
   */
  captureError(
    error: unknown,
    input: ErrorCaptureInput = { mechanism: "custom", handled: true },
  ): void {
    runSafely(this.#diagnostics, undefined, () => {
      if (!this.claimError(error)) return;
      const breadcrumb =
        input.breadcrumb && sanitizeBreadcrumb(this.#diagnostics, input.breadcrumb, this.#now());
      const breadcrumbs = [...this.#breadcrumbs, ...(breadcrumb ? [breadcrumb] : [])].slice(-50);
      this.capture(
        {
          type: "error",
          error: {
            ...describeError(error),
            handled: input.handled,
            mechanism: input.mechanism.slice(0, 64),
          },
          ...(breadcrumbs.length
            ? { breadcrumbs: breadcrumbs.map((crumb) => ({ ...crumb })) }
            : {}),
        },
        { originalException: error },
      );
    });
  }

  /**
   * Sends one event through the pipeline: privacy scrubbing (done by the
   * integration or, for logs, here), beforeSendLog, beforeSend, repeat
   * folding, sampling, project filters, the error budget, then the queue.
   */
  capture(event: EventInput, hint: { originalException?: unknown } = {}): void {
    const isLog = event.type === "log";
    if (isLog && this.#capturingLog) return;
    if (isLog) this.#capturingLog = true;
    try {
      runSafely(this.#diagnostics, undefined, () => {
        if (event.type === "log") {
          let log = sanitizeLog(event, this.#diagnostics);
          if (!log) return;
          if (this.options.beforeSendLog) {
            const filtered = this.options.beforeSendLog(log);
            if (!filtered) return;
            log = sanitizeLog(filtered, this.#diagnostics);
            if (!log) return;
          }
          event = { type: "log", event_id: event.event_id, timestamp: event.timestamp, ...log };
        }
        if (this.#state === "closed" || !this.#sink) {
          this.#diagnostics.droppedEvents += 1;
          return;
        }
        let context: EventContext | undefined;
        const snapshot = () => (context ??= this.#context.snapshot());
        let complete = {
          ...event,
          ...(event.type === "error" && !("breadcrumbs" in event) && this.#breadcrumbs.length
            ? { breadcrumbs: this.#breadcrumbs.map((breadcrumb) => ({ ...breadcrumb })) }
            : {}),
          event_id: event.event_id ?? this.#randomUUID(),
          timestamp: event.timestamp ?? this.#now(),
        } as EventV1;
        // beforeSend sees every event the application could have sent, before
        // repeats are folded or the error budget is charged: an error it drops
        // costs no budget, and one it rewrites is folded by its new message.
        if (this.options.beforeSend) {
          const changed = this.#beforeSend(complete, hint.originalException, snapshot);
          if (!changed) {
            this.#diagnostics.beforeSendDropped += 1;
            return;
          }
          complete = changed;
        }
        // Repeats are counted before the context snapshot, which writes session
        // storage: an error storm must stay cheap on the main thread.
        const key = complete.type === "error" ? errorKey(complete) : "";
        if (key && this.#errors.repeat(key, complete.timestamp)) {
          this.#diagnostics.repeatedErrors += 1;
          return;
        }
        snapshot();
        const resolved = context as EventContext;
        if (resolved.session_id !== this.#fractionOf) {
          this.#fractionOf = resolved.session_id;
          this.#fraction = deterministicFraction(resolved.session_id);
        }
        // A failed resource load is kept like an error, at the error rate
        // (100% by default, lowered by an emergency cap), so the failure rate
        // holds at any resourceSampleRate. An ingest that predates resource
        // events would reject the whole batch.
        const rate =
          complete.type === "resource" && !complete.resource.success
            ? this.#sampling.errorSampleRate
            : sampleRateFor(complete.type, this.#sampling);
        if (this.#fraction >= rate || (complete.type === "resource" && !this.acceptsResources())) {
          this.#diagnostics.droppedEvents += 1;
          return;
        }
        // Skipping an upload the consumer would discard anyway. The consumer
        // still applies the full rule set, so this only saves bandwidth.
        if (this.#filters?.shouldDrop(complete, resolved)) {
          this.#diagnostics.filteredEvents += 1;
          return;
        }
        if (key && !this.#errors.admit()) {
          this.#diagnostics.throttledErrors += 1;
          return;
        }
        complete = {
          ...complete,
          sample_rate: rate,
          ...(key &&
          this.#eventFields.has("session_sampled") &&
          !sessionSampled(this.#fraction, this.#sampling)
            ? { session_sampled: false }
            : {}),
        } as EventV1;
        const captured = {
          context: resolved,
          event: complete,
          priority: eventPriority(complete.type),
        };
        this.#sink.add(captured);
        if (key) {
          this.#errors.track(key, captured);
          this.#onError?.(complete as ErrorEvent, resolved);
        }
      });
    } finally {
      if (isLog) this.#capturingLog = false;
    }
  }

  /**
   * Runs beforeSend on a copy, so a callback that throws halfway leaves the
   * original intact. Null drops the event; anything that is not an event of
   * the same type keeps the original.
   */
  #beforeSend(
    event: EventV1,
    originalException: unknown,
    context: () => EventContext,
  ): EventV1 | null {
    const beforeSend = this.options.beforeSend as NonNullable<ClientOptions["beforeSend"]>;
    let result: EventV1 | null;
    try {
      const hint: EventHint = {
        ...(originalException === undefined ? {} : { originalException }),
        get context() {
          return context();
        },
      };
      result = beforeSend(structuredClone(event), hint);
    } catch (error) {
      this.#diagnostics.beforeSendErrors += 1;
      this.#warn("beforeSend threw; the event is sent unchanged.", error);
      return event;
    }
    if (result === null) return null;
    if (!result || typeof result !== "object" || result.type !== event.type) {
      this.#diagnostics.beforeSendErrors += 1;
      this.#warn(
        "beforeSend must return an event of the same type or null; the event is sent unchanged.",
        result,
      );
      return event;
    }
    return {
      ...result,
      event_id: typeof result.event_id === "string" ? result.event_id : event.event_id,
      timestamp: typeof result.timestamp === "string" ? result.timestamp : event.timestamp,
    };
  }

  #warn(message: string, detail: unknown): void {
    if (!this.options.debug || typeof console === "undefined") return;
    try {
      console.warn(`[OpenRUM] ${message}`, detail);
    } catch {
      // A console replaced by the page must not break capture.
    }
  }

  diagnostics(): Readonly<Diagnostics> {
    return { ...this.#diagnostics };
  }

  /**
   * Replaces the client-side filter set. Called by remote configuration; a
   * document the SDK cannot parse leaves the previous set untouched rather
   * than clearing it, so a bad response cannot quietly re-enable uploads the
   * project asked to stop.
   */
  updateFilters(settings: FilterSettings | undefined): void {
    runSafely(this.#diagnostics, undefined, () => {
      this.#filters = compileFilters(settings);
    });
  }

  /**
   * Replaces the API header capture rules. Called by remote configuration. Unlike the
   * filters, an unreadable document is applied as "no rules": stale rules would keep
   * reading headers a project had switched off.
   */
  updateCapture(settings: CaptureSettings | undefined): void {
    runSafely(this.#diagnostics, undefined, () => {
      this.#capture = compileCapture(settings);
    });
  }

  /** What to read for one request, or undefined when the project opted in to nothing. */
  captureSelection(method: string, url: string): CaptureSelection | undefined {
    return runSafely<CaptureSelection | undefined>(this.#diagnostics, undefined, () =>
      this.#capture?.select(method, url),
    );
  }

  /** Request header names XMLHttpRequest must record as they are set. Empty by default. */
  capturableRequestHeaders(): ReadonlySet<string> {
    return this.#capture?.requestNames ?? noHeaders;
  }

  updateSampling(options: Partial<SamplingOptions>): void {
    runSafely(this.#diagnostics, undefined, () => {
      this.#sampling = normalizeSamplingOptions({ ...this.#sampling, ...options });
    });
  }

  sampling(): Readonly<SamplingOptions> {
    return { ...this.#sampling };
  }

  /**
   * Applies remote error limits over the init options, and records which
   * optional event fields the ingest accepts. A limit the response leaves out
   * falls back to the init option.
   */
  updateErrorLimits(limits: Partial<ErrorLimitOptions>, eventFields: readonly string[] = []): void {
    runSafely(this.#diagnostics, undefined, () => {
      this.#errors.options = normalizeErrorLimits(limits, this.#localLimits);
      this.#eventFields = new Set(eventFields);
      this.#onFields?.();
    });
  }

  /** True once the ingest lists the `resource` event type in its configuration. */
  acceptsResources(): boolean {
    return this.#eventFields.has("resource");
  }

  /** Lets the resource integration hear when the accepted event fields change. One listener. */
  onEventFields(listener: (() => void) | undefined): void {
    this.#onFields = listener;
  }

  /** Lets the resource integration hear about failed element loads. One listener. */
  onResourceError(listener: ((target: EventTarget | null) => void) | undefined): void {
    this.#onResourceError = listener;
  }

  /** Lets the replay integration react when an error event is accepted. One listener. */
  onErrorEvent(listener: ((event: ErrorEvent, context: EventContext) => void) | undefined): void {
    this.#onError = listener;
  }

  /** Updates the remote Session Replay configuration received from /api/v1/sdk/config. */
  updateReplayConfig(config: RemoteReplayConfig | undefined): void {
    runSafely(this.#diagnostics, undefined, () => {
      this.#replayConfig = config;
      this.#onReplayConfig?.(config);
    });
  }

  replayConfig(): RemoteReplayConfig | undefined {
    return this.#replayConfig;
  }

  onReplayConfig(listener: ((config: RemoteReplayConfig | undefined) => void) | undefined): void {
    this.#onReplayConfig = listener;
  }

  /** Current session/page/user context snapshot for optional integrations such as Replay. */
  currentContext(): EventContext {
    return this.#context.snapshot();
  }

  /** Attaches an integration after init() (used by optional script bundles like openrum-replay.min.js). */
  addIntegration(integration: Integration): void {
    if (this.#state !== "running") return;
    const teardown = runSafely<ReturnType<Integration["setup"]>>(
      this.#diagnostics,
      undefined,
      () => integration.setup(this),
    );
    if (teardown) this.#teardowns.push(teardown);
  }

  /** Called by the error integration for a script, stylesheet or image that failed to load. */
  resourceError(target: EventTarget | null): void {
    runSafely(this.#diagnostics, undefined, () => this.#onResourceError?.(target));
  }

  /** Sends the pending repeat counts now. Called when the page is hidden. */
  flushErrors(): void {
    runSafely(this.#diagnostics, undefined, () => this.#errors.flush());
  }

  registerTeardown(teardown: () => void): void {
    if (this.#state === "running") this.#teardowns.push(teardown);
    else runSafely(this.#diagnostics, undefined, teardown);
  }

  async close(): Promise<void> {
    if (this.#state !== "running") return;
    // Integrations may still send what they hold (a waiting page view) while
    // they tear down; the client counts as closed to callers meanwhile.
    this.#state = "closing";
    for (const teardown of this.#teardowns.splice(0).reverse()) {
      await runSafelyAsync(this.#diagnostics, teardown);
    }
    this.#state = "closed";
    this.flushErrors();
    if (this.#sink?.close) await runSafelyAsync(this.#diagnostics, () => this.#sink?.close?.());
    runSafely(this.#diagnostics, undefined, () => this.#onClose?.());
  }
}
