import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import type { EnvelopeV1 } from "@openrum/protocol";
import { WeChatMiniProgramClient, close, diagnostics, init, revokeConsent } from "../src/index.ts";
import { Transport, utf8ByteLength } from "../src/transport.ts";
import type { QueueStorage, WxLike, WxPerformanceEntry, WxRequestOption } from "../src/types.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const schemaPath = resolve(__dirname, "../../protocol/schema/envelope-v1.json");
const schema = JSON.parse(readFileSync(schemaPath, "utf8"));
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validateEnvelope = ajv.compile<EnvelopeV1>(schema);

function createMockWx(overrides?: {
  envVersion?: "develop" | "trial" | "release";
  version?: string;
  appId?: string;
  legacySystemInfoOnly?: boolean;
  readOnlyRequest?: boolean;
  maxStorageItemBytes?: number;
  failStorageWrite?: boolean;
  onRequest?: (opts: WxRequestOption) => unknown;
}) {
  const storage = new Map<string, string>();
  const errorListeners: Array<(err: unknown) => void> = [];
  const rejectionListeners: Array<(res: { reason?: unknown }) => void> = [];
  const notFoundListeners: Array<(res: { path?: string; isEntryPage?: boolean }) => void> = [];
  const hideListeners: Array<() => void> = [];
  const showListeners: Array<(entry?: unknown) => void> = [];
  let perfCallback: ((list: { getEntries: () => WxPerformanceEntry[] }) => void) | null = null;
  const sentEnvelopes: EnvelopeV1[] = [];
  const observedRequests: WxRequestOption[] = [];

  const requestImpl = (opts: WxRequestOption) => {
    observedRequests.push(opts);
    if (opts.url.includes("/ingest/v1/envelope")) {
      sentEnvelopes.push(JSON.parse(String(opts.data)) as EnvelopeV1);
      opts.success?.({ statusCode: 202, header: {}, data: "" });
      return { abort() {} };
    }
    if (overrides?.onRequest) {
      return overrides.onRequest(opts);
    }
    opts.success?.({
      statusCode: 200,
      header: { "content-type": "application/json" },
      data: { ok: true },
    });
    return { abort() {}, tag: "wx-task" };
  };

  const wx: WxLike = {
    getStorageSync: (key) => storage.get(key) ?? "",
    setStorageSync: (key, value) => {
      if (overrides?.failStorageWrite) {
        throw new Error("setStorageSync:fail quota exceeded");
      }
      const serialized = typeof value === "string" ? value : JSON.stringify(value);
      if (
        overrides?.maxStorageItemBytes !== undefined &&
        utf8ByteLength(serialized) > overrides.maxStorageItemBytes
      ) {
        throw new Error("setStorageSync:fail exceed storage item max length");
      }
      storage.set(key, serialized);
    },
    removeStorageSync: (key) => {
      storage.delete(key);
    },
    getAccountInfoSync: () => ({
      miniProgram: {
        appId: overrides?.appId ?? "wx8f3a19c204b7e610",
        envVersion: overrides?.envVersion ?? "release",
        version: overrides?.version ?? "1.5.0",
      },
    }),
    ...(overrides?.legacySystemInfoOnly
      ? {
          getSystemInfoSync: () => ({
            brand: "Xiaomi",
            model: "24031PN0DC",
            system: "Android 14",
            platform: "android",
            screenWidth: 400,
            screenHeight: 890,
            language: "zh_CN",
          }),
        }
      : {
          getDeviceInfo: () => ({
            brand: "Apple",
            model: "iPhone 16 Pro",
            system: "iOS 18.3",
            platform: "ios",
          }),
          getWindowInfo: () => ({ screenWidth: 393, screenHeight: 852 }),
          getAppBaseInfo: () => ({ language: "zh_CN", SDKVersion: "3.7.0" }),
        }),
    getNetworkType: ({ success }) => success?.({ networkType: "wifi" }),
    onError: (fn) => errorListeners.push(fn),
    offError: (fn) => {
      const idx = errorListeners.indexOf(fn);
      if (idx >= 0) errorListeners.splice(idx, 1);
    },
    onUnhandledRejection: (fn) => rejectionListeners.push(fn),
    offUnhandledRejection: (fn) => {
      const idx = rejectionListeners.indexOf(fn);
      if (idx >= 0) rejectionListeners.splice(idx, 1);
    },
    onPageNotFound: (fn) => notFoundListeners.push(fn),
    offPageNotFound: (fn) => {
      const idx = notFoundListeners.indexOf(fn);
      if (idx >= 0) notFoundListeners.splice(idx, 1);
    },
    onAppHide: (fn) => hideListeners.push(fn),
    offAppHide: (fn) => {
      const idx = hideListeners.indexOf(fn);
      if (idx >= 0) hideListeners.splice(idx, 1);
    },
    onAppShow: (fn) => showListeners.push(fn),
    offAppShow: (fn) => {
      const idx = showListeners.indexOf(fn);
      if (idx >= 0) showListeners.splice(idx, 1);
    },
    getPerformance: () => ({
      createObserver: (cb) => {
        perfCallback = cb;
        return {
          observe: () => {},
          disconnect: () => {
            perfCallback = null;
          },
        };
      },
    }),
  };

  if (overrides?.readOnlyRequest) {
    Object.defineProperty(wx, "request", {
      value: requestImpl,
      writable: false,
      configurable: false,
      enumerable: true,
    });
  } else {
    wx.request = requestImpl;
  }

  return {
    wx,
    storage,
    sentEnvelopes,
    observedRequests,
    emitError: (err: unknown) => errorListeners.forEach((fn) => fn(err)),
    emitRejection: (reason: unknown) => rejectionListeners.forEach((fn) => fn({ reason })),
    emitRawRejection: (payload: { reason?: unknown }) =>
      rejectionListeners.forEach((fn) => fn(payload)),
    emitPageNotFound: (path: string) =>
      notFoundListeners.forEach((fn) => fn({ path, isEntryPage: true })),
    emitHide: () => hideListeners.forEach((fn) => fn()),
    emitShow: (entry?: unknown) => showListeners.forEach((fn) => fn(entry)),
    emitPerf: (entries: WxPerformanceEntry[]) => perfCallback?.({ getEntries: () => entries }),
  };
}

