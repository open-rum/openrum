import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ResourceEvent } from "@openrum/protocol";
import { OpenRUMClient, type CapturedEvent, type ClientOptions } from "../src/client.ts";
import { errorIntegration, type ErrorRuntime } from "../src/integrations/errors.ts";
import {
  classifyResource,
  describeTiming,
  foldBuildHash,
  maxLoadedResources,
  resourceIntegration,
  type ResourceRuntime,
  type ResourceTiming,
} from "../src/integrations/resources.ts";

const endpoint = "https://rum.example.test/ingest/v1/envelope";

class FakeObserver {
  static instances: FakeObserver[] = [];
  static supportedEntryTypes = ["resource"];
  observed?: { type: string; buffered?: boolean };
  disconnected = false;
  readonly callback: (list: { getEntries(): ResourceTiming[] }) => void;
  constructor(callback: (list: { getEntries(): ResourceTiming[] }) => void) {
    this.callback = callback;
    FakeObserver.instances.push(this);
  }
  observe(options: { type: string; buffered?: boolean }) {
    this.observed = options;
  }
  disconnect() {
    this.disconnected = true;
  }
  deliver(entries: ResourceTiming[]) {
    this.callback({ getEntries: () => entries });
  }
}

class FakeWindow implements ErrorRuntime {
  readonly listeners = new Map<string, Set<EventListener>>();
  addEventListener(type: string, listener: EventListener): void {
    const set = this.listeners.get(type) ?? new Set<EventListener>();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }
  failLoad(target: object): void {
    const event = Object.assign(new Event("error"), {});
    Object.defineProperty(event, "target", { value: target });
    for (const listener of this.listeners.get("error") ?? []) listener(event);
  }
}

function setup(options: Partial<ClientOptions> = {}, runtime?: ResourceRuntime) {
  FakeObserver.instances = [];
  const captured: CapturedEvent[] = [];
  const window = new FakeWindow();
  let id = 1;
  const client = new OpenRUMClient(
    {
      dsn: "https://orr_pk_test@rum.example.test/ingest",
      integrations: [
        errorIntegration(window),
        resourceIntegration(
          [endpoint],
          runtime ?? {
            PerformanceObserver: FakeObserver,
            location: { href: "https://shop.example.test/" },
          },
        ),
      ],
      ...options,
    },
    {
      sink: { add: (value) => captured.push(value) },
      randomUUID: () => `00000000-0000-4000-8000-${String(id++).padStart(12, "0")}`,
      pageReader: () => ({ url: "https://shop.example.test/" }),
    },
  );
  const resources = () =>
    captured
      .map((value) => value.event)
      .filter((event): event is ResourceEvent => event.type === "resource");
  return { client, window, captured, resources };
}

const entry = (name: string, extra: Partial<ResourceTiming> = {}): ResourceTiming => ({
  name,
  initiatorType: "script",
  duration: 12.34,
  transferSize: 1200,
  encodedBodySize: 900,
  decodedBodySize: 2400,
  ...extra,
});

void test("folds build hashes exactly like ingest", () => {
  const cases = JSON.parse(
    readFileSync(new URL("../../protocol/fixtures/build-hash-cases.json", import.meta.url), "utf8"),
  ) as Array<{ name: string; folded: string }>;
  for (const { name, folded } of cases) assert.equal(foldBuildHash(name), folded, name);
});

void test("classifies by extension first, then by initiator", () => {
  assert.equal(classifyResource("link", "/a/app.mjs"), "script");
  assert.equal(classifyResource("other", "/a/site.css"), "stylesheet");
  assert.equal(classifyResource("css", "/fonts/inter.woff2"), "font");
  assert.equal(classifyResource("css", "/bg/hero.WEBP"), "image");
  assert.equal(classifyResource("script", "/loader"), "script");
  assert.equal(classifyResource("link", "/css2"), "stylesheet");
  assert.equal(classifyResource("img", "/avatar"), "image");
  assert.equal(classifyResource("iframe", "/embed"), "other");
  assert.equal(classifyResource("other", "/manifest.json"), "other");
});

void test("describes a timing entry without query, credentials or non-network URLs", () => {
  const resource = describeTiming(
    entry("https://user:pw@cdn.example.test:8443/assets/app.a1b2c3d4.js?token=secret#x", {
      responseStatus: 200,
    }),
  );
  assert.deepEqual(resource, {
    resource_type: "script",
    url: "https://cdn.example.test:8443/assets/app.:hash.js",
    host: "cdn.example.test:8443",
    duration_ms: 12.3,
    transfer_size: 1200,
    encoded_body_size: 900,
    cache_hit: false,
    status: 200,
    success: true,
  });
  for (const url of [
    "data:image/png;base64,AAAA",
    "blob:https://shop.example.test/1",
    "chrome-extension://abc/x.js",
  ]) {
    assert.equal(describeTiming(entry(url)), undefined, url);
  }
  assert.equal(
    describeTiming(entry("https://a.test/x.png", { responseStatus: 404 }))?.success,
    false,
  );
});

