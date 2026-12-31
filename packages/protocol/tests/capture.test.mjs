import assert from "node:assert/strict";
import test from "node:test";

import { prepareBody } from "../src/body.ts";
import { scrubText } from "../src/capture-text.ts";

function assertUrlRedactionBehavesConsistently(label) {
  assert.equal(
    scrubText("https://user:secret@example.org/callback?token=demo#frag"),
    "https://example.org/callback",
    label,
  );
  assert.equal(scrubText("https://example.org/?token=demo"), "https://example.org/", label);
  assert.equal(
    scrubText("https://alice:my secret@localhost/a"),
    "https://localhost/a",
    `${label}: credentials with spaces`,
  );
  assert.equal(
    scrubText(" https://alice:pw@localhost/a?token=abc "),
    "https://localhost/a",
    `${label}: leading/trailing whitespace`,
  );
  assert.equal(
    scrubText("retry https://alice:my secret@localhost/a?token=abc"),
    "retry https://localhost/a",
    `${label}: embedded URL with spaced password`,
  );
  assert.equal(
    scrubText("https://example.org/a then https://alice:pw@localhost/path"),
    "https://example.org/a then https://localhost/path",
    `${label}: multiple URLs in one string`,
  );
  assert.equal(
    scrubText("https:///alice:pw@localhost/a"),
    "https://localhost/a",
    `${label}: extra scheme slashes`,
  );
  assert.equal(
    scrubText("https://example.org contact ops@example.com"),
    "https://example.org/ contact [REDACTED_EMAIL]",
    `${label}: URL followed by email`,
  );

  for (const [url, expected] of [
    ["https://[2001:db8::1]/callback?token=demo#frag", "https://[2001:db8::1]/callback"],
    ["https://example.org/a?x[]=1&token=demo", "https://example.org/a"],
    ["https://alice:p'ass@localhost/a?token=abc", "https://localhost/a"],
  ]) {
    assert.equal(scrubText(url), expected, label);
    assert.equal(scrubText(`retry ${url} now`), `retry ${expected} now`, label);
  }

  const body = prepareBody(
    JSON.stringify({
      url: "https://alice:my secret@localhost/a",
      redirect: " https://alice:pw@localhost/a?token=abc",
      retryNote: "retry https://alice:my secret@localhost/a?token=abc",
      multi: "https://example.org/a then https://alice:pw@localhost/path",
      tripleSlash: "https:///alice:pw@localhost/a",
      next: "https://example.org/?token=demo",
      code: "071aBcDeFgHiJkLmNoPqRsTuVwXyZ123",
      js_code: "0a1b2c3d4e",
      openid: "oUpF8uMuAJO_M2pxb1Q9zNjWeS6o",
      unionid: "o6_bmasdasdsad6_2sgVt7hMZOPfL",
      session_key: "tiihtNczf5v6AKRyjwEUhQ==",
      encryptedData: "CiyLU1Aw2KjvrjMdj8YKliAjtP4gsMZMQmRzooG2xrDcvSnxIMXFufNstNGTyaGS",
      orderId: "ord_100",
    }),
  );
  assert.ok(body, label);
  for (const leaked of [
    "alice",
    "my secret",
    "my%20secret",
    "token=abc",
    "token=demo",
    "071aBcDeFgHiJkLmNoPqRsTuVwXyZ123",
    "0a1b2c3d4e",
    "oUpF8uMuAJO_M2pxb1Q9zNjWeS6o",
    "o6_bmasdasdsad6_2sgVt7hMZOPfL",
    "tiihtNczf5v6AKRyjwEUhQ==",
    "CiyLU1Aw2KjvrjMdj8YKliAjtP4gsMZM",
  ]) {
    assert.ok(!body.includes(leaked), `${label}: ${leaked} leaked in ${body}`);
  }
  assert.ok(body.includes('"url":"https://localhost/a"'), `${label}: ${body}`);
  assert.ok(body.includes('"redirect":"https://localhost/a"'), `${label}: ${body}`);
  assert.ok(body.includes('"retryNote":"retry https://localhost/a"'), `${label}: ${body}`);
  assert.ok(
    body.includes('"multi":"https://example.org/a then https://localhost/path"'),
    `${label}: ${body}`,
  );
  assert.ok(body.includes('"tripleSlash":"https://localhost/a"'), `${label}: ${body}`);
  assert.ok(body.includes('"code":"[REDACTED]"'), `${label}: ${body}`);
  assert.ok(body.includes('"orderId":"ord_100"'), `${label}: ${body}`);

  // Ordinary business status codes under `code` must not be redacted.
  const okBody = prepareBody(JSON.stringify({ code: 0, status: "OK" }));
  assert.equal(okBody, '{"code":0,"status":"OK"}', label);
  const errCodeBody = prepareBody(JSON.stringify({ code: "ERR_INVALID_PARAM" }));
  assert.equal(errCodeBody, '{"code":"ERR_INVALID_PARAM"}', label);
}

void test("scrubText strips credentials (with spaces), multi-URLs, extra slashes, and query/fragment with global URL enabled", () => {
  assertUrlRedactionBehavesConsistently("with-URL");
});

void test("scrubText strips credentials (with spaces), multi-URLs, extra slashes, and query/fragment when global URL is absent", () => {
  const originalURL = globalThis.URL;
  Object.defineProperty(globalThis, "URL", {
    value: undefined,
    configurable: true,
    writable: true,
  });
  try {
    assertUrlRedactionBehavesConsistently("without-URL");
  } finally {
    Object.defineProperty(globalThis, "URL", {
      value: originalURL,
      configurable: true,
      writable: true,
    });
  }
});
