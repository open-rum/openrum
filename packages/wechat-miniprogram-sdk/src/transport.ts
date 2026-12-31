import type { EnvelopeV1, EventContext, EventV1 } from "@openrum/protocol";
import { eventPriority } from "./sampling.ts";
import type { HttpTransportFn, QueueStorage } from "./types.ts";
import { getHeaderValue } from "./wxRuntime.ts";

export const SDK_NAME = "@openrum/wechat-miniprogram";
export const SDK_VERSION = "0.1.0"; // versions.json:wechatMiniProgram
export const DEFAULT_FLUSH_INTERVAL_MS = 5_000;
const MAX_QUEUE_SIZE = 200;
const MAX_BATCH_EVENTS = 100;
const MAX_BACKOFF_MS = 60_000;

const closing = new WeakMap<QueueStorage, Map<string, Promise<void>>>();

export function storageScope(endpoint: string, publicKey: string): string {
  return "openrum.wxmp.v1." + encodeURIComponent(endpoint) + ":" + encodeURIComponent(publicKey);
}

export interface QueuedItem {
  event: EventV1;
  context: EventContext;
}

export interface TransportOptions {
  endpoint: string;
  key: string;
  flushIntervalMs?: number;
  httpRequest: HttpTransportFn;
  storage?: QueueStorage;
  debug?: boolean;
}

export class Transport {
  private readonly endpoint: string;
  private readonly key: string;
  private readonly flushIntervalMs: number;
  private readonly httpRequest: HttpTransportFn;
  private readonly storage?: QueueStorage;
  private readonly debug: boolean;
  private queue: QueuedItem[] = [];
  private readonly queueKey: string;
  private readonly fatalKey: string;
  private readonly ready: Promise<void>;
  private pendingWrite?: Promise<void>;
  private fatalWrite?: Promise<void>;
  private fatalId?: string;
  private dirty = false;
  private hasSnapshot = false;
  private retryAt = 0;
  private sending = new Set<QueuedItem>();
  private timer?: ReturnType<typeof setInterval>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private inFlight: Promise<void> | null = null;
  private consecutiveFailures = 0;
  private isStopped = false;
  private sentCount = 0;
  private droppedCount = 0;

  constructor(options: TransportOptions) {
    this.endpoint = options.endpoint;
    this.key = options.key;
    this.flushIntervalMs =
      typeof options.flushIntervalMs === "number" && options.flushIntervalMs >= 500
        ? options.flushIntervalMs
        : DEFAULT_FLUSH_INTERVAL_MS;
    this.httpRequest = options.httpRequest;
    this.storage = options.storage;
    this.debug = options.debug === true;
    const scope = storageScope(this.endpoint, this.key);
    this.queueKey = scope + ".queue";
    this.fatalKey = scope + ".fatal";
    this.ready = this.restore();
  }

  start(): void {
    if (this.timer || this.isStopped) return;
    this.timer = setInterval(() => {
      void this.flush();
    }, this.flushIntervalMs);
    if (typeof (this.timer as { unref?: () => void }).unref === "function") {
      (this.timer as { unref: () => void }).unref();
    }
  }

