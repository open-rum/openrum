import assert from "node:assert/strict";
import test from "node:test";
import type { EnvelopeV1 } from "@openrum/protocol";
import { ReactNativeClient, type QueueStorage } from "../src/index.ts";
import { parseNativeDSN, sanitizeHttpUrl } from "../src/privacy.ts";
import { rateMobileVital } from "../src/integrations/vitals.ts";

const options = {
  dsn: "https://a@rum.example/ingest/v1/envelope",
  captureNetwork: false,
  captureVitals: false,
  configEndpoint: false,
} as const;
function store() {
  const data = new Map<string, string>();
  const storage: QueueStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem(key, value) {
      data.set(key, value);
    },
    removeItem(key) {
      data.delete(key);
    },
  };
  return { data, storage };
}
function recorder() {
  const sent: EnvelopeV1[] = [];
  const send: typeof fetch = async (_, req) => {
    sent.push(JSON.parse(String(req?.body)) as EnvelopeV1);
    return new Response(null, { status: 202 });
  };
  return { sent, send };
}

void test("DSN and API sanitization need no writable URL properties", () => {
  assert.deepEqual(parseNativeDSN("https://a%3Ab@[::1]:4010/ingest/v1/envelope"), {
    origin: "https://[::1]:4010",
    endpoint: "https://[::1]:4010/ingest/v1/envelope",
    writeKey: "a:b",
  });
  for (const dsn of [
    "https://key:pwd@rum.test/",
    "https://key@rum.test/?token=x",
    "https://no-key.test/",
    "https://a@b@c/",
    "file://key@host/",
  ])
    assert.throws(() => parseNativeDSN(dsn));
  assert.equal(
    sanitizeHttpUrl("https://user:pwd@API.example:9090/v1/pay?token=a#private"),
    "https://api.example:9090/v1/pay",
  );
});

void test("persist all contexts, isolate projects, and enforce Retry-After across flush, restart and queue pressure", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1700000000000 });
  const { storage, data } = store();
  data.set("openrum.rn.pending_envelopes", '[{"events":[{"name":"unowned"}]}]');
  let calls = 0;
  const first = new ReactNativeClient({
    ...options,
    storage,
    fetch: async () => {
      calls++;
      return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
    },
  });
  first.trackScreen("Home");
  first.captureEvent("a_only");
  first.trackScreen("Pay");
  first.captureException(new Error("offline"));
  await first.flush();
  for (let i = 0; i < 26; i++) first.captureEvent("waiting");
  await first.flush();
  await first.close();
  assert.equal(calls, 1);
  const { send, sent } = recorder();
  const other = new ReactNativeClient({
    ...options,
    dsn: options.dsn.replace("a@", "b@"),
    storage,
    fetch: send,
  });
  await other.close();
  assert.equal(sent.length, 0);
  const restored = new ReactNativeClient({ ...options, storage, fetch: send });
  await restored.flush();
  assert.equal(restored.diagnostics().queuedEvents, 30);
  t.mock.timers.tick(59999);
  await restored.flush();
  assert.equal(sent.length, 0);
  t.mock.timers.tick(1);
  await restored.flush();
  await restored.close();
  assert.equal(sent.length, 2);
  assert.equal(sent.flatMap((env) => env.events).length, 30);
  assert.ok(
    sent.some(
      (env) => env.context.page.route === "/Pay" && env.events.some((e) => e.type === "error"),
    ),
  );
  const final = new ReactNativeClient({ ...options, storage, fetch: send });
  await final.close();
  assert.equal(sent.length, 2);
});

void test("fatal exception is saved before chaining and replayed only once after a process exit", async () => {
  const { storage, data } = store();
  let snapshot = new Map<string, string>();
  let handler: (err: unknown, fatal?: boolean) => void = () => {
    snapshot = new Map(data);
  };
  const { send, sent } = recorder();
  const first = new ReactNativeClient({
    ...options,
    storage,
    fetch: send,
    runtime: {
      errorUtils: {
        getGlobalHandler: () => handler,
        setGlobalHandler: (h) => {
          handler = h;
        },
      },
    },
  });
  handler(new Error("fatal-test"), true);
  assert.ok([...snapshot.values()].some((value) => value.includes("fatal-test")));
  await first.close();
  data.clear();
  for (const [k, v] of snapshot) data.set(k, v);
  sent.length = 0;
  for (let i = 0; i < 2; i++)
    await new ReactNativeClient({ ...options, storage, fetch: send }).close();
  const events = sent.flatMap((env) => env.events);
  assert.equal(events.length, 1);
  assert.ok(events[0].type === "error" && events[0].error.mechanism === "rn.fatal_error");
});

