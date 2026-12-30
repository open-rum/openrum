import assert from "node:assert/strict";
import { test } from "node:test";
import type { EnvelopeV1 } from "@openrum/protocol";
import { captureEvent, close, flush, init } from "../src/index.ts";

const TEST_DSN = "https://pub_rn_test_key@rum.example.com/ingest/v1/events";

void test("auto-detects react-native module without manual runtime option", async () => {
  const sentEnvelopes: EnvelopeV1[] = [];
  const g = globalThis as unknown as { require?: (id: string) => unknown };
  const origRequire = g.require;
  let listenerRegistered = false;

  g.require = (id: string) => {
    if (id === "react-native") {
      return {
        Platform: {
          OS: "android",
          Version: 34,
          constants: { Release: "14", Model: "Pixel 7", Manufacturer: "Google" },
        },
        Dimensions: { get: () => ({ width: 412, height: 915, scale: 2.625 }) },
        AppState: {
          currentState: "active",
          addEventListener: () => {
            listenerRegistered = true;
            return { remove: () => {} };
          },
        },
      };
    }
    throw new Error(`unexpected module: ${id}`);
  };

  try {
    init({
      dsn: TEST_DSN,
      environment: "production",
      configEndpoint: false,
      captureNetwork: false,
      captureVitals: false,
      fetch: async (_input, initReq) => {
        sentEnvelopes.push(JSON.parse(String(initReq?.body)) as EnvelopeV1);
        return new Response(JSON.stringify({ accepted: 1, rejected: [] }), { status: 202 });
      },
    });

    captureEvent("auto_runtime_check");
    await flush();
    await close();
  } finally {
    if (origRequire === undefined) {
      delete g.require;
    } else {
      g.require = origRequire;
    }
  }

  assert.equal(listenerRegistered, true, "expected AppState listener registered automatically");
  assert.ok(sentEnvelopes.length > 0, "expected at least one envelope");
  const device = sentEnvelopes[0]!.context.device;
  assert.equal(device?.os_name, "Android");
  assert.equal(device?.os_version, "14");
  assert.equal(device?.api_level, 34);
  assert.equal(device?.model, "Pixel 7");
  assert.equal(device?.manufacturer, "Google");
  assert.equal(device?.screen_width, Math.round(412 * 2.625));
  assert.equal(device?.screen_height, Math.round(915 * 2.625));
});