  private async restore(): Promise<void> {
    if (!this.storage) return;
    const previous = closing.get(this.storage)?.get(this.queueKey);
    if (previous) await previous;
    const read = async (key: string) => {
      try {
        const raw = await this.storage!.getItem(key);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    };
    const [state, fatal] = await Promise.all([read(this.queueKey), read(this.fatalKey)]);
    const restored: QueuedItem[] = Array.isArray(state?.items) ? state.items : [];
    if (fatal?.event?.type === "error" && fatal.context) {
      restored.unshift(fatal);
      this.fatalId ??= fatal.event.event_id;
    }
    const seen = new Set<string>();
    this.queue = [...restored, ...this.queue].filter((item) => {
      const id = item?.event?.event_id;
      if (!item?.context || !id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    while (this.queue.length > MAX_QUEUE_SIZE) this.evict();
    this.hasSnapshot = Boolean(state);
    if (state?.retryAt > Date.now()) this.scheduleRetry(state.retryAt - Date.now());
  }

  private saveFatal(item: QueuedItem): void {
    if (!this.storage) return;
    this.fatalId = item.event.event_id;
    try {
      const payload = JSON.stringify(item);
      if (this.storage.setItemSync) {
        this.storage.setItemSync(this.fatalKey, payload);
      } else {
        this.fatalWrite = Promise.resolve(this.storage.setItem(this.fatalKey, payload)).catch(
          () => {},
        );
      }
    } catch {
      // Never interfere with host exception handling.
    }
  }

  private evict(): void {
    for (const priority of ["low", "normal", "critical"]) {
      const index = this.queue.findIndex(
        (item) =>
          !this.sending.has(item) &&
          item.event.event_id !== this.fatalId &&
          eventPriority(item.event.type) === priority,
      );
      if (index >= 0) {
        this.queue.splice(index, 1);
        this.droppedCount++;
        return;
      }
    }
  }

  enqueue(item: QueuedItem, fatal = false): void {
    if (this.isStopped) {
      this.droppedCount++;
      return;
    }
    if (fatal) this.saveFatal(item);
    if (fatal) this.queue.unshift(item);
    else this.queue.push(item);
    if (this.queue.length > MAX_QUEUE_SIZE) this.evict();
    if (fatal || this.queue.length >= 25) void this.flush();
    else if (this.retryAt) void this.checkpoint();
  }

  /** Synchronously persists the current queue to `wx.setStorageSync` before suspend. */
  checkpointSync(): void {
    if (!this.storage?.setItemSync) {
      void this.checkpoint();
      return;
    }
    if (!this.queue.length && !this.hasSnapshot) return;
    try {
      const state = { items: this.queue, retryAt: this.retryAt };
      if (!this.queue.length && this.storage.removeItemSync) {
        this.storage.removeItemSync(this.queueKey);
      } else {
        this.storage.setItemSync(this.queueKey, JSON.stringify(state));
      }
      this.hasSnapshot = this.queue.length > 0;
    } catch {
      // Keep in-memory queue if storage fails.
    }
  }

  async checkpoint(): Promise<void> {
    if (!this.storage) return;
    await this.ready;
    await this.persist();
  }

  async flush(): Promise<void> {
    await this.ready;
    if (this.isStopped) return;
    if (this.inFlight) return this.inFlight;
    if (this.retryAt > Date.now()) return this.persist();
    if (!this.queue.length) return;
    this.retryAt = 0;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.inFlight = this.drain().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  close(): Promise<void> {
    const done = this.finish();
    const storage = this.storage;
    if (!storage) return done;
    const pending = closing.get(storage) ?? new Map<string, Promise<void>>();
    closing.set(storage, pending);
    pending.set(this.queueKey, done);
    return done.finally(() => {
      if (pending.get(this.queueKey) === done) pending.delete(this.queueKey);
    });
  }

  async revokeConsent(): Promise<void> {
    this.stop();
    this.queue = [];
    this.sending.clear();
    this.fatalId = undefined;
    if (!this.storage) return;
    try {
      if (this.storage.removeItem) {
        await this.storage.removeItem(this.queueKey);
        await this.storage.removeItem(this.fatalKey);
      } else {
        await this.storage.setItem(this.queueKey, "");
        await this.storage.setItem(this.fatalKey, "");
      }
    } catch {
      // Best effort cleanup.
    }
  }

  private async finish(): Promise<void> {
    await this.checkpoint();
    await this.flush();
    this.stop();
  }

  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.timer = undefined;
    this.retryTimer = undefined;
    this.isStopped = true;
  }

  get queuedEvents(): number {
    return this.queue.length;
  }

  get sentEvents(): number {
    return this.sentCount;
  }

  get droppedEvents(): number {
    return this.droppedCount;
  }

  get stopped(): boolean {
    return this.isStopped;
  }

  private async drain(): Promise<void> {
    while (this.queue.length && !this.isStopped) {
      const context = this.queue[0]!.context;
      const fingerprint = JSON.stringify(context);
      for (const item of this.queue) {
        if (JSON.stringify(item.context) === fingerprint) this.sending.add(item);
        if (this.sending.size === MAX_BATCH_EVENTS) break;
      }
      const outcome = await this.sendEnvelope({
        schema_version: "1.0",
        sent_at: new Date().toISOString(),
        sdk: { name: SDK_NAME, version: SDK_VERSION },
        context,
        events: Array.from(this.sending, (item) => item.event),
      });
      if (outcome === "retry") {
        this.sending.clear();
        await this.persist();
        return;
      }
      this.queue = this.queue.filter((item) => !this.sending.has(item));
      this.sending.clear();
      if (this.fatalId && !this.queue.some((item) => item.event.event_id === this.fatalId)) {
        const id = this.fatalId;
        await this.fatalWrite;
        if (id === this.fatalId && this.storage) {
          this.fatalId = undefined;
          try {
            if (this.storage.removeItem) await this.storage.removeItem(this.fatalKey);
            else await this.storage.setItem(this.fatalKey, "");
          } catch {
            // Best effort.
          }
        }
      }
      if (this.hasSnapshot || this.pendingWrite) await this.persist();
    }
  }

  private async sendEnvelope(envelope: EnvelopeV1): Promise<"sent" | "drop" | "retry"> {
    try {
      const response = await this.httpRequest({
        url: this.endpoint,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenRUM-Key": this.key,
        },
        body: JSON.stringify(envelope),
      });

      if (response.status >= 200 && response.status < 300) {
        this.consecutiveFailures = 0;
        const pressure = getHeaderValue(response.headers, "X-OpenRUM-Storage-Pressure");
        if (pressure === "hard-stop") {
          this.droppedCount += envelope.events.length;
        } else {
          this.sentCount += envelope.events.length;
        }
        return "sent";
      }

      if (response.status === 401 || response.status === 403) {
        this.stop();
        this.droppedCount += this.queuedEvents;
        this.queue = [];
        if (this.debug) {
          console.warn(`[OpenRUM] Ingest rejected (${response.status}); stopping SDK delivery.`);
        }
        return "drop";
      }

      if (response.status === 429 || response.status >= 500) {
        this.consecutiveFailures += 1;
        const raw = getHeaderValue(response.headers, "Retry-After")?.trim() ?? "";
        const delay = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now();
        this.scheduleRetry(Number.isFinite(delay) && delay > 0 ? delay : undefined);
        return "retry";
      }

      this.droppedCount += envelope.events.length;
      return "drop";
    } catch {
      this.consecutiveFailures += 1;
      this.scheduleRetry();
      return "retry";
    }
  }

  private scheduleRetry(explicitDelayMs?: number): void {
    if (this.retryAt > Date.now() || this.isStopped) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const base = 1000 * 2 ** Math.min(this.consecutiveFailures - 1, 6);
    const delay =
      explicitDelayMs ?? Math.min(MAX_BACKOFF_MS, Math.round(base * (0.8 + Math.random() * 0.4)));
    this.retryAt = Date.now() + delay;
    this.retryTimer = setTimeout(
      () => {
        this.retryTimer = undefined;
        void this.flush();
      },
      Math.min(delay, 2147483647),
    );
    if (typeof (this.retryTimer as { unref?: () => void }).unref === "function") {
      (this.retryTimer as { unref: () => void }).unref();
    }
  }

  private persist(): Promise<void> {
    if (!this.storage || (!this.queue.length && !this.hasSnapshot && !this.pendingWrite)) {
      return Promise.resolve();
    }
    this.dirty = true;
    if (!this.pendingWrite) {
      const storage = this.storage;
      this.pendingWrite = Promise.resolve().then(async () => {
        try {
          while (this.dirty) {
            this.dirty = false;
            const state = { items: this.queue, retryAt: this.retryAt };
            if (!this.queue.length && storage.removeItem) await storage.removeItem(this.queueKey);
            else await storage.setItem(this.queueKey, JSON.stringify(state));
            this.hasSnapshot = state.items.length > 0;
          }
        } catch {
          // Keep in-memory queue if storage fails.
        } finally {
          this.pendingWrite = undefined;
        }
      });
    }
    return this.pendingWrite;
  }
}
