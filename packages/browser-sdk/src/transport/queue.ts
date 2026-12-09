import type { CapturedEvent, EventSink } from "../client.ts";
import type { StorageLike } from "../session.ts";

const DEFAULT_MAX_BUFFERED_EVENTS = 1_000;
const DEFAULT_MAX_BUFFERED_BYTES = 1_048_576;

export interface QueueOptions {
  storage?: StorageLike;
  storageKey?: string;
  maxBufferedEvents?: number;
  maxBufferedBytes?: number;
  /** Defers the write that follows an add. Defaults to setTimeout. */
  schedule?: (callback: () => void, delay: number) => unknown;
}

export interface QueueStats {
  queuedEvents: number;
  queuedBytes: number;
  droppedEvents: number;
  persistenceErrors: number;
}

/** An event with its serialized form, byte size and context key, computed once. */
interface Entry {
  item: CapturedEvent;
  json: string;
  bytes: number;
  context: string;
}

/** Adds are written at most once per second, so a burst costs one write. */
const PERSIST_DELAY_MS = 1_000;

/**
 * The send queue, kept in memory and mirrored to storage.
 *
 * Each event is serialized once, when it is added; its size and context key are kept
 * beside it, so limits, batching and writes never re-serialize the queue. Adds are
 * written in one deferred batch. Removals and requeues are written at once: the
 * sender dequeues optimistically when a keepalive request starts, and storage that
 * still held those events would resend them on the next visit. The sender also calls
 * `persist()` when the page is hidden or left, so nothing added is lost with the page.
 */
export class PersistentQueue implements EventSink {
  readonly #storage?: StorageLike;
  readonly #storageKey: string;
  readonly #maxBufferedEvents: number;
  readonly #maxBufferedBytes: number;
  readonly #schedule: (callback: () => void, delay: number) => unknown;
  #entries: Entry[] = [];
  /** Sum of the entries' bytes; the stored array adds brackets and commas. */
  #payloadBytes = 0;
  #dirty = false;
  #writeScheduled = false;
  #droppedEvents = 0;
  #persistenceErrors = 0;

  constructor(options: QueueOptions = {}) {
    this.#storage = options.storage;
    this.#storageKey = options.storageKey ?? "openrum.queue.v1";
    this.#maxBufferedEvents = options.maxBufferedEvents ?? DEFAULT_MAX_BUFFERED_EVENTS;
    this.#maxBufferedBytes = options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
    this.#schedule = options.schedule ?? ((callback, delay) => setTimeout(callback, delay));
    this.#replace(this.#restore().map(toEntry));
    this.#enforceLimits();
  }