void test("only public runtime versions and numeric entry scenes reach the envelope", async () => {
  const mock = createMockWx();
  mock.wx.getAppBaseInfo = () => ({ version: "8.0.51", SDKVersion: "3.7.0" });
  mock.wx.getLaunchOptionsSync = () => ({ scene: 1001, query: { token: "private-launch" } });
  const client = new WeChatMiniProgramClient({
    wx: mock.wx,
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    configEndpoint: false,
  });
  client.captureEvent("initial");
  mock.emitShow({ scene: 1011, shareTicket: "private-share" });
  client.captureEvent("scan");
  mock.emitShow({ scene: "private-input" });
  client.captureEvent("unknown");
  await client.close();
  const tags = mock.sentEnvelopes.map((e) => e.context.tags);
  assert.deepEqual(
    tags.map((t) => t?.["wx.scene"]),
    ["1001", "1011", undefined],
  );
  assert.equal(tags[0]?.["wx.version"], "8.0.51");
  assert.equal(tags[0]?.["wx.library"], "3.7.0");
  assert.ok(!JSON.stringify(mock.sentEnvelopes).includes("private-"));
});

void test("auto-detects WeChat account/device context and emits schema-valid envelopes", async () => {
  const mock = createMockWx({ envVersion: "trial", version: "1.5.0" });
  const client = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    configEndpoint: false,
    apiSampleRate: 1,
    capturePages: false,
  });

  client.setUser("u-100");
  client.setTag("channel", "share-card");
  client.trackScreen("/pages/checkout/index", "Checkout");
  client.markScreenInteractive();
  client.captureEvent("order_submitted", {
    attributes: { currency: "CNY", token: "secret-should-filter", openid: "o_secret_openid" },
    measurements: { amount: 199 },
  });
  client.logger.info("checkout opened", { logger: "checkout" });

  mock.emitPerf([
    { entryType: "navigation", name: "appLaunch", duration: 610 },
    { entryType: "render", name: "firstRender", duration: 245, path: "pages/checkout/index" },
  ]);
  mock.emitError(
    "ThirdScriptError\nTypeError: Cannot read property 'total' of undefined\n    at submitOrder (https://usr/app-service.js:1:45210)",
  );
  mock.emitPageNotFound("pages/legacy/promo");

  await client.flush();
  await client.close();

  assert.ok(mock.sentEnvelopes.length > 0, "expected envelopes to be sent");
  const allEvents = mock.sentEnvelopes.flatMap((env) => env.events);

  for (const envelope of mock.sentEnvelopes) {
    assert.equal(
      validateEnvelope(envelope),
      true,
      `Envelope failed schema validation: ${JSON.stringify(validateEnvelope.errors)}`,
    );
    assert.equal(envelope.sdk.name, "@openrum/wechat-miniprogram");
    assert.equal(envelope.context.environment, "staging");
    assert.equal(envelope.context.release, "1.5.0");
    assert.equal(envelope.context.app?.package_name, "wx8f3a19c204b7e610");
    assert.equal(envelope.context.app?.build_type, "trial");
    assert.equal(envelope.context.device?.os_name, "iOS");
    assert.equal(envelope.context.device?.os_version, "18.3");
    assert.equal(envelope.context.device?.locale, "zh-CN");
    assert.equal(envelope.context.device?.network_type, "wifi");
    assert.ok(envelope.context.page.url.startsWith("app://wx8f3a19c204b7e610/"));
  }

  assert.ok(allEvents.some((e) => e.type === "page_view" && e.navigation_type === "screen_change"));
  assert.ok(allEvents.some((e) => e.type === "mobile_vital" && e.metric.name === "APP_START_COLD"));
  assert.ok(allEvents.some((e) => e.type === "mobile_vital" && e.metric.name === "TTID"));
  assert.ok(allEvents.some((e) => e.type === "mobile_vital" && e.metric.name === "TTFD"));
  assert.ok(
    allEvents.some(
      (e) =>
        e.type === "error" &&
        e.error.mechanism === "wx.on_error" &&
        e.error.name === "TypeError" &&
        e.error.message.includes("Cannot read property"),
    ),
  );
  assert.ok(allEvents.some((e) => e.type === "error" && e.error.mechanism === "wx.page_not_found"));
  const custom = allEvents.find((e) => e.type === "custom");
  assert.equal(custom?.type === "custom" ? custom.attributes?.token : "", "[Filtered]");
  assert.equal(custom?.type === "custom" ? custom.attributes?.openid : "", "[Filtered]");
});

void test("proxies Page, Component, and wx.request while preserving RequestTask and traceparent", async () => {
  const g = globalThis as Record<string, unknown>;
  const prevPage = g.Page;
  const prevComponent = g.Component;
  const registeredPages: Array<Record<string, unknown>> = [];
  const registeredComponents: Array<Record<string, unknown>> = [];
  g.Page = (def: Record<string, unknown>) => {
    registeredPages.push(def);
    return def;
  };
  g.Component = (def: Record<string, unknown>) => {
    registeredComponents.push(def);
    return def;
  };

  const mock = createMockWx({ envVersion: "develop", legacySystemInfoOnly: true });
  const client = init({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    configEndpoint: false,
    apiSampleRate: 1,
    tracePropagationTargets: ["api.example.com"],
  });

  try {
    let pageShowCalled = false;
    (g.Page as (d: Record<string, unknown>) => void)({
      onShow() {
        pageShowCalled = true;
      },
      onReady() {},
    });
    const pageDef = registeredPages[0]!;
    const pageInstance = { route: "pages/product/detail" };
    (pageDef.onShow as (this: { route: string }) => void).call(pageInstance);
    (pageDef.onReady as (this: { route: string }) => void).call(pageInstance);
    assert.equal(pageShowCalled, true);

    (g.Component as (d: Record<string, unknown>) => void)({
      methods: {
        onShow() {},
      },
    });
    const compDef = registeredComponents[0] as {
      methods: { onShow: (this: { is: string }) => void };
    };
    compDef.methods.onShow.call({ is: "subpkg/order/list" });

    let apiHeaderSeen: Record<string, string> | undefined;
    const task = mock.wx.request?.({
      url: "https://api.example.com/v1/orders?secret=1",
      method: "POST",
      header: { "x-app": "1" },
      success: () => {
        apiHeaderSeen = mock.observedRequests.find((r) =>
          r.url.includes("api.example.com"),
        )?.header;
      },
    }) as { tag?: string };

    assert.equal(task?.tag, "wx-task");
    assert.match(apiHeaderSeen?.traceparent ?? "", /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);

    await client.flush();
    const snap = diagnostics();
    assert.equal(snap?.route, "/subpkg/order/list");

    const apiEvents = mock.sentEnvelopes
      .flatMap((env) => env.events)
      .filter((e) => e.type === "api");
    assert.equal(apiEvents.length, 1);
    assert.equal(apiEvents[0]!.request.url, "https://api.example.com/v1/orders");
    assert.equal(apiEvents[0]!.request.status, 200);
    assert.equal(mock.sentEnvelopes[0]!.context.environment, "development");
    assert.equal(mock.sentEnvelopes[0]!.context.device?.os_name, "Android");
  } finally {
    await close();
    g.Page = prevPage;
    g.Component = prevComponent;
  }
});

