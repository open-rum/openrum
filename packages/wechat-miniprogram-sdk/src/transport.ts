import type { EnvelopeV1, EventContext, EventV1 } from "@openrum/protocol";
import { eventPriority } from "./sampling.ts";
import type { HttpTransportFn, QueueStorage } from "./types.ts";
import { getHeaderValue } from "./wxRuntime.ts";

export const SDK_NAME = "@openrum/wechat-miniprogram";
export const SDK_VERSION = "0.1.0"; // versions.json:wechatMiniProgram
export const DEFAULT_FLUSH_INTERVAL_MS = 5_000;
const MAX_QUEUE_SIZE = 200;
const MAX_BATCH_EVENTS = 100;
const MAX_INGEST_BYTES = 1024 * 1024;
const DEFAULT_MAX_BATCH_BYTES = 900 * 1024;
const MIN_SPLIT_BATCH_BYTES = 16 * 1024;
const DEFAULT_MAX_QUEUE_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_STORAGE_SHARD_BYTES = 512 * 1024;
const MAX_SINGLE_STORAGE_SHARD_BYTES = 900 * 1024;
const DEFAULT_MAX_STORAGE_SHARDS = 4;
const MAX_BACKOFF_MS = 60_000;

const closing = new WeakMap<QueueStorage, Map<string, Promise<void>>>();

export function storageScope(endpoint: string, publicKey: string): string {
  return "openrum.wxmp.v1." + encodeURIComponent(endpoint) + ":" + encodeURIComponent(publicKey);
}

/** Computes UTF-8 byte length without relying on global TextEncoder or Buffer. */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
        continue;
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export interface QueuedItem {
  event: EventV1;
  context: EventContext;
}

export interface TransportOptions {
  endpoint: string;
  key: string;
  flushIntervalMs?: number;
  maxBatchBytes?: number;
  maxQueueBytes?: number;
  maxStorageShardBytes?: number;
  maxStorageShards?: number;
  httpRequest: HttpTransportFn;
  storage?: QueueStorage;
  debug?: boolean;
}

interface PersistedMetaV2 {
  v: 2;
  chunks: number;
  retryAt: number;
}

interface PersistedSnapshotV1 {
  items?: QueuedItem[];
  retryAt?: number;
}

export class Transport {
  private readonly endpoint: string;
  private readonly key: string;
  private readonly flushIntervalMs: number;
  private readonly maxBatchBytes: number;
  private readonly maxQueueBytes: number;
  private readonly maxStorageShardBytes: number;
  private readonly maxStorageShards: number;
  private readonly httpRequest: HttpTransportFn;
  private readonly storage?: QueueStorage;
  private readonly debug: boolean;
  private queue: QueuedItem[] = [];
  private readonly itemByteCache = new WeakMap<QueuedItem, number>();
  private readonly queueKey: string;
  private readonly fatalKey: string;
  private readonly ready: Promise<void>;
  private pendingWrite?: Promise<void>;
  private fatalWrite?: Promise<void>;
  private fatalId?: string;
  private dirty = false;
  private hasSnapshot = false;
  private persistedChunkCount = 0;
  private retryAt = 0;
  private effectiveMaxBatchBytes: number;
  private sending = new Set<QueuedItem>();
  private timer?: ReturnType<typeof setInterval>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private inFlight: Promise<void> | null = null;
  private consecutiveFailures = 0;
  private isStopped = false;
  private sentCount = 0;
  private droppedCount = 0;
  private storageFailureCount = 0;

