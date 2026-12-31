import type { EnvelopeV1, EventContext, EventV1 } from "@openrum/protocol";
import { eventPriority } from "./sampling.ts";
import type { QueueStorage } from "./types.ts";

export const SDK_NAME = "@openrum/react-native";
export const SDK_VERSION = "0.2.0"; // versions.json:reactNative
export const DEFAULT_FLUSH_INTERVAL_MS = 5_000;
const MAX_QUEUE_SIZE = 200;
const MAX_BATCH_EVENTS = 100;
const MAX_BACKOFF_MS = 60_000;

// init() can replace a client synchronously while its final storage write is pending.
const closing = new WeakMap<QueueStorage, Map<string, Promise<void>>>();

// The old unscoped key cannot be safely attributed to a project.
export function storageScope(endpoint: string, publicKey: string): string {
  return "openrum.rn.v2." + encodeURIComponent(endpoint) + ":" + encodeURIComponent(publicKey);
}

export interface QueuedItem {
  event: EventV1;
  context: EventContext;
  // Native reports remain on native disk until delivery, never in JS storage.
  acknowledge?: () => void;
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
  readonly #queueKey: string;
  readonly #fatalKey: string;
  readonly #ready: Promise<void>;
  #pendingWrite?: Promise<void>;
  #fatalWrite?: Promise<void>;
  #fatalId?: string;
  #dirty = false;
  #hasSnapshot = false;
  #retryAt = 0;
  #sending = new Set<QueuedItem>();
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
    const scope = storageScope(this.#endpoint, this.#key);
    this.#queueKey = scope + ".queue";
    this.#fatalKey = scope + ".fatal";
    this.#ready = this.#restore();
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

  async #restore(): Promise<void> {
    if (!this.#storage) return;
    const previous = closing.get(this.#storage)?.get(this.#queueKey);
    if (previous) await previous;
    const read = async (key: string) => {
      try {
        return JSON.parse((await this.#storage!.getItem(key)) || "null");
      } catch {
        return null;
      }
    };
    const [state, fatal] = await Promise.all([read(this.#queueKey), read(this.#fatalKey)]);
    const restored: QueuedItem[] = Array.isArray(state?.items) ? state.items : [];
    if (fatal?.event?.type === "error" && fatal.context) {
      restored.unshift(fatal);
      this.#fatalId ??= fatal.event.event_id;
    }
    const seen = new Set<string>();
    this.#queue = [...restored, ...this.#queue].filter((item) => {
      const id = item?.event?.event_id;
      if (!item?.context || !id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    while (this.#queue.length > MAX_QUEUE_SIZE) this.#evict();
    this.#hasSnapshot = Boolean(state);
    if (state?.retryAt > Date.now()) this.#scheduleRetry(state.retryAt - Date.now());
  }

  // Keep a separate slot so even a fatal error during async startup can be
  // written before ErrorUtils hands control back to the host.
  #saveFatal(item: QueuedItem): void {
    if (!this.#storage) return;
    this.#fatalId = item.event.event_id;
    try {
      this.#fatalWrite = Promise.resolve(
        this.#storage.setItem(this.#fatalKey, JSON.stringify(item)),
      ).catch(() => {});
    } catch {
      // Never interfere with the host exception handler.
    }
  }

  #evict(): void {
    for (const priority of ["low", "normal", "critical"]) {
      const i = this.#queue.findIndex(
        (item) =>
          !this.#sending.has(item) &&
          item.event.event_id !== this.#fatalId &&
          eventPriority(item.event.type) === priority,
      );
      if (i >= 0) {
        this.#queue.splice(i, 1);
        this.#droppedEvents++;
        return;
      }
    }
  }

  has(id: string) {
    return this.#queue.some((item) => item.event.event_id === id);
  }

  enqueue(item: QueuedItem, fatal = false): void {
    if (this.#stopped) {
      this.#droppedEvents++;
      return;
    }
    if (fatal) this.#saveFatal(item);
    if (fatal) this.#queue.unshift(item);
    else this.#queue.push(item);
    if (this.#queue.length > MAX_QUEUE_SIZE) this.#evict();
    if (fatal || this.#queue.length >= 25) void this.flush();
    else if (this.#retryAt) void this.checkpoint();
  }

  async checkpoint(): Promise<void> {
    if (!this.#storage) return;
    await this.#ready;
    await this.#persist();
  }

  async flush(): Promise<void> {
    await this.#ready;
    if (this.#stopped) return;
    if (this.#inFlight) return this.#inFlight;
    if (this.#retryAt > Date.now()) return this.#persist();
    if (!this.#queue.length) return;
    this.#retryAt = 0;
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#retryTimer = undefined;
    this.#inFlight = this.#drain().finally(() => {
      this.#inFlight = null;
    });
    return this.#inFlight;
  }

  close(): Promise<void> {
    const done = this.#finish();
    const storage = this.#storage;
    if (!storage) return done;
    const pending = closing.get(storage) ?? new Map<string, Promise<void>>();
    closing.set(storage, pending);
    pending.set(this.#queueKey, done);
    return done.finally(() => {
      if (pending.get(this.#queueKey) === done) pending.delete(this.#queueKey);
    });
  }

  async purge(): Promise<void> {
    this.#stop();
    await this.#ready;
    this.#queue = [];
    this.#fatalId = undefined;
    this.#hasSnapshot = false;
    await Promise.all([this.#pendingWrite, this.#fatalWrite]);
    const storage = this.#storage;
    if (!storage) return;
    for (const key of [this.#queueKey, this.#fatalKey]) {
      if (storage.removeItem) await storage.removeItem(key);
      else await storage.setItem(key, "");
    }
  }

  async #finish(): Promise<void> {
    await this.checkpoint();
    await this.flush();
    this.#stop();
  }

  #stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#timer = undefined;
    this.#retryTimer = undefined;
    this.#stopped = true;
  }

  get queuedEvents(): number {
    return this.#queue.length;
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
    while (this.#queue.length && !this.#stopped) {
      // Keep in-flight events in the snapshot until the backend acknowledges them.
      const context = this.#queue[0].context;
      const fingerprint = JSON.stringify(context);
      for (const item of this.#queue) {
        if (JSON.stringify(item.context) === fingerprint) this.#sending.add(item);
        if (this.#sending.size === MAX_BATCH_EVENTS) break;
      }
      const outcome = await this.#sendEnvelope({
        schema_version: "1.0",
        sent_at: new Date().toISOString(),
        sdk: { name: SDK_NAME, version: SDK_VERSION },
        context,
        events: Array.from(this.#sending, (item) => item.event),
      });
      if (outcome === "retry") {
        this.#sending.clear();
        await this.#persist();
        return;
      }
      if (!this.#stopped) {
        for (const item of this.#sending) {
          try {
            item.acknowledge?.();
          } catch {
            /* Native disk remains the source of truth. */
          }
        }
      }
      this.#queue = this.#queue.filter((item) => !this.#sending.has(item));
      this.#sending.clear();
      if (this.#fatalId && !this.#queue.some((item) => item.event.event_id === this.#fatalId)) {
        const id = this.#fatalId;
        await this.#fatalWrite;
        if (id === this.#fatalId && this.#storage) {
          this.#fatalId = undefined;
          try {
            await this.#storage.setItem(this.#fatalKey, "null");
          } catch {
            /* Best effort. */
          }
        }
      }
      if (this.#hasSnapshot || this.#pendingWrite) await this.#persist();
    }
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
        this.#stop();
        this.#droppedEvents += this.queuedEvents;
        this.#queue = [];
        if (this.#debug) {
          console.warn(`[OpenRUM] Ingest rejected (${response.status}); stopping SDK delivery.`);
        }
        return "drop";
      }

      if (response.status === 429 || response.status >= 500) {
        this.#consecutiveFailures += 1;
        const raw = response.headers?.get?.("Retry-After")?.trim() ?? "";
        const delay = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now();
        this.#scheduleRetry(Number.isFinite(delay) && delay > 0 ? delay : undefined);
        return "retry";
      }

      // Non-retryable 4xx
      this.#droppedEvents += envelope.events.length;
      return "drop";
    } catch {
      this.#consecutiveFailures += 1;
      this.#scheduleRetry();
      return "retry";
    }
  }

  #scheduleRetry(explicitDelayMs?: number): void {
    if (this.#retryAt > Date.now() || this.#stopped) return;
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    const base = 1000 * 2 ** Math.min(this.#consecutiveFailures - 1, 6);
    const delay =
      explicitDelayMs ?? Math.min(MAX_BACKOFF_MS, Math.round(base * (0.8 + Math.random() * 0.4)));
    this.#retryAt = Date.now() + delay;
    this.#retryTimer = setTimeout(
      () => {
        this.#retryTimer = undefined;
        void this.flush();
      },
      Math.min(delay, 2147483647),
    );
    if (typeof (this.#retryTimer as { unref?: () => void }).unref === "function") {
      (this.#retryTimer as { unref: () => void }).unref();
    }
  }

  // Serialize writes and coalesce bursts during backoff. The last write must
  // always reflect the most recent queue, even with asynchronous storage.
  #persist(): Promise<void> {
    if (this.#stopped && !this.#queue.length && !this.#hasSnapshot) return Promise.resolve();
    if (!this.#storage || (!this.#queue.length && !this.#hasSnapshot && !this.#pendingWrite))
      return Promise.resolve();
    this.#dirty = true;
    if (!this.#pendingWrite) {
      const storage = this.#storage;
      this.#pendingWrite = Promise.resolve().then(async () => {
        try {
          while (this.#dirty) {
            this.#dirty = false;
            const state = {
              items: this.#queue.filter((item) => !item.acknowledge),
              retryAt: this.#retryAt,
            };
            if (!this.#queue.length && storage.removeItem) await storage.removeItem(this.#queueKey);
            else await storage.setItem(this.#queueKey, JSON.stringify(state));
            this.#hasSnapshot = state.items.length > 0;
          }
        } catch {
          // Keep the in-memory queue if storage fails.
        } finally {
          this.#pendingWrite = undefined;
        }
      });
    }
    return this.#pendingWrite;
  }
}
