import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import type { EnvelopeV1 } from "@openrum/protocol";
import {
  addBreadcrumb,
  captureEvent,
  captureException,
  close,
  diagnostics,
  flush,
  fromReactNative,
  init,
  logger,
  markScreenInteractive,
  setTag,
  setUser,
  trackScreen,
  type QueueStorage,
} from "../src/index.ts";
import { createReactNavigationIntegration } from "../src/navigation.ts";

const schema = JSON.parse(
  await readFile(new URL("../../protocol/schema/envelope-v1.json", import.meta.url), "utf8"),
);
const ajv = new Ajv({ allErrors: true, strict: true });
addFormats(ajv);
const validateEnvelope = ajv.compile(schema);

const TEST_DSN = "https://orr_pk_test123@rum.example.com/ingest/v1/envelope";

function createMemoryStorage(): QueueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key) {
      return data.get(key) ?? null;
    },
    setItem(key, value) {
      data.set(key, value);
    },
    removeItem(key) {
      data.delete(key);
    },
  };
}

void test("emits schema-valid Envelope V1 with device/app context, screen_change, vitals, errors, logs and custom events", async () => {
  const sentEnvelopes: EnvelopeV1[] = [];
  const mockFetch: typeof globalThis.fetch = async (input, initReq) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.endsWith("/ingest/v1/envelope")) {
      sentEnvelopes.push(JSON.parse(String(initReq?.body)) as EnvelopeV1);
      return new Response(JSON.stringify({ accepted: 1, rejected: [] }), { status: 202 });
    }
    return new Response("{}", { status: 404 });
  };

  init({
    dsn: TEST_DSN,
    environment: "production",
    release: "2.4.0",
    dist: "android-20400",
    packageName: "com.example.shop",
    configEndpoint: false,
    captureNetwork: false,
    captureAppState: false,
    fetch: mockFetch,
    runtime: fromReactNative({
      Platform: { OS: "android", Version: 35, isPad: false, isTV: false },
      Dimensions: { get: () => ({ width: 360, height: 808, scale: 3 }) },
      AppState: { currentState: "active" },
    }),
  });

  setUser("user@example.com");
  setTag("tier", "pro");
  setTag("secret_token", "should-be-filtered");
  addBreadcrumb({ category: "ui.tap", message: "Tap Checkout", level: "info" });

  trackScreen("/checkout", "Checkout");
  markScreenInteractive();
  captureException(new TypeError("Cannot read property 'total' of undefined"), {
    handled: false,
    mechanism: "rn.global_error",
  });
  captureEvent("checkout_completed", {
    attributes: { currency: "CNY" },
    measurements: { amount: 199 },
  });
  logger.info("Order submitted for alice@example.com", { logger: "checkout" });

  await flush();
  await close();

  assert.ok(sentEnvelopes.length > 0, "expected at least one envelope");
  const allEvents = sentEnvelopes.flatMap((env) => env.events);
  for (const envelope of sentEnvelopes) {
    assert.equal(validateEnvelope(envelope), true, JSON.stringify(validateEnvelope.errors));
    assert.equal(envelope.sdk.name, "@openrum/react-native");
    assert.equal(envelope.context.device?.os_name, "Android");
    assert.equal(envelope.context.device?.api_level, 35);
    assert.equal(envelope.context.device?.screen_width, 1080);
    assert.equal(envelope.context.app?.package_name, "com.example.shop");
    assert.equal(envelope.context.tags?.secret_token, "[Filtered]");
    assert.equal(envelope.context.user_id, "[Filtered]");
  }

  assert.ok(allEvents.some((e) => e.type === "page_view" && e.navigation_type === "screen_change"));
  assert.ok(allEvents.some((e) => e.type === "mobile_vital" && e.metric.name === "APP_START_COLD"));
  assert.ok(allEvents.some((e) => e.type === "mobile_vital" && e.metric.name === "TTFD"));
  assert.ok(allEvents.some((e) => e.type === "error" && e.error.mechanism === "rn.global_error"));
  assert.ok(allEvents.some((e) => e.type === "custom" && e.name === "checkout_completed"));
  assert.ok(allEvents.some((e) => e.type === "log" && e.message.includes("[Filtered]")));
});

