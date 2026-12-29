import type { EnvelopeV1, EventContext, EventV1 } from "@openrum/protocol";
import { eventPriority } from "./sampling.ts";
import type { QueueStorage } from "./types.ts";

export const SDK_NAME = "@openrum/react-native";
export const SDK_VERSION = "0.1.0"; // versions.json:reactNative
export const DEFAULT_FLUSH_INTERVAL_MS = 5_000;
const MAX_QUEUE_SIZE = 200;
const MAX_BATCH_EVENTS = 100;
const MAX_BACKOFF_MS = 60_000;
const PERSISTED_QUEUE_KEY = "openrum.rn.pending_envelopes";
const MAX_PERSISTED_ENVELOPES = 20;

export interface QueuedItem {
  event: EventV1;
  context: EventContext;
}

export interface TransportOptions {
  endpoint: string;
  key: string;
  flushIntervalMs?: number;
  fetchFn: typeof globalThis.fetch;
  storage?: QueueStorage;
  debug?: boolean;
}

export class Transport {
  readonly #endpoint: string;
  readonly #key: string;
  readonly #flushIntervalMs: number;
  readonly #fetchFn: typeof globalThis.fetch;
  readonly #storage?: QueueStorage;
  readonly #debug: boolean;
  #queue: QueuedItem[] = [];
  #persistedEnvelopes: EnvelopeV1[] = [];
  #timer?: ReturnType<typeof setInterval>;
  #retryTimer?: ReturnType<typeof setTimeout>;
  #inFlight: Promise<void> | null = null;
  #consecutiveFailures = 0;
  #stopped = false;
  #sentEvents = 0;
  #droppedEvents = 0;

  constructor(options: TransportOptions) {
    this.#endpoint = options.endpoint;
    this.#key = options.key;
    this.#flushIntervalMs =
      typeof options.flushIntervalMs === "number" && options.flushIntervalMs >= 500
        ? options.flushIntervalMs
        : DEFAULT_FLUSH_INTERVAL_MS;
    this.#fetchFn = options.fetchFn;
    this.#storage = options.storage;
    this.#debug = options.debug === true;
  }

