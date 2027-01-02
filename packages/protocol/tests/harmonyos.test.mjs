import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { OpenRum } from "../../harmonyos-sdk/src/Core.ts";
import { createOpenRUMDSNForInstance } from "../src/dsn.ts";

const schema = JSON.parse(await readFile(new URL("../schema/envelope-v1.json", import.meta.url)));
const ajv = new Ajv({ strict: true, allErrors: true });
addFormats(ajv);
const validate = ajv.compile(schema);

function app(config = {}, status = 202) {
  const requests = [];
  const runtime = {
    uuid: randomUUID,
    model: "Mate 70",
    osVersion: "5.0",
    tablet: false,
    async send(url, key, body) {
      requests.push({ url, key, body });
      if (!body) return { status: 200, body: JSON.stringify(config) };
      if (status === 0) throw new Error("offline");
      return { status, retryAfter: 30 };
    },
  };
  const dsn = createOpenRUMDSNForInstance("https://example.com", "orr_pk_harmony");
  const rum = new OpenRum({ dsn, packageName: "com.example.shop" }, runtime);
  return {
    rum,
    requests,
    envelopes: () =>
      requests.slice(1).map((r) => {
        const data = JSON.parse(r.body);
        assert.equal(validate(data), true, JSON.stringify(validate.errors));
        return data;
      }),
  };
}

test("HarmonyOS preserves page boundaries, strips sensitive input and emits valid mobile envelopes", async () => {
  const { rum, requests, envelopes } = app({ apiSampleRate: 1 });
  rum.trackScreen("home?secret");
  rum.captureEvent("checkout");
  rum.recordRequest("post", "https://example.com/cart?secret#secret", 20, 503);
  rum.recordRequest("GET", "https://secret@example.com/cart", 1, 200);
  rum.recordMobileVital("TTID", 500);
  rum.recordMobileVital("TTFD", NaN);
  rum.trackScreen("/cart#secret");
  const error = new Error("secret");
  error.stack = "Error: secret\n    at submit (entry/src/main/ets/pages/Cart.ets:42:8)";
  rum.captureException(error);
  await rum.flush();
  assert.equal(requests[0].url, "https://example.com/api/v1/sdk/config");
  for (const req of requests.slice(1)) {
    assert.equal(req.url, "https://example.com/ingest/v1/envelope");
    assert.equal(req.key, "orr_pk_harmony");
    assert.doesNotMatch(req.body, /secret|orr_pk/);
  }
  const [a, b] = envelopes();
  assert.equal(a.context.device.os_name, "HarmonyOS");
  assert.equal(a.context.page.url, "app://com.example.shop/home");
  assert.equal(a.context.session_id, b.context.session_id);
  assert.notEqual(a.context.page_id, b.context.page_id);
  assert.deepEqual(
    a.events.map((e) => e.type),
    ["page_view", "custom", "api", "mobile_vital"],
  );
  assert.equal(a.events[2].request.failure, "http");
  assert.equal(a.events[3].metric.rating, "good");
  assert.match(b.events[1].error.stack, /Cart\.ets/);
});

test("independent error sampling marks unsampled sessions and respects emergency limits", async () => {
  for (const emergency of [true, false]) {
    const { rum, envelopes } = app({
      eventSampleRate: 0,
      errorSampleRate: 1,
      emergency,
      emergencySampleRate: 0,
    });
    rum.trackScreen("home");
    rum.captureException(new Error());
    await rum.flush();
    const events = envelopes().flatMap((x) => x.events);
    assert.equal(events.length, emergency ? 0 : 1);
    if (!emergency) assert.equal(events[0].session_sampled, false);
  }
});

test("caps the queue and batches, clears pending work and pauses on 429", async () => {
  for (const status of [202, 429]) {
    const { rum, envelopes } = app({}, status);
    for (let i = 0; i < 110; i++) rum.captureEvent("click");
    await rum.flush();
    rum.captureEvent("again");
    await rum.flush();
    const batches = envelopes();
    assert.equal(batches.length, status === 429 ? 1 : 11);
    assert.equal(batches[0].events.length, 10);
  }
});

test("a failed transport releases the drain for the next event", async () => {
  const { rum, envelopes } = app({}, 0);
  rum.trackScreen("home");
  await rum.flush();
  rum.captureEvent("again");
  await rum.flush();
  assert.equal(envelopes().length, 2);
});
