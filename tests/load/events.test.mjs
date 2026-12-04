import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createLoadEvents, pickRealisticPage } from "./events.mjs";

const require = createRequire(new URL("../../packages/protocol/package.json", import.meta.url));
const Ajv = require("ajv");
const ajv = new Ajv({ allErrors: true, strict: true });
require("ajv-formats")(ajv);
const validate = ajv.compile(
  JSON.parse(
    readFileSync(
      new URL("../../packages/protocol/schema/envelope-v1.json", import.meta.url),
      "utf8",
    ),
  ),
);

for (const workload of ["custom", "mixed", "realistic"]) {
  test(`${workload} benchmark conforms to the real event protocol`, () => {
    const now = new Date().toISOString();
    const page =
      workload === "realistic"
        ? pickRealisticPage("protocol-test", "https://load.example.com", 7)
        : { url: "https://load.example.com/run/protocol-test", route: "/benchmark" };
    const events = createLoadEvents(100, now, "protocol-test", randomUUID, workload, 7);
    const envelope = {
      schema_version: "1.0",
      sent_at: now,
      sdk: { name: "openrum-k6", version: "1.0.0" },
      context: {
        environment: "production",
        ...(page.release ? { release: page.release } : {}),
        session_id: randomUUID(),
        page_id: randomUUID(),
        anonymous_user_id: "test-visitor",
        page: { url: page.url, route: page.route },
        tags: { load_run_id: "protocol-test" },
      },
      events,
    };
    assert.equal(validate(envelope), true, JSON.stringify(validate.errors));
    assert.equal(new Set(events.map((e) => e.event_id)).size, 100);
    if (workload === "mixed" || workload === "realistic") {
      assert.deepEqual(
        events.reduce((counts, e) => ({ ...counts, [e.type]: (counts[e.type] || 0) + 1 }), {}),
        { custom: 40, page_view: 20, api: 20, web_vital: 10, error: 10 },
      );
    }
    if (workload === "realistic") {
      const apiUrls = new Set(events.filter((e) => e.type === "api").map((e) => e.request.url));
      const vitals = new Set(
        events.filter((e) => e.type === "web_vital").map((e) => e.metric.name),
      );
      const errors = events.filter((e) => e.type === "error");
      assert.ok(apiUrls.size >= 8, `expected multi-endpoint API variety, got ${apiUrls.size}`);
      assert.ok(vitals.size >= 4, `expected multiple Web Vitals, got ${vitals.size}`);
      assert.ok(
        errors.every((e) => e.error.stack.split("\n").length >= 6),
        "expected realistic multi-frame stacks",
      );
    }
  });
}
