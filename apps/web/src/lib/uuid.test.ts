import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "./uuid";

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");

function setGlobalCrypto(value: unknown) {
  Object.defineProperty(globalThis, "crypto", {
    value,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  if (originalCrypto) {
    Object.defineProperty(globalThis, "crypto", originalCrypto);
  } else {
    Reflect.deleteProperty(globalThis, "crypto");
  }
});

describe("randomUUID", () => {
  it("delegates to crypto.randomUUID when available", () => {
    const spy = vi.fn(() => "11111111-2222-4333-8444-555555555555");
    setGlobalCrypto({ randomUUID: spy });

    expect(randomUUID()).toBe("11111111-2222-4333-8444-555555555555");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("falls back to crypto.getRandomValues when crypto.randomUUID is missing", () => {
    const getRandomValues = vi.fn(<T extends ArrayBufferView>(buffer: T): T => {
      const view = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
      for (let i = 0; i < view.length; i += 1) {
        view[i] = (i * 17 + 3) & 0xff;
      }
      return buffer;
    });
    setGlobalCrypto({ getRandomValues });

    const id = randomUUID();
    expect(getRandomValues).toHaveBeenCalledTimes(1);
    expect(id).toMatch(UUID_V4_PATTERN);
    // Verifies version nibble (4) and RFC 4122 variant bits (10xx) were applied.
    expect(id.slice(14, 15)).toBe("4");
    expect(["8", "9", "a", "b"]).toContain(id.slice(19, 20));
  });

  it("produces distinct RFC 4122 v4 UUIDs with getRandomValues across repeated calls", () => {
    const nativeGetRandomValues = originalCrypto?.value?.getRandomValues?.bind(
      originalCrypto.value,
    );
    setGlobalCrypto({ getRandomValues: nativeGetRandomValues });

    const generated = new Set(Array.from({ length: 50 }, () => randomUUID()));
    expect(generated.size).toBe(50);
    for (const id of generated) {
      expect(id).toMatch(UUID_V4_PATTERN);
    }
  });

  it("falls back to Math.random when crypto is completely unavailable", () => {
    setGlobalCrypto(undefined);
    const id = randomUUID();
    expect(id).toMatch(UUID_V4_PATTERN);
  });
});
