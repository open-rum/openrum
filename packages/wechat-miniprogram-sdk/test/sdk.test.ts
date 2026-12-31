import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import type { EnvelopeV1 } from "@openrum/protocol";
import { WeChatMiniProgramClient, close, diagnostics, init } from "../src/index.ts";
import type { WxLike, WxPerformanceEntry, WxRequestOption } from "../src/types.ts";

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
  onRequest?: (opts: WxRequestOption) => unknown;
}) {
  const storage = new Map<string, string>();
  const errorListeners: Array<(err: unknown) => void> = [];
  const rejectionListeners: Array<(res: { reason?: unknown }) => void> = [];
  const notFoundListeners: Array<(res: { path?: string; isEntryPage?: boolean }) => void> = [];
  const hideListeners: Array<() => void> = [];
  const showListeners: Array<() => void> = [];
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
      storage.set(key, typeof value === "string" ? value : JSON.stringify(value));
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
    emitPageNotFound: (path: string) =>
      notFoundListeners.forEach((fn) => fn({ path, isEntryPage: true })),
    emitHide: () => hideListeners.forEach((fn) => fn()),
    emitShow: () => showListeners.forEach((fn) => fn()),
    emitPerf: (entries: WxPerformanceEntry[]) => perfCallback?.({ getEntries: () => entries }),
  };
}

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
    attributes: { currency: "CNY", token: "secret-should-filter" },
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
    (pageDef.onShow as (this: { route: string }) => void).call({ route: "pages/product/detail" });
    (pageDef.onReady as (this: { route: string }) => void).call({ route: "pages/product/detail" });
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

void test("gracefully degrades when wx.request is read-only and persists queue synchronously onAppHide", async () => {
  let failDelivery = true;
  const mock = createMockWx({
    readOnlyRequest: true,
    envVersion: "release",
  });

  const delivered: EnvelopeV1[] = [];
  const httpRequest = async (input: { url: string; method: "GET" | "POST"; body?: string }) => {
    if (failDelivery) {
      return { status: 503, headers: { "retry-after": "60" } };
    }
    if (input.body) delivered.push(JSON.parse(input.body) as EnvelopeV1);
    return { status: 202, headers: {} };
  };

  // First session: fails delivery, persists synchronously onAppHide.
  const first = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    httpRequest,
    configEndpoint: false,
    capturePages: false,
  });
  first.captureEvent("offline_checkout");
  mock.emitHide();
  assert.ok(
    Array.from(mock.storage.keys()).some((k) => k.endsWith(".queue")),
    "expected synchronous wx.setStorageSync checkpoint onAppHide",
  );
  await first.close();

  // Second session: recovers from wx storage after network returns.
  failDelivery = false;
  // Clear retryAt in persisted snapshot to allow immediate flush on cold restart.
  for (const [k, v] of mock.storage.entries()) {
    if (k.endsWith(".queue")) {
      const parsed = JSON.parse(v) as { items: unknown[]; retryAt: number };
      parsed.retryAt = 0;
      mock.storage.set(k, JSON.stringify(parsed));
    }
  }
  const second = new WeChatMiniProgramClient({
    dsn: "https://orr_pk_wxmp@rum.example.com/ingest/v1/envelope",
    wx: mock.wx,
    httpRequest,
    configEndpoint: false,
    capturePages: false,
  });
  await second.flush();
  await second.close();

  const names = delivered
    .flatMap((e) => e.events)
    .filter((e) => e.type === "custom")
    .map((e) => e.name);
  assert.deepEqual(names, ["offline_checkout"]);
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