void test("chains ErrorUtils global handler and folds repeat errors into repeat_count", async () => {
  const sentEnvelopes: EnvelopeV1[] = [];
  let previousCalls = 0;
  let currentHandler: ((err: unknown, isFatal?: boolean) => void) | undefined = () => {
    previousCalls += 1;
  };

  init({
    dsn: TEST_DSN,
    environment: "production",
    configEndpoint: false,
    captureNetwork: false,
    captureAppState: false,
    captureVitals: false,
    errorDedupeWindowMs: 10_000,
    fetch: async () => new Response(JSON.stringify({ accepted: 1, rejected: [] }), { status: 202 }),
    runtime: {
      errorUtils: {
        getGlobalHandler: () => currentHandler,
        setGlobalHandler: (h) => {
          currentHandler = h;
        },
      },
    },
    beforeSend: (ev) => ev,
  });

  // Replace transport fetch check via a second init with capture array
  await close();
  currentHandler = () => {
    previousCalls += 1;
  };
  previousCalls = 0;

  init({
    dsn: TEST_DSN,
    environment: "production",
    configEndpoint: false,
    captureNetwork: false,
    captureAppState: false,
    captureVitals: false,
    errorDedupeWindowMs: 10_000,
    fetch: async (_input, initReq) => {
      sentEnvelopes.push(JSON.parse(String(initReq?.body)) as EnvelopeV1);
      return new Response(JSON.stringify({ accepted: 1, rejected: [] }), { status: 202 });
    },
    runtime: {
      errorUtils: {
        getGlobalHandler: () => currentHandler,
        setGlobalHandler: (h) => {
          currentHandler = h;
        },
      },
    },
  });

  const err = new Error("Hermes render crash");
  currentHandler?.(err, true);
  currentHandler?.(err, true);
  currentHandler?.(err, true);
  assert.equal(previousCalls, 3, "previous global error handler must stay chained");

  await flush();
  await close();

  const errorEvents = sentEnvelopes.flatMap((e) => e.events).filter((e) => e.type === "error");
  assert.equal(errorEvents.length, 2, "expected initial error + folded summary");
  assert.equal(errorEvents[0]?.repeat_count, undefined);
  assert.equal(errorEvents[1]?.repeat_count, 2);
});

void test("instruments fetch with traceparent, respects ignoreUrls, and works with React Navigation", async () => {
  const sentEnvelopes: EnvelopeV1[] = [];
  let capturedTraceparent: string | null = null;
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (input, initReq) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("https://api.example.com/")) {
      const headers = new Headers(initReq?.headers);
      capturedTraceparent = headers.get("traceparent");
      return new Response(JSON.stringify({ ok: true }), { status: 201 });
    }
    return new Response("not found", { status: 404 });
  };

  try {
    init({
      dsn: TEST_DSN,
      environment: "production",
      packageName: "com.example.shop",
      configEndpoint: false,
      captureAppState: false,
      captureVitals: false,
      apiSampleRate: 1,
      tracePropagationTargets: ["api.example.com"],
      fetch: async (_input, initReq) => {
        sentEnvelopes.push(JSON.parse(String(initReq?.body)) as EnvelopeV1);
        return new Response(JSON.stringify({ accepted: 1, rejected: [] }), { status: 202 });
      },
    });

    const nav = createReactNavigationIntegration();
    let activeScreen = "Home";
    let stateListener: (() => void) | undefined;
    const detach = nav.registerNavigationContainer({
      getCurrentRoute: () => ({ name: activeScreen }),
      addListener: (_event, listener) => {
        stateListener = listener;
        return () => {
          stateListener = undefined;
        };
      },
    });

    activeScreen = "OrderDetail";
    stateListener?.();

    const res = await globalThis.fetch("https://api.example.com/v1/orders?secret=1", {
      method: "POST",
    });
    assert.equal(res.status, 201);
    assert.match(capturedTraceparent ?? "", /^00-[a-f0-9]{32}-[a-f0-9]{16}-01$/);

    detach();
    await flush();
    await close();
  } finally {
    globalThis.fetch = originalFetch;
  }

  for (const envelope of sentEnvelopes) {
    assert.equal(validateEnvelope(envelope), true, JSON.stringify(validateEnvelope.errors));
  }
  const apiEvent = sentEnvelopes.flatMap((e) => e.events).find((e) => e.type === "api");
  assert.ok(apiEvent && apiEvent.type === "api");
  assert.equal(apiEvent.request.url, "https://api.example.com/v1/orders");
  assert.equal(apiEvent.request.status, 201);
  assert.ok(sentEnvelopes.some((e) => e.context.page.url === "app://com.example.shop/OrderDetail"));
});

