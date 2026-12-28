import { record } from "@rrweb/record";
import type { OpenRUMClient } from "../client.ts";
import { resolveReplayEndpoint, type RemoteReplayConfig } from "../config.ts";
import { deterministicFraction } from "../sampling.ts";
import { ReplayRingBuffer, summarizeEvents } from "./buffer.ts";
import { buildPrivacyRecorderOptions } from "./privacy.ts";
import { sendReplaySegment } from "./transport.ts";
import type {
  EffectiveReplayConfig,
  FlushReplayOptions,
  ReplayEvent,
  ReplayIntegrationOptions,
  ReplayLifecycleState,
  ReplayRecorderHandle,
  ReplayRecorderOptions,
  ReplayRuntime,
  ReplaySegmentPayload,
  ReplayTriggerKind,
} from "./types.ts";

const SEGMENT_FLUSH_INTERVAL_MS = 10_000;
const SEGMENT_MAX_CAPTURE_EVENTS = 400;
const MAX_SEGMENTS_PER_SESSION = 60;
const MAX_RETRY_ATTEMPTS = 3;
const MAX_RETRY_QUEUE_SIZE = 8;
const BASE_RETRY_DELAY_MS = 1_000;

function defaultBrowserRuntime(): ReplayRuntime | undefined {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    typeof window.fetch !== "function"
  ) {
    return undefined;
  }
  return {
    fetch: window.fetch.bind(window),
    now: () => Date.now(),
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    addEventListener: (type, listener) => {
      if (type === "visibilitychange") document.addEventListener(type, listener);
      else window.addEventListener(type, listener);
    },
    removeEventListener: (type, listener) => {
      if (type === "visibilitychange") document.removeEventListener(type, listener);
      else window.removeEventListener(type, listener);
    },
    isHidden: () => document.visibilityState === "hidden",
    locationHref: () => window.location.href,
    CompressionStream: globalThis.CompressionStream,
    Response: globalThis.Response,
    startRecord: (options: ReplayRecorderOptions): ReplayRecorderHandle | undefined => {
      const stop = record({
        emit: (event, isCheckout) => options.emit(event as unknown as ReplayEvent, isCheckout),
        checkoutEveryNms: options.checkoutEveryNms,
        maskAllInputs: options.maskAllInputs,
        maskInputOptions: options.maskInputOptions,
        maskTextClass: options.maskTextClass,
        maskTextSelector: options.maskTextSelector,
        maskTextFn: options.maskTextFn,
        blockClass: options.blockClass,
        blockSelector: options.blockSelector,
        recordCanvas: options.recordCanvas,
      });
      if (!stop) return undefined;
      return { stop };
    },
  };
}

function mergeConfig(
  local: ReplayIntegrationOptions,
  remote: RemoteReplayConfig | undefined,
): EffectiveReplayConfig {
  const privacyMode = remote?.privacyMode ?? local.privacyMode ?? "balanced";
  const dedupe = (a: readonly string[] = [], b: readonly string[] = []) =>
    Array.from(new Set([...a, ...b].map((s) => s.trim()).filter(Boolean)));
  return {
    enabled: remote ? remote.enabled : Boolean(local.startImmediately),
    available: remote ? remote.available : Boolean(local.startImmediately),
    errorSampleRate: remote ? remote.errorSampleRate : 1,
    privacyMode,
    maskSelectors: dedupe(remote?.maskSelectors, local.maskSelectors),
    unmaskSelectors: dedupe(remote?.unmaskSelectors, local.unmaskSelectors),
    blockSelectors: dedupe(remote?.blockSelectors, local.blockSelectors),
    blockMedia: Boolean(remote?.blockMedia || local.blockMedia || privacyMode === "strict"),
    preErrorBufferSeconds: remote?.preErrorBufferSeconds ?? local.preErrorBufferSeconds ?? 60,
    postErrorCaptureSeconds: remote?.postErrorCaptureSeconds ?? local.postErrorCaptureSeconds ?? 30,
    maxSessionDurationSeconds:
      remote?.maxSessionDurationSeconds ?? local.maxSessionDurationSeconds ?? 300,
  };
}

export class ReplayController {
  readonly #client: OpenRUMClient;
  readonly #local: ReplayIntegrationOptions;
  readonly #runtime: ReplayRuntime | undefined;
  readonly #endpoint: string | undefined;
  readonly #ringBuffer = new ReplayRingBuffer();

