import type { CapturedEvent, EventSink, ResolvedClientOptions } from "../client.ts";
import type { StorageLike } from "../session.ts";
import {
  buildEnvelope,
  encodeEnvelope,
  encodedEnvelopeFits,
  MAX_BATCH_EVENTS,
  MAX_KEEPALIVE_BYTES,
  type CompressionRuntime,
  type EncodedEnvelope,
} from "./envelope.ts";
import { PersistentQueue, type QueueStats } from "./queue.ts";

const SDK_NAME = "@openrum/browser";
const SDK_VERSION = "0.2.0"; // x-release-please-version
const DEFAULT_FLUSH_INTERVAL_MS = 5_000;
const MAX_RETRY_DELAY_MS = 60_000;

export interface SenderRuntime extends CompressionRuntime {
  fetch(input: string, init: RequestInit): Promise<Response>;
  isOnline(): boolean;
  /** True when the document is hidden (tab in the background, app switched away). */
  isHidden?(): boolean;
  setTimeout(callback: () => void, delay: number): number;
  clearTimeout(handle: number): void;
  addEventListener?(type: string, listener: EventListener): void;
  removeEventListener?(type: string, listener: EventListener): void;
  random?: () => number;
  now?: () => number;
  storage?: StorageLike;
}

export interface SenderOptions {
  endpoint: string;
  writeKey: string;
  flushIntervalMs?: number;
  storageKey?: string;
}

export interface SenderStats extends QueueStats {
  acceptedBatches: number;
  rejectedBatches: number;
  retryableFailures: number;
  disabled: boolean;
}

interface Batch {
  events: CapturedEvent[];
  encoded: EncodedEnvelope;
}

/**
 * Delivers queued events with fetch. Requests that fit the keepalive budget are sent with
 * `keepalive: true` and dequeued optimistically: a keepalive request outlives the page, so
 * keeping its events queued would resend them on the next visit and double-count rollups.
 * The page-exit fallback on `pagehide` is synchronous and uncompressed, because an awaited
 * gzip would let the document unload before the request starts. sendBeacon is not used:
 * EasyPrivacy blocks cross-site `ping` requests and the browser still reports success.
 */
export class Sender implements EventSink {
  readonly #options: SenderOptions;
  readonly #runtime: SenderRuntime;
  readonly #queue: PersistentQueue;
  readonly #flushIntervalMs: number;
  readonly #onOnline: EventListener;
  readonly #onPageHide: EventListener;
  readonly #onPageShow: EventListener;
  readonly #onVisibilityChange: EventListener;
  #timer?: number;
  #flushPromise?: Promise<void>;
  #retryAttempt = 0;
  #closed = false;
  #disabled = false;
  #acceptedBatches = 0;
  #rejectedBatches = 0;
  #retryableFailures = 0;
  /** Body bytes of keepalive requests still in flight; browsers cap the sum at 64 KiB. */
  #keepaliveBytes = 0;
  /** Increments on every pagehide so late network errors can tell the page has left. */
  #pageHides = 0;
  /** Between pagehide and pageshow: the page may be gone before any response arrives. */
  #leaving = false;

