import assert from "node:assert/strict";
import { test } from "node:test";
import type { ErrorEvent } from "@openrum/protocol";
import type { CapturedEvent, ClientOptions } from "../src/client.ts";
import { OpenRUMClient } from "../src/client.ts";
import { errorIntegration, type ErrorRuntime } from "../src/integrations/errors.ts";

class FakeWindow implements ErrorRuntime {
  readonly listeners = new Map<string, EventListener[]>();

  addEventListener(type: string, listener: EventListener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener(): void {}

  throwError(error: unknown): void {
    const event = Object.assign(new Event("error"), { error });
    for (const listener of this.listeners.get("error") ?? []) listener(event);
  }
}

function harness(options: Partial<ClientOptions> = {}) {
  const captured: CapturedEvent[] = [];
  const window = new FakeWindow();
  let nextID = 1;
  const client = new OpenRUMClient(
    {
      dsn: "https://test@rum.example.test/ingest",
      // No repeat window: these tests are about one throw, not a storm.
      errorDedupeWindowMs: 0,
      integrations: [errorIntegration(window)],
      ...options,
    },
    {
      sink: { add: (value) => captured.push(value) },
      randomUUID: () => `00000000-0000-4000-8000-${String(nextID++).padStart(12, "0")}`,
      pageReader: () => ({ url: "https://example.test/" }),
    },
  );
  const errors = () => captured.map((value) => value.event as ErrorEvent);
  return { client, window, errors };
}

void test("manual errors keep their source even alongside identical framework errors", () => {
  const { client, errors } = harness({ errorDedupeWindowMs: 1000 });
  client.captureError("declined");
  client.captureError("declined", { mechanism: "react.error_boundary", handled: true });
  assert.deepEqual(
    errors().map((e) => [e.error.mechanism, e.error.handled]),
    [
      ["custom", true],
      ["react.error_boundary", true],
    ],
  );
  void client.close();
});

void test("a throw seen by a framework hook and the window is reported once, by whichever is first", () => {
  const { client, window, errors } = harness();
  const caught = new TypeError("caught by the framework first");
  client.captureError(caught, { mechanism: "vue.error_handler", handled: false });
  window.throwError(caught);

  const rethrown = new TypeError("reached the window first");
  window.throwError(rethrown);
  client.captureError(rethrown, { mechanism: "react.error_boundary", handled: true });

  assert.deepEqual(
    errors().map((event) => [event.error.message, event.error.mechanism]),
    [
      ["caught by the framework first", "vue.error_handler"],
      ["reached the window first", "window.onerror"],
    ],
  );
});

void test("distinct error objects are each reported, and thrown primitives are never claimed", () => {
  const { client, errors } = harness();
  client.captureError(new Error("one"), { mechanism: "react.root_error", handled: false });
  client.captureError(new Error("two"), { mechanism: "react.root_error", handled: false });
  client.captureError("plain string", { mechanism: "vue.error_handler", handled: false });
  client.captureError(undefined, { mechanism: "vue.error_handler", handled: false });

  assert.deepEqual(
    errors().map((event) => [event.error.name, event.error.message]),
    [
      ["Error", "one"],
      ["Error", "two"],
      ["Error", "plain string"],
      ["Error", "undefined"],
    ],
  );
  assert.equal(client.claimError("plain string"), true);
});

void test("framework errors share the error budget and repeat folding", () => {
  const { client, errors } = harness({ maxErrorsPerMinute: 2, errorDedupeWindowMs: 10_000 });
  const report = (message: string) =>
    client.captureError(
      Object.assign(new Error(message), { stack: `Error: ${message}\n    at f (app.js:1:1)` }),
      { mechanism: "vue.error_handler", handled: false },
    );
  report("same");
  report("same");
  report("other");
  report("third");

  assert.deepEqual(
    errors().map((event) => event.error.message),
    ["same", "other"],
  );
  assert.equal(client.diagnostics().repeatedErrors, 1);
  assert.equal(client.diagnostics().throttledErrors, 1);
  void client.close();
});

void test("the framework breadcrumb follows the Session's and stays with its own error", () => {
  const { client, errors } = harness();
  client.addBreadcrumb({ category: "navigation", message: "/cart" });
  client.captureError(new Error("render failed"), {
    mechanism: "react.error_boundary",
    handled: true,
    breadcrumb: {
      category: "react.component_stack",
      message: "Cart (/assets/app.js:1:2)",
      data: { component: "Cart" },
    },
  });
  client.captureError(new Error("later"), { mechanism: "vue.error_handler", handled: false });

  const [first, second] = errors();
  assert.deepEqual(
    first?.breadcrumbs?.map((crumb) => crumb.category),
    ["navigation", "react.component_stack"],
  );
  assert.deepEqual(first?.breadcrumbs?.[1]?.data, { component: "Cart" });
  assert.deepEqual(
    second?.breadcrumbs?.map((crumb) => crumb.category),
    ["navigation"],
  );
});

void test("an oversized framework breadcrumb is dropped, not the error", () => {
  const { client, errors } = harness();
  client.captureError(new Error("kept"), {
    mechanism: "vue.error_handler",
    handled: false,
    breadcrumb: { category: "vue", message: "x".repeat(600) },
  });

  assert.equal(errors()[0]?.error.message, "kept");
  assert.equal(errors()[0]?.breadcrumbs, undefined);
  assert.equal(client.diagnostics().droppedBreadcrumbs, 1);
});