  constructor(options: TransportOptions) {
    this.endpoint = options.endpoint;
    this.key = options.key;
    this.flushIntervalMs =
      typeof options.flushIntervalMs === "number" && options.flushIntervalMs >= 500
        ? options.flushIntervalMs
        : DEFAULT_FLUSH_INTERVAL_MS;
    this.maxBatchBytes =
      typeof options.maxBatchBytes === "number" && options.maxBatchBytes > 0
        ? Math.min(options.maxBatchBytes, MAX_INGEST_BYTES)
        : DEFAULT_MAX_BATCH_BYTES;
    this.effectiveMaxBatchBytes = this.maxBatchBytes;
    this.maxQueueBytes =
      typeof options.maxQueueBytes === "number" && options.maxQueueBytes > 0
        ? options.maxQueueBytes
        : DEFAULT_MAX_QUEUE_BYTES;
    this.maxStorageShardBytes =
      typeof options.maxStorageShardBytes === "number" && options.maxStorageShardBytes > 0
        ? Math.min(options.maxStorageShardBytes, MAX_SINGLE_STORAGE_SHARD_BYTES)
        : DEFAULT_MAX_STORAGE_SHARD_BYTES;
    this.maxStorageShards =
      typeof options.maxStorageShards === "number" && options.maxStorageShards >= 1
        ? Math.trunc(options.maxStorageShards)
        : DEFAULT_MAX_STORAGE_SHARDS;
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

  private shardKey(index: number): string {
    return `${this.queueKey}.chunk.${index}`;
  }

  private estimateItemBytes(item: QueuedItem): number {
    const cached = this.itemByteCache.get(item);
    if (cached !== undefined) return cached;
    let size: number;
    try {
      size = utf8ByteLength(JSON.stringify(item));
    } catch {
      size = 0;
    }
    this.itemByteCache.set(item, size);
    return size;
  }

  private totalQueueBytes(): number {
    let total = 0;
    for (const item of this.queue) {
      total += this.estimateItemBytes(item);
    }
    return total;
  }

  private recordStorageFailure(context: string, err?: unknown): void {
    this.storageFailureCount += 1;
    if (this.debug) {
      console.warn(`[OpenRUM] Storage ${context} failed:`, err);
    }
  }

  private async restore(): Promise<void> {
    if (!this.storage) return;
    const previous = closing.get(this.storage)?.get(this.queueKey);
    if (previous) await previous;
    const read = async (key: string): Promise<unknown> => {
      try {
        const raw = await this.storage!.getItem(key);
        return raw ? JSON.parse(raw) : null;
      } catch (err) {
        this.recordStorageFailure("restore", err);
        return null;
      }
    };
    const [rawState, rawFatal] = await Promise.all([read(this.queueKey), read(this.fatalKey)]);
    const restored: QueuedItem[] = [];
    let restoredRetryAt = 0;

    if (rawState && typeof rawState === "object") {
      const state = rawState as Partial<PersistedMetaV2 & PersistedSnapshotV1>;
      if (typeof state.retryAt === "number" && Number.isFinite(state.retryAt)) {
        restoredRetryAt = state.retryAt;
      }
      if (state.v === 2 && typeof state.chunks === "number" && state.chunks >= 0) {
        const chunkCount = Math.min(Math.trunc(state.chunks), 64);
        this.persistedChunkCount = chunkCount;
        const shardPayloads = await Promise.all(
          Array.from({ length: chunkCount }, (_, i) => read(this.shardKey(i))),
        );
        for (const payload of shardPayloads) {
          if (Array.isArray(payload)) {
            restored.push(...(payload as QueuedItem[]));
          }
        }
        this.hasSnapshot = chunkCount > 0 || restoredRetryAt > Date.now();
      } else if (Array.isArray(state.items)) {
        restored.push(...state.items);
        this.hasSnapshot = state.items.length > 0 || restoredRetryAt > Date.now();
      }
    }

    const fatal = rawFatal as QueuedItem | null;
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
    this.enforceQueueLimits();
    if (restoredRetryAt > Date.now()) {
      this.scheduleRetry(restoredRetryAt - Date.now());
    }
  }

  private saveFatal(item: QueuedItem): void {
    if (!this.storage) return;
    this.fatalId = item.event.event_id;
    try {
      const payload = JSON.stringify(item);
      if (utf8ByteLength(payload) > MAX_SINGLE_STORAGE_SHARD_BYTES) {
        this.recordStorageFailure("fatal-save", "fatal payload exceeds single storage key limit");
        return;
      }
      if (this.storage.setItemSync) {
        this.storage.setItemSync(this.fatalKey, payload);
      } else {
        this.fatalWrite = Promise.resolve(this.storage.setItem(this.fatalKey, payload)).catch(
          (err) => {
            this.recordStorageFailure("fatal-save", err);
          },
        );
      }
    } catch (err) {
      this.recordStorageFailure("fatal-save", err);
    }
  }

  private evict(): boolean {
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
        return true;
      }
    }
    return false;
  }

  private enforceQueueLimits(): void {
    while (this.queue.length > MAX_QUEUE_SIZE) {
      if (!this.evict()) break;
    }
    while (this.queue.length > 1 && this.totalQueueBytes() > this.maxQueueBytes) {
      if (!this.evict()) break;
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
    this.enforceQueueLimits();
    if (fatal || this.queue.length >= 25) void this.flush();
    else if (this.retryAt) void this.checkpoint();
  }

  private planStorageShards(): string[] {
    const shards: string[] = [];
    let currentItems: string[] = [];
    let currentBytes = 2; // "[]"

    for (const item of this.queue) {
      let serialized: string;
      try {
        serialized = JSON.stringify(item);
      } catch (err) {
        this.recordStorageFailure("serialize", err);
        continue;
      }
      const itemBytes = utf8ByteLength(serialized);
      const separator = currentItems.length > 0 ? 1 : 0;

      if (itemBytes + 2 > this.maxStorageShardBytes) {
        if (currentItems.length > 0) {
          shards.push(`[${currentItems.join(",")}]`);
          currentItems = [];
          currentBytes = 2;
          if (shards.length >= this.maxStorageShards) break;
        }
        if (itemBytes + 2 <= MAX_SINGLE_STORAGE_SHARD_BYTES) {
          shards.push(`[${serialized}]`);
          if (shards.length >= this.maxStorageShards) break;
        } else {
          this.recordStorageFailure(
            "shard-size",
            "item exceeds single WeChat Storage key limit and was skipped from persistence",
          );
        }
        continue;
      }

      if (
        currentItems.length > 0 &&
        currentBytes + separator + itemBytes > this.maxStorageShardBytes
      ) {
        shards.push(`[${currentItems.join(",")}]`);
        currentItems = [];
        currentBytes = 2;
        if (shards.length >= this.maxStorageShards) break;
      }

      currentItems.push(serialized);
      currentBytes += (currentItems.length > 1 ? 1 : 0) + itemBytes;
    }

    if (currentItems.length > 0 && shards.length < this.maxStorageShards) {
      shards.push(`[${currentItems.join(",")}]`);
    }
    return shards;
  }

  /** Synchronously persists the current queue in sharded keys before suspend. */
  checkpointSync(): void {
    if (!this.storage?.setItemSync) {
      void this.checkpoint();
      return;
    }
    const hasPendingRetry = this.retryAt > Date.now();
    if (!this.queue.length && !hasPendingRetry && !this.hasSnapshot) return;

    const removeSync = (key: string) => {
      try {
        if (this.storage!.removeItemSync) this.storage!.removeItemSync(key);
        else this.storage!.setItemSync!(key, "");
      } catch (err) {
        this.recordStorageFailure("remove-sync", err);
      }
    };

    if (!this.queue.length && !hasPendingRetry) {
      removeSync(this.queueKey);
      for (let i = 0; i < this.persistedChunkCount; i++) {
        removeSync(this.shardKey(i));
      }
      this.persistedChunkCount = 0;
      this.hasSnapshot = false;
      return;
    }

    const shards = this.planStorageShards();
    let written = 0;
    for (let i = 0; i < shards.length; i++) {
      try {
        this.storage.setItemSync(this.shardKey(i), shards[i]!);
        written += 1;
      } catch (err) {
        this.recordStorageFailure("write-sync", err);
        break;
      }
    }

    if (written === 0 && shards.length > 0 && !hasPendingRetry) {
      return;
    }

    const meta: PersistedMetaV2 = { v: 2, chunks: written, retryAt: this.retryAt };
    try {
      this.storage.setItemSync(this.queueKey, JSON.stringify(meta));
      const previousCount = this.persistedChunkCount;
      this.persistedChunkCount = written;
      this.hasSnapshot = written > 0 || hasPendingRetry;
      for (let i = written; i < previousCount; i++) {
        removeSync(this.shardKey(i));
      }
    } catch (err) {
      this.recordStorageFailure("write-meta-sync", err);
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
    this.hasSnapshot = false;
    const shardsToClear = Math.max(this.persistedChunkCount, this.maxStorageShards);
    this.persistedChunkCount = 0;
    if (!this.storage) return;
    const keys = [
      this.queueKey,
      this.fatalKey,
      ...Array.from({ length: shardsToClear }, (_, i) => this.shardKey(i)),
    ];
    for (const key of keys) {
      try {
        if (this.storage.removeItem) await this.storage.removeItem(key);
        else await this.storage.setItem(key, "");
      } catch {
        // Best effort cleanup.
      }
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

  get storageFailures(): number {
    return this.storageFailureCount;
  }

  get stopped(): boolean {
    return this.isStopped;
  }

  private buildBatch(): { context: EventContext; items: QueuedItem[] } | null {
    while (this.queue.length > 0 && !this.isStopped) {
      const first = this.queue[0]!;
      const context = first.context;
      const fingerprint = JSON.stringify(context);
      const baseBytes = utf8ByteLength(
        JSON.stringify({
          schema_version: "1.0",
          sent_at: new Date().toISOString(),
          sdk: { name: SDK_NAME, version: SDK_VERSION },
          context,
          events: [],
        }),
      );

      const batch: QueuedItem[] = [];
      let currentBytes = baseBytes;

      for (const item of this.queue) {
        if (JSON.stringify(item.context) !== fingerprint) continue;
        const eventBytes = utf8ByteLength(JSON.stringify(item.event));
        const addedBytes = (batch.length > 0 ? 1 : 0) + eventBytes;

        if (batch.length === 0) {
          if (baseBytes + eventBytes > MAX_INGEST_BYTES) {
            // Single event exceeds Ingest's 1 MiB ceiling; drop only this event.
            const idx = this.queue.indexOf(item);
            if (idx >= 0) this.queue.splice(idx, 1);
            this.droppedCount += 1;
            if (this.debug) {
              console.warn(
                `[OpenRUM] Dropped single oversized event (${baseBytes + eventBytes} bytes).`,
              );
            }
            break;
          }
          batch.push(item);
          currentBytes += addedBytes;
        } else {
          if (currentBytes + addedBytes > this.effectiveMaxBatchBytes) {
            break;
          }
          batch.push(item);
          currentBytes += addedBytes;
        }

        if (batch.length >= MAX_BATCH_EVENTS) break;
      }

      if (batch.length > 0) {
        return { context, items: batch };
      }
    }
    return null;
  }

  private async drain(): Promise<void> {
    while (this.queue.length && !this.isStopped) {
      const built = this.buildBatch();
      if (!built) break;

      const outcome = await this.sendBatchWithSplit(built.context, built.items);
      if (outcome === "retry") {
        await this.persist();
        return;
      }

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

  private async sendBatchWithSplit(
    context: EventContext,
    initialItems: QueuedItem[],
  ): Promise<"done" | "retry"> {
    const pending: QueuedItem[][] = [initialItems];

    while (pending.length > 0 && !this.isStopped) {
      const chunk = pending.pop()!;
      const chunkSet = new Set(chunk);
      for (const item of chunk) this.sending.add(item);

      const envelope: EnvelopeV1 = {
        schema_version: "1.0",
        sent_at: new Date().toISOString(),
        sdk: { name: SDK_NAME, version: SDK_VERSION },
        context,
        events: chunk.map((item) => item.event),
      };
      const body = JSON.stringify(envelope);
      const bodyBytes = utf8ByteLength(body);

      const outcome = await this.sendEnvelope(envelope, body);
      for (const item of chunk) this.sending.delete(item);

      if (outcome === "retry") {
        return "retry";
      }

      if (outcome === "too_large") {
        if (chunk.length <= 1) {
          this.queue = this.queue.filter((item) => !chunkSet.has(item));
          this.droppedCount += chunk.length;
          if (this.debug) {
            console.warn(
              `[OpenRUM] Server rejected single oversized event with 413 (${bodyBytes} bytes); dropping it.`,
            );
          }
          continue;
        }
        this.effectiveMaxBatchBytes = Math.min(
          this.effectiveMaxBatchBytes,
          Math.max(MIN_SPLIT_BATCH_BYTES, Math.floor(bodyBytes / 2)),
        );
        const mid = Math.floor(chunk.length / 2);
        pending.push(chunk.slice(mid));
        pending.push(chunk.slice(0, mid));
        continue;
      }

      // "sent" or "drop"
      this.queue = this.queue.filter((item) => !chunkSet.has(item));
      if (this.isStopped) return "done";
    }
    return "done";
  }

  private async sendEnvelope(
    envelope: EnvelopeV1,
    body: string,
  ): Promise<"sent" | "drop" | "retry" | "too_large"> {
    try {
      const response = await this.httpRequest({
        url: this.endpoint,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenRUM-Key": this.key,
        },
        body,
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

      if (response.status === 413) {
        return "too_large";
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
    const hasPendingRetry = this.retryAt > Date.now();
    if (
      !this.storage ||
      (!this.queue.length && !hasPendingRetry && !this.hasSnapshot && !this.pendingWrite)
    ) {
      return Promise.resolve();
    }
    this.dirty = true;
    if (!this.pendingWrite) {
      const storage = this.storage;
      const removeAsync = async (key: string) => {
        try {
          if (storage.removeItem) await storage.removeItem(key);
          else await storage.setItem(key, "");
        } catch (err) {
          this.recordStorageFailure("remove", err);
        }
      };
      this.pendingWrite = Promise.resolve().then(async () => {
        try {
          while (this.dirty) {
            this.dirty = false;
            const retryPending = this.retryAt > Date.now();
            if (!this.queue.length && !retryPending) {
              await removeAsync(this.queueKey);
              for (let i = 0; i < this.persistedChunkCount; i++) {
                await removeAsync(this.shardKey(i));
              }
              this.persistedChunkCount = 0;
              this.hasSnapshot = false;
              continue;
            }

            const shards = this.planStorageShards();
            let written = 0;
            for (let i = 0; i < shards.length; i++) {
              try {
                await storage.setItem(this.shardKey(i), shards[i]!);
                written += 1;
              } catch (err) {
                this.recordStorageFailure("write", err);
                break;
              }
            }

            if (written === 0 && shards.length > 0 && !retryPending) {
              continue;
            }

            const meta: PersistedMetaV2 = { v: 2, chunks: written, retryAt: this.retryAt };
            try {
              await storage.setItem(this.queueKey, JSON.stringify(meta));
              const previousCount = this.persistedChunkCount;
              this.persistedChunkCount = written;
              this.hasSnapshot = written > 0 || retryPending;
              for (let i = written; i < previousCount; i++) {
                await removeAsync(this.shardKey(i));
              }
            } catch (err) {
              this.recordStorageFailure("write-meta", err);
            }
          }
        } catch (err) {
          this.recordStorageFailure("persist", err);
        } finally {
          this.pendingWrite = undefined;
        }
      });
    }
    return this.pendingWrite;
  }
}