  constructor(options: SenderOptions, runtime: SenderRuntime) {
    this.#options = options;
    this.#runtime = runtime;
    this.#flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
    this.#queue = new PersistentQueue({
      storage: runtime.storage,
      storageKey: options.storageKey ?? queueStorageKey(options.endpoint, options.writeKey),
      schedule: (callback, delay) => runtime.setTimeout(callback, delay),
    });
    this.#onOnline = () => this.#schedule(0, true);
    this.#onPageHide = () => {
      this.#pageHides += 1;
      this.#leaving = true;
      this.#sendOnPageHide();
      // After the fallback dequeued what it sent, so storage holds exactly the rest.
      this.#queue.persist();
    };
    this.#onVisibilityChange = () => {
      if (!this.#runtime.isHidden?.()) return;
      // A hidden page may be frozen or killed without another event.
      this.#queue.persist();
      if (!this.#backingOff()) void this.flush(true);
    };
    runtime.addEventListener?.("online", this.#onOnline);
    this.#onPageShow = () => {
      this.#leaving = false;
      if (this.#queue.stats().queuedEvents) this.#schedule(this.#flushIntervalMs);
    };
    runtime.addEventListener?.("pagehide", this.#onPageHide);
    runtime.addEventListener?.("pageshow", this.#onPageShow);
    runtime.addEventListener?.("visibilitychange", this.#onVisibilityChange);
    if (this.#queue.stats().queuedEvents) this.#schedule(0, true);
  }

  add(event: CapturedEvent): void {
    if (this.#closed || this.#disabled) return;
    this.#queue.add(event);
    this.#schedule(this.#flushIntervalMs);
  }

  /** `keepalive` splits batches until each fits the keepalive limit. */
  flush(keepalive = false): Promise<void> {
    if (this.#flushPromise) return this.#flushPromise;
    this.#clearTimer();
    this.#flushPromise = this.#drain(keepalive).finally(() => {
      this.#flushPromise = undefined;
    });
    return this.#flushPromise;
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#clearTimer();
    this.#runtime.removeEventListener?.("online", this.#onOnline);
    this.#runtime.removeEventListener?.("pagehide", this.#onPageHide);
    this.#runtime.removeEventListener?.("pageshow", this.#onPageShow);
    this.#runtime.removeEventListener?.("visibilitychange", this.#onVisibilityChange);
    await this.flush(true);
    this.#queue.persist();
  }

  stats(): SenderStats {
    return {
      ...this.#queue.stats(),
      acceptedBatches: this.#acceptedBatches,
      rejectedBatches: this.#rejectedBatches,
      retryableFailures: this.#retryableFailures,
      disabled: this.#disabled,
    };
  }

  async #drain(keepalive: boolean): Promise<void> {
    if (this.#disabled || !this.#runtime.isOnline()) return;
    while (this.#queue.stats().queuedEvents > 0) {
      const batch = await this.#fittingBatch(keepalive);
      if (!batch) {
        this.#queue.removePrefix(1);
        this.#rejectedBatches += 1;
        continue;
      }
      if (this.#disabled) return;
      // The pagehide fallback may have sent these events while gzip was running.
      if (!this.#queue.includesAll(batch.events)) continue;
      // After pagehide only keepalive requests are dequeued safely. An ordinary request may
      // still reach Ingest while its response is lost with the page, and the events left in
      // storage would be sent again on the next visit.
      if (this.#leaving && !this.#fitsKeepalive(batch.encoded)) return;
      const outcome = await this.#send(batch);
      if (outcome.kind === "retry") {
        this.#retryableFailures += 1;
        this.#retryAttempt += 1;
        this.#schedule(outcome.retryAfterMs ?? this.#backoffDelay(), true);
        return;
      }
      if (outcome.kind === "disabled") return;
      this.#retryAttempt = 0;
    }
  }

  async #fittingBatch(keepalive: boolean): Promise<Batch | undefined> {
    let events = this.#queue.peekBatch(MAX_BATCH_EVENTS);
    while (events.length) {
      const envelope = buildEnvelope(events, { name: SDK_NAME, version: SDK_VERSION });
      const encoded = await encodeEnvelope(envelope, this.#runtime);
      if (encodedEnvelopeFits(encoded, keepalive)) return { events, encoded };
      if (events.length === 1) return undefined;
      events = events.slice(0, Math.max(1, Math.floor(events.length / 2)));
    }
    return undefined;
  }

  async #send({ events, encoded }: Batch): Promise<SendOutcome> {
    const bytes = encoded.body.byteLength;
    const keepalive = this.#fitsKeepalive(encoded);
    const pageHides = this.#pageHides;
    if (keepalive) {
      this.#keepaliveBytes += bytes;
      this.#queue.remove(events);
    }
    try {
      const response = await this.#post(encoded.body, encoded.compressed, keepalive);
      return this.#settle(events, classify(response, this.#runtime.now?.()));
    } catch {
      // A keepalive request that fails after the page left was probably cut off by the
      // navigation itself; requeueing it would resend delivered events on the next visit.
      if (keepalive && this.#pageHides !== pageHides) return { kind: "rejected" };
      return this.#settle(events, { kind: "retry" });
    } finally {
      if (keepalive) this.#keepaliveBytes -= bytes;
    }
  }

  #fitsKeepalive(encoded: EncodedEnvelope): boolean {
    return encoded.body.byteLength <= MAX_KEEPALIVE_BYTES - this.#keepaliveBytes;
  }

  /**
   * Last chance before the document goes away: one synchronous, uncompressed keepalive
   * fetch per context batch within the remaining keepalive budget. Everything sent is
   * dequeued at once; what does not fit stays in storage for the next visit.
   */
  #sendOnPageHide(): void {
    if (this.#disabled || this.#backingOff() || !this.#runtime.isOnline()) return;
    for (;;) {
      const budget = MAX_KEEPALIVE_BYTES - this.#keepaliveBytes;
      let events = this.#queue.peekBatch(MAX_BATCH_EVENTS);
      let body: Uint8Array | undefined;
      while (events.length) {
        body = encodeSync(events);
        if (body && body.byteLength <= budget) break;
        events = events.length > 1 ? events.slice(0, Math.floor(events.length / 2)) : [];
      }
      if (!events.length || !body) return;
      const bytes = body.byteLength;
      let request: Promise<Response>;
      try {
        request = this.#post(body, false, true);
      } catch {
        return;
      }
      this.#keepaliveBytes += bytes;
      this.#queue.remove(events);
      const sent = events;
      void request
        .then(
          (response) => this.#settle(sent, classify(response, this.#runtime.now?.())),
          () => undefined,
        )
        .finally(() => {
          this.#keepaliveBytes -= bytes;
        });
    }
  }

  #post(body: Uint8Array, compressed: boolean, keepalive: boolean): Promise<Response> {
    return this.#runtime.fetch(this.#options.endpoint, {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      keepalive,
      headers: {
        "content-type": "application/json",
        "x-openrum-key": this.#options.writeKey,
        ...(compressed ? { "content-encoding": "gzip" } : {}),
      },
      body: body as BodyInit,
    });
  }

  #settle(events: CapturedEvent[], outcome: SendOutcome): SendOutcome {
    switch (outcome.kind) {
      case "accepted":
        this.#queue.remove(events);
        this.#acceptedBatches += 1;
        break;
      case "rejected":
        this.#queue.remove(events);
        this.#rejectedBatches += 1;
        break;
      case "disabled":
        this.#disabled = true;
        this.#clearTimer();
        this.#queue.clear();
        this.#rejectedBatches += 1;
        break;
      case "retry":
        if (!this.#disabled) this.#queue.restore(events);
        break;
    }
    return outcome;
  }

  #backingOff(): boolean {
    return this.#retryAttempt > 0;
  }

  #schedule(delay: number, replace = false): void {
    if (this.#closed || this.#disabled) return;
    if (this.#timer !== undefined && !replace) return;
    if (replace) this.#clearTimer();
    this.#timer = this.#runtime.setTimeout(
      () => {
        this.#timer = undefined;
        void this.flush();
      },
      Math.max(0, delay),
    );
  }

  #clearTimer(): void {
    if (this.#timer === undefined) return;
    this.#runtime.clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #backoffDelay(): number {
    const exponential = Math.min(MAX_RETRY_DELAY_MS, 1_000 * 2 ** (this.#retryAttempt - 1));
    const jitter = 0.5 + (this.#runtime.random?.() ?? Math.random()) * 0.5;
    return Math.round(exponential * jitter);
  }
}

type SendOutcome =
  | { kind: "accepted" }
  | { kind: "rejected" }
  | { kind: "disabled" }
  | { kind: "retry"; retryAfterMs?: number };

function classify(response: Response, now?: number): SendOutcome {
  if (response.status >= 200 && response.status < 300) return { kind: "accepted" };
  if (response.status === 401 || response.status === 403) return { kind: "disabled" };
  if (response.status === 429 || response.status >= 500) {
    return { kind: "retry", retryAfterMs: retryAfter(response.headers, now) };
  }
  return { kind: "rejected" };
}

function encodeSync(events: CapturedEvent[]): Uint8Array | undefined {
  try {
    const envelope = buildEnvelope(events, { name: SDK_NAME, version: SDK_VERSION });
    return new TextEncoder().encode(JSON.stringify(envelope));
  } catch {
    return undefined;
  }
}

let warnedBeaconEndpoint = false;

export function createBrowserSender(options: ResolvedClientOptions): Sender | undefined {
  if (typeof window === "undefined" || typeof window.fetch !== "function") return undefined;
  let storage: StorageLike | undefined;
  try {
    storage = window.localStorage;
  } catch {
    storage = undefined;
  }
  if (options.beaconEndpoint && !warnedBeaconEndpoint) {
    warnedBeaconEndpoint = true;
    try {
      console.warn(
        "[OpenRUM] beaconEndpoint is deprecated and ignored: page-exit data is sent with fetch keepalive to the DSN endpoint.",
      );
    } catch {
      // A missing or locked-down console must not break init.
    }
  }
  return new Sender(
    {
      endpoint: options.endpoint,
      writeKey: options.writeKey,
      flushIntervalMs: options.flushIntervalMs,
    },
    {
      fetch: window.fetch.bind(window),
      isOnline: () => window.navigator.onLine,
      isHidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
      setTimeout: (callback, delay) => window.setTimeout(callback, delay),
      clearTimeout: (handle) => window.clearTimeout(handle),
      addEventListener: (type, listener) => window.addEventListener(type, listener),
      removeEventListener: (type, listener) => window.removeEventListener(type, listener),
      createGzipStream:
        typeof CompressionStream === "function"
          ? () => new CompressionStream("gzip") as TransformStream<Uint8Array, Uint8Array>
          : undefined,
      storage,
    },
  );
}

function retryAfter(headers: Headers, now = Date.now()): number | undefined {
  try {
    const value = headers.get("retry-after");
    if (!value) return undefined;
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(MAX_RETRY_DELAY_MS, Math.round(seconds * 1_000));
    }
    const date = Date.parse(value);
    if (Number.isNaN(date)) return undefined;
    return Math.min(MAX_RETRY_DELAY_MS, Math.max(0, date - now));
  } catch {
    return undefined;
  }
}

function queueStorageKey(endpoint: string, writeKey: string): string {
  let hash = 0x811c9dc5;
  for (const character of `${endpoint}\u0000${writeKey}`) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return `openrum.queue.v1.${(hash >>> 0).toString(36)}`;
}
