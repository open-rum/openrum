import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import type { EnvelopeV1, EventContext } from "@openrum/protocol";
import { init, close, revokeConsent, type ReactNativeClientOptions } from "../src/index.ts";
import type { NativeMonitor } from "../src/native.ts";

const ajv = new Ajv({ strict: true, allErrors: true });
addFormats(ajv);
const valid = ajv.compile(
  JSON.parse(
    await readFile(new URL("../../protocol/schema/envelope-v1.json", import.meta.url), "utf8"),
  ),
);

class Disk implements NativeMonitor {
  owner = "";
  scope = "";
  state!: { context: EventContext; breadcrumbs: unknown[]; sampled: boolean };
  records = new Map<string, object[]>();
  start(owner: string, scope: string, json: string) {
    this.scope = scope;
    this.owner = owner;
    this.update(owner, json);
  }
  update(owner: string, json: string) {
    if (owner === this.owner) this.state = JSON.parse(json);
  }
  report(kind: string) {
    const id = randomUUID();
    const record = {
      kind,
      id,
      at: Date.now(),
      snapshot: this.state,
      stack: "at run (alice@example.org)",
      measurements: { mean_ms: 17 },
    };
    this.records.set(this.scope, [...(this.records.get(this.scope) ?? []), record, record]);
    return id;
  }
  async pending(owner: string) {
    return JSON.stringify(this.owner === owner ? (this.records.get(this.scope) ?? []) : []);
  }
  acknowledge(scope: string, id: string) {
    this.records.set(
      scope,
      (this.records.get(scope) ?? []).filter((item) => !("id" in item) || item.id !== id),
    );
  }
  stop(owner: string) {
    if (this.owner === owner) this.owner = "";
  }
  async purge(scope: string) {
    this.records.delete(scope);
  }
}

function fixture() {
  const monitor = new Disk();
  const sent: EnvelopeV1[] = [];
  const options: ReactNativeClientOptions = {
    dsn: "https://key@rum.test/ingest",
    configEndpoint: false,
    captureAppState: false,
    captureNetwork: false,
    captureVitals: false,
    runtime: { platformOS: "android", platformVersion: 35, model: "Pixel" },
    nativeBridge: { monitor },
    release: "2.4",
    dist: "android-42",
    fetch: async (_, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response("", { status: 202 });
    },
  };
  return { monitor, sent, options };
}

void test("restores one native crash after offline restart, keeping the old device, screen and scrubbed session across upgrades", async () => {
  const { monitor, options, sent } = fixture();
  const client = init(options);
  client.setUser("shopper");
  client.setTag("token", "secret");
  client.trackScreen("/pay?token=secret");
  client.addBreadcrumb({
    category: "navigation",
    message: "alice@example.org /pay?password=secret",
    data: { token: "secret" },
  });
  await client.flush();
  const snapshot = monitor.state;
  assert.doesNotMatch(JSON.stringify(snapshot), /secret|alice@example/);
  const id = monitor.report("android.crash");
  await close();
  sent.length = 0;
  const offline = init({
    ...options,
    fetch: async () => {
      throw Error("offline");
    },
  });
  await offline.flush();
  await close();
  const other = init({ ...options, dsn: "https://another@rum.test/ingest" });
  await other.flush();
  assert.equal(sent.length, 0);
  await close();
  const upgraded = init({ ...options, dist: "android-43", runtime: { platformOS: "ios" } });
  await upgraded.flush();
  await upgraded.flush();
  await close();
  assert.equal(sent.length, 1);
  const batch = sent[0];
  assert.equal(valid(batch), true, JSON.stringify(valid.errors));
  assert.equal(batch.events.length, 1);
  assert.equal(batch.events[0].event_id, id);
  assert.deepEqual(batch.context, snapshot.context);
  assert.equal(batch.context.user_id, "shopper");
  assert.equal(batch.context.page.route, "/pay");
  assert.equal(batch.context.device?.model, "Pixel");
  assert.equal(batch.context.dist, "android-42");
  assert.equal(batch.events[0].type, "error");
  assert.deepEqual(batch.events[0].breadcrumbs, snapshot.breadcrumbs);
  assert.doesNotMatch(JSON.stringify(batch), /alice@example|secret/);
  assert.equal(await monitor.pending(""), "[]");
});

