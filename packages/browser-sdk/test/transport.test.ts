import assert from "node:assert/strict";
import { test } from "node:test";
import type { CapturedEvent } from "../src/client.ts";
import { buildEnvelope, encodeEnvelope, encodedEnvelopeFits } from "../src/transport/envelope.ts";
import { PersistentQueue } from "../src/transport/queue.ts";
import { Sender, type SenderRuntime } from "../src/transport/sender.ts";
import type { StorageLike } from "../src/session.ts";

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

class ControlledSenderRuntime implements SenderRuntime {
  online = true;
  readonly fetchCalls: Array<{ input: string; init: RequestInit }> = [];
  readonly timers = new Map<number, { callback: () => void; delay: number }>();
  readonly listeners = new Map<string, Set<EventListener>>();
  readonly responses: Array<Response | Error | Promise<Response>> = [];
  hidden = false;
  storage?: StorageLike;
  createGzipStream?: () => TransformStream<Uint8Array, Uint8Array>;
  #nextTimer = 1;

  async fetch(input: string, init: RequestInit): Promise<Response> {
    this.fetchCalls.push({ input, init });
    const response = this.responses.shift() ?? new Response(null, { status: 202 });
    if (response instanceof Error) throw response;
    return response;
  }

  isOnline(): boolean {
    return this.online;
  }

  isHidden(): boolean {
    return this.hidden;
  }

  setTimeout(callback: () => void, delay: number): number {
    const handle = this.#nextTimer++;
    this.timers.set(handle, { callback, delay });
    return handle;
  }

  clearTimeout(handle: number): void {
    this.timers.delete(handle);
  }

