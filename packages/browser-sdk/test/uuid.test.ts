import assert from "node:assert/strict";
import { test } from "node:test";
import { createUUID } from "../src/session.ts";

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function withCrypto(value: unknown, fn: () => void): void {
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", {
    value,
    configurable: true,
    writable: true,
  });
  try {
    fn();
  } finally {
    if (original) {
      Object.defineProperty(globalThis, "crypto", original);
    } else {
      Reflect.deleteProperty(globalThis, "crypto");
    }
  }
}

void test("createUUID delegates to crypto.randomUUID when available", () => {
  let calls = 0;
  withCrypto(
    {
      randomUUID: () => {
        calls += 1;
        return "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
      },
    },
    () => {
      assert.equal(createUUID(), "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
      assert.equal(calls, 1);
    },
  );
});

void test("createUUID falls back to crypto.getRandomValues in non-secure contexts", () => {
  let calls = 0;
  withCrypto(
    {
      getRandomValues<T extends ArrayBufferView>(buffer: T): T {
        calls += 1;
        const view = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
        for (let i = 0; i < view.length; i += 1) {
          view[i] = (i * 19 + 5) & 0xff;
        }
        return buffer;
      },
    },
    () => {
      const id = createUUID();
      assert.equal(calls, 1);
      assert.match(id, UUID_V4_PATTERN);
    },
  );
});

void test("createUUID falls back to Math.random when crypto is unavailable", () => {
  withCrypto(undefined, () => {
    const id = createUUID();
    assert.match(id, UUID_V4_PATTERN);
  });
});