void test("a cache hit needs a body; an opaque cross-origin entry is not one", () => {
  const hit = describeTiming(
    entry("https://a.test/x.css", { transferSize: 0, encodedBodySize: 0 }),
  );
  assert.equal(hit?.cache_hit, true);
  const opaque = describeTiming(
    entry("https://cdn.test/x.css", { transferSize: 0, encodedBodySize: 0, decodedBodySize: 0 }),
  );
  assert.equal(opaque?.cache_hit, false);
});

void test("observes nothing until the ingest accepts resource events, then reads the buffer", async () => {
  const { client, window, resources } = setup({ resourceSampleRate: 1 });
  window.failLoad({ tagName: "IMG", src: "https://img.example.test/a.png?sig=1" });
  assert.equal(FakeObserver.instances.length, 0);
  assert.equal(resources().length, 0);

  client.updateErrorLimits({}, ["repeat_count", "resource"]);
  const observer = FakeObserver.instances[0];
  assert.deepEqual(observer?.observed, { type: "resource", buffered: true });
  // The failure seen before the configuration is sent now, at sample rate 1.
  assert.equal(resources().length, 1);
  assert.equal(resources()[0]?.resource.success, false);
  assert.equal(resources()[0]?.sample_rate, 1);

  observer?.deliver([
    // The failed image's own timing entry: already reported by its error event.
    entry("https://img.example.test/a.png", { initiatorType: "img", transferSize: 0 }),
    entry("https://api.example.test/orders", { initiatorType: "fetch" }),
    entry("https://api.example.test/poll", { initiatorType: "xmlhttprequest" }),
    entry("https://api.example.test/ping", { initiatorType: "beacon" }),
    entry(endpoint, { initiatorType: "other" }),
    entry("https://shop.example.test/app.js"),
  ]);
  assert.deepEqual(
    resources().map((event) => event.resource.url),
    ["https://img.example.test/a.png", "https://shop.example.test/app.js"],
  );
  await client.close();
  assert.equal(observer?.disconnected, true);
});

void test("an older ingest never receives resource events", async () => {
  const { client, window, resources } = setup({ resourceSampleRate: 1 });
  client.updateErrorLimits({}, ["repeat_count", "session_sampled"]);
  window.failLoad({ tagName: "SCRIPT", src: "https://shop.example.test/a.js" });
  client.capture({
    type: "resource",
    resource: {
      resource_type: "image",
      url: "https://a.test/x.png",
      host: "a.test",
      duration_ms: 1,
      cache_hit: false,
      success: true,
    },
  });
  assert.equal(FakeObserver.instances.length, 0);
  assert.equal(resources().length, 0);
  await client.close();
});

void test("failures are kept at a zero sample rate; successful loads are not", async () => {
  const { client, window, resources } = setup({ resourceSampleRate: 0 });
  client.updateErrorLimits({}, ["resource"]);
  FakeObserver.instances[0]?.deliver([
    entry("https://shop.example.test/ok.js"),
    entry("https://shop.example.test/missing.css", { initiatorType: "link", responseStatus: 404 }),
  ]);
  // Its error event follows the timing entry and is not counted twice.
  window.failLoad({
    tagName: "LINK",
    rel: "stylesheet",
    href: "https://shop.example.test/missing.css",
  });
  assert.deepEqual(
    resources().map((event) => [
      event.resource.resource_type,
      event.resource.success,
      event.sample_rate,
    ]),
    [["stylesheet", false, 1]],
  );
  await client.close();
});

void test("caps successful loads per document and is off with captureResources: false", async () => {
  const { client, resources } = setup({ resourceSampleRate: 1 });
  client.updateErrorLimits({}, ["resource"]);
  FakeObserver.instances[0]?.deliver(
    Array.from({ length: maxLoadedResources + 40 }, (_, index) =>
      entry(`https://img.example.test/${index}.png`, { initiatorType: "img" }),
    ),
  );
  assert.equal(resources().length, maxLoadedResources);
  await client.close();

  const disabled = setup({ captureResources: false, resourceSampleRate: 1 });
  disabled.client.updateErrorLimits({}, ["resource"]);
  disabled.window.failLoad({ tagName: "IMG", src: "https://img.example.test/a.png" });
  assert.equal(FakeObserver.instances.length, 0);
  assert.equal(disabled.resources().length, 0);
  await disabled.client.close();
});