  addEventListener(type: string, listener: EventListener): void {
    const listeners = this.listeners.get(type) ?? new Set<EventListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  random(): number {
    return 0;
  }

  now(): number {
    return Date.parse("2026-09-02T10:00:00.000Z");
  }

  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener(new Event(type));
  }
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function sentEventNames(runtime: ControlledSenderRuntime): string[] {
  return runtime.fetchCalls.flatMap((call) => {
    const body = new TextDecoder().decode(call.init.body as Uint8Array);
    return (JSON.parse(body) as { events: Array<{ name: string }> }).events.map(
      (event) => event.name,
    );
  });
}

function paddedEvent(index: number, bytes: number): CapturedEvent {
  const event = capturedEvent(index);
  if (event.event.type !== "custom") assert.fail("expected custom event");
  event.event.attributes = { pad: "x".repeat(bytes) };
  return event;
}

function capturedEvent(
  index: number,
  priority: CapturedEvent["priority"] = "normal",
  pageID = "00000000-0000-4000-8000-000000000010",
): CapturedEvent {
  return {
    priority,
    context: {
      environment: "production",
      session_id: "00000000-0000-4000-8000-000000000001",
      page_id: pageID,
      anonymous_user_id: "anon-test",
      page: { url: "https://example.test/" },
    },
    event: {
      type: "custom",
      event_id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      timestamp: "2026-09-02T10:00:00.000Z",
      name: `event_${index}`,
    },
  };
}

void test("persistent queue restores data, groups contexts, and evicts low priority first", () => {
  const storage = new MemoryStorage();
  const queue = new PersistentQueue({ storage, storageKey: "test", maxBufferedEvents: 3 });
  queue.add(capturedEvent(1, "low"));
  queue.add(capturedEvent(2, "critical"));
  queue.add(capturedEvent(3, "normal"));
  queue.add(capturedEvent(4, "low"));
  assert.deepEqual(
    queue.peekBatch().map((item) => item.event.event_id),
    [
      capturedEvent(2).event.event_id,
      capturedEvent(3).event.event_id,
      capturedEvent(4).event.event_id,
    ],
  );
  assert.equal(queue.stats().droppedEvents, 1);

  queue.persist();
  const restored = new PersistentQueue({ storage, storageKey: "test" });
  restored.add(capturedEvent(5, "normal", "00000000-0000-4000-8000-000000000099"));
  assert.equal(restored.peekBatch().length, 3);
  restored.removePrefix(3);
  assert.equal(restored.peekBatch().length, 1);
});

void test("adds are written to storage in one deferred write, removals at once", () => {
  const storage = new MemoryStorage();
  const writes: string[] = [];
  const recording: StorageLike = {
    getItem: (key) => storage.getItem(key),
    setItem: (key, value) => {
      writes.push(value);
      storage.setItem(key, value);
    },
  };
  const scheduled: Array<() => void> = [];
  const queue = new PersistentQueue({
    storage: recording,
    storageKey: "test",
    schedule: (callback) => scheduled.push(callback),
  });
  for (let index = 1; index <= 50; index += 1) queue.add(capturedEvent(index));
  assert.equal(writes.length, 0);
  assert.equal(scheduled.length, 1);
  scheduled[0]?.();
  assert.equal(writes.length, 1);
  assert.equal((JSON.parse(writes[0]!) as unknown[]).length, 50);

  // An optimistic dequeue must reach storage before the page can go away.
  queue.remove(queue.peekBatch(10));
  assert.equal(writes.length, 2);
  assert.equal((JSON.parse(writes[1]!) as unknown[]).length, 40);
  queue.persist();
  assert.equal(writes.length, 2, "nothing pending, nothing written");
  queue.add(capturedEvent(99));
  queue.persist();
  assert.equal((JSON.parse(writes.at(-1)!) as unknown[]).length, 41);
});

void test("queued bytes match what is stored, and the byte limit evicts without re-measuring", () => {
  const storage = new MemoryStorage();
  const event = (index: number, priority: CapturedEvent["priority"]) => {
    const captured = capturedEvent(index, priority);
    (captured.event as { name: string }).name = `结账 ✓ 🛒 ${"x".repeat(400)}`;
    return captured;
  };
  const queue = new PersistentQueue({ storage, storageKey: "test", maxBufferedBytes: 20_000 });
  for (let index = 1; index <= 100; index += 1)
    queue.add(event(index, index % 2 ? "low" : "critical"));
  queue.persist();
  const stored = storage.getItem("test")!;
  assert.equal(queue.stats().queuedBytes, new TextEncoder().encode(stored).byteLength);
  assert.ok(queue.stats().queuedBytes <= 20_000);
  // Low-priority events went first: every survivor of the eviction is critical.
  const kept = JSON.parse(stored) as CapturedEvent[];
  assert.ok(kept.length > 0 && kept.every((item) => item.priority === "critical"));
  assert.equal(queue.stats().droppedEvents, 100 - kept.length);
});

void test("sender batches at 100 events and acknowledges only successful responses", async () => {
  const runtime = new ControlledSenderRuntime();
  const sender = new Sender(
    { endpoint: "https://rum.example.test/ingest/v1/envelope", writeKey: "orr_pk_test" },
    runtime,
  );
  for (let index = 1; index <= 101; index += 1) sender.add(capturedEvent(index));
  // One flush timer and one deferred storage write, however many events were added.
  assert.deepEqual([...runtime.timers.values()].map((timer) => timer.delay).sort(), [1_000, 5_000]);
  await sender.flush();

  assert.equal(runtime.fetchCalls.length, 2);
  const batchSizes = runtime.fetchCalls.map((call) => {
    const body = call.init.body as Uint8Array;
    return (JSON.parse(new TextDecoder().decode(body)) as { events: unknown[] }).events.length;
  });
  assert.deepEqual(batchSizes, [100, 1]);
  assert.equal(
    (runtime.fetchCalls[0]?.init.headers as Record<string, string>)["x-openrum-key"],
    "orr_pk_test",
  );
  assert.equal(sender.stats().queuedEvents, 0);
  assert.equal(sender.stats().acceptedBatches, 2);
  await sender.close();
});

void test("offline events persist and are delivered by a later sender", async () => {
  const storage = new MemoryStorage();
  const offlineRuntime = new ControlledSenderRuntime();
  offlineRuntime.online = false;
  offlineRuntime.storage = storage;
  const options = {
    endpoint: "https://rum.example.test/ingest/v1/envelope",
    writeKey: "orr_pk_test",
    storageKey: "offline-test",
  };
  const offlineSender = new Sender(options, offlineRuntime);
  offlineSender.add(capturedEvent(1));
  await offlineSender.flush();
  assert.equal(offlineRuntime.fetchCalls.length, 0);
  assert.equal(offlineSender.stats().queuedEvents, 1);
  await offlineSender.close();

  const onlineRuntime = new ControlledSenderRuntime();
  onlineRuntime.storage = storage;
  const onlineSender = new Sender(options, onlineRuntime);
  await onlineSender.flush();
  assert.equal(onlineRuntime.fetchCalls.length, 1);
  assert.equal(onlineSender.stats().queuedEvents, 0);
  await onlineSender.close();
});

void test("429 and 503 remain queued, respect Retry-After, and retry to acceptance", async () => {
  const runtime = new ControlledSenderRuntime();
  runtime.responses.push(
    new Response(null, { status: 429, headers: { "retry-after": "2" } }),
    new Response(null, { status: 503 }),
    new Response(null, { status: 202 }),
  );
  const sender = new Sender({ endpoint: "/ingest", writeKey: "key" }, runtime);
  sender.add(capturedEvent(1));

  await sender.flush();
  assert.equal(sender.stats().queuedEvents, 1);
  assert.equal([...runtime.timers.values()].at(-1)?.delay, 2_000);
  await sender.flush();
  assert.equal(sender.stats().queuedEvents, 1);
  assert.equal([...runtime.timers.values()].at(-1)?.delay, 1_000);
  await sender.flush();
  assert.equal(sender.stats().queuedEvents, 0);
  assert.equal(sender.stats().retryableFailures, 2);
  await sender.close();
});

void test("invalid or revoked keys disable delivery and stop blind retries", async () => {
  const runtime = new ControlledSenderRuntime();
  runtime.responses.push(new Response(null, { status: 401 }));
  const sender = new Sender({ endpoint: "/ingest", writeKey: "revoked" }, runtime);
  sender.add(capturedEvent(1));
  sender.add(capturedEvent(2));
  await sender.flush();
  assert.equal(sender.stats().disabled, true);
  assert.equal(sender.stats().queuedEvents, 0);
  sender.add(capturedEvent(3));
  await sender.flush();
  assert.equal(runtime.fetchCalls.length, 1);
  await sender.close();
});

void test("close flushes with keepalive", async () => {
  const runtime = new ControlledSenderRuntime();
  const sender = new Sender({ endpoint: "/ingest", writeKey: "key" }, runtime);
  sender.add(capturedEvent(1));
  await sender.close();
  assert.equal(runtime.fetchCalls[0]?.init.keepalive, true);
});

void test("pagehide sends synchronously without compression and dequeues optimistically", () => {
  const storage = new MemoryStorage();
  const runtime = new ControlledSenderRuntime();
  runtime.storage = storage;
  runtime.responses.push(new Promise<Response>(() => undefined));
  const sender = new Sender(
    { endpoint: "/ingest", writeKey: "key", storageKey: "unload" },
    runtime,
  );
  for (let index = 1; index <= 20; index += 1) sender.add(paddedEvent(index, 200));
  runtime.emit("pagehide");

  assert.equal(runtime.fetchCalls.length, 1);
  const init = runtime.fetchCalls[0]?.init;
  assert.equal(init?.keepalive, true);
  assert.equal((init?.headers as Record<string, string>)["content-encoding"], undefined);
  assert.equal((init?.headers as Record<string, string>)["x-openrum-key"], "key");
  assert.equal(sentEventNames(runtime).length, 20);
  assert.equal(sender.stats().queuedEvents, 0);
  assert.equal(storage.getItem("unload"), "[]");
});

void test("pagehide stays within the keepalive budget and keeps the rest for the next visit", () => {
  const storage = new MemoryStorage();
  const runtime = new ControlledSenderRuntime();
  runtime.storage = storage;
  const sender = new Sender(
    { endpoint: "/ingest", writeKey: "key", storageKey: "budget" },
    runtime,
  );
  for (let index = 1; index <= 100; index += 1) sender.add(paddedEvent(index, 1_500));
  runtime.emit("pagehide");

  const sentBytes = runtime.fetchCalls.reduce(
    (total, call) => total + (call.init.body as Uint8Array).byteLength,
    0,
  );
  assert.ok(sentBytes <= 60 * 1_024, `sent ${sentBytes} bytes`);
  const sent = sentEventNames(runtime).length;
  assert.ok(sent > 0 && sent < 100);
  const persisted = JSON.parse(storage.getItem("budget") ?? "[]") as unknown[];
  assert.equal(persisted.length, 100 - sent);
});

void test("pagehide does not resend a keepalive batch that is still in flight", async () => {
  const runtime = new ControlledSenderRuntime();
  const pending = deferred<Response>();
  runtime.responses.push(pending.promise);
  const sender = new Sender({ endpoint: "/ingest", writeKey: "key" }, runtime);
  sender.add(capturedEvent(1));
  sender.add(capturedEvent(2));
  const flushing = sender.flush();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runtime.fetchCalls[0]?.init.keepalive, true);
  assert.equal(sender.stats().queuedEvents, 0);

  sender.add(capturedEvent(3));
  runtime.emit("pagehide");
  pending.resolve(new Response(null, { status: 202 }));
  await flushing;

  assert.deepEqual(sentEventNames(runtime), ["event_1", "event_2", "event_3"]);
  assert.equal(sender.stats().queuedEvents, 0);
  await sender.close();
  assert.equal(runtime.fetchCalls.length, 2);
});

