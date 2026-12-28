import type { ReplayEvent } from "./types.ts";

// rrweb EventType.FullSnapshot === 2, EventType.Meta === 4
const RRWEB_FULL_SNAPSHOT_TYPE = 2;
const RRWEB_META_TYPE = 4;

export interface DrainedSegment {
  events: ReplayEvent[];
  hasFullSnapshot: boolean;
  startedAt: number;
  endedAt: number;
}

/**
 * Rolling checkout buffer used while waiting for an Error or manual flush.
 * Keeps at most two checkout cycles (e.g. 30–60s), preserves viewport Meta
 * events paired with FullSnapshots, and caps events per cycle to bound memory.
 */
export class ReplayRingBuffer {
  readonly #maxEventsPerCycle: number;
  #previousCycle: ReplayEvent[] = [];
  #currentCycle: ReplayEvent[] = [];
  #currentOverflowed = false;
  #lastMeta?: ReplayEvent;

  constructor(maxEventsPerCycle = 2_000) {
    this.#maxEventsPerCycle = Math.max(100, maxEventsPerCycle);
  }

  push(event: ReplayEvent, isCheckout = false): void {
    if (event.type === RRWEB_META_TYPE) {
      this.#lastMeta = event;
    }
    if (isCheckout) {
      // rrweb emits Meta (type 4) and FullSnapshot (type 2) back-to-back with
      // isCheckout=true on periodic checkouts. Keep both in the same cycle.
      const continuingCheckout =
        event.type === RRWEB_FULL_SNAPSHOT_TYPE &&
        this.#currentCycle.length === 1 &&
        this.#currentCycle[0]!.type === RRWEB_META_TYPE;
      if (!continuingCheckout) {
        if (this.#currentCycle.length > 0) {
          this.#previousCycle = this.#currentCycle;
        }
        this.#currentCycle = [];
        this.#currentOverflowed = false;
      }
      this.#currentCycle.push(event);
      return;
    }
    if (this.#currentOverflowed) return;
    if (this.#currentCycle.length >= this.#maxEventsPerCycle) {
      this.#currentOverflowed = true;
      return;
    }
    this.#currentCycle.push(event);
  }

  size(): number {
    return this.#previousCycle.length + this.#currentCycle.length;
  }

  clear(): void {
    this.#previousCycle = [];
    this.#currentCycle = [];
    this.#currentOverflowed = false;
  }

  /**
   * Drains buffered events starting from the oldest available FullSnapshot,
   * preserving (or prepending) the paired viewport Meta event so rrweb Replayer
   * always initializes with a valid non-zero viewport.
   */
  drain(): DrainedSegment | undefined {
    const combined = [...this.#previousCycle, ...this.#currentCycle];
    this.clear();
    if (combined.length === 0) return undefined;

    const firstFullIndex = combined.findIndex((event) => event.type === RRWEB_FULL_SNAPSHOT_TYPE);
    let events: ReplayEvent[];
    if (firstFullIndex > 0) {
      const startIndex =
        combined[firstFullIndex - 1]!.type === RRWEB_META_TYPE
          ? firstFullIndex - 1
          : firstFullIndex;
      events = combined.slice(startIndex);
    } else {
      events = combined;
    }
    if (events.length === 0) return undefined;

    const hasMetaBeforeFull =
      events[0]!.type === RRWEB_META_TYPE ||
      events.some(
        (event, index) => event.type === RRWEB_META_TYPE && index < Math.max(1, firstFullIndex),
      );
    if (!hasMetaBeforeFull && this.#lastMeta) {
      const firstTs = events[0]!.timestamp;
      events = [
        {
          ...this.#lastMeta,
          timestamp: Math.min(this.#lastMeta.timestamp, firstTs),
        },
        ...events,
      ];
    }

    let startedAt = events[0]!.timestamp;
    let endedAt = events[0]!.timestamp;
    let hasFullSnapshot = false;
    for (const event of events) {
      if (event.timestamp < startedAt) startedAt = event.timestamp;
      if (event.timestamp > endedAt) endedAt = event.timestamp;
      if (event.type === RRWEB_FULL_SNAPSHOT_TYPE) hasFullSnapshot = true;
    }
    return { events, hasFullSnapshot, startedAt, endedAt };
  }
}

export function summarizeEvents(events: ReplayEvent[]): DrainedSegment | undefined {
  if (events.length === 0) return undefined;
  let startedAt = events[0]!.timestamp;
  let endedAt = events[0]!.timestamp;
  let hasFullSnapshot = false;
  for (const event of events) {
    if (event.timestamp < startedAt) startedAt = event.timestamp;
    if (event.timestamp > endedAt) endedAt = event.timestamp;
    if (event.type === RRWEB_FULL_SNAPSHOT_TYPE) hasFullSnapshot = true;
  }
  return { events, hasFullSnapshot, startedAt, endedAt };
}