void test("never serializes sensitive fields from unhandled promise rejections", async () => {
  const mock = createMockWx();
  const client = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    configEndpoint: false,
    capturePages: false,
    errorDedupeWindowMs: 0,
  });

  mock.emitRejection({
    errMsg: "request:fail timeout",
    token: "dummy-secret-token",
    password: "demo-secret-password",
  });
  mock.emitRejection({
    errMsg: "login:ok",
    code: "071aBcDeFgHiJkLmNoPqRsTuVwXyZ123",
  });
  mock.emitRejection({
    token: "raw-token-only",
    password: "raw-password-only",
    name: "Alice Secret",
    stack: "payment openid=demo-secret 13:26:45",
    errCode: -1001,
    nested: { phone: "13800000000" },
  });
  mock.emitRawRejection({ reason: undefined });
  mock.emitRawRejection({ message: "wrapper-secret" } as unknown as { reason?: unknown });

  await client.flush();
  await client.close();

  const errors = mock.sentEnvelopes.flatMap((env) => env.events).filter((e) => e.type === "error");
  assert.equal(errors.length, 5);

  const payloadText = JSON.stringify(errors);
  for (const secret of [
    "dummy-secret-token",
    "demo-secret-password",
    "071aBcDeFgHiJkLmNoPqRsTuVwXyZ123",
    "raw-token-only",
    "raw-password-only",
    "Alice Secret",
    "demo-secret",
    "13:26:45",
    "13800000000",
    "wrapper-secret",
  ]) {
    assert.ok(!payloadText.includes(secret), `sensitive value leaked: ${secret}`);
  }

  assert.equal(errors[0]!.error.message, "request:fail timeout");
  assert.equal(errors[1]!.error.message, "login:ok");
  assert.equal(errors[2]!.error.name, "Error");
  assert.equal(errors[2]!.error.stack, undefined);
  assert.equal(errors[2]!.error.message, "Non-Error Object captured (errCode: -1001)");
  assert.equal(errors[3]!.error.message, "Unhandled promise rejection");
  assert.equal(errors[4]!.error.message, "Unhandled promise rejection");
});

void test("redacts request/response bodies and WeChat credentials even when global URL is undefined", async () => {
  const originalURL = globalThis.URL;
  Object.defineProperty(globalThis, "URL", {
    value: undefined,
    configurable: true,
    writable: true,
  });

  try {
    const mock = createMockWx({
      onRequest: (opts) => {
        if (opts.url.includes("/api/v1/sdk/config")) {
          opts.success?.({
            statusCode: 200,
            header: { "content-type": "application/json" },
            data: JSON.stringify({
              version: 1,
              refreshAfterSeconds: 300,
              eventSampleRate: 1,
              apiSampleRate: 1,
              errorSampleRate: 1,
              apiCapture: {
                rules: [
                  {
                    id: "login",
                    method: "POST",
                    pattern: "https://api.example.com/v1/wx/login",
                    requestHeaders: ["x-trace-id"],
                    responseHeaders: ["x-request-id"],
                    requestBody: true,
                    responseBody: true,
                  },
                ],
              },
            }),
          });
          return { abort() {} };
        }
        opts.success?.({
          statusCode: 200,
          header: { "content-type": "application/json", "x-request-id": "req-42" },
          data: {
            next: "https://alice:hunter2@example.org/?token=demo#secret",
            openid: "oUpF8uMuAJO_M2pxb1Q9zNjWeS6o",
            unionid: "o6_bmasdasdsad6_2sgVt7hMZOPfL",
            session_key: "tiihtNczf5v6AKRyjwEUhQ==",
            ok: true,
          },
        });
        return { abort() {} };
      },
    });

    const client = new WeChatMiniProgramClient({
      dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
      wx: mock.wx,
      apiSampleRate: 1,
      capturePages: false,
    });

    // Wait for async bootstrap remote config fetch to complete.
    await new Promise((r) => setTimeout(r, 20));

    mock.wx.request?.({
      url: "https://api.example.com/v1/wx/login?debug=1",
      method: "POST",
      header: { "content-type": "application/json", "x-trace-id": "tr-1" },
      data: {
        next: "https://example.org/?token=demo",
        js_code: "wx-login-code-999",
        encryptedData: "secret-encrypted-payload",
        scene: "checkout",
      },
    });

    await client.flush();
    await client.close();

    const apiEvents = mock.sentEnvelopes
      .flatMap((env) => env.events)
      .filter((e) => e.type === "api");
    assert.equal(apiEvents.length, 1);
    const reqBody = apiEvents[0]!.request.request_body ?? "";
    const resBody = apiEvents[0]!.request.response_body ?? "";

    assert.ok(reqBody.includes('"next":"https://example.org/"'), reqBody);
    assert.ok(reqBody.includes('"scene":"checkout"'), reqBody);
    assert.ok(resBody.includes('"next":"https://example.org/"'), resBody);
    assert.ok(resBody.includes('"ok":true'), resBody);

    for (const secret of [
      "token=demo",
      "alice:hunter2",
      "#secret",
      "wx-login-code-999",
      "secret-encrypted-payload",
      "oUpF8uMuAJO_M2pxb1Q9zNjWeS6o",
      "o6_bmasdasdsad6_2sgVt7hMZOPfL",
      "tiihtNczf5v6AKRyjwEUhQ==",
    ]) {
      assert.ok(!reqBody.includes(secret), `request_body leaked ${secret}: ${reqBody}`);
      assert.ok(!resBody.includes(secret), `response_body leaked ${secret}: ${resBody}`);
    }
  } finally {
    Object.defineProperty(globalThis, "URL", {
      value: originalURL,
      configurable: true,
      writable: true,
    });
  }
});