void test("a flush still compressing when pagehide fires does not resend the same events", async () => {
  const runtime = new ControlledSenderRuntime();
  const gate = deferred<void>();
  runtime.createGzipStream = () =>
    new TransformStream<Uint8Array, Uint8Array>({
      async transform(chunk, controller) {
        await gate.promise;
        controller.enqueue(chunk);
      },
    });
  const sender = new Sender({ endpoint: "/ingest", writeKey: "key" }, runtime);
  for (let index = 1; index <= 5; index += 1) sender.add(paddedEvent(index, 500));
  const flushing = sender.flush();
  runtime.emit("pagehide");
  assert.equal(runtime.fetchCalls.length, 1);
  gate.resolve();
  await flushing;

  assert.equal(runtime.fetchCalls.length, 1);
  assert.equal(sentEventNames(runtime).length, 5);
});

void test("after pagehide only batches that fit the keepalive budget are sent", async () => {
  const runtime = new ControlledSenderRuntime();
  const sender = new Sender({ endpoint: "/ingest", writeKey: "key" }, runtime);
  for (let index = 1; index <= 100; index += 1) sender.add(paddedEvent(index, 1_500));
  runtime.responses.push(new Promise<Response>(() => undefined));
  runtime.emit("pagehide");
  const sentAtPageHide = runtime.fetchCalls.length;
  const queued = sender.stats().queuedEvents;

  runtime.hidden = true;
  runtime.emit("visibilitychange");
  await sender.flush();
  assert.equal(runtime.fetchCalls.length, sentAtPageHide);
  assert.equal(sender.stats().queuedEvents, queued);

  runtime.emit("pageshow");
  await sender.flush();
  assert.equal(sender.stats().queuedEvents, 0);
  assert.equal(new Set(sentEventNames(runtime)).size, 100);
});

