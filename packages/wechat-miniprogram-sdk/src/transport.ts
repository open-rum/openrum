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

/** Splits a string into chunks each bounded by maxChunkBytes UTF-8 bytes without splitting surrogate pairs. */
function sliceUtf8Chunks(value: string, maxChunkBytes: number): string[] {
  const chunks: string[] = [];
  let start = 0;
  let bytes = 0;

  for (let i = 0; i < value.length;) {
    const code = value.charCodeAt(i);
    let step = 1;
    let charBytes: number;
    if (code < 0x80) {
      charBytes = 1;
    } else if (code < 0x800) {
      charBytes = 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        step = 2;
        charBytes = 4;
      } else {
        charBytes = 3;
      }
    } else {
      charBytes = 3;
    }

    if (bytes > 0 && bytes + charBytes > maxChunkBytes) {
      chunks.push(value.slice(start, i));
      start = i;
      bytes = 0;
    }
    bytes += charBytes;
    i += step;
  }

  if (start < value.length) {
    chunks.push(value.slice(start));
  }
  return chunks;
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

interface PersistedMetaV3 {
  v: 3;
  gen: number;
  chunks: number;
  retryAt: number;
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
  // Copy-on-write generation state: every write writes shards under a fresh generation
  // before atomically updating queueKey meta, so a mid-write or meta failure never
  // corrupts the previously committed snapshot.
  private writeGenCounter = 0;
  private committedGen = 0;
  private committedChunkCount = 0;
  private legacyChunkCount = 0;
  private readonly writtenGenerations = new Map<number, number>();
  private retryAt = 0;
  private effectiveMaxBatchBytes: number;
  private sending = new Set<QueuedItem>();
  private timer?: ReturnType<typeof setInterval>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private inFlight: Promise<void> | null = null;
  private consecutiveFailures = 0;
  private isStopped = false;
  private revoked = false;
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
    this.maxStorageShardBytes =
      typeof options.maxStorageShardBytes === "number" && options.maxStorageShardBytes > 0
        ? Math.min(options.maxStorageShardBytes, MAX_SINGLE_STORAGE_SHARD_BYTES)
        : DEFAULT_MAX_STORAGE_SHARD_BYTES;
    this.maxStorageShards =
      typeof options.maxStorageShards === "number" && options.maxStorageShards >= 1
        ? Math.trunc(options.maxStorageShards)
        : DEFAULT_MAX_STORAGE_SHARDS;
    const requestedQueueBytes =
      typeof options.maxQueueBytes === "number" && options.maxQueueBytes > 0
        ? options.maxQueueBytes
        : DEFAULT_MAX_QUEUE_BYTES;
    // Keep queue byte budget aligned with total sharded storage capacity (minus JSON array framing)
    // so persisted checkpoints never silently truncate in-budget queued items.
    const storageCapacityBytes = Math.max(
      1024,
      this.maxStorageShardBytes * this.maxStorageShards - (MAX_QUEUE_SIZE + 16),
    );
    this.maxQueueBytes = options.storage
      ? Math.min(requestedQueueBytes, storageCapacityBytes)
      : requestedQueueBytes;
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

  private genShardKey(gen: number, index: number): string {
    return `${this.queueKey}.g${gen}.chunk.${index}`;
  }