void test("browsers without resource timing still report failures and never throw", async () => {
  const { client, window, resources } = setup(
    { resourceSampleRate: 1 },
    { location: { href: "https://shop.example.test/" } },
  );
  assert.doesNotThrow(() => client.updateErrorLimits({}, ["resource"]));
  window.failLoad({ tagName: "IMG", src: "/img/a.png" });
  assert.equal(resources()[0]?.resource.url, "https://shop.example.test/img/a.png");

  const throwing = setup(
    { resourceSampleRate: 1 },
    {
      PerformanceObserver: class {
        static supportedEntryTypes = ["resource"];
        constructor() {
          throw new Error("unsupported");
        }
      } as unknown as ResourceRuntime["PerformanceObserver"],
    },
  );
  assert.doesNotThrow(() => throwing.client.updateErrorLimits({}, ["resource"]));
  await client.close();
  await throwing.client.close();
});

void test("pairs each failure's error event with its timing entry, per load", async () => {
  const { client, window, resources } = setup({ resourceSampleRate: 0 });
  client.updateErrorLimits({}, ["resource"]);
  const image = { tagName: "IMG", src: "https://img.example.test/a.png" };
  // Two failed loads of one URL: both error events first, then both timing entries.
  window.failLoad(image);
  window.failLoad(image);
  FakeObserver.instances[0]?.deliver([
    entry("https://img.example.test/a.png", { initiatorType: "img", responseStatus: 0 }),
    entry("https://img.example.test/a.png", { initiatorType: "img", responseStatus: 0 }),
  ]);
  assert.deepEqual(
    resources().map((event) => event.resource.success),
    [false, false],
  );
  // A 404 entry first, then its error event: still one failure.
  FakeObserver.instances[0]?.deliver([
    entry("https://img.example.test/b.png", { initiatorType: "img", responseStatus: 404 }),
  ]);
  window.failLoad({ tagName: "IMG", src: "https://img.example.test/b.png" });
  assert.equal(resources().length, 3);
  await client.close();
});

void test("stamps a load with when it finished and keeps failures at the error rate", async () => {
  const { client, window, resources } = setup(
    { resourceSampleRate: 1, errorSampleRate: 1 },
    {
      PerformanceObserver: FakeObserver,
      location: { href: "https://shop.example.test/" },
      performance: { timeOrigin: Date.parse("2026-12-10T08:00:00.000Z") },
    },
  );
  client.updateErrorLimits({}, ["resource"]);
  FakeObserver.instances[0]?.deliver([
    entry("https://shop.example.test/app.js", { startTime: 1000, duration: 250 }),
  ]);
  assert.equal(resources()[0]?.timestamp, "2026-12-10T08:00:01.250Z");
  client.updateSampling({ errorSampleRate: 0 });
  window.failLoad({ tagName: "SCRIPT", src: "https://shop.example.test/missing.js" });
  assert.equal(resources().length, 1);
  await client.close();
});

void test("sends no sizes for an opaque entry and prefers an image's currentSrc", async () => {
  const opaque = describeTiming(
    entry("https://cdn.test/x.css", { transferSize: 0, encodedBodySize: 0, decodedBodySize: 0 }),
  );
  assert.equal(opaque?.transfer_size, undefined);
  assert.equal(opaque?.encoded_body_size, undefined);
  const { client, window, resources } = setup({ resourceSampleRate: 1 });
  client.updateErrorLimits({}, ["resource"]);
  window.failLoad({
    tagName: "IMG",
    src: "https://img.example.test/small.png",
    currentSrc: "https://img.example.test/large.png",
  });
  assert.equal(resources()[0]?.resource.url, "https://img.example.test/large.png");
  await client.close();
});

void test("pairs an opaque WebKit timing before its error and flushes genuine opaque loads on close", async () => {
  const { client, window, resources } = setup({ resourceSampleRate: 1 });
  client.updateErrorLimits({}, ["resource"]);
  const opaque = (name: string) =>
    entry(name, {
      initiatorType: "img",
      responseStatus: 0,
      transferSize: 0,
      encodedBodySize: 0,
      decodedBodySize: 0,
    });
  const missing = "https://img.example.test/missing.png";
  const loaded = "https://img.example.test/ok.png";
  FakeObserver.instances[0]?.deliver([opaque(missing), opaque(loaded)]);
  window.failLoad({ tagName: "IMG", src: missing });
  await client.close();
  assert.deepEqual(
    resources().map(({ resource }) => [resource.url, resource.success]),
    [
      [missing, false],
      [loaded, true],
    ],
  );
});