void test("keepalive network errors requeue while the page lives but not after pagehide", async () => {
  const runtime = new ControlledSenderRuntime();
  runtime.responses.push(new TypeError("Failed to fetch"));
  const sender = new Sender({ endpoint: "/ingest", writeKey: "key" }, runtime);
  sender.add(capturedEvent(1));
  await sender.flush();
  assert.equal(sender.stats().queuedEvents, 1);
  assert.equal(sender.stats().retryableFailures, 1);

  const unloadRuntime = new ControlledSenderRuntime();
  const pending = deferred<Response>();
  unloadRuntime.responses.push(pending.promise);
  const unloadSender = new Sender({ endpoint: "/ingest", writeKey: "key" }, unloadRuntime);
  unloadSender.add(capturedEvent(2));
  const flushing = unloadSender.flush();
  await new Promise((resolve) => setImmediate(resolve));
  unloadRuntime.emit("pagehide");
  pending.reject(new TypeError("Failed to fetch"));
  await flushing;
  assert.equal(unloadSender.stats().queuedEvents, 0);
  assert.equal(unloadRuntime.fetchCalls.length, 1);
});

void test("hiding the page flushes with keepalive unless delivery is backing off", async () => {
  const runtime = new ControlledSenderRuntime();
  const sender = new Sender({ endpoint: "/ingest", writeKey: "key" }, runtime);
  sender.add(capturedEvent(1));
  runtime.emit("visibilitychange");
  assert.equal(runtime.fetchCalls.length, 0);

  runtime.hidden = true;
  runtime.emit("visibilitychange");
  await sender.flush();
  assert.equal(runtime.fetchCalls.length, 1);
  assert.equal(runtime.fetchCalls[0]?.init.keepalive, true);
  assert.equal(sender.stats().queuedEvents, 0);

  runtime.responses.push(new Response(null, { status: 429, headers: { "retry-after": "30" } }));
  sender.add(capturedEvent(2));
  await sender.flush();
  assert.equal(sender.stats().queuedEvents, 1);
  runtime.emit("visibilitychange");
  runtime.emit("pagehide");
  assert.equal(runtime.fetchCalls.length, 2);
  assert.equal([...runtime.timers.values()].at(-1)?.delay, 30_000);
  await sender.close();
});

