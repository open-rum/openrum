import assert from "node:assert/strict";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import type { EventV1 } from "@openrum/protocol";
import { startConsoleMonitoring } from "../src/console.ts";

void test("Console observes clicks, its own API and assets but never remote body rules or SDK traffic", async (t) => {
  const origin = "https://console.example.test";
  const events: EventV1[] = [];
  const contexts: { user_id: string; session_id: string }[] = [];
  const sessions = new Map<string, string>();
  let configuredRate = 1;
  let cacheMode: RequestCache | undefined;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), origin);
    if (url.pathname === "/api/v1/sdk/config") {
      cacheMode = init?.cache;
      return Response.json({
        version: 1,
        effectiveAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        refreshAfterSeconds: 60,
        emergency: false,
        eventSampleRate: 1,
        errorSampleRate: 1,
        apiSampleRate: configuredRate,
        resourceSampleRate: 1,
        eventFields: ["resource"],
        apiCapture: {
          rules: [
            {
              id: "test",
              method: "POST",
              pattern: origin + "/api/v1/projects",
              requestHeaders: ["x-test"],
              responseHeaders: ["x-test"],
              requestBody: true,
              responseBody: true,
            },
          ],
        },
      });
    }
    if (url.pathname === "/ingest/v1/envelope" && init?.body instanceof Uint8Array) {
      const bytes =
        new Headers(init.headers).get("content-encoding") === "gzip"
          ? gunzipSync(init.body)
          : init.body;
      const envelope = JSON.parse(new TextDecoder().decode(bytes));
      contexts.push(envelope.context);
      events.push(...envelope.events);
      return new Response(null, { status: 202 });
    }
    return Response.json({ value: "private-marker" }, { headers: { "x-test": "private-marker" } });
  };
  const runtime = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => sessions.get(key) ?? null,
      setItem: (key: string, value: string) => sessions.set(key, value),
      removeItem: (key: string) => sessions.delete(key),
    },
    sessionStorage: {
      getItem: (key: string) => sessions.get(key) ?? null,
      setItem: (key: string, value: string) => sessions.set(key, value),
    },
    location: new URL(origin),
    navigator: { onLine: true },
    fetch,
    setTimeout,
    clearTimeout,
    history: { pushState: () => {}, replaceState: () => {} },
  });
  Object.defineProperty(globalThis, "window", { value: runtime, configurable: true });
  const doc = new EventTarget();
  Object.defineProperty(globalThis, "document", { value: doc, configurable: true });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "window");
  });
  const start = (userId: string, setup = false) =>
    startConsoleMonitoring(
      "https://test@console.example.test/ingest/v1/envelope",
      userId,
      () => (setup ? "/setup/prepare" : "/projects"),
      { flushFirstView: setup, apiSampleRate: configuredRate },
    );
  const client = start("user-a", true);
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(events.filter((e) => e.type === "page_view").length, 1);
    assert.equal(client.acceptsResources(), true);
    assert.equal(client.sampling().resourceSampleRate, 1);
    assert.equal(client.captureSelection("POST", origin + "/api/v1/projects"), undefined);
    const click = new Event("click");
    Object.defineProperty(click, "target", {
      value: {
        tagName: "BUTTON",
        textContent: "private-marker",
        value: "private-marker",
        getAttribute: () => null,
      },
    });
    doc.dispatchEvent(click);
    await runtime.fetch("/api/v1/projects?q=private-marker", {
      method: "POST",
      headers: { "x-test": "private-marker", "content-type": "application/json" },
      body: '{"value":"private-marker"}',
    });
    await runtime.fetch("/api/v1/invitations/private-marker/join");
    await runtime.fetch("/api/v1/console-monitoring");
    await runtime.fetch("/ingest/v1/envelope");
    await runtime.fetch("https://other.example.test/api/v1/private-marker");
    for (const src of ["/assets/site.css?private-marker", "/@fs/private-marker/file.js"]) {
      client.resourceError(
        Object.assign(new EventTarget(), {
          tagName: "LINK",
          rel: "stylesheet",
          href: origin + src,
        }),
      );
    }
  } finally {
    await client.close();
  }
  const clicks = events.filter((e) => e.type === "custom" && e.name === "ui.click");
  assert.equal(clicks.length, 1);
  assert.ok(clicks[0].type === "custom" && clicks[0].attributes?.element === "button");
  assert.equal(runtime.fetch, fetch);
  assert.equal(events.filter((event) => event.type === "page_view").length, 1);
  assert.ok(contexts.length && contexts.every((context) => context.user_id === "user-a"));
  const first = contexts[0].session_id;
  assert.ok(first);
  await start("user-a").close();
  assert.equal(contexts.at(-1)?.session_id, first);
  await start("user-b").close();
  assert.equal(contexts.at(-1)?.user_id, "user-b");
  assert.notEqual(contexts.at(-1)?.session_id, first);
  // An explicit zero must win before and after fetching remote config,
  // even if the same tab still holds a cached 100% rate.
  configuredRate = 0;
  const optedOut = start("user-b");
  try {
    assert.equal(optedOut.sampling().apiSampleRate, 0);
    await runtime.fetch("/api/v1/organizations");
    assert.equal(cacheMode, "reload");
    assert.equal(optedOut.sampling().apiSampleRate, 0);
  } finally {
    await optedOut.close();
  }
  assert.deepEqual(
    events.flatMap((e) => (e.type === "api" ? [e.request.url] : [])),
    [origin + "/api/v1/projects"],
  );
  assert.deepEqual(
    events.flatMap((e) => (e.type === "resource" ? [e.resource.url] : [])),
    [origin + "/assets/site.css"],
  );
  assert.doesNotMatch(
    JSON.stringify(events),
    /private-marker|request_headers|response_headers|request_body|response_body/,
  );
});