  #config: EffectiveReplayConfig;
  #state: ReplayLifecycleState = "dormant";
  #recorder?: ReplayRecorderHandle;
  #captureEvents: ReplayEvent[] = [];
  #seq = 0;
  #sessionId = "";
  #triggerKind: ReplayTriggerKind = "error";
  #capturedMs = 0;
  #windowStartedAt = 0;
  #tailStopTimer?: ReturnType<typeof setTimeout>;
  #flushTimer?: ReturnType<typeof setTimeout>;
  #retryTimer?: ReturnType<typeof setTimeout>;
  #retryQueue: Array<{ payload: ReplaySegmentPayload; attempt: number }> = [];
  #disposed = false;
  #privacyKey = "";

  readonly #onPageHide: EventListener = () => {
    this.#flushCapture(true);
  };
  readonly #onVisibilityChange: EventListener = () => {
    if (this.#runtime?.isHidden?.()) {
      this.#flushCapture(true);
    }
  };

  constructor(client: OpenRUMClient, options: ReplayIntegrationOptions = {}) {
    this.#client = client;
    this.#local = options;
    this.#runtime = options.runtime ?? defaultBrowserRuntime();
    this.#endpoint = resolveReplayEndpoint(
      client.options.endpoint,
      this.#runtime?.locationHref?.(),
    );
    this.#config = mergeConfig(options, client.replayConfig());
  }

  state(): ReplayLifecycleState {
    return this.#state;
  }

  start(): () => void {
    this.#client.onReplayConfig((remote) => this.applyRemoteConfig(remote));
    this.#client.onErrorEvent((_event, context) => {
      this.#handleTrigger("error", context.session_id);
    });
    this.#runtime?.addEventListener?.("pagehide", this.#onPageHide);
    this.#runtime?.addEventListener?.("visibilitychange", this.#onVisibilityChange);

    this.#reconcile();

    return () => {
      this.#disposed = true;
      this.#client.onReplayConfig(undefined);
      this.#client.onErrorEvent(undefined);
      this.#runtime?.removeEventListener?.("pagehide", this.#onPageHide);
      this.#runtime?.removeEventListener?.("visibilitychange", this.#onVisibilityChange);
      this.#flushCapture(true);
      this.#stopRecorder("stopped");
    };
  }

  applyRemoteConfig(remote: RemoteReplayConfig | undefined): void {
    if (this.#disposed) return;
    this.#config = mergeConfig(this.#local, remote);
    this.#reconcile();
  }

  flush(options?: FlushReplayOptions): void {
    if (this.#disposed) return;
    void options?.reason;
    const ctx = this.#client.currentContext();
    this.#handleTrigger("manual", ctx.session_id);
  }

  #reconcile(): void {
    if (this.#disposed || !this.#runtime || !this.#endpoint) return;
    if (!this.#config.available || !this.#config.enabled) {
      this.#stopRecorder("dormant");
      return;
    }

    const ctx = this.#client.currentContext();
    if (this.#sessionId && this.#sessionId !== ctx.session_id) {
      // Session rotated (30m idle or 24h cap): reset per-session state.
      this.#resetSessionState(ctx.session_id);
    } else if (!this.#sessionId) {
      this.#sessionId = ctx.session_id;
    }

    if (this.#state === "stopped") return;

    const fraction = deterministicFraction(`${this.#sessionId}:replay`);
    if (fraction >= this.#config.errorSampleRate) {
      this.#stopRecorder("dormant");
      return;
    }

    const nextPrivacyKey = JSON.stringify([
      this.#config.privacyMode,
      this.#config.maskSelectors,
      this.#config.unmaskSelectors,
      this.#config.blockSelectors,
      this.#config.blockMedia,
      this.#config.preErrorBufferSeconds,
    ]);
    if (this.#recorder && this.#privacyKey === nextPrivacyKey) {
      return;
    }

    // Start (or restart with updated privacy rules) rrweb recording in buffering mode.
    // Set state to "buffering" BEFORE calling startRecord because rrweb synchronously
    // emits the initial Meta (type 4) and FullSnapshot (type 2) during record() startup.
    this.#stopRecorder("dormant");
    const checkoutEveryNms = Math.max(
      15_000,
      Math.round((this.#config.preErrorBufferSeconds / 2) * 1000),
    );
    const privacyOptions = buildPrivacyRecorderOptions(this.#config);
    this.#state = "buffering";
    let handle: ReplayRecorderHandle | undefined;
    try {
      handle = this.#runtime.startRecord({
        ...privacyOptions,
        checkoutEveryNms,
        emit: (event, isCheckout) => this.#onRecordEvent(event, isCheckout),
      });
    } catch {
      handle = undefined;
    }
    if (!handle) {
      this.#ringBuffer.clear();
      this.#state = "dormant";
      return;
    }
    this.#recorder = handle;
    this.#privacyKey = nextPrivacyKey;
  }

  #resetSessionState(nextSessionId: string): void {
    this.#clearTimers();
    this.#ringBuffer.clear();
    this.#captureEvents = [];
    this.#retryQueue = [];
    this.#seq = 0;
    this.#capturedMs = 0;
    this.#windowStartedAt = 0;
    this.#sessionId = nextSessionId;
    if (this.#state === "stopped" || this.#state === "capturing") {
      this.#state = this.#recorder ? "buffering" : "dormant";
    }
  }

  #onRecordEvent(event: ReplayEvent, isCheckout = false): void {
    if (this.#disposed || this.#state === "stopped" || this.#state === "dormant") return;
    if (this.#state === "buffering") {
      this.#ringBuffer.push(event, isCheckout);
      return;
    }
    this.#captureEvents.push(event);
    if (this.#captureEvents.length >= SEGMENT_MAX_CAPTURE_EVENTS) {
      this.#flushCapture(false);
    }
  }

  #handleTrigger(kind: ReplayTriggerKind, sessionId: string): void {
    if (this.#disposed || !this.#runtime || !this.#endpoint) return;
    if (this.#sessionId && this.#sessionId !== sessionId) {
      this.#resetSessionState(sessionId);
      this.#reconcile();
    }
    if (this.#state === "stopped" || this.#state === "dormant") return;

    const now = this.#runtime.now();
    const maxCapMs = this.#config.maxSessionDurationSeconds * 1000;
    if (this.#capturedMs >= maxCapMs || this.#seq >= MAX_SEGMENTS_PER_SESSION) {
      this.#stopRecorder("stopped");
      return;
    }

    if (this.#state === "buffering") {
      this.#triggerKind = kind;
      this.#state = "capturing";
      this.#windowStartedAt = now;

      const drained = this.#ringBuffer.drain();
      if (drained) {
        this.#dispatchSegment(
          drained.events,
          drained.startedAt,
          drained.endedAt,
          drained.hasFullSnapshot,
          false,
        );
      }

      const tailMs = this.#config.postErrorCaptureSeconds * 1000;
      const remainingCapMs = Math.max(0, maxCapMs - this.#capturedMs);
      const effectiveTailMs = Math.min(tailMs, remainingCapMs);
      if (effectiveTailMs <= 0) {
        this.#finishCaptureWindow();
        return;
      }
      this.#scheduleTailStop(effectiveTailMs);
      this.#schedulePeriodicFlush();
      return;
    }

    // Already capturing: extend tail window up to the session duration cap.
    const elapsedInWindow = Math.max(0, now - this.#windowStartedAt);
    const remainingCapMs = Math.max(0, maxCapMs - (this.#capturedMs + elapsedInWindow));
    const extendMs = Math.min(this.#config.postErrorCaptureSeconds * 1000, remainingCapMs);
    if (extendMs <= 0) {
      this.#finishCaptureWindow();
      return;
    }
    this.#scheduleTailStop(extendMs);
  }

  #scheduleTailStop(delayMs: number): void {
    if (!this.#runtime) return;
    if (this.#tailStopTimer !== undefined) {
      this.#runtime.clearTimeout(this.#tailStopTimer);
    }
    this.#tailStopTimer = this.#runtime.setTimeout(() => {
      this.#tailStopTimer = undefined;
      this.#finishCaptureWindow();
    }, delayMs);
  }

  #schedulePeriodicFlush(): void {
    if (!this.#runtime || this.#flushTimer !== undefined) return;
    this.#flushTimer = this.#runtime.setTimeout(() => {
      this.#flushTimer = undefined;
      if (this.#state !== "capturing") return;
      this.#flushCapture(false);
      if (this.#state === "capturing") {
        this.#schedulePeriodicFlush();
      }
    }, SEGMENT_FLUSH_INTERVAL_MS);
  }

  #finishCaptureWindow(): void {
    if (!this.#runtime) return;
    this.#flushCapture(false);
    if (this.#windowStartedAt > 0) {
      this.#capturedMs += Math.max(0, this.#runtime.now() - this.#windowStartedAt);
      this.#windowStartedAt = 0;
    }
    this.#clearTimers();
    const maxCapMs = this.#config.maxSessionDurationSeconds * 1000;
    if (this.#capturedMs >= maxCapMs || this.#seq >= MAX_SEGMENTS_PER_SESSION) {
      this.#stopRecorder("stopped");
      return;
    }
    // Return to buffering mode so a later error in the same session can still
    // be captured (within the 5-minute total session budget).
    if (this.#state === "capturing") {
      this.#state = "buffering";
    }
  }

  #flushCapture(keepalivePreferred: boolean): void {
    if (this.#captureEvents.length === 0) return;
    const batch = this.#captureEvents.splice(0);
    const summary = summarizeEvents(batch);
    if (!summary) return;
    this.#dispatchSegment(
      summary.events,
      summary.startedAt,
      summary.endedAt,
      summary.hasFullSnapshot,
      keepalivePreferred,
    );
  }

  #dispatchSegment(
    events: ReplayEvent[],
    startedAt: number,
    endedAt: number,
    hasFullSnapshot: boolean,
    keepalivePreferred: boolean,
  ): void {
    if (!this.#runtime || !this.#endpoint || events.length === 0) return;
    if (this.#seq >= MAX_SEGMENTS_PER_SESSION) {
      this.#stopRecorder("stopped");
      return;
    }
    const ctx = this.#client.currentContext();
    const seq = this.#seq;
    this.#seq += 1;

    const route = ctx.page.route || ctx.page.url;
    const payload: ReplaySegmentPayload = {
      sessionId: this.#sessionId || ctx.session_id,
      seq,
      startedAt,
      endedAt,
      environment: ctx.environment,
      ...(ctx.release ? { release: ctx.release } : {}),
      ...(route ? { initialRoute: route } : {}),
      ...(ctx.user_id ? { userId: ctx.user_id } : {}),
      triggerKind: this.#triggerKind,
      privacyMode: this.#config.privacyMode,
      hasFullSnapshot,
      events,
    };

    this.#deliverPayload(payload, keepalivePreferred, 0);
  }

  #deliverPayload(
    payload: ReplaySegmentPayload,
    keepalivePreferred: boolean,
    attempt: number,
  ): void {
    if (!this.#runtime || !this.#endpoint) return;
    void sendReplaySegment(
      this.#endpoint,
      this.#client.options.writeKey,
      payload,
      this.#runtime,
      keepalivePreferred,
    ).then((result) => {
      if (this.#disposed) return;
      if (result.stop) {
        this.#stopRecorder("stopped");
        return;
      }
      if (!result.ok && result.retryable && attempt < MAX_RETRY_ATTEMPTS && !keepalivePreferred) {
        if (this.#retryQueue.length >= MAX_RETRY_QUEUE_SIZE) {
          this.#retryQueue.shift();
        }
        this.#retryQueue.push({ payload, attempt: attempt + 1 });
        const delayMs = result.retryAfterMs ?? BASE_RETRY_DELAY_MS * 2 ** attempt;
        this.#scheduleRetry(delayMs);
      }
    });
  }

  #scheduleRetry(delayMs: number): void {
    if (!this.#runtime || this.#disposed || this.#retryTimer !== undefined) return;
    this.#retryTimer = this.#runtime.setTimeout(
      () => {
        this.#retryTimer = undefined;
        if (this.#disposed || this.#state === "stopped") return;
        const pending = this.#retryQueue.splice(0);
        for (const item of pending) {
          this.#deliverPayload(item.payload, false, item.attempt);
        }
      },
      Math.max(250, delayMs),
    );
  }

  #clearTimers(): void {
    if (!this.#runtime) return;
    if (this.#tailStopTimer !== undefined) {
      this.#runtime.clearTimeout(this.#tailStopTimer);
      this.#tailStopTimer = undefined;
    }
    if (this.#flushTimer !== undefined) {
      this.#runtime.clearTimeout(this.#flushTimer);
      this.#flushTimer = undefined;
    }
    if (this.#retryTimer !== undefined) {
      this.#runtime.clearTimeout(this.#retryTimer);
      this.#retryTimer = undefined;
    }
  }

  #stopRecorder(nextState: "dormant" | "stopped"): void {
    this.#clearTimers();
    this.#ringBuffer.clear();
    this.#captureEvents = [];
    this.#retryQueue = [];
    this.#windowStartedAt = 0;
    const recorder = this.#recorder;
    this.#recorder = undefined;
    this.#privacyKey = "";
    this.#state = nextState;
    try {
      recorder?.stop();
    } catch {
      // Recorder cleanup must never throw into host pages.
    }
  }
}