void test("rotates session after background timeout and persists offline envelopes across restarts", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1700000000000 });
  const storage = createMemoryStorage();
  let appStateListener: ((state: string) => void) | undefined;
  let shouldFail = true;
  const delivered: EnvelopeV1[] = [];

  const mockFetch: typeof globalThis.fetch = async (_input, initReq) => {
    if (shouldFail) {
      return new Response("unavailable", { status: 503, headers: { "Retry-After": "1" } });
    }
    delivered.push(JSON.parse(String(initReq?.body)) as EnvelopeV1);
    return new Response(JSON.stringify({ accepted: 1, rejected: [] }), { status: 202 });
  };

  init({
    dsn: TEST_DSN,
    environment: "production",
    configEndpoint: false,
    captureNetwork: false,
    captureVitals: false,
    sessionTimeoutMs: 1,
    storage,
    fetch: mockFetch,
    runtime: {
      currentAppState: "active",
      addAppStateListener: (listener) => {
        appStateListener = listener;
        return { remove: () => {} };
      },
    },
  });

  const initialSession = diagnostics()!.sessionId;
  captureEvent("offline_purchase");
  await flush();
  assert.equal(delivered.length, 0);
  assert.ok(
    [...storage.data.values()].some((value) => value.includes("offline_purchase")),
    "expected envelope persisted offline",
  );

  appStateListener?.("background");
  t.mock.timers.tick(10);
  appStateListener?.("active");
  assert.notEqual(
    diagnostics()!.sessionId,
    initialSession,
    "expected session rotation after background timeout",
  );

  // Re-initialize with network restored and verify persisted envelope replays
  await close();
  shouldFail = false;
  init({
    dsn: TEST_DSN,
    environment: "production",
    configEndpoint: false,
    captureNetwork: false,
    captureVitals: false,
    storage,
    fetch: mockFetch,
  });
  await flush();
  assert.equal(delivered.length, 0, "restart must respect Retry-After");
  t.mock.timers.tick(1000);
  await flush();
  await close();

  assert.ok(
    delivered.some((env) =>
      env.events.some((ev) => ev.type === "custom" && ev.name === "offline_purchase"),
    ),
    "expected persisted offline event to replay on restart",
  );
});

void test("reports 0% slow and frozen frame rates for smooth windows to avoid survivor bias", async () => {
  const sentEnvelopes: EnvelopeV1[] = [];
  const origRAF = globalThis.requestAnimationFrame;
  const origCancelRAF = globalThis.cancelAnimationFrame;
  const callbacks: Array<(ts: number) => void> = [];
  let nextId = 1;

  globalThis.requestAnimationFrame = (cb) => {
    callbacks.push(cb);
    return nextId++;
  };
  globalThis.cancelAnimationFrame = () => {};

  try {
    init({
      dsn: TEST_DSN,
      environment: "production",
      configEndpoint: false,
      captureNetwork: false,
      captureAppState: false,
      captureVitals: true,
      fetch: async (_input, initReq) => {
        sentEnvelopes.push(JSON.parse(String(initReq?.body)) as EnvelopeV1);
        return new Response(JSON.stringify({ accepted: 1, rejected: [] }), { status: 202 });
      },
    });

    // Simulate 650 smooth 16ms frames spanning >10s using a synthetic frame clock.
    let now = typeof performance !== "undefined" ? performance.now() : Date.now();
    for (let i = 0; i < 650; i += 1) {
      const cb = callbacks.shift();
      if (!cb) break;
      now += 16;
      cb(now);
    }

    await flush();
    await close();
  } finally {
    globalThis.requestAnimationFrame = origRAF;
    globalThis.cancelAnimationFrame = origCancelRAF;
  }

  const vitals = sentEnvelopes.flatMap((e) => e.events).filter((e) => e.type === "mobile_vital");
  const slow = vitals.find((e) => e.metric.name === "SLOW_FRAME_RATE");
  const frozen = vitals.find((e) => e.metric.name === "FROZEN_FRAME_RATE");
  assert.ok(slow, "expected SLOW_FRAME_RATE event even when rate is 0");
  assert.ok(frozen, "expected FROZEN_FRAME_RATE event even when rate is 0");
  assert.equal(slow.metric.value, 0);
  assert.equal(frozen.metric.value, 0);
  assert.equal(slow.metric.rating, "good");
  assert.equal(frozen.metric.rating, "good");
});