  add(event: CapturedEvent): void {
    const entry = toEntry(event);
    this.#entries.push(entry);
    this.#payloadBytes += entry.bytes;
    this.#enforceLimits();
    this.#dirty = true;
    if (this.#writeScheduled) return;
    this.#writeScheduled = true;
    this.#schedule(() => {
      this.#writeScheduled = false;
      this.persist();
    }, PERSIST_DELAY_MS);
  }

  peekBatch(maxEvents = 100): CapturedEvent[] {
    const context = this.#entries[0]?.context;
    const result: CapturedEvent[] = [];
    for (const entry of this.#entries) {
      if (result.length >= maxEvents || entry.context !== context) break;
      result.push(entry.item);
    }
    return result;
  }

  removePrefix(count: number): void {
    if (count <= 0) return;
    this.#replace(this.#entries.slice(count));
    this.#write();
  }

  /** Removes the given events by id, so concurrent removals stay idempotent. */
  remove(events: readonly CapturedEvent[]): void {
    if (!events.length) return;
    const ids = new Set(events.map((item) => item.event.event_id));
    const kept = this.#entries.filter((entry) => !ids.has(entry.item.event.event_id));
    if (kept.length === this.#entries.length) return;
    this.#replace(kept);
    this.#write();
  }

  /** Puts events that were dequeued optimistically back at the head of the queue. */
  restore(events: readonly CapturedEvent[]): void {
    if (!events.length) return;
    const ids = new Set(this.#entries.map((entry) => entry.item.event.event_id));
    const missing = events.filter((item) => !ids.has(item.event.event_id));
    if (!missing.length) return;
    this.#replace([...missing.map(toEntry), ...this.#entries]);
    this.#enforceLimits();
    this.#write();
  }

  includesAll(events: readonly CapturedEvent[]): boolean {
    const ids = new Set(this.#entries.map((entry) => entry.item.event.event_id));
    return events.every((item) => ids.has(item.event.event_id));
  }

  clear(): void {
    this.#replace([]);
    this.#write();
  }

  /** Writes pending adds now. Called when the page is hidden or left. */
  persist(): void {
    if (this.#dirty) this.#write();
  }

  stats(): QueueStats {
    return {
      queuedEvents: this.#entries.length,
      queuedBytes: this.#queuedBytes(),
      droppedEvents: this.#droppedEvents,
      persistenceErrors: this.#persistenceErrors,
    };
  }

  /** The UTF-8 size of the stored array: `[`, the entries joined by commas, `]`. */
  #queuedBytes(): number {
    return this.#payloadBytes + Math.max(0, this.#entries.length - 1) + 2;
  }

  #replace(entries: Entry[]): void {
    this.#entries = entries;
    this.#payloadBytes = entries.reduce((total, entry) => total + entry.bytes, 0);
  }

  #enforceLimits(): void {
    while (
      this.#entries.length > this.#maxBufferedEvents ||
      this.#queuedBytes() > this.#maxBufferedBytes
    ) {
      const index = evictionIndex(this.#entries);
      if (index < 0) break;
      this.#payloadBytes -= this.#entries.splice(index, 1)[0]!.bytes;
      this.#droppedEvents += 1;
    }
  }

  #restore(): CapturedEvent[] {
    if (!this.#storage) return [];
    try {
      const serialized = this.#storage.getItem(this.#storageKey);
      if (!serialized) return [];
      const parsed: unknown = JSON.parse(serialized);
      if (!Array.isArray(parsed)) throw new Error("queue payload is not an array");
      return parsed.filter(isCapturedEvent).slice(-this.#maxBufferedEvents);
    } catch {
      this.#persistenceErrors += 1;
      return [];
    }
  }

  #write(): void {
    this.#dirty = false;
    if (!this.#storage) return;
    try {
      this.#storage.setItem(
        this.#storageKey,
        `[${this.#entries.map((entry) => entry.json).join(",")}]`,
      );
    } catch {
      this.#persistenceErrors += 1;
    }
  }
}

function toEntry(item: CapturedEvent): Entry {
  const json = JSON.stringify(item);
  return { item, json, bytes: utf8Bytes(json), context: JSON.stringify(item.context) };
}

/** UTF-8 length without encoding: JSON.stringify escapes lone surrogates, so pairs are whole. */
function utf8Bytes(value: string): number {
  let bytes = value.length;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code > 0x7f) bytes += code > 0x7ff && (code < 0xd800 || code > 0xdfff) ? 2 : 1;
  }
  return bytes;
}

function evictionIndex(entries: Entry[]): number {
  for (const priority of ["low", "normal", "critical"] as const) {
    const index = entries.findIndex((entry) => entry.item.priority === priority);
    if (index >= 0) return index;
  }
  return -1;
}

function isCapturedEvent(value: unknown): value is CapturedEvent {
  if (!value || typeof value !== "object") return false;
  try {
    const candidate = value as Partial<CapturedEvent>;
    return Boolean(
      candidate.context &&
      typeof candidate.context.session_id === "string" &&
      candidate.event &&
      typeof candidate.event.event_id === "string" &&
      (candidate.priority === "critical" ||
        candidate.priority === "normal" ||
        candidate.priority === "low"),
    );
  } catch {
    return false;
  }
}