void test("splits batches by UTF-8 byte budget, shards WeChat Storage, and recovers across restarts", async () => {
  const mock = createMockWx({
    maxStorageItemBytes: 1024 * 1024, // Simulate WeChat's 1 MiB per-key Storage limit.
  });

  // Simulate process suspension right after synchronous onAppHide checkpoint:
  // in-flight HTTP requests hang while the Mini Program is suspended.
  let suspended = true;
  const pendingResolvers: Array<() => void> = [];
  const firstHttp = () => {
    if (!suspended) return Promise.resolve({ status: 202, headers: {} });
    return new Promise<{ status: number; headers: Record<string, string> }>((resolve) => {
      pendingResolvers.push(() => resolve({ status: 202, headers: {} }));
    });
  };

  const first = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    httpRequest: firstHttp,
    configEndpoint: false,
    capturePages: false,
    captureVitals: false,
    errorDedupeWindowMs: 0,
    maxErrorsPerMinute: 100,
  });

  // 18 distinct errors each carrying a ~60 KB stack (~1.08 MB total).
  const bigStackBody = "a".repeat(60_000);
  for (let i = 0; i < 18; i++) {
    const err = new Error(`Huge error #${i}`);
    err.stack = `Error: Huge error #${i}\n    at fn${i} (https://usr/app-service.js:1:${i})\n${bigStackBody}`;
    first.captureException(err);
  }

  mock.emitHide();
  const shardKeys = Array.from(mock.storage.keys()).filter((k) =>
    /\.queue\.g\d+\.chunk\.\d+$/.test(k),
  );
  assert.ok(shardKeys.length >= 2, `expected sharded storage keys, got ${shardKeys.length}`);
  for (const key of shardKeys) {
    const value = mock.storage.get(key) ?? "";
    assert.ok(
      utf8ByteLength(value) <= 512 * 1024,
      `storage shard ${key} exceeded 512 KiB: ${utf8ByteLength(value)}`,
    );
  }
  assert.equal(first.diagnostics().storageFailures, 0);

  // Snapshot storage as it exists on disk when the process is killed after onAppHide.
  const persistedSnapshot = new Map(mock.storage);
  suspended = false;
  for (const release of pendingResolvers) release();
  await first.close();

  // Cold restart with the persisted sharded storage and working network.
  const secondMock = createMockWx({ maxStorageItemBytes: 1024 * 1024 });
  for (const [k, v] of persistedSnapshot) {
    secondMock.storage.set(k, v);
  }
  const deliveredPayloads: Array<{ bytes: number; envelope: EnvelopeV1 }> = [];
  const secondHttp = async (input: { url: string; method: "GET" | "POST"; body?: string }) => {
    const body = input.body ?? "";
    const bytes = utf8ByteLength(body);
    assert.ok(bytes <= 1024 * 1024, `envelope exceeded 1 MiB: ${bytes} bytes`);
    deliveredPayloads.push({ bytes, envelope: JSON.parse(body) as EnvelopeV1 });
    return { status: 202, headers: {} };
  };

  const second = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: secondMock.wx,
    httpRequest: secondHttp,
    configEndpoint: false,
    capturePages: false,
    captureVitals: false,
  });
  await second.flush();
  await second.close();

  assert.ok(
    deliveredPayloads.length >= 2,
    `expected >= 2 batches, got ${deliveredPayloads.length}`,
  );
  const deliveredMessages = deliveredPayloads
    .flatMap((p) => p.envelope.events)
    .filter((e) => e.type === "error")
    .map((e) => e.error.message);
  assert.equal(deliveredMessages.length, 18);
});

void test("persists 19 x ~107 KB in-budget events across 4 shards with zero silent loss", async () => {
  const mock = createMockWx({ maxStorageItemBytes: 1024 * 1024 });

  let suspended = true;
  const pendingResolvers: Array<() => void> = [];
  const firstHttp = () => {
    if (!suspended) return Promise.resolve({ status: 202, headers: {} });
    return new Promise<{ status: number; headers: Record<string, string> }>((resolve) => {
      pendingResolvers.push(() => resolve({ status: 202, headers: {} }));
    });
  };

  const first = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    httpRequest: firstHttp,
    configEndpoint: false,
    capturePages: false,
    captureVitals: false,
    errorDedupeWindowMs: 0,
    maxErrorsPerMinute: 100,
  });

  // 19 errors x ~107 KB UTF-8 (using 3-byte CJK chars within 65,536 char stack cap) -> ~2.03 MB < 2 MiB
  const pad = "汉".repeat(35_000); // 105,000 UTF-8 bytes
  for (let i = 0; i < 19; i++) {
    const err = new Error(`Shard boundary error #${i}`);
    err.stack = `Error: #${i}\n${pad}`;
    first.captureException(err);
  }

  mock.emitHide();
  const snapBeforeKill = first.diagnostics();
  assert.equal(snapBeforeKill.queuedEvents, 19);
  assert.equal(snapBeforeKill.droppedEvents, 0);
  assert.equal(snapBeforeKill.storageFailures, 0);

  const persistedSnapshot = new Map(mock.storage);
  const shardKeys = Array.from(persistedSnapshot.keys()).filter((k) =>
    /\.queue\.g\d+\.chunk\.\d+$/.test(k),
  );
  assert.equal(shardKeys.length, 4);
  for (const key of shardKeys) {
    assert.ok(utf8ByteLength(persistedSnapshot.get(key) ?? "") <= 512 * 1024);
  }

  suspended = false;
  for (const release of pendingResolvers) release();
  await first.close();

  const secondMock = createMockWx({ maxStorageItemBytes: 1024 * 1024 });
  for (const [k, v] of persistedSnapshot) secondMock.storage.set(k, v);
  const recovered: EnvelopeV1[] = [];
  const second = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: secondMock.wx,
    httpRequest: async (input) => {
      if (input.body) recovered.push(JSON.parse(input.body) as EnvelopeV1);
      return { status: 202, headers: {} };
    },
    configEndpoint: false,
    capturePages: false,
    captureVitals: false,
  });
  await second.flush();
  await second.close();

  const recoveredErrors = recovered.flatMap((env) => env.events).filter((e) => e.type === "error");
  assert.equal(recoveredErrors.length, 19, "expected all 19 in-budget events to recover");
});

void test("splits batches on HTTP 413 and drops only single oversized events", async () => {
  const mock = createMockWx();
  const delivered: EnvelopeV1[] = [];
  let saw413 = 0;

  const httpRequest = async (input: { url: string; method: "GET" | "POST"; body?: string }) => {
    const body = input.body ?? "";
    // Simulate a stricter 120 KiB edge proxy limit.
    if (utf8ByteLength(body) > 120 * 1024) {
      saw413 += 1;
      return { status: 413, headers: {} };
    }
    delivered.push(JSON.parse(body) as EnvelopeV1);
    return { status: 202, headers: {} };
  };

  const client = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    httpRequest,
    configEndpoint: false,
    capturePages: false,
    captureVitals: false,
    errorDedupeWindowMs: 0,
    maxErrorsPerMinute: 100,
  });

  // 4 medium errors (~45 KiB each -> combined > 120 KiB, individual <= 120 KiB)
  for (let i = 0; i < 4; i++) {
    const err = new Error(`Medium error #${i}`);
    err.stack = `Error: Medium #${i}\n${"m".repeat(45_000)}`;
    client.captureException(err);
  }
  // 1 single oversized error (~130 KiB UTF-8 using multibyte chars within 65,536 char stack cap)
  const oversized = new Error("Single oversized error");
  oversized.stack = "中".repeat(45_000); // 135,000 UTF-8 bytes > 120 KiB
  client.captureException(oversized);

  await client.flush();
  const snap = client.diagnostics();
  await client.close();

  assert.ok(saw413 > 0, "expected at least one 413 response");
  const messages = delivered
    .flatMap((env) => env.events)
    .filter((e) => e.type === "error")
    .map((e) => e.error.message);
  assert.equal(messages.length, 4);
  assert.ok(!messages.includes("Single oversized error"));
  assert.equal(snap.droppedEvents, 1);
  assert.equal(snap.sentEvents, 4);
});