  start(): void {
    if (this.#timer || this.#stopped) return;
    this.#timer = setInterval(() => {
      void this.flush();
    }, this.#flushIntervalMs);
    if (typeof (this.#timer as { unref?: () => void }).unref === "function") {
      (this.#timer as { unref: () => void }).unref();
    }
  }

  async restoreOfflineQueue(): Promise<void> {
    if (!this.#storage || this.#stopped) return;
    try {
      const raw = await this.#storage.getItem(PERSISTED_QUEUE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === "object" && Array.isArray((item as EnvelopeV1).events)) {
            this.#persistedEnvelopes.push(item as EnvelopeV1);
          }
        }
        if (this.#persistedEnvelopes.length > MAX_PERSISTED_ENVELOPES) {
          this.#persistedEnvelopes.splice(
            0,
            this.#persistedEnvelopes.length - MAX_PERSISTED_ENVELOPES,
          );
        }
      }
    } catch {
      // Ignore corrupt persisted storage and clear it on next save.
    }
  }

  enqueue(item: QueuedItem): void {
    if (this.#stopped) {
      this.#droppedEvents += 1;
      return;
    }
    if (this.#queue.length >= MAX_QUEUE_SIZE) {
      const dropIndex = this.#findDropIndex();
      if (dropIndex >= 0) {
        this.#queue.splice(dropIndex, 1);
      } else {
        this.#queue.shift();
      }
      this.#droppedEvents += 1;
    }
    this.#queue.push(item);
    if (this.#queue.length >= 25) {
      void this.flush();
    }
  }

  async flush(): Promise<void> {
    if (this.#stopped) return;
    if (this.#inFlight) return this.#inFlight;
    if (this.#queue.length === 0 && this.#persistedEnvelopes.length === 0) return;

    this.#inFlight = this.#drain().finally(() => {
      this.#inFlight = null;
    });
    return this.#inFlight;
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#timer = undefined;
    this.#retryTimer = undefined;
    this.#stopped = true;
  }

  get queuedEvents(): number {
    const persisted = this.#persistedEnvelopes.reduce((sum, env) => sum + env.events.length, 0);
    return this.#queue.length + persisted;
  }

  get sentEvents(): number {
    return this.#sentEvents;
  }

  get droppedEvents(): number {
    return this.#droppedEvents;
  }

  get stopped(): boolean {
    return this.#stopped;
  }

  async #drain(): Promise<void> {
    // 1. Drain any previously persisted offline envelopes first.
    while (this.#persistedEnvelopes.length > 0 && !this.#stopped) {
      const envelope = this.#persistedEnvelopes[0]!;
      const outcome = await this.#sendEnvelope(envelope);
      if (outcome === "sent" || outcome === "drop") {
        this.#persistedEnvelopes.shift();
        await this.#persistOfflineEnvelopes();
      } else {
        this.#scheduleRetry();
        return;
      }
    }

    // 2. Group queued events by context fingerprint so each envelope shares one context.
    while (this.#queue.length > 0 && !this.#stopped) {
      const batch = this.#takeBatch();
      if (batch.events.length === 0) break;
      const envelope: EnvelopeV1 = {
        schema_version: "1.0",
        sent_at: new Date().toISOString(),
        sdk: { name: SDK_NAME, version: SDK_VERSION },
        context: batch.context,
        events: batch.events,
      };
      const outcome = await this.#sendEnvelope(envelope);
      if (outcome === "retry") {
        this.#persistedEnvelopes.push(envelope);
        if (this.#persistedEnvelopes.length > MAX_PERSISTED_ENVELOPES) {
          const evicted = this.#persistedEnvelopes.shift();
          if (evicted) this.#droppedEvents += evicted.events.length;
        }
        await this.#persistOfflineEnvelopes();
        this.#scheduleRetry();
        return;
      }
    }
  }

  #takeBatch(): { context: EventContext; events: EventV1[] } {
    const first = this.#queue.shift()!;
    const contextKey = JSON.stringify(first.context);
    const events: EventV1[] = [first.event];
    const remaining: QueuedItem[] = [];

    for (const item of this.#queue) {
      if (events.length < MAX_BATCH_EVENTS && JSON.stringify(item.context) === contextKey) {
        events.push(item.event);
      } else {
        remaining.push(item);
      }
    }
    this.#queue = remaining;
    return { context: first.context, events };
  }

  async #sendEnvelope(envelope: EnvelopeV1): Promise<"sent" | "drop" | "retry"> {
    try {
      const response = await this.#fetchFn(this.#endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenRUM-Key": this.#key,
        },
        body: JSON.stringify(envelope),
      });

      if (response.status >= 200 && response.status < 300) {
        this.#consecutiveFailures = 0;
        const pressure = response.headers?.get?.("X-OpenRUM-Storage-Pressure");
        if (pressure === "hard-stop") {
          this.#droppedEvents += envelope.events.length;
        } else {
          this.#sentEvents += envelope.events.length;
        }
        return "sent";
      }

      if (response.status === 401 || response.status === 403) {
        this.#stopped = true;
        this.#droppedEvents += envelope.events.length + this.queuedEvents;
        this.#queue = [];
        this.#persistedEnvelopes = [];
        await this.#persistOfflineEnvelopes();
        if (this.#debug) {
          console.warn(`[OpenRUM] Ingest rejected (${response.status}); stopping SDK delivery.`);
        }
        return "drop";
      }

      if (response.status === 429 || response.status >= 500) {
        this.#consecutiveFailures += 1;
        const retryAfter = Number(response.headers?.get?.("Retry-After"));
        if (Number.isFinite(retryAfter) && retryAfter > 0) {
          this.#scheduleRetry(Math.min(MAX_BACKOFF_MS, retryAfter * 1000));
        }
        return "retry";
      }

      // Non-retryable 4xx
      this.#droppedEvents += envelope.events.length;
      return "drop";
    } catch {
      this.#consecutiveFailures += 1;
      return "retry";
    }
  }

  #scheduleRetry(explicitDelayMs?: number): void {
    if (this.#retryTimer || this.#stopped) return;
    const baseDelay =
      explicitDelayMs ??
      Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(this.#consecutiveFailures - 1, 6));
    const jitter = Math.round(baseDelay * (0.8 + Math.random() * 0.4));
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      void this.flush();
    }, jitter);
    if (typeof (this.#retryTimer as { unref?: () => void }).unref === "function") {
      (this.#retryTimer as { unref: () => void }).unref();
    }
  }

  async #persistOfflineEnvelopes(): Promise<void> {
    if (!this.#storage) return;
    try {
      if (this.#persistedEnvelopes.length === 0) {
        if (this.#storage.removeItem) {
          await this.#storage.removeItem(PERSISTED_QUEUE_KEY);
        } else {
          await this.#storage.setItem(PERSISTED_QUEUE_KEY, "[]");
        }
        return;
      }
      await this.#storage.setItem(PERSISTED_QUEUE_KEY, JSON.stringify(this.#persistedEnvelopes));
    } catch {
      // Ignore storage persistence errors.
    }
  }

  #findDropIndex(): number {
    const lowIndex = this.#queue.findIndex((item) => eventPriority(item.event.type) === "low");
    if (lowIndex >= 0) return lowIndex;
    const normalIndex = this.#queue.findIndex(
      (item) => eventPriority(item.event.type) === "normal",
    );
    if (normalIndex >= 0) return normalIndex;
    return 0;
  }
}
