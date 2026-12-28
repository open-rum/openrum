import assert from "node:assert/strict";
import test from "node:test";
import { OpenRUMClient } from "../src/client.ts";
import { monitoringEndpoints, resolveReplayEndpoint } from "../src/config.ts";
import { ReplayRingBuffer } from "../src/replay/buffer.ts";
import { buildPrivacyRecorderOptions } from "../src/replay/privacy.ts";
import { flushReplay, replayIntegration } from "../src/replay/index.ts";
import type {
  ReplayEvent,
  ReplayRecorderOptions,
  ReplayRuntime,
  ReplaySegmentPayload,
} from "../src/replay/types.ts";

class FakeClock {
  nowMs = 1_700_000_000_000;
  private nextId = 1;
  private timers = new Map<number, { at: number; fn: () => void }>();

  now = () => this.nowMs;

  setTimeout = ((fn: () => void, delay = 0) => {
    const id = this.nextId++;
    this.timers.set(id, { at: this.nowMs + Math.max(0, delay), fn });
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof globalThis.setTimeout;

  clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    this.timers.delete(id as unknown as number);
  }) as typeof globalThis.clearTimeout;

  advance(ms: number) {
    const target = this.nowMs + ms;
    while (true) {
      let nextKey: number | undefined;
      let nextAt = Infinity;
      for (const [key, timer] of this.timers) {
        if (timer.at <= target && timer.at < nextAt) {
          nextAt = timer.at;
          nextKey = key;
        }
      }
      if (nextKey === undefined) break;
      const timer = this.timers.get(nextKey)!;
      this.timers.delete(nextKey);
      this.nowMs = timer.at;
      timer.fn();
    }
    this.nowMs = target;
  }
}

void test("ReplayRingBuffer keeps two checkout cycles starting from FullSnapshot", () => {
  const buf = new ReplayRingBuffer(100);
  buf.push({ type: 2, timestamp: 1000, data: "full-1" }, true);
  buf.push({ type: 3, timestamp: 1500, data: "inc-1" }, false);
  buf.push({ type: 2, timestamp: 31000, data: "full-2" }, true);
  buf.push({ type: 3, timestamp: 32000, data: "inc-2" }, false);
  buf.push({ type: 2, timestamp: 61000, data: "full-3" }, true);
  buf.push({ type: 3, timestamp: 62000, data: "inc-3" }, false);

  const drained = buf.drain();
  assert.ok(drained);
  assert.equal(drained.hasFullSnapshot, true);
  assert.equal(drained.startedAt, 31000);
  assert.equal(drained.endedAt, 62000);
  assert.deepEqual(
    drained.events.map((e) => e.data),
    ["full-2", "inc-2", "full-3", "inc-3"],
  );
  assert.equal(buf.size(), 0);
});

void test("buildPrivacyRecorderOptions defaults to balanced mode and supports strict mode", () => {
  const balanced = buildPrivacyRecorderOptions({
    privacyMode: "balanced",
    maskSelectors: [".pii"],
    unmaskSelectors: [],
    blockSelectors: [".secret"],
    blockMedia: false,
  });
  assert.equal(balanced.maskAllInputs, true);
  assert.equal(balanced.maskInputOptions.password, true);
  assert.equal(balanced.recordCanvas, false);
  assert.equal(balanced.maskTextSelector, "[data-openrum-mask], .openrum-mask, .pii");
  assert.equal(balanced.maskTextFn?.("Hello world", null), "Hello world");

  const strict = buildPrivacyRecorderOptions({
    privacyMode: "strict",
    maskSelectors: [],
    unmaskSelectors: [],
    blockSelectors: [],
    blockMedia: false,
  });
  assert.equal(strict.maskTextSelector, "*");
  assert.equal(strict.maskTextFn?.("Hello world", null), "***** *****");
  assert.ok(strict.blockSelector?.includes("img"));
});

void test("resolveReplayEndpoint and monitoringEndpoints exclude /ingest/v1/replay", () => {
  const endpoint = resolveReplayEndpoint("https://rum.example.com/ingest/v1/envelope");
  assert.equal(endpoint, "https://rum.example.com/ingest/v1/replay");
  const excluded = monitoringEndpoints({
    endpoint: "https://rum.example.com/ingest/v1/envelope",
    configEndpoint: undefined,
  });
  assert.ok(excluded.includes("https://rum.example.com/ingest/v1/replay"));
});

