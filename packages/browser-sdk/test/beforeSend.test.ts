import assert from "node:assert/strict";
import { test } from "node:test";
import type { ErrorEvent, EventV1 } from "@openrum/protocol";
import {
  OpenRUMClient,
  type CapturedEvent,
  type ClientOptions,
  type EventHint,
} from "../src/client.ts";

function harness(options: Partial<ClientOptions> = {}) {
  const captured: CapturedEvent[] = [];
  const client = new OpenRUMClient(
    { dsn: "https://test@rum.example.test/ingest", ...options },
    {
      sink: { add: (item) => captured.push(item) },
      pageReader: () => ({ url: "https://shop.example.test/checkout" }),
    },
  );
  return { client, captured, events: () => captured.map((item) => item.event) };
}

function withWarnings(run: (warnings: unknown[][]) => void): void {
  const original = console.warn;
  const warnings: unknown[][] = [];
  console.warn = (...args: unknown[]) => warnings.push(args);
  try {
    run(warnings);
  } finally {
    console.warn = original;
  }
}

void test("beforeSend sees every event type and can change or drop each", () => {
  const seen: string[] = [];
  const { client, events } = harness({
    apiSampleRate: 1,
    beforeSend(event) {
      seen.push(event.type);
      if (event.type === "web_vital") return null;
      if (event.type === "error") event.error.message = "[rewritten]";
      if (event.type === "custom") event.attributes = { plan: "redacted" };
      if (event.type === "log") event.message = `app: ${event.message}`;
      if (event.type === "api") event.request.url = "https://api.example.test/orders/:id";
      return event;
    },
  });
  client.capture({ type: "page_view", navigation_type: "navigate" });
  client.capture({ type: "web_vital", metric: { name: "LCP", value: 1200, rating: "good" } });
  client.capture({
    type: "api",
    request: {
      method: "GET",
      url: "https://api.example.test/orders/42",
      status: 200,
      duration_ms: 10,
    },
  });
  client.captureEvent("checkout_started", { attributes: { plan: "pro" } });
  client.logger.info("checkout");
  client.captureError(new Error("secret value"), { mechanism: "test", handled: true });

  assert.deepEqual(seen, ["page_view", "web_vital", "api", "custom", "log", "error"]);
  const [page, api, custom, log, error] = events() as [EventV1, ...EventV1[]];
  assert.equal(page.type, "page_view");
  assert.equal(api?.type === "api" && api.request.url, "https://api.example.test/orders/:id");
  assert.deepEqual(custom?.type === "custom" && custom.attributes, { plan: "redacted" });
  assert.equal(log?.type === "log" && log.message, "app: checkout");
  assert.equal(error?.type === "error" && error.error.message, "[rewritten]");
  assert.equal(client.diagnostics().beforeSendDropped, 1);
});

void test("a dropped error spends no error budget, and a rewritten one folds by its new message", () => {
  const { client, events } = harness({
    maxErrorsPerMinute: 1,
    beforeSend(event) {
      if (event.type !== "error") return event;
      if (event.error.message.startsWith("noise")) return null;
      event.error.message = event.error.message.replace(/\d+/g, "N");
      return event;
    },
  });
  // One throw site, so the errors share their first stack frame.
  const fail = (message: string) =>
    client.captureError(new Error(message), { mechanism: "test", handled: true });
  fail("noise from an extension");
  fail("order 1 failed");
  fail("order 2 failed");

  assert.deepEqual(
    events().map((event) => (event as ErrorEvent).error.message),
    ["order N failed"],
  );
  const diagnostics = client.diagnostics();
  assert.equal(diagnostics.beforeSendDropped, 1);
  assert.equal(diagnostics.repeatedErrors, 1);
  assert.equal(diagnostics.throttledErrors, 0);
});

void test("a beforeSend that throws keeps the original event, even after changing its copy", () => {
  withWarnings((warnings) => {
    const failure = new Error("bug in beforeSend");
    const { client, events } = harness({
      debug: true,
      beforeSend(event) {
        if (event.type === "custom") event.name = "half-changed";
        throw failure;
      },
    });
    client.captureEvent("checkout_started");
    assert.equal((events()[0] as { name: string }).name, "checkout_started");
    assert.equal(client.diagnostics().beforeSendErrors, 1);
    assert.equal(client.diagnostics().internalErrors, 0);
    assert.equal(warnings.length, 1);
    assert.match(String(warnings[0]?.[0]), /beforeSend threw/);
    assert.equal(warnings[0]?.[1], failure);
  });
});

void test("without debug a failing beforeSend stays silent", () => {
  withWarnings((warnings) => {
    const { client, events } = harness({
      beforeSend() {
        throw new Error("quiet");
      },
    });
    client.captureEvent("checkout_started");
    assert.equal(events().length, 1);
    assert.equal(warnings.length, 0);
  });
});

void test("a result that is not an event of the same type keeps the original", () => {
  withWarnings((warnings) => {
    const results: unknown[] = [undefined, "drop", { type: "log", level: "info", message: "x" }];
    const { client, events } = harness({
      debug: true,
      beforeSend: () => results.shift() as EventV1,
    });
    for (let index = 0; index < 3; index += 1) client.captureEvent(`event_${index}`);
    assert.deepEqual(
      events().map((event) => (event as { name: string }).name),
      ["event_0", "event_1", "event_2"],
    );
    assert.equal(client.diagnostics().beforeSendErrors, 3);
    assert.equal(warnings.length, 3);
  });
});

void test("event_id and timestamp survive a beforeSend that removes them", () => {
  const { client, events } = harness({
    beforeSend(event) {
      const changed: Partial<EventV1> = { ...event };
      delete changed.event_id;
      delete changed.timestamp;
      return changed as EventV1;
    },
  });
  client.captureEvent("checkout_started");
  const [event] = events();
  assert.match(event?.event_id ?? "", /^[0-9a-f-]{36}$/);
  assert.ok(!Number.isNaN(Date.parse(event?.timestamp ?? "")));
});

void test("the hint carries the thrown value and the context the event is sent with", () => {
  const hints: EventHint[] = [];
  const { client, captured } = harness({
    beforeSend(event, hint) {
      hints.push(hint);
      return event;
    },
  });
  client.setUser("account-1");
  const thrown = new TypeError("boom");
  client.captureError(thrown, { mechanism: "test", handled: false });
  client.captureEvent("checkout_started");

  assert.equal(hints[0]?.originalException, thrown);
  assert.equal(hints[0]?.context.user_id, "account-1");
  assert.equal(hints[0]?.context.session_id, captured[0]?.context.session_id);
  assert.equal("originalException" in (hints[1] ?? {}), false);
});

void test("beforeSendLog runs first, and its output is scrubbed before beforeSend sees it", () => {
  const seen: string[] = [];
  const { client, events } = harness({
    beforeSendLog: (log) => ({ ...log, message: `${log.message} for jane@example.test` }),
    beforeSend(event) {
      if (event.type === "log") seen.push(event.message);
      return event;
    },
  });
  client.logger.info("receipt sent");
  assert.deepEqual(seen, ["receipt sent for [REDACTED_EMAIL]"]);
  assert.equal(events().length, 1);
});