void test("logout clears user context, consent withdrawal discards unsent native and JS events without a final POST", async () => {
  const { monitor, options, sent } = fixture();
  const store = new Map<string, string>();
  const client = init({
    ...options,
    storage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, val) => {
        store.set(key, val);
      },
      removeItem: (key) => {
        store.delete(key);
      },
    },
  });
  await client.flush();
  client.setUser("abc");
  client.setTag("tier", "gold");
  client.addBreadcrumb({ category: "tap", message: "paid" });
  client.setUser(null);
  assert.equal(monitor.state.context.user_id, undefined);
  assert.equal(monitor.state.context.tags, undefined);
  assert.deepEqual(monitor.state.breadcrumbs, []);
  monitor.report("ios.exception");
  client.captureEvent("unsent");
  await revokeConsent();
  client.setUser("stale");
  assert.equal(monitor.owner, "");
  assert.equal(monitor.records.size, 0);
  assert.equal(store.size, 0);
  assert.equal(sent.length, 0);
});

void test("native errors, coverage and diagnostics share sampling and beforeSend, JS-only clients need no module", async () => {
  const { monitor, options, sent } = fixture();
  await init({ ...options, nativeBridge: undefined }).flush();
  assert.equal(monitor.owner, "");
  await init({ ...options, errorSampleRate: 0 }).flush();
  assert.equal(monitor.state.sampled, false);
  const client = init({
    ...options,
    beforeSend: (e) => (e.type === "error" && e.error.mechanism === "rn.ios.exception" ? null : e),
  });
  await client.flush();
  for (const kind of [
    "ios.monitored",
    "ios.signal",
    "ios.exception",
    "ios.suspected_oom",
    "android.anr",
    "android.system_kill",
    "android.frames",
  ])
    monitor.report(kind);
  await client.flush();
  await close();
  for (const batch of sent) assert.equal(valid(batch), true, JSON.stringify(valid.errors));
  assert.deepEqual(
    sent.flatMap((batch) =>
      batch.events.map((e) =>
        e.type === "error" ? e.error.mechanism : e.type === "custom" ? e.name : null,
      ),
    ),
    [
      "rn.native.monitored",
      "rn.ios.signal",
      "rn.ios.suspected_oom",
      "rn.android.anr",
      "rn.android.system_kill",
      "rn.android.frames",
    ],
  );
});

void test("a replacement init waits for the prior acknowledgement before replay", async () => {
  const { monitor, options, sent } = fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = init({
    ...options,
    fetch: async (...args) => {
      await gate;
      return options.fetch!(...args);
    },
  });
  await first.flush();
  monitor.report("ios.signal");
  const posting = first.flush();
  await new Promise((resolve) => setImmediate(resolve));
  const second = init(options);
  first.setTag("obsolete", "yes");
  const next = second.flush();
  release();
  await Promise.all([posting, next]);
  assert.equal(sent.length, 1);
  assert.equal(monitor.state.context.session_id, second.diagnostics().sessionId);
  await close();
});

void test("initial native cohort uses the restored visitor and project sampling, even when flush follows init immediately", async () => {
  const { monitor, options } = fixture();
  const client = init({
    ...options,
    configEndpoint: "https://rum.test/config",
    storage: {
      getItem: (key) => (key.endsWith(".anonymous") ? "persisted" : null),
      setItem: () => {},
    },
    fetch: async () => Response.json({ eventSampleRate: 1, errorSampleRate: 0 }),
  });
  await client.flush();
  assert.equal(monitor.state.context.anonymous_user_id, "persisted");
  assert.equal(monitor.state.sampled, false);
  await close();
});

void test("replayed native reports respect the current server's device capability", async () => {
  const { monitor, options, sent } = fixture();
  await init(options).flush();
  assert.ok(monitor.state.context.device);
  assert.ok(monitor.state.context.app);
  monitor.report("android.crash");
  await close();
  const legacy = init({
    ...options,
    configEndpoint: "https://rum.test/config",
    fetch: async (url, request) =>
      request?.method === "GET" ? Response.json({ eventFields: [] }) : options.fetch!(url, request),
  });
  await legacy.flush();
  assert.equal(monitor.state.context.device, undefined);
  assert.equal(monitor.state.context.app, undefined);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].context.device, undefined);
  assert.equal(sent[0].context.app, undefined);
  assert.equal(sent[0].context.dist, "android-42");
  await close();
});

void test("late native reads cannot cross a consent boundary", async () => {
  const { monitor, options, sent } = fixture();
  let release!: (value: string) => void;
  const gate = new Promise<string>((resolve) => {
    release = resolve;
  });
  monitor.pending = async () => gate;
  const client = init(options);
  await new Promise((resolve) => setImmediate(resolve));
  const pending = client.flush();
  await revokeConsent();
  release(
    JSON.stringify([
      { id: randomUUID(), kind: "ios.signal", at: Date.now(), snapshot: monitor.state },
    ]),
  );
  await pending;
  assert.equal(sent.length, 0);
  assert.equal(client.diagnostics().queuedEvents, 0);
});