void test("replayIntegration buffers on remote enable, flushes on error, extends tail, and caps session", async () => {
  const clock = new FakeClock();
  const recorderState: {
    emit?: (event: ReplayEvent, isCheckout?: boolean) => void;
    stoppedCount: number;
  } = { stoppedCount: 0 };
  const uploaded: ReplaySegmentPayload[] = [];
  const listeners = new Map<string, Set<EventListener>>();

  const runtime: ReplayRuntime = {
    fetch: (async (_url, init) => {
      const body =
        init?.body instanceof Uint8Array
          ? new TextDecoder().decode(init.body)
          : String(init?.body ?? "");
      uploaded.push(JSON.parse(body) as ReplaySegmentPayload);
      return new Response(JSON.stringify({ accepted: true }), { status: 202 });
    }) as typeof globalThis.fetch,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    addEventListener: (type, fn) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
    isHidden: () => false,
    locationHref: () => "https://app.example.com/checkout",
    startRecord: (opts: ReplayRecorderOptions) => {
      recorderState.emit = opts.emit;
      return {
        stop: () => {
          recorderState.stoppedCount += 1;
          recorderState.emit = undefined;
        },
      };
    },
  };

  const sink = { add() {} };
  const client = new OpenRUMClient(
    {
      dsn: "https://pk_test@rum.example.com/ingest/v1/envelope",
      environment: "production",
      integrations: [replayIntegration({ runtime })],
    },
    { sink, now: clock.now },
  );

  const emitEvent = (event: ReplayEvent, isCheckout?: boolean) => {
    assert.ok(recorderState.emit, "recorder emit should be active");
    recorderState.emit(event, isCheckout);
  };

  // Dormant before remote config enables replay.
  assert.equal(recorderState.emit, undefined);

  // Remote config enables replay.
  client.updateReplayConfig({
    enabled: true,
    available: true,
    errorSampleRate: 1,
    privacyMode: "balanced",
    maskSelectors: [],
    unmaskSelectors: [],
    blockSelectors: [],
    blockMedia: false,
    preErrorBufferSeconds: 60,
    postErrorCaptureSeconds: 30,
    maxSessionDurationSeconds: 60,
  });

  // Buffer pre-error events.
  emitEvent({ type: 2, timestamp: clock.nowMs - 5000, data: { snapshot: 1 } }, true);
  emitEvent({ type: 3, timestamp: clock.nowMs - 1000, data: { click: "pay" } }, false);
  assert.equal(uploaded.length, 0);

  // Error triggers immediate flush of pre-error buffer (seq 0).
  client.captureError(new Error("Payment failed"), { mechanism: "custom", handled: false });
  await Promise.resolve();
  assert.equal(uploaded.length, 1);
  assert.equal(uploaded[0]!.seq, 0);
  assert.equal(uploaded[0]!.triggerKind, "error");
  assert.equal(uploaded[0]!.hasFullSnapshot, true);
  assert.equal(uploaded[0]!.events.length, 2);

  // Post-error tail captures incremental events and flushes after 10s.
  clock.advance(5_000);
  emitEvent({ type: 3, timestamp: clock.nowMs, data: { toast: "error" } }, false);
  clock.advance(6_000);
  await Promise.resolve();
  assert.equal(uploaded.length, 2);
  assert.equal(uploaded[1]!.seq, 1);

  // After 30s tail completes, returns to buffering; manual flush works within cap.
  clock.advance(25_000);
  emitEvent({ type: 2, timestamp: clock.nowMs, data: { snapshot: 2 } }, true);
  flushReplay({ reason: "manual_check" });
  await Promise.resolve();
  assert.equal(uploaded.length, 3);
  assert.equal(uploaded[2]!.triggerKind, "manual");

  // Reaching 60s maxSessionDurationSeconds stops recorder permanently for this session.
  clock.advance(35_000);
  assert.equal(recorderState.emit, undefined);
  assert.ok(recorderState.stoppedCount >= 1);

  await client.close();
});