void test("gzip encoding is bounded and reversible for compressible envelopes", async () => {
  const event = capturedEvent(1);
  if (event.event.type !== "custom") assert.fail("expected custom event");
  event.event.attributes = Object.fromEntries(
    Array.from({ length: 20 }, (_, index) => [`key_${index}`, "x".repeat(500)]),
  );
  const envelope = buildEnvelope([event], { name: "@openrum/browser", version: "0.1.0" });
  const encoded = await encodeEnvelope(envelope);
  assert.equal(encoded.compressed, true);
  assert.ok(encoded.body.byteLength < encoded.rawBytes);
  assert.equal(encodedEnvelopeFits(encoded, false), true);
  const compressedBody = encoded.body.buffer.slice(
    encoded.body.byteOffset,
    encoded.body.byteOffset + encoded.body.byteLength,
  ) as ArrayBuffer;
  const decompressed = await new Response(
    new Blob([compressedBody]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).json();
  assert.deepEqual(decompressed, envelope);
});

void test("hiding or leaving the page writes the queue at once, without the events already sent", () => {
  const storage = new MemoryStorage();
  const runtime = new ControlledSenderRuntime();
  runtime.storage = storage;
  runtime.online = false;
  const sender = new Sender(
    {
      endpoint: "https://rum.example.test/ingest/v1/envelope",
      writeKey: "orr_pk_test",
      storageKey: "q",
    },
    runtime,
  );
  for (let index = 1; index <= 5; index += 1) sender.add(capturedEvent(index));
  assert.equal(storage.getItem("q"), null, "adds wait for the deferred write");
  runtime.hidden = true;
  runtime.emit("visibilitychange");
  assert.equal((JSON.parse(storage.getItem("q")!) as unknown[]).length, 5);

  // Back online, the page leaves: the fallback sends the five and storage must not keep them.
  runtime.online = true;
  sender.add(capturedEvent(6));
  runtime.emit("pagehide");
  assert.equal(runtime.fetchCalls.length, 1);
  assert.deepEqual(JSON.parse(storage.getItem("q")!), []);
  const nextVisit = new ControlledSenderRuntime();
  nextVisit.storage = storage;
  const next = new Sender(
    {
      endpoint: "https://rum.example.test/ingest/v1/envelope",
      writeKey: "orr_pk_test",
      storageKey: "q",
    },
    nextVisit,
  );
  assert.equal(next.stats().queuedEvents, 0, "nothing is sent twice on the next visit");
});