void test("records storage failure diagnostics without losing in-memory queue", async () => {
  const mock = createMockWx({ failStorageWrite: true });
  const client = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    configEndpoint: false,
    capturePages: false,
    captureVitals: false,
  });

  client.captureEvent("kept_in_memory");
  mock.emitHide();

  assert.ok(client.diagnostics().storageFailures >= 1, "expected storageFailures diagnostic count");
  await client.flush();
  await client.close();

  const names = mock.sentEnvelopes
    .flatMap((env) => env.events)
    .filter((e) => e.type === "custom")
    .map((e) => e.name);
  assert.deepEqual(names, ["kept_in_memory"]);
});

void test("persists 429 Retry-After backoff across restarts and delivers once backoff expires", async () => {
  let statusToReturn = 429;
  const mock = createMockWx({
    readOnlyRequest: true,
    envVersion: "release",
  });

  const delivered: EnvelopeV1[] = [];
  const httpRequest = async (input: { url: string; method: "GET" | "POST"; body?: string }) => {
    if (statusToReturn === 429) {
      return { status: 429, headers: { "retry-after": "1" } };
    }
    if (input.body) delivered.push(JSON.parse(input.body) as EnvelopeV1);
    return { status: 202, headers: {} };
  };

  // First session receives 429 Retry-After: 1 and persists synchronously onAppHide.
  const first = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    httpRequest,
    configEndpoint: false,
    capturePages: false,
    captureVitals: false,
  });
  first.captureEvent("offline_checkout");
  await first.flush();
  mock.emitHide();
  assert.ok(
    Array.from(mock.storage.keys()).some((k) => k.endsWith(".queue")),
    "expected synchronous wx.setStorageSync checkpoint onAppHide",
  );
  await first.close();

  // Second session recovers persisted retryAt WITHOUT manually clearing it.
  statusToReturn = 202;
  const second = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    httpRequest,
    configEndpoint: false,
    capturePages: false,
    captureVitals: false,
  });

  // Immediately flushing while Retry-After is still active must respect backoff.
  await second.flush();
  assert.equal(delivered.length, 0, "expected persisted Retry-After backoff to block early flush");

  // Once the persisted 1s Retry-After window expires, flush delivers the offline event.
  await new Promise((r) => setTimeout(r, 1100));
  await second.flush();
  await second.close();

  const names = delivered
    .flatMap((e) => e.events)
    .filter((e) => e.type === "custom")
    .map((e) => e.name);
  assert.deepEqual(names, ["offline_checkout"]);
});