  private legacyShardKey(index: number): string {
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
    let total = 2; // "[]"
    for (let i = 0; i < this.queue.length; i++) {
      total += (i > 0 ? 1 : 0) + this.estimateItemBytes(this.queue[i]!);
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
    const readRaw = async (key: string): Promise<string | null> => {
      try {
        const raw = await this.storage!.getItem(key);
        return typeof raw === "string" && raw.length > 0 ? raw : null;
      } catch (err) {
        this.recordStorageFailure("restore", err);
        return null;
      }
    };
    const readJson = async (key: string): Promise<unknown> => {
      const raw = await readRaw(key);
      if (!raw) return null;
      try {
        return JSON.parse(raw);
      } catch (err) {
        this.recordStorageFailure("restore-parse", err);
        return null;
      }
    };

    const [rawState, rawFatal] = await Promise.all([
      readJson(this.queueKey),
      readJson(this.fatalKey),
    ]);
    const restored: QueuedItem[] = [];
    let restoredRetryAt = 0;

    if (rawState && typeof rawState === "object") {
      const state = rawState as {
        v?: number;
        gen?: number;
        chunks?: number;
        items?: QueuedItem[];
        retryAt?: number;
      };
      if (typeof state.retryAt === "number" && Number.isFinite(state.retryAt)) {
        restoredRetryAt = state.retryAt;
      }
      if (state.v === 3 && typeof state.chunks === "number" && state.chunks >= 0) {
        const chunkCount = Math.min(Math.trunc(state.chunks), 64);
        const hasGen =
          typeof state.gen === "number" && Number.isInteger(state.gen) && state.gen > 0;
        if (hasGen) {
          this.committedGen = state.gen!;
          this.writeGenCounter = Math.max(this.writeGenCounter, state.gen!);
          this.committedChunkCount = chunkCount;
          if (chunkCount > 0) this.writtenGenerations.set(state.gen!, chunkCount);
        } else {
          this.legacyChunkCount = chunkCount;
        }
        if (chunkCount > 0) {
          const rawShards = await Promise.all(
            Array.from({ length: chunkCount }, (_, i) =>
              readRaw(hasGen ? this.genShardKey(state.gen!, i) : this.legacyShardKey(i)),
            ),
          );
          if (rawShards.every((part) => typeof part === "string")) {
            try {
              const parsed = JSON.parse(rawShards.join(""));
              if (Array.isArray(parsed)) {
                restored.push(...(parsed as QueuedItem[]));
              }
            } catch (err) {
              this.recordStorageFailure("restore-join", err);
            }
          } else {
            this.recordStorageFailure("restore-missing-shard", "one or more queue shards missing");
          }
        }
        this.hasSnapshot = chunkCount > 0 || restoredRetryAt > Date.now();
      } else if (state.v === 2 && typeof state.chunks === "number" && state.chunks >= 0) {
        const chunkCount = Math.min(Math.trunc(state.chunks), 64);
        this.legacyChunkCount = chunkCount;
        const shardPayloads = await Promise.all(
          Array.from({ length: chunkCount }, (_, i) => readJson(this.legacyShardKey(i))),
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

    // Revocation still needs the generation metadata above to erase the snapshot.
    if (this.revoked) return;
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
        this.fatalWrite = Promise.resolve(this.fatalWrite)
          .then(() => {
            if (!this.revoked) return this.storage!.setItem(this.fatalKey, payload);
          })
          .catch((err) => {
            this.recordStorageFailure("fatal-save", err);
          });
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

  private planStorageShards(): string[] | null {
    if (this.queue.length === 0) return [];
    let serialized: string;
    try {
      serialized = JSON.stringify(this.queue);
    } catch (err) {
      this.recordStorageFailure("serialize", err);
      return null;
    }

    const shards = sliceUtf8Chunks(serialized, this.maxStorageShardBytes);
    if (shards.length > this.maxStorageShards) {
      this.recordStorageFailure(
        "shard-capacity",
        `serialized queue requires ${shards.length} shards (limit ${this.maxStorageShards})`,
      );
      return null;
    }
    return shards;
  }

  private removeKeySync(key: string): void {
    if (!this.storage) return;
    try {
      if (this.storage.removeItemSync) this.storage.removeItemSync(key);
      else if (this.storage.setItemSync) this.storage.setItemSync(key, "");
    } catch {
      // Best-effort shard cleanup must not mask commit outcome or throw.
    }
  }

  private async removeKeyAsync(key: string): Promise<void> {
    if (!this.storage) return;
    try {
      if (this.storage.removeItem) await this.storage.removeItem(key);
      else await this.storage.setItem(key, "");
    } catch {
      // Best-effort shard cleanup must not mask commit outcome or throw.
    }
  }

  private cleanupGenerationSync(gen: number, count: number): void {
    for (let i = 0; i < count; i++) {
      this.removeKeySync(this.genShardKey(gen, i));
    }
    this.writtenGenerations.delete(gen);
  }

  private async cleanupGenerationAsync(gen: number, count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      await this.removeKeyAsync(this.genShardKey(gen, i));
    }
    this.writtenGenerations.delete(gen);
  }

  private cleanupLegacyShardsSync(): void {
    for (let i = 0; i < this.legacyChunkCount; i++) {
      this.removeKeySync(this.legacyShardKey(i));
    }
    this.legacyChunkCount = 0;
  }

  private async cleanupLegacyShardsAsync(): Promise<void> {
    for (let i = 0; i < this.legacyChunkCount; i++) {
      await this.removeKeyAsync(this.legacyShardKey(i));
    }
    this.legacyChunkCount = 0;
  }

  /** Synchronously persists the current queue in copy-on-write sharded keys before suspend. */
  checkpointSync(): void {
    if (this.revoked) return;
    if (!this.storage?.setItemSync) {
      void this.checkpoint();
      return;
    }
    const hasPendingRetry = this.retryAt > Date.now();
    if (!this.queue.length && !hasPendingRetry && !this.hasSnapshot) return;

    const gen = ++this.writeGenCounter;

    if (!this.queue.length && !hasPendingRetry) {
      if (gen < this.committedGen) return;
      this.removeKeySync(this.queueKey);
      const prevGen = this.committedGen;
      const prevChunks = this.committedChunkCount;
      this.committedGen = gen;
      this.committedChunkCount = 0;
      this.hasSnapshot = false;
      if (prevGen > 0) this.cleanupGenerationSync(prevGen, prevChunks);
      this.cleanupLegacyShardsSync();
      return;
    }

    const shards = this.planStorageShards();
    if (shards === null) return;

    let written = 0;
    for (let i = 0; i < shards.length; i++) {
      try {
        this.storage.setItemSync(this.genShardKey(gen, i), shards[i]!);
        written += 1;
      } catch (err) {
        this.recordStorageFailure("write-sync", err);
        this.cleanupGenerationSync(gen, written);
        return;
      }
    }

    if (gen < this.committedGen) {
      this.cleanupGenerationSync(gen, written);
      return;
    }

    const meta: PersistedMetaV3 = { v: 3, gen, chunks: shards.length, retryAt: this.retryAt };
    try {
      this.storage.setItemSync(this.queueKey, JSON.stringify(meta));
    } catch (err) {
      this.recordStorageFailure("write-meta-sync", err);
      this.cleanupGenerationSync(gen, written);
      return;
    }

    const prevGen = this.committedGen;
    const prevChunks = this.committedChunkCount;
    this.committedGen = gen;
    this.committedChunkCount = shards.length;
    if (shards.length > 0) this.writtenGenerations.set(gen, shards.length);
    this.hasSnapshot = shards.length > 0 || hasPendingRetry;
    if (prevGen > 0 && prevGen !== gen) {
      this.cleanupGenerationSync(prevGen, prevChunks);
    }
    this.cleanupLegacyShardsSync();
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
    this.revoked = true;
    this.stop();
    this.dirty = false;
    this.queue = [];
    this.sending.clear();
    this.fatalId = undefined;
    // Wait for restore to discover the old generation and for any in-flight
    // writes to settle before enumerating the keys. No new writes can start.
    await Promise.all([this.ready, this.pendingWrite, this.fatalWrite]);
    this.hasSnapshot = false;
    const gens = new Map(this.writtenGenerations);
    if (this.committedGen > 0 && this.committedChunkCount > 0) {
      gens.set(
        this.committedGen,
        Math.max(gens.get(this.committedGen) ?? 0, this.committedChunkCount),
      );
    }
    const legacyToClear = Math.max(this.legacyChunkCount, this.maxStorageShards);
    this.committedChunkCount = 0;
    this.legacyChunkCount = 0;
    this.writtenGenerations.clear();
    if (!this.storage) return;
    await this.removeKeyAsync(this.queueKey);
    await this.removeKeyAsync(this.fatalKey);
    for (const [gen, count] of gens) {
      for (let i = 0; i < count; i++) {
        await this.removeKeyAsync(this.genShardKey(gen, i));
      }
    }
    for (let i = 0; i < legacyToClear; i++) {
      await this.removeKeyAsync(this.legacyShardKey(i));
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
          await this.removeKeyAsync(this.fatalKey);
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
    if (this.revoked) return Promise.resolve();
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
      this.pendingWrite = Promise.resolve().then(async () => {
        try {
          while (this.dirty) {
            this.dirty = false;
            const retryPending = this.retryAt > Date.now();
            const gen = ++this.writeGenCounter;

            if (!this.queue.length && !retryPending) {
              if (gen < this.committedGen) continue;
              if (storage.setItemSync) this.removeKeySync(this.queueKey);
              else await this.removeKeyAsync(this.queueKey);
              const prevGen = this.committedGen;
              const prevChunks = this.committedChunkCount;
              this.committedGen = gen;
              this.committedChunkCount = 0;
              this.hasSnapshot = false;
              if (prevGen > 0) await this.cleanupGenerationAsync(prevGen, prevChunks);
              await this.cleanupLegacyShardsAsync();
              continue;
            }

            const shards = this.planStorageShards();
            if (shards === null) continue;
            const snapshotRetryAt = this.retryAt;

            let written = 0;
            let failed = false;
            for (let i = 0; i < shards.length; i++) {
              try {
                await storage.setItem(this.genShardKey(gen, i), shards[i]!);
                written += 1;
              } catch (err) {
                this.recordStorageFailure("write", err);
                failed = true;
                break;
              }
            }
            if (failed || this.revoked) {
              await this.cleanupGenerationAsync(gen, written);
              continue;
            }

            // Fence against a newer synchronous checkpointSync() that already committed.
            if (gen < this.committedGen) {
              await this.cleanupGenerationAsync(gen, written);
              continue;
            }

            const meta: PersistedMetaV3 = {
              v: 3,
              gen,
              chunks: shards.length,
              retryAt: snapshotRetryAt,
            };
            try {
              // Keep the generation check, pointer swap and committedGen update
              // in one turn whenever a synchronous suspension hook can run.
              if (storage.setItemSync) storage.setItemSync(this.queueKey, JSON.stringify(meta));
              else await storage.setItem(this.queueKey, JSON.stringify(meta));
            } catch (err) {
              this.recordStorageFailure("write-meta", err);
              await this.cleanupGenerationAsync(gen, written);
              continue;
            }

            const prevGen = this.committedGen;
            const prevChunks = this.committedChunkCount;
            this.committedGen = gen;
            this.committedChunkCount = shards.length;
            if (shards.length > 0) this.writtenGenerations.set(gen, shards.length);
            this.hasSnapshot = shards.length > 0 || snapshotRetryAt > Date.now();
            if (prevGen > 0 && prevGen !== gen) {
              await this.cleanupGenerationAsync(prevGen, prevChunks);
            }
            await this.cleanupLegacyShardsAsync();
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
