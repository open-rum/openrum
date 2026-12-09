import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { ErrorEvent } from "@openrum/protocol";
import type { CapturedEvent, ClientOptions } from "../src/client.ts";
import { OpenRUMClient } from "../src/client.ts";
import { errorKey, normalizeErrorLimits } from "../src/errorLimits.ts";
import { errorIntegration, type ErrorRuntime } from "../src/integrations/errors.ts";

function harness(options: Partial<ClientOptions> = {}) {
  const captured: CapturedEvent[] = [];
  let nextID = 1;
  const client = new OpenRUMClient(
    { dsn: "https://test@rum.example.test/ingest", ...options },
    {
      sink: { add: (value) => captured.push(value) },
      randomUUID: () => `00000000-0000-4000-8000-${String(nextID++).padStart(12, "0")}`,
      pageReader: () => ({ url: "https://example.test/" }),
    },
  );
  const fail = (message = "boom", line = 10) =>
    client.capture({
      type: "error",
      error: {
        name: "TypeError",
        message,
        stack: `TypeError: ${message}\n    at render (https://cdn.example.test/app.js?v=${line % 3}:${line}:5)`,
        handled: false,
      },
    });
  const errors = () => captured.map((value) => value.event as ErrorEvent);
  return { client, captured, fail, errors };
}

void test("an error's identity ignores the script's query but not its position", () => {
  const event = (stack: string) => ({
    error: { name: "Error", message: "x", stack, handled: true },
  });
  const chrome = errorKey(event("Error: x\n    at f (https://a.test/app.js?v=1:3:9)"));
  assert.equal(chrome, errorKey(event("Error: x\n    at f (https://a.test/app.js?v=2:3:9)")));
  assert.notEqual(chrome, errorKey(event("Error: x\n    at f (https://a.test/app.js:4:9)")));
  assert.equal(chrome, errorKey(event("f@https://a.test/app.js#h:3:9")));
  assert.notEqual(
    errorKey({ ...event(""), fingerprint: ["checkout"] }),
    errorKey({ ...event(""), fingerprint: ["cart"] }),
  );
});

void test("limits outside their bounds fall back instead of disabling protection", () => {
  assert.deepEqual(normalizeErrorLimits({ errorDedupeWindowMs: -1, maxErrorsPerMinute: 0 }), {
    errorDedupeWindowMs: 10_000,
    maxErrorsPerMinute: 30,
  });
  assert.deepEqual(normalizeErrorLimits({ errorDedupeWindowMs: 0, maxErrorsPerMinute: 2.5 }), {
    errorDedupeWindowMs: 0,
    maxErrorsPerMinute: 30,
  });
});

void test("repeats inside the window are sent once with their count", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-01T00:00:00Z") });
  const { client, fail, errors } = harness();
  client.addBreadcrumb({ category: "ui", message: "clicked" });
  client.updateErrorLimits({}, ["repeat_count"]);
  for (let index = 0; index < 5; index += 1) {
    fail();
    t.mock.timers.tick(1_000);
  }
  fail("another");
  assert.equal(errors().length, 2);
  assert.equal(errors()[0]?.repeat_count, undefined);
  assert.equal(client.diagnostics().repeatedErrors, 4);

  t.mock.timers.tick(10_000);
  const summary = errors()[2];
  assert.equal(summary?.repeat_count, 4);
  assert.equal(summary?.error.message, "boom");
  assert.equal(summary?.breadcrumbs, undefined);
  assert.equal(summary?.timestamp, "2026-12-01T00:00:04.000Z");
  assert.notEqual(summary?.event_id, errors()[0]?.event_id);

  // The window closed quietly, so the next occurrence is reported afresh.
  t.mock.timers.tick(10_000);
  fail();
  assert.equal(errors().length, 4);
  assert.equal(errors()[3]?.repeat_count, undefined);
  await client.close();
});

void test("a steady storm yields one summary per window", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { client, fail, errors } = harness({ errorDedupeWindowMs: 1_000 });
  client.updateErrorLimits({}, ["repeat_count"]);
  for (let index = 0; index < 300; index += 1) {
    fail();
    t.mock.timers.tick(10);
  }
  assert.deepEqual(
    errors().map((event) => event.repeat_count ?? 1),
    [1, 99, 100, 100],
  );
  await client.close();
  assert.equal(
    errors().reduce((total, event) => total + (event.repeat_count ?? 1), 0),
    300,
  );
});

void test("an ingest without repeat_count gets no summaries, only diagnostics", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { client, fail, errors } = harness();
  fail();
  fail();
  t.mock.timers.tick(10_000);
  assert.equal(errors().length, 1);
  assert.equal(client.diagnostics().repeatedErrors, 1);
  await client.close();
});

void test("errors past the minute's budget are dropped and counted", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { client, fail, errors } = harness({ maxErrorsPerMinute: 3 });
  for (let index = 0; index < 5; index += 1) fail(`distinct ${index}`);
  fail("distinct 0");
  assert.equal(errors().length, 3);
  assert.equal(client.diagnostics().throttledErrors, 2);
  assert.equal(client.diagnostics().repeatedErrors, 1);

  t.mock.timers.tick(60_000);
  fail("after the minute");
  assert.equal(errors().length, 4);
  await client.close();
});

void test("remote limits override the init options until the response drops them", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { client, fail, errors } = harness({ maxErrorsPerMinute: 2, errorDedupeWindowMs: 0 });
  client.updateErrorLimits({ maxErrorsPerMinute: 1 });
  fail("a");
  fail("b");
  assert.equal(errors().length, 1);
  t.mock.timers.tick(60_000);
  client.updateErrorLimits({});
  fail("a");
  fail("a");
  fail("a");
  // No dedupe window from init, so identical errors spend the budget of two.
  assert.equal(errors().length, 3);
  await client.close();
});

void test("pending counts are queued when the page is hidden", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const listeners = new Map<string, EventListener>();
  const runtime: ErrorRuntime = {
    document: { visibilityState: "visible" },
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type) => listeners.delete(type),
  };
  const { client, fail, errors } = harness({ integrations: [errorIntegration(runtime)] });
  client.updateErrorLimits({}, ["repeat_count"]);
  fail();
  fail();
  fail();
  listeners.get("visibilitychange")?.(new Event("visibilitychange"));
  assert.equal(errors().length, 1);
  runtime.document!.visibilityState = "hidden";
  listeners.get("visibilitychange")?.(new Event("visibilitychange"));
  assert.equal(errors()[1]?.repeat_count, 2);
  fail();
  listeners.get("pagehide")?.(new Event("pagehide"));
  assert.equal(errors().length, 3);
  await client.close();
  mock.timers.reset();
});