void test("deduplicates out-of-order cold start and TTID vitals per page instance", async () => {
  const g = globalThis as Record<string, unknown>;
  const prevPage = g.Page;
  const registeredPages: Array<Record<string, unknown>> = [];
  g.Page = (def: Record<string, unknown>) => {
    registeredPages.push(def);
    return def;
  };

  try {
    // Case 1: Page shows/readies before observer delivers appLaunch + route + firstRender,
    // followed by a second page that only triggers onReady without native observer entries.
    const mock1 = createMockWx();
    const client1 = new WeChatMiniProgramClient({
      dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
      wx: mock1.wx,
      configEndpoint: false,
    });

    (g.Page as (d: Record<string, unknown>) => void)({ onShow() {}, onReady() {} });
    const pageDef = registeredPages[0]!;
    const pageA = { route: "pages/home/index" };
    const pageB = { route: "pages/detail/index" };

    (pageDef.onShow as (this: { route: string }) => void).call(pageA);
    (pageDef.onReady as (this: { route: string }) => void).call(pageA);
    mock1.emitPerf([
      { entryType: "navigation", name: "appLaunch", duration: 610 },
      { entryType: "navigation", name: "route", duration: 120, path: "pages/home/index" },
      { entryType: "render", name: "firstRender", duration: 245, path: "pages/home/index" },
    ]);

    // Navigate to second page without any native performance observer entries.
    (pageDef.onShow as (this: { route: string }) => void).call(pageB);
    (pageDef.onReady as (this: { route: string }) => void).call(pageB);

    await client1.flush();
    await client1.close();

    const vitals1 = mock1.sentEnvelopes
      .flatMap((env) => env.events)
      .filter((e) => e.type === "mobile_vital");
    const coldStarts1 = vitals1.filter((e) => e.metric.name === "APP_START_COLD");
    const ttids1 = vitals1.filter((e) => e.metric.name === "TTID");

    assert.equal(coldStarts1.length, 1, "expected exactly 1 APP_START_COLD");
    assert.equal(coldStarts1[0]!.metric.value, 610);
    assert.equal(ttids1.length, 2, "expected 1 native TTID for pageA + 1 fallback TTID for pageB");
    assert.equal(ttids1[0]!.metric.value, 245);

    // Case 2: Observer delivers appLaunch + firstRender before Page onShow + onReady.
    const mock2 = createMockWx();
    const client2 = new WeChatMiniProgramClient({
      dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
      wx: mock2.wx,
      configEndpoint: false,
    });
    mock2.emitPerf([
      { entryType: "navigation", name: "appLaunch", duration: 520 },
      { entryType: "render", name: "firstRender", duration: 190, path: "pages/home/index" },
    ]);
    const pageA2 = { route: "pages/home/index" };
    (pageDef.onShow as (this: { route: string }) => void).call(pageA2);
    (pageDef.onReady as (this: { route: string }) => void).call(pageA2);

    await client2.flush();
    await client2.close();

    const vitals2 = mock2.sentEnvelopes
      .flatMap((env) => env.events)
      .filter((e) => e.type === "mobile_vital");
    assert.equal(vitals2.filter((e) => e.metric.name === "APP_START_COLD").length, 1);
    assert.equal(vitals2.filter((e) => e.metric.name === "TTID").length, 1);
    assert.equal(vitals2.find((e) => e.metric.name === "TTID")?.metric.value, 190);
    const ttidEnv2 = mock2.sentEnvelopes.find((env) =>
      env.events.some((e) => e.type === "mobile_vital" && e.metric.name === "TTID"),
    );
    assert.equal(ttidEnv2?.context.page.route, "/pages/home/index");

    // Case 3: Cross-page out-of-order callback:
    // A.onShow -> A.onReady -> B.onShow -> late firstRender(A, 217ms) -> B.onReady -> flush.
    const mock3 = createMockWx();
    const client3 = new WeChatMiniProgramClient({
      dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
      wx: mock3.wx,
      configEndpoint: false,
    });
    const instA = { route: "pages/a/index" };
    const instB = { route: "pages/b/index" };
    (pageDef.onShow as (this: { route: string }) => void).call(instA);
    (pageDef.onReady as (this: { route: string }) => void).call(instA);
    (pageDef.onShow as (this: { route: string }) => void).call(instB);
    mock3.emitPerf([
      { entryType: "render", name: "firstRender", duration: 217, path: "pages/a/index" },
    ]);
    (pageDef.onReady as (this: { route: string }) => void).call(instB);
    await client3.flush();
    await client3.close();

    const ttidsByRoute3 = new Map<string, number[]>();
    for (const env of mock3.sentEnvelopes) {
      const route = env.context.page.route ?? "<missing>";
      for (const ev of env.events) {
        if (ev.type === "mobile_vital" && ev.metric.name === "TTID") {
          const list = ttidsByRoute3.get(route) ?? [];
          list.push(ev.metric.value);
          ttidsByRoute3.set(route, list);
        }
      }
    }
    assert.equal(
      ttidsByRoute3.get("/pages/a/index")?.length,
      1,
      `expected 1 TTID attributed to /pages/a/index, got ${JSON.stringify(Object.fromEntries(ttidsByRoute3))}`,
    );
    assert.equal(
      ttidsByRoute3.get("/pages/b/index")?.length,
      1,
      `expected 1 TTID attributed to /pages/b/index, got ${JSON.stringify(Object.fromEntries(ttidsByRoute3))}`,
    );

    // Case 4: A navigates to B before A.onReady, then late firstRender(A, 217ms) arrives:
    // late native TTID must attribute back to /pages/a/index, not /pages/b/index.
    const mock4 = createMockWx();
    const client4 = new WeChatMiniProgramClient({
      dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
      wx: mock4.wx,
      configEndpoint: false,
    });
    const instA4 = { route: "pages/a/index" };
    const instB4 = { route: "pages/b/index" };
    (pageDef.onShow as (this: { route: string }) => void).call(instA4);
    (pageDef.onShow as (this: { route: string }) => void).call(instB4);
    mock4.emitPerf([
      { entryType: "render", name: "firstRender", duration: 217, path: "pages/a/index" },
    ]);
    (pageDef.onReady as (this: { route: string }) => void).call(instB4);
    await client4.flush();
    await client4.close();

    const ttidsByRoute4 = new Map<string, number[]>();
    for (const env of mock4.sentEnvelopes) {
      const route = env.context.page.route ?? "<missing>";
      for (const ev of env.events) {
        if (ev.type === "mobile_vital" && ev.metric.name === "TTID") {
          const list = ttidsByRoute4.get(route) ?? [];
          list.push(ev.metric.value);
          ttidsByRoute4.set(route, list);
        }
      }
    }
    assert.deepEqual(ttidsByRoute4.get("/pages/a/index"), [217]);
    assert.equal(ttidsByRoute4.get("/pages/b/index")?.length, 1);

    // Case 5: Interleaved early firstRender(B) followed by flush() before B.onShow:
    // ordinary flush() must not attribute B's early firstRender to A.
    const mock5 = createMockWx();
    const client5 = new WeChatMiniProgramClient({
      dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
      wx: mock5.wx,
      configEndpoint: false,
    });
    const instA5 = { route: "pages/a/index" };
    const instB5 = { route: "pages/b/index" };
    (pageDef.onShow as (this: { route: string }) => void).call(instA5);
    (pageDef.onReady as (this: { route: string }) => void).call(instA5);
    mock5.emitPerf([
      { entryType: "render", name: "firstRender", duration: 123, path: "pages/a/index" },
      { entryType: "render", name: "firstRender", duration: 219, path: "pages/b/index" },
    ]);
    await client5.flush();
    (pageDef.onShow as (this: { route: string }) => void).call(instB5);
    (pageDef.onReady as (this: { route: string }) => void).call(instB5);
    await client5.flush();
    await client5.close();

    const ttidsByRoute5 = new Map<string, number[]>();
    for (const env of mock5.sentEnvelopes) {
      const route = env.context.page.route ?? "<missing>";
      for (const ev of env.events) {
        if (ev.type === "mobile_vital" && ev.metric.name === "TTID") {
          const list = ttidsByRoute5.get(route) ?? [];
          list.push(ev.metric.value);
          ttidsByRoute5.set(route, list);
        }
      }
    }
    assert.deepEqual(ttidsByRoute5.get("/pages/a/index"), [123]);
    assert.deepEqual(ttidsByRoute5.get("/pages/b/index"), [219]);

    // Case 6: A1 -> B -> new instance A2 where A2's firstRender(334) arrives before A2.onShow:
    // A2 must receive native 334ms (not dropped as a late A1 callback).
    for (const nativeFirstPage of [true, false]) {
      const mock6 = createMockWx();
      const client6 = new WeChatMiniProgramClient({
        dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
        wx: mock6.wx,
        configEndpoint: false,
      });
      const instA6First = { route: "pages/a/index" };
      const instB6 = { route: "pages/b/index" };
      const instA6Second = { route: "pages/a/index" };
      (pageDef.onShow as (this: { route: string }) => void).call(instA6First);
      (pageDef.onReady as (this: { route: string }) => void).call(instA6First);
      if (nativeFirstPage)
        mock6.emitPerf([
          { entryType: "render", name: "firstRender", duration: 123, path: "pages/a/index" },
        ]);
      (pageDef.onShow as (this: { route: string }) => void).call(instB6);
      (pageDef.onReady as (this: { route: string }) => void).call(instB6);
      mock6.emitPerf([
        { entryType: "render", name: "firstRender", duration: 200, path: "pages/b/index" },
      ]);
      mock6.emitPerf([
        { entryType: "render", name: "firstRender", duration: 334, path: "pages/a/index" },
      ]);
      (pageDef.onShow as (this: { route: string }) => void).call(instA6Second);
      (pageDef.onReady as (this: { route: string }) => void).call(instA6Second);
      await client6.flush();
      await client6.close();

      const ttidsByRoute6 = new Map<string, number[]>();
      for (const env of mock6.sentEnvelopes) {
        const route = env.context.page.route ?? "<missing>";
        for (const ev of env.events) {
          if (ev.type === "mobile_vital" && ev.metric.name === "TTID") {
            const list = ttidsByRoute6.get(route) ?? [];
            list.push(ev.metric.value);
            ttidsByRoute6.set(route, list);
          }
        }
      }
      const visits = ttidsByRoute6.get("/pages/a/index");
      assert.equal(visits?.length, 2);
      if (nativeFirstPage) assert.equal(visits?.[0], 123);
      assert.equal(visits?.[1], 334);
      assert.deepEqual(ttidsByRoute6.get("/pages/b/index"), [200]);
    }
  } finally {
    g.Page = prevPage;
  }
});