void test("only matching API rules can read headers or scrubbed bodies", async (t) => {
  const { send, sent } = recorder();
  t.mock.method(globalThis, "fetch", async () => Response.json({ token: "private", status: "ok" }));
  const client = new ReactNativeClient({
    ...options,
    captureNetwork: true,
    configEndpoint: "https://rum.example/config",
    fetch: async (url, req) =>
      req?.method === "GET"
        ? Response.json({
            version: 1,
            apiSampleRate: 1,
            eventSampleRate: 1,
            apiCapture: {
              rules: [
                {
                  id: "one",
                  method: "POST",
                  pattern: "https://api.example/orders/*",
                  requestHeaders: ["x-order"],
                  requestBody: true,
                },
                {
                  id: "two",
                  method: "*",
                  pattern: "https://api.example/orders/*",
                  responseBody: true,
                },
              ],
            },
          })
        : send(url, req),
  });
  try {
    await new Promise((resolve) => setImmediate(resolve));
    for (const url of [
      "https://api.example/orders/42?token=private",
      "https://other.example/orders/42",
      "https://api.example/users/42",
    ]) {
      await fetch(url, {
        method: "POST",
        headers: { "x-order": "ok", "content-type": "application/json" },
        body: JSON.stringify({ password: "private", test: 1 }),
      });
    }
  } finally {
    await client.close();
  }
  const events = sent.flatMap((env) => env.events).filter((e) => e.type === "api");
  assert.equal(events.length, 3);
  assert.deepEqual(events[0].request.request_headers, { "x-order": "ok" });
  assert.equal(events[0].request.request_body, '{"password":"[REDACTED]","test":1}');
  assert.equal(events[0].request.response_body, '{"token":"[REDACTED]","status":"ok"}');
  assert.ok(!JSON.stringify(events).includes("private"));
  for (const e of events.slice(1)) {
    assert.equal(e.request.request_headers, undefined);
    assert.equal(e.request.request_body, undefined);
    assert.equal(e.request.response_body, undefined);
  }
});

void test("rapid switches cancel stale TTID and background suspension does not count as a frozen frame", async (t) => {
  const { send, sent } = recorder();
  let time = 0,
    id = 0;
  t.mock.method(performance, "now", () => time);
  const frames = new Map<number, FrameRequestCallback>();
  const original = globalThis.requestAnimationFrame,
    cancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => {
    frames.set(++id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (key) => {
    frames.delete(key);
  };
  let change: (state: string) => void = () => {};
  const tick = () => {
    time += 16;
    for (const [key, cb] of [...frames]) {
      frames.delete(key);
      cb(time);
    }
  };
  const client = new ReactNativeClient({
    ...options,
    fetch: send,
    captureVitals: true,
    runtime: {
      addAppStateListener: (listener) => {
        change = listener;
        return () => {};
      },
    },
  });
  try {
    client.trackScreen("Home");
    client.trackScreen("Pay");
    for (let i = 0; i < 99; i++) tick();
    client.trackScreen("Cart");
    for (let i = 0; i < 20; i++) tick();
    change("background");
    time += 9000;
    change("active");
    for (let i = 0; i < 650; i++) tick();
  } finally {
    await client.close();
    globalThis.requestAnimationFrame = original;
    globalThis.cancelAnimationFrame = cancel;
  }
  const vitals = sent.flatMap((env) =>
    env.events
      .filter((e) => e.type === "mobile_vital")
      .map((e) => ({ route: env.context.page.route, ...e.metric })),
  );
  assert.equal(vitals.find((e) => e.name === "APP_START_COLD")?.route, "/Home");
  assert.deepEqual(
    vitals.filter((e) => e.name === "TTID").map((e) => e.route),
    ["/Pay", "/Cart"],
  );
  const frozen = vitals.filter((e) => e.name === "FROZEN_FRAME_RATE");
  assert.deepEqual(
    frozen.map((e) => e.route),
    ["/Pay", "/Cart", "/Cart"],
  );
  assert.ok(frozen.every((e) => e.value === 0));
  assert.equal(rateMobileVital("FROZEN_FRAME_RATE", 1), "good");
  assert.equal(rateMobileVital("APP_START_COLD", 1100), "needs-improvement");
});

void test("same-project replacement waits for shutdown and honors an HTTP date retry", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1700000000000 });
  const { storage } = store();
  const { send, sent } = recorder();
  const first = new ReactNativeClient({
    ...options,
    storage,
    fetch: async () =>
      new Response(null, {
        status: 503,
        headers: { "Retry-After": new Date(Date.now() + 3000).toUTCString() },
      }),
  });
  first.captureEvent("before_restart");
  const shutdown = first.close();
  const second = new ReactNativeClient({ ...options, storage, fetch: send });
  second.captureEvent("after_restart");
  await Promise.all([shutdown, second.flush()]);
  assert.equal(sent.length, 0);
  t.mock.timers.tick(2999);
  await second.flush();
  assert.equal(sent.length, 0);
  t.mock.timers.tick(1);
  await second.close();
  assert.deepEqual(
    sent.flatMap((env) => env.events.map((ev) => ev.type === "custom" && ev.name)),
    ["before_restart", "after_restart"],
  );
});
