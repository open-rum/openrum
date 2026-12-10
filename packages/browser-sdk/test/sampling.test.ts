import assert from "node:assert/strict";
import { test } from "node:test";
import type { CapturedEvent, EventSink } from "../src/client.ts";
import { OpenRUMClient } from "../src/client.ts";
import {
  defaultSamplingOptions,
  deterministicFraction,
  eventPriority,
  sampleRateFor,
  sessionSampled,
  shouldSample,
} from "../src/sampling.ts";

void test("one decision per session keeps page views, API Requests and errors together", () => {
  const options = {
    eventSampleRate: 0.5,
    apiSampleRate: 0.3,
    errorSampleRate: 0.2,
    resourceSampleRate: 0.1,
  };
  let pages = 0;
  for (let index = 0; index < 5_000; index += 1) {
    const fraction = deterministicFraction(`session-${index}`);
    const page = shouldSample(fraction, "page_view", options);
    if (page) pages += 1;
    assert.equal(shouldSample(fraction, "custom", options), page);
    if (shouldSample(fraction, "api", options)) assert.equal(page, true);
    if (shouldSample(fraction, "error", options)) assert.equal(page, true);
    assert.equal(sessionSampled(fraction, options), page);
  }
  assert.ok(Math.abs(pages / 5_000 - 0.5) < 0.03, `observed rate ${pages / 5_000}`);
});

void test("API Requests are capped at the event rate; errors may exceed it", () => {
  const options = {
    eventSampleRate: 0.1,
    apiSampleRate: 0.5,
    errorSampleRate: 1,
    resourceSampleRate: 0.5,
  };
  assert.equal(sampleRateFor("api", options), 0.1);
  assert.equal(sampleRateFor("error", options), 1);
  assert.equal(sampleRateFor("api", defaultSamplingOptions), 0.2);
  assert.equal(sampleRateFor("resource", options), 0.1);
  assert.equal(sampleRateFor("resource", defaultSamplingOptions), 0.1);
  assert.equal(shouldSample(0.99, "error", options), true);
  assert.equal(sessionSampled(0.99, options), false);
});

void test("deterministic sampling distribution stays within tolerance", () => {
  const sessions = 50_000;
  const rate = 0.2;
  let accepted = 0;
  for (let index = 0; index < sessions; index += 1) {
    if (deterministicFraction(`${index}-4c1f-4a8e-9b1d-session`) < rate) accepted += 1;
  }
  const observed = accepted / sessions;
  assert.ok(Math.abs(observed - rate) < 0.01, `observed rate ${observed}`);
});

void test("errors of an unsampled session are kept by the error rate and marked as such", () => {
  const captured: CapturedEvent[] = [];
  const sink: EventSink = { add: (event) => captured.push(event) };
  const client = new OpenRUMClient(
    {
      dsn: "https://test@rum.example.test/ingest",
      eventSampleRate: 0,
      apiSampleRate: 0,
      errorSampleRate: 1,
    },
    {
      sink,
      randomUUID: () => "00000000-0000-4000-8000-000000000001",
      pageReader: () => ({ url: "https://example.test/" }),
    },
  );
  client.capture({ type: "page_view", navigation_type: "navigate" });
  client.capture({
    type: "api",
    request: { method: "GET", url: "https://api.example.test/orders", duration_ms: 10 },
  });
  client.capture({ type: "error", error: { name: "Error", message: "failed", handled: false } });

  assert.equal(captured.length, 1);
  assert.equal(captured[0]?.event.type, "error");
  assert.equal(captured[0]?.event.sample_rate, 1);
  assert.equal(captured[0]?.priority, "critical");
  assert.equal(client.diagnostics().droppedEvents, 2);
  assert.equal(eventPriority("api"), "low");
  assert.equal(eventPriority("web_vital"), "normal");
  assert.equal(shouldSample(0.999, "error", defaultSamplingOptions), true);
  // The ingest did not list session_sampled, so the field is not sent.
  assert.equal("session_sampled" in captured[0]!.event, false);

  client.updateErrorLimits({}, ["session_sampled"]);
  client.capture({ type: "error", error: { name: "Error", message: "other", handled: false } });
  assert.equal(captured.length, 2);
  assert.equal((captured[1]?.event as { session_sampled?: boolean }).session_sampled, false);
});
