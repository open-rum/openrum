import assert from "node:assert/strict";
import { test } from "node:test";
import type { ErrorEvent } from "@openrum/protocol";
import { OpenRUMClient, type CapturedEvent, type ClientOptions } from "../src/client.ts";
import { drainLoader, replayPending, type LoaderStub } from "../src/loader/replay.ts";

// Node's EventTarget ignores a boolean capture flag on removal; browsers do not.
class FakeWindow extends EventTarget {
  OpenRUM?: LoaderStub;
  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void {
    super.removeEventListener(
      type,
      listener,
      typeof options === "boolean" ? { capture: options } : options,
    );
  }
}

let loads = 0;
// Runs the snippet against a fresh window, as an inline <head> script would.
async function installSnippet(): Promise<{ window: FakeWindow; stub: LoaderStub }> {
  const window = new FakeWindow();
  (globalThis as { window?: unknown }).window = window;
  try {
    await import(`../src/loader/snippet.ts?load=${(loads += 1)}`);
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
  return { window, stub: window.OpenRUM as LoaderStub };
}

function sdk() {
  const captured: CapturedEvent[] = [];
  let client: OpenRUMClient | undefined;
  const inits: unknown[] = [];
  // Stands in for the bundle's init(): a client, then the queued replay.
  const init = (options: Partial<ClientOptions>) => {
    inits.push(options);
    client ??= new OpenRUMClient(
      { dsn: "https://test@rum.example.test/ingest", errorDedupeWindowMs: 0, ...options },
      {
        sink: { add: (item) => captured.push(item) },
        pageReader: () => ({ url: "https://shop.example.test/" }),
      },
    );
    replayPending(client);
    return client;
  };
  return { init, captured, inits, client: () => client };
}

function throwOn(window: EventTarget, error: unknown): void {
  window.dispatchEvent(Object.assign(new Event("error"), { error, message: String(error) }));
}

function rejectOn(window: EventTarget, reason: unknown): void {
  window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason }));
}

function atTimes(start: number): () => void {
  const original = Date.now;
  let now = start;
  Date.now = () => (now += 1000);
  return () => {
    Date.now = original;
  };
}

void test("calls and errors before the bundle are replayed after init, in order, at their own times", async () => {
  const { window, stub } = await installSnippet();
  const restore = atTimes(Date.parse("2026-12-01T00:00:00.000Z"));
  try {
    (stub.setUser as (id: string) => void)("account-1");
    (stub.captureEvent as (name: string) => void)("early_click");
    throwOn(window, new TypeError("early boom"));
    stub.logger.warn?.("slow start");
    (stub.init as (options: object) => void)({ release: "web@1" });
    rejectOn(window, new Error("early rejection"));
  } finally {
    restore();
  }

  const bundle = sdk();
  drainLoader(bundle.init, window);

  assert.deepEqual(bundle.inits, [{ release: "web@1" }]);
  assert.deepEqual(
    bundle.captured.map(({ event }) => [
      event.type,
      event.type === "error"
        ? event.error.message
        : event.type === "log"
          ? event.message
          : (event as { name: string }).name,
      event.timestamp,
    ]),
    [
      ["custom", "early_click", "2026-12-01T00:00:02.000Z"],
      ["error", "early boom", "2026-12-01T00:00:03.000Z"],
      ["log", "slow start", "2026-12-01T00:00:04.000Z"],
      ["error", "early rejection", "2026-12-01T00:00:06.000Z"],
    ],
  );
  assert.ok(bundle.captured.every(({ context }) => context.user_id === "account-1"));
  assert.equal((bundle.captured[1]?.event as ErrorEvent).error.mechanism, "window.onerror");
  assert.equal((bundle.captured[3]?.event as ErrorEvent).error.mechanism, "unhandledrejection");
  await bundle.client()?.close();
});

void test("nothing is replayed twice, and the snippet stops listening once the bundle takes over", async () => {
  const { window, stub } = await installSnippet();
  const early = new TypeError("thrown once");
  (stub.init as (options: object) => void)({});
  throwOn(window, early);

  const bundle = sdk();
  drainLoader(bundle.init, window);
  // A framework hook that sees the same throw later does not report it again.
  bundle.client()?.captureError(early, { mechanism: "react.error_boundary", handled: true });
  drainLoader(bundle.init, window);
  throwOn(window, new Error("after the bundle"));

  assert.equal(bundle.captured.length, 1);
  assert.equal(stub.q.length, 0);
  await bundle.client()?.close();
});

void test("without a queued init the calls wait for the page's own init", async () => {
  const { window, stub } = await installSnippet();
  (stub.captureEvent as (name: string) => void)("waiting");

  const bundle = sdk();
  drainLoader(bundle.init, window);
  assert.equal(bundle.captured.length, 0);

  bundle.init({});
  assert.deepEqual(
    bundle.captured.map(({ event }) => (event as { name: string }).name),
    ["waiting"],
  );
  await bundle.client()?.close();
});

void test("the snippet leaves an existing OpenRUM global alone", async () => {
  const window = new FakeWindow();
  const existing = { q: [] } as unknown as LoaderStub;
  window.OpenRUM = existing;
  (globalThis as { window?: unknown }).window = window;
  try {
    await import(`../src/loader/snippet.ts?load=${(loads += 1)}`);
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
  assert.equal(window.OpenRUM, existing);
});
