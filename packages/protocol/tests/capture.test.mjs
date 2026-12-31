import assert from "node:assert/strict";
import test from "node:test";

import { prepareBody } from "../src/body.ts";
import { scrubText } from "../src/capture-text.ts";

void test("scrubText strips query, fragment, and credentials when global URL is absent", () => {
  const originalURL = globalThis.URL;
  Object.defineProperty(globalThis, "URL", {
    value: undefined,
    configurable: true,
    writable: true,
  });
  try {
    assert.equal(
      scrubText("https://user:secret@example.org/callback?token=demo#frag"),
      "https://example.org/callback",
    );
    assert.equal(scrubText("https://example.org/?token=demo"), "https://example.org/");
    assert.equal(scrubText("https://example.org?code=12345"), "https://example.org");

    const body = prepareBody(
      JSON.stringify({
        next: "https://example.org/?token=demo",
        redirect: "https://alice:hunter2@api.example.org/auth?js_code=abc#done",
        js_code: "0a1b2c3d4e",
        openid: "oUpF8uMuAJO_M2pxb1Q9zNjWeS6o",
        unionid: "o6_bmasdasdsad6_2sgVt7hMZOPfL",
        session_key: "tiihtNczf5v6AKRyjwEUhQ==",
        encryptedData: "CiyLU1Aw2KjvrjMdj8YKliAjtP4gsMZMQmRzooG2xrDcvSnxIMXFufNstNGTyaGS",
        orderId: "ord_100",
      }),
    );
    assert.ok(body);
    assert.ok(!body.includes("token=demo"), body);
    assert.ok(!body.includes("alice:hunter2"), body);
    assert.ok(!body.includes("0a1b2c3d4e"), body);
    assert.ok(!body.includes("oUpF8uMuAJO_M2pxb1Q9zNjWeS6o"), body);
    assert.ok(!body.includes("o6_bmasdasdsad6_2sgVt7hMZOPfL"), body);
    assert.ok(!body.includes("tiihtNczf5v6AKRyjwEUhQ=="), body);
    assert.ok(!body.includes("CiyLU1Aw2KjvrjMdj8YKliAjtP4gsMZM"), body);
    assert.ok(body.includes('"next":"https://example.org/"'), body);
    assert.ok(body.includes('"orderId":"ord_100"'), body);
  } finally {
    Object.defineProperty(globalThis, "URL", {
      value: originalURL,
      configurable: true,
      writable: true,
    });
  }
});