const makeItem = (id: number, padLen: number) => ({
  event: {
    event_id: `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
    type: "custom" as const,
    timestamp: "2026-12-31T00:00:00.000Z",
    name: `ev_${id}`,
    attributes: { pad: "x".repeat(padLen) },
  },
  context: {
    environment: "production",
    session_id: "00000000-0000-4000-8000-000000000001",
    page_id: "00000000-0000-4000-8000-000000000002",
    anonymous_user_id: "anon-1",
    page: { url: "app://wxtest/pages/index", route: "/pages/index" },
  },
});

void test("revocation during startup removes the previous offline generation", async () => {
  const mock = createMockWx();
  const options = {
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    configEndpoint: false as const,
    httpRequest: async () => ({ status: 503 }),
  };
  const first = new WeChatMiniProgramClient(options);
  first.captureException(new Error("prior-user-test"));
  await first.close();
  assert.ok([...mock.storage.keys()].some((key) => key.includes(".chunk.")));
  const second = new WeChatMiniProgramClient(options);
  await second.revokeConsent();
  assert.equal(mock.storage.size, 0);
  assert.equal(second.diagnostics().queuedEvents, 0);
});

void test("revocation drains asynchronous metadata commits before clearing all generations", async () => {
  const db = new Map<string, string>();
  let resume!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const storage: QueueStorage = {
    getItem: (key) => db.get(key) ?? null,
    setItem: async (key, value) => {
      if (key.endsWith(".queue")) {
        entered();
        await gate;
      }
      db.set(key, value);
    },
    removeItem: (key) => {
      db.delete(key);
    },
  };
  const transport = new Transport({
    endpoint: "x",
    key: "k",
    storage,
    httpRequest: async () => ({ status: 202 }),
  });
  transport.enqueue(makeItem(1, 10));
  const pending = transport.checkpoint();
  await started;
  const revoked = transport.revokeConsent();
  await new Promise((resolve) => setTimeout(resolve, 0));
  resume();
  await Promise.all([pending, revoked]);
  assert.equal(db.size, 0);
  assert.equal(transport.queuedEvents, 0);
});

void test("suspend cannot race an asynchronous metadata commit", async () => {
  const db = new Map<string, string>();
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const write = (key: string, value: string) => {
    db.set(key, value);
  };
  const storage: QueueStorage = {
    getItem: (key) => db.get(key) ?? null,
    setItem: async (key, value) => {
      if (key.endsWith(".queue")) await gate;
      write(key, value);
    },
    setItemSync: write,
    removeItemSync: (key) => {
      db.delete(key);
    },
    removeItem: (key) => {
      db.delete(key);
    },
  };
  const options = { endpoint: "x", key: "k", storage, httpRequest: async () => ({ status: 202 }) };
  const transport = new Transport(options);
  transport.enqueue(makeItem(1, 10));
  const pending = transport.checkpoint();
  await new Promise((resolve) => setTimeout(resolve, 0));
  transport.enqueue(makeItem(2, 10));
  transport.checkpointSync();
  resume();
  await pending;
  const restored = new Transport(options);
  await restored.checkpoint();
  assert.equal(restored.queuedEvents, 2);
});

void test("preserves previous committed snapshot when mid-shard write, meta write, or interleaved sync/async write fails", async () => {
  // 1) Sync checkpointSync: commit 5 events across 2 shards, then fail chunk.1 on 6th event ->
  // previous 5-event snapshot must remain completely intact and recoverable.
  const syncStore = new Map<string, string>();
  let failSecondShard = false;
  let failMetaWrite = false;
  const syncStorage: QueueStorage = {
    getItem: (k) => syncStore.get(k) ?? null,
    getItemSync: (k) => syncStore.get(k) ?? null,
    setItem: (k, v) => {
      if (failSecondShard && k.endsWith(".chunk.1")) throw new Error("quota fail shard 1");
      if (failMetaWrite && k.endsWith(".queue")) throw new Error("quota fail meta");
      syncStore.set(k, v);
    },
    setItemSync: (k, v) => {
      if (failSecondShard && k.endsWith(".chunk.1")) throw new Error("quota fail shard 1");
      if (failMetaWrite && k.endsWith(".queue")) throw new Error("quota fail meta");
      syncStore.set(k, v);
    },
    removeItem: (k) => {
      syncStore.delete(k);
    },
    removeItemSync: (k) => {
      syncStore.delete(k);
    },
  };

  const tSync = new Transport({
    endpoint: "https://rum.example.com/ingest/v1/envelope",
    key: "k1",
    storage: syncStorage,
    maxStorageShardBytes: 2_000,
    maxStorageShards: 4,
    httpRequest: async () => ({ status: 202, headers: {} }),
  });
  for (let i = 1; i <= 5; i++) tSync.enqueue(makeItem(i, 400));
  tSync.checkpointSync();
  assert.equal(tSync.storageFailures, 0);

  // Add 6th event and inject shard-1 failure.
  failSecondShard = true;
  tSync.enqueue(makeItem(6, 400));
  tSync.checkpointSync();
  assert.equal(tSync.storageFailures, 1);

  // Also inject meta write failure.
  failSecondShard = false;
  failMetaWrite = true;
  tSync.checkpointSync();
  assert.equal(tSync.storageFailures, 2);

  // Restore into a fresh Transport and verify all 5 previously committed events survive.
  failMetaWrite = false;
  const deliveredSync: EnvelopeV1[] = [];
  const tSyncRecovered = new Transport({
    endpoint: "https://rum.example.com/ingest/v1/envelope",
    key: "k1",
    storage: syncStorage,
    maxStorageShardBytes: 2_000,
    maxStorageShards: 4,
    httpRequest: async (input) => {
      if (input.body) deliveredSync.push(JSON.parse(input.body) as EnvelopeV1);
      return { status: 202, headers: {} };
    },
  });
  await tSyncRecovered.flush();
  await tSyncRecovered.close();
  assert.equal(
    deliveredSync.flatMap((e) => e.events).length,
    5,
    "previous committed 5-event snapshot must survive mid-shard and meta failures",
  );

  // 2) Async checkpoint() mid-shard failure + interleaved sync/async generation fence.
  const asyncStore = new Map<string, string>();
  let failAsyncShard1 = false;
  const holdResolvers: Array<() => void> = [];
  let holdNextAsyncChunk0 = false;
  const asyncStorage: QueueStorage = {
    getItem: async (k) => asyncStore.get(k) ?? null,
    getItemSync: (k) => asyncStore.get(k) ?? null,
    setItem: async (k, v) => {
      if (holdNextAsyncChunk0 && k.endsWith(".chunk.0")) {
        holdNextAsyncChunk0 = false;
        await new Promise<void>((resolve) => {
          holdResolvers.push(resolve);
        });
      }
      if (failAsyncShard1 && k.endsWith(".chunk.1")) {
        throw new Error("async quota fail shard 1");
      }
      asyncStore.set(k, v);
    },
    setItemSync: (k, v) => {
      asyncStore.set(k, v);
    },
    removeItem: async (k) => {
      asyncStore.delete(k);
    },
    removeItemSync: (k) => {
      asyncStore.delete(k);
    },
  };

  const tAsync = new Transport({
    endpoint: "https://rum.example.com/ingest/v1/envelope",
    key: "k2",
    storage: asyncStorage,
    maxStorageShardBytes: 2_000,
    maxStorageShards: 4,
    httpRequest: async () => ({ status: 202, headers: {} }),
  });
  for (let i = 1; i <= 5; i++) tAsync.enqueue(makeItem(i, 400));
  await tAsync.checkpoint();
  assert.equal(tAsync.storageFailures, 0);

  // Async mid-shard failure on 6th event must preserve 5-event snapshot.
  failAsyncShard1 = true;
  tAsync.enqueue(makeItem(6, 400));
  await tAsync.checkpoint();
  assert.equal(tAsync.storageFailures, 1);

  const recoveredAfterAsyncFail: EnvelopeV1[] = [];
  const tCheckAsync = new Transport({
    endpoint: "https://rum.example.com/ingest/v1/envelope",
    key: "k2",
    storage: {
      getItem: (k) => asyncStore.get(k) ?? null,
      setItem: () => {},
      removeItem: () => {},
    },
    maxStorageShardBytes: 2_000,
    maxStorageShards: 4,
    httpRequest: async (input) => {
      if (input.body) recoveredAfterAsyncFail.push(JSON.parse(input.body) as EnvelopeV1);
      return { status: 202, headers: {} };
    },
  });
  await tCheckAsync.flush();
  await tCheckAsync.close();
  assert.equal(recoveredAfterAsyncFail.flatMap((e) => e.events).length, 5);

  // Interleaved sync/async: pause async write (6 items), commit newer sync write (7 items),
  // then release the stale async write -> newer 7-item snapshot must win.
  failAsyncShard1 = false;
  holdNextAsyncChunk0 = true;
  const staleAsyncCheckpoint = tAsync.checkpoint();
  await new Promise((r) => setTimeout(r, 10));
  tAsync.enqueue(makeItem(7, 400));
  tAsync.checkpointSync();
  for (const release of holdResolvers) release();
  await staleAsyncCheckpoint;

  const recoveredInterleaved: EnvelopeV1[] = [];
  const tCheckInterleaved = new Transport({
    endpoint: "https://rum.example.com/ingest/v1/envelope",
    key: "k2",
    storage: {
      getItem: (k) => asyncStore.get(k) ?? null,
      setItem: () => {},
      removeItem: () => {},
    },
    maxStorageShardBytes: 2_000,
    maxStorageShards: 4,
    httpRequest: async (input) => {
      if (input.body) recoveredInterleaved.push(JSON.parse(input.body) as EnvelopeV1);
      return { status: 202, headers: {} };
    },
  });
  await tCheckInterleaved.flush();
  await tCheckInterleaved.close();
  assert.equal(
    recoveredInterleaved.flatMap((e) => e.events).length,
    7,
    "stale async write must not overwrite newer committed checkpointSync snapshot",
  );
});

void test("keeps automatic page monitoring on pre-registered pages after re-init and revokeConsent", async () => {
  const g = globalThis as Record<string, unknown>;
  const prevPage = g.Page;
  const registeredPages: Array<Record<string, unknown>> = [];
  g.Page = (def: Record<string, unknown>) => {
    registeredPages.push(def);
    return def;
  };

  try {
    const mock1 = createMockWx();
    init({
      dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
      wx: mock1.wx,
      configEndpoint: false,
    });

    let userOnShowCalls = 0;
    (g.Page as (d: Record<string, unknown>) => void)({
      onShow() {
        userOnShowCalls += 1;
      },
      onReady() {},
    });
    const pageDef = registeredPages[0]!;
    const pageInstance = { route: "pages/profile/index" };

    // Close and re-init without re-registering Page().
    await close();

    const mock2 = createMockWx();
    const client2 = init({
      dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
      wx: mock2.wx,
      configEndpoint: false,
    });
    (pageDef.onShow as (this: { route: string }) => void).call(pageInstance);
    (pageDef.onReady as (this: { route: string }) => void).call(pageInstance);
    await client2.flush();

    assert.equal(userOnShowCalls, 1);
    assert.equal(diagnostics()?.route, "/pages/profile/index");
    const pageViews2 = mock2.sentEnvelopes
      .flatMap((env) => env.events)
      .filter((e) => e.type === "page_view");
    assert.equal(pageViews2.length, 1);

    // Revoke consent: page lifecycle still runs for the app, but zero events are recorded.
    await revokeConsent();
    (pageDef.onShow as (this: { route: string }) => void).call(pageInstance);
    assert.equal(userOnShowCalls, 2);
    assert.equal(diagnostics(), null);

    // Re-init after consent is re-granted: pre-registered page resumes reporting once per show.
    const mock3 = createMockWx();
    const client3 = init({
      dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
      wx: mock3.wx,
      configEndpoint: false,
    });
    (pageDef.onShow as (this: { route: string }) => void).call({ route: "pages/settings/index" });
    await client3.flush();

    assert.equal(userOnShowCalls, 3);
    assert.equal(diagnostics()?.route, "/pages/settings/index");
    const pageViews3 = mock3.sentEnvelopes
      .flatMap((env) => env.events)
      .filter((e) => e.type === "page_view");
    assert.equal(pageViews3.length, 1);
  } finally {
    await close();
    g.Page = prevPage;
  }
});

void test("stops delivery on 403 and wipes storage on revokeConsent", async () => {
  const mock = createMockWx();
  const client = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    httpRequest: async () => ({ status: 403, headers: {} }),
    configEndpoint: false,
    capturePages: false,
  });
  client.captureEvent("blocked_event");
  await client.flush();
  assert.equal(client.diagnostics().stopped, true);

  await client.revokeConsent();
  assert.equal(mock.storage.size, 0);
});
