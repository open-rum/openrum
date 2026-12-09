import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { CapturedEvent, EventSink } from "../src/client.ts";
import { OpenRUMClient } from "../src/client.ts";
import { pageIntegration, type PageRuntime } from "../src/integrations/page.ts";

class FakePageRuntime implements PageRuntime {
  readonly listeners = new Map<string, Set<EventListener>>();
  readonly location = { href: "https://example.test/start" };
  readonly performance = { getEntriesByType: () => [{ type: "reload" }] };
  readonly originalPushState = (_data: unknown, _unused: string, url?: string | URL | null) => {
    if (url) this.location.href = new URL(String(url), this.location.href).toString();
    return "push-result";
  };
  readonly originalReplaceState = (_data: unknown, _unused: string, url?: string | URL | null) => {
    if (url) this.location.href = new URL(String(url), this.location.href).toString();
    return "replace-result";
  };
  readonly history = {
    pushState: this.originalPushState,
    replaceState: this.originalReplaceState,
  };
  addEventListener(type: string, listener: EventListener): void {
    const listeners = this.listeners.get(type) ?? new Set<EventListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string, event = new Event(type)): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

const tick = () => mock.timers.runAll();

void test("captures initial and client-side page views and restores history", async () => {
  const runtime = new FakePageRuntime();
  const captured: CapturedEvent[] = [];
  const sink: EventSink = { add: (value) => captured.push(value) };
  let nextID = 1;
  const client = new OpenRUMClient(
    { dsn: "https://test@rum.example.test/ingest", integrations: [pageIntegration(runtime)] },
    {
      sink,
      randomUUID: () => `00000000-0000-4000-8000-${String(nextID++).padStart(12, "0")}`,
      pageReader: () => ({
        url: runtime.location.href,
        route: new URL(runtime.location.href).pathname,
      }),
    },
  );

  assert.equal(captured.length, 0);
  tick();
  assert.equal(captured[0]?.event.type, "page_view");
  if (captured[0]?.event.type !== "page_view") assert.fail("expected page view");
  assert.equal(captured[0].event.navigation_type, "reload");
  const initialPageID = captured[0].context.page_id;

  const pushResult = runtime.history.pushState({}, "", "/checkout?secret=1");
  assert.equal(pushResult, "push-result");
  tick();
  assert.equal(captured[1]?.event.type, "page_view");
  if (captured[1]?.event.type !== "page_view") assert.fail("expected route page view");
  assert.equal(captured[1].event.navigation_type, "route_change");
  assert.equal(captured[1].context.page.url, "https://example.test/checkout");
  assert.notEqual(captured[1].context.page_id, initialPageID);

  runtime.dispatch("popstate");
  tick();
  assert.equal(captured.length, 3);
  await client.close();
  assert.equal(runtime.history.pushState, runtime.originalPushState);
  assert.equal(runtime.history.replaceState, runtime.originalReplaceState);
  runtime.dispatch("popstate");
  assert.equal(captured.length, 3);
});

function routeHarness(options: { routeWaitMs?: number } = {}) {
  const runtime = new FakePageRuntime();
  const captured: CapturedEvent[] = [];
  let nextID = 1;
  const client = new OpenRUMClient(
    {
      dsn: "https://test@rum.example.test/ingest",
      integrations: [pageIntegration(runtime)],
      ...options,
    },
    {
      sink: { add: (value) => captured.push(value) },
      randomUUID: () => `00000000-0000-4000-8000-${String(nextID++).padStart(12, "0")}`,
      pageReader: () => ({
        url: runtime.location.href,
        route: new URL(runtime.location.href).pathname,
      }),
    },
  );
  return { runtime, captured, client };
}

void test("a router hook's setRoute names the page view of the same navigation", async () => {
  const { runtime, captured, client } = routeHarness();
  tick();
  runtime.history.pushState({}, "", "/orders/8812");
  client.setRoute("/orders/:orderId?tab=1");
  // Sent at once, without waiting for the timer.
  assert.equal(captured.length, 2);
  assert.equal(captured[1]?.context.page.route, "/orders/:orderId");
  assert.equal(captured[1]?.context.page.url, "https://example.test/orders/8812");
  // The template applies to the rest of the page, and not to the next one.
  client.capture({ type: "custom", name: "checkout" });
  assert.equal(captured[2]?.context.page.route, "/orders/:orderId");
  runtime.history.pushState({}, "", "/help/42");
  tick();
  assert.equal(captured[3]?.context.page.route, "/help/42");
  await client.close();
});

void test("a second navigation sends the waiting page view with its own page", async () => {
  const { runtime, captured, client } = routeHarness({ routeWaitMs: 500 });
  mock.timers.tick(499);
  assert.equal(captured.length, 0);
  mock.timers.tick(1);
  assert.equal(captured.length, 1);
  runtime.history.pushState({}, "", "/a");
  runtime.history.replaceState({}, "", "/b");
  tick();
  assert.deepEqual(
    captured.map((value) => value.context.page.url),
    ["https://example.test/start", "https://example.test/a", "https://example.test/b"],
  );
  assert.equal(new Set(captured.map((value) => value.context.page_id)).size, 3);
  // A waiting page view is not lost when the page is hidden or the client closes.
  runtime.history.pushState({}, "", "/c");
  runtime.dispatch("pagehide");
  assert.equal(captured.length, 4);
  runtime.history.pushState({}, "", "/d");
  await client.close();
  assert.equal(captured.at(-1)?.context.page.url, "https://example.test/d");
  client.setRoute("/ignored");
  assert.equal(captured.length, 5);
});
